'use client';

import { useCallback, useEffect, useRef, useState } from 'react';
import PayoutRowControls, { type PayoutRow } from '@/components/PayoutRowControls';
import Select from '@/components/Select';
import { clanFetch } from '@/lib/clanFetch';
import Checkbox from '@/components/Checkbox';
import Input from '@/components/Input';
import { useUnsavedChanges, UnsavedIndicator } from '@/components/UnsavedChanges';
import { valuesEqual } from '@/lib/unsavedChanges';
import { useDialog } from '@/components/Confirm';
import { atLeast } from '@/lib/clanRoles';
import { parseGpInput } from '@/lib/adminEventsFormat';
import CofferPoolCard from './CofferPoolCard';
import ShowMoreButton from '@/components/ShowMoreButton';

interface Payout extends PayoutRow {
  clanMemberId: number | null;
  rsn: string;
  teamId: number | null;
  teamName: string | null;
  place: number | null;
  amount: number;
}

interface Standing {
  teamId: number;
  name: string;
  color: string;
  score: number;
  total: number;
  unit: string;
  pct: number;
}

interface Pool {
  total: number;
  added: number;
  /** The slice taken out of the clan coffer, derived from its ledger row. */
  cofferFunded: number;
  signupFee: number;
  approvedCount: number;
  /** Entries whose fee is actually in, and the gp — the only fees the pot counts. */
  paidCount: number;
  paidFeesGp: number;
  /** What approved entries still owe, at each entry's own fee (guest and hand-set fees included). */
  owedFeesGp?: number;
  /** Fees marked paid by the person who owed them. */
  selfMarkedCount?: number;
}

interface Payload {
  payouts: Payout[];
  pool: Pool;
  standings: Standing[];
  announcedAt: string | null;
  allPaid: boolean;
  placementPrizes: number[];
  /** Non-empty when this board's prizes are stored as SHARES of the pool. */
  placementSplitPct: number[];
}

interface Props {
  eventId: number;
  viewerRole: string;
  /** The event is over, so saving the prizes makes the payouts there and then. */
  ended: boolean;
}

function medal(place: number | null): string {
  return place === 1 ? '🥇' : place === 2 ? '🥈' : place === 3 ? '🥉' : place ? `#${place}` : '•';
}

const ORDINALS = ['1st', '2nd', '3rd', '4th', '5th', '6th', '7th', '8th', '9th', '10th'];
function ordinal(n: number): string {
  return ORDINALS[n - 1] ?? `${n}th`;
}

// Client mirror of lib/payouts defaultSplit — used to PREFILL the per-placement rewards from the
// pool. The server still recomputes from the amounts it's sent, so this is presentation only.
function splitPct(n: number): number[] {
  if (n <= 1) return [100];
  if (n === 2) return [60, 40];
  if (n === 3) return [50, 30, 20];
  const weights = Array.from({ length: n }, (_, i) => n - i);
  const sum = weights.reduce((a, b) => a + b, 0);
  return weights.map((w) => Math.round((w / sum) * 100));
}

/** A percentage as typed ("50", "12.5"). Not for gp: see gpOf. */
const cleanNum = (s: string) => Number(String(s).replace(/[, %]/g, '')) || 0;
/** A gp amount the way people type it: "20m", "1.5b", "20,000,000". Empty is 0; null when it is not an amount. */
const gpOf = (s: string): number | null => (s.trim() === '' ? 0 : parseGpInput(s));
const notGp = (s: string) => `“${s.trim()}” is not an amount. Write it like 20m, 1.5b or 20,000,000.`;
/** The same suggestion, as the percentages themselves — what the share editor opens with. */
function defaultPercents(paidPlaces: number): string[] {
  return splitPct(paidPlaces).map(String);
}
function suggestAmounts(paidPlaces: number, basis: number): string[] {
  return splitPct(paidPlaces).map((pct) => String(Math.round((basis * pct) / 100)));
}

type SplitValues = { mode: 'share' | 'fixed'; paidPlaces: number; placePercents: string[]; placeAmounts: string[]; poolBasis: string };

/** Payout rows drawn before "Show more"; past this many a name search appears. */
const PAYOUT_CHUNK = 25;

export default function PayoutsClient({ eventId, viewerRole, ended }: Props) {
  const { confirm } = useDialog();
  const [data, setData] = useState<Payload | null>(null);
  const [loading, setLoading] = useState(true);
  const [err, setErr] = useState<string | null>(null);
  const [payoutSearch, setPayoutSearch] = useState('');
  const [payoutLimit, setPayoutLimit] = useState(PAYOUT_CHUNK);

  // Prize-pool basis the per-placement rewards are calculated from (prefilled with the real pool),
  // how many places pay out, and the resulting editable gp reward per placement.
  const [paidPlaces, setPaidPlaces] = useState(3);
  const [poolBasis, setPoolBasis] = useState('');
  const [placeAmounts, setPlaceAmounts] = useState<string[]>([]);
  // 'share' stores percentages and resolves them against the live pool on every read, so the prizes
  // a board advertises grow as its entries are approved. 'fixed' is a flat gp number per place, for
  // a host who promised an exact amount and doesn't want it moving.
  const [mode, setMode] = useState<'share' | 'fixed'>('share');
  const [placePercents, setPlacePercents] = useState<string[]>([]);
  const [includeSubbed, setIncludeSubbed] = useState(false);
  const [generating, setGenerating] = useState(false);
  const [savingSplit, setSavingSplit] = useState(false);
  // Seed the editable inputs from the server exactly once (saved structure if any, else a pool split),
  // so live reloads after saving/generating don't clobber the admin's in-progress edits.
  const seededRef = useRef(false);
  // Unsaved-changes guard for the prize split: dirty against what was seeded from the server or last saved.
  const [splitSaved, setSplitSaved] = useState<SplitValues | null>(null);

  const splitValues: SplitValues = { mode, paidPlaces, placePercents, placeAmounts, poolBasis };
  const splitDirty = splitSaved !== null && !valuesEqual(splitValues, splitSaved);
  useUnsavedChanges(splitDirty);

  const [newRsn, setNewRsn] = useState('');
  const [newAmount, setNewAmount] = useState('');
  const [adding, setAdding] = useState(false);

  const [announcing, setAnnouncing] = useState(false);
  const [notice, setNotice] = useState<string | null>(null);

  // `atLeast`, NOT equality on 'admin': owner outranks admin, so an owner reading their own board's
  // payouts got the view without any of the buttons. The server gate that let them onto this page
  // (verifyEventTreasurer) has always passed them; only this line disagreed.
  const canManage = viewerRole === 'treasurer' || atLeast(viewerRole, 'admin');

  const load = useCallback(async () => {
    try {
      const res = await clanFetch(`/api/admin/events/${eventId}/payouts`);
      if (!res.ok) {
        setErr('Failed to load payouts.');
        return;
      }
      const payload: Payload = await res.json();
      setData(payload);
      // Seed the editable inputs once: prefer a previously-saved prize structure, else a pool split.
      if (!seededRef.current) {
        seededRef.current = true;
        const maxPlaces = Math.max(1, payload.standings.length || 1);
        const poolTotal = String(payload.pool.total);
        let seed: SplitValues;
        if (payload.placementSplitPct.length > 0) {
          // Already share-based: open in that mode with its own numbers.
          const places = Math.min(payload.placementSplitPct.length, maxPlaces);
          seed = {
            mode: 'share',
            paidPlaces: places,
            placePercents: payload.placementSplitPct.slice(0, places).map(String),
            placeAmounts: payload.placementPrizes.slice(0, places).map(String),
            poolBasis: poolTotal,
          };
        } else if (payload.placementPrizes.length > 0) {
          // Fixed gp already saved — leave it alone; switching mode is the host's call.
          const places = Math.min(payload.placementPrizes.length, maxPlaces);
          seed = {
            mode: 'fixed',
            paidPlaces: places,
            placePercents: defaultPercents(places),
            placeAmounts: payload.placementPrizes.slice(0, places).map(String),
            poolBasis: poolTotal,
          };
        } else {
          const places = Math.min(3, maxPlaces);
          seed = {
            mode: 'share',
            paidPlaces: places,
            placePercents: defaultPercents(places),
            placeAmounts: suggestAmounts(places, payload.pool.total),
            poolBasis: poolTotal,
          };
        }
        setPoolBasis(seed.poolBasis);
        setMode(seed.mode);
        setPaidPlaces(seed.paidPlaces);
        setPlacePercents(seed.placePercents);
        setPlaceAmounts(seed.placeAmounts);
        setSplitSaved(seed);
      }
    } catch {
      setErr('Network error.');
    } finally {
      setLoading(false);
    }
  }, [eventId]);

  useEffect(() => {
    load();
  }, [load]);

  // Change how many places pay out: resize (and re-split from the pool basis) the reward inputs.
  function changePaidPlaces(n: number) {
    setPaidPlaces(n);
    setPlaceAmounts(suggestAmounts(n, gpOf(poolBasis) ?? 0));
    setPlacePercents(defaultPercents(n));
  }

  // Persist the prize-per-placement structure WITHOUT generating rows — advertises it on the event
  // page and lets payouts auto-generate when the event ends.
  /** The fixed prizes as gp, or null (with the reason on screen) when one of them is not an amount. */
  function typedAmounts(): number[] | null {
    const typed = placeAmounts.slice(0, paidPlaces);
    const bad = typed.find((a) => gpOf(a) == null);
    if (bad === undefined) return typed.map((a) => gpOf(a) ?? 0);
    setErr(notGp(bad));
    return null;
  }

  async function postSplit(body: { placePercents: number[] } | { placeAmounts: number[] }): Promise<{ generated: number } | null> {
    const res = await clanFetch(`/api/admin/events/${eventId}/payouts/prize-split`, {
      method: 'POST',
      headers: { 'Content-Type': 'application/json' },
      body: JSON.stringify(body),
    });
    if (!res.ok) {
      const d = await res.json().catch(() => ({}));
      setErr(d.error || 'Could not save the prize split.');
      return null;
    }
    setSplitSaved(splitValues);
    const d = await res.json().catch(() => ({}));
    return { generated: Number(d.generated) || 0 };
  }
  const typedPercents = () => placePercents.slice(0, paidPlaces).map(cleanNum);

  async function saveSplit() {
    setErr(null);
    setNotice(null);
    const amounts = mode === 'fixed' ? typedAmounts() : [];
    if (!amounts) return;
    setSavingSplit(true);
    try {
      // Share mode stores percentages; the amounts are derived from the pool on every read.
      const saved = await postSplit(mode === 'share' ? { placePercents: typedPercents() } : { placeAmounts: amounts });
      if (!saved) return;
      await load();
      setNotice(
        saved.generated > 0
          ? `Prizes saved. The event is over, so the ${saved.generated === 1 ? 'payout is' : `${saved.generated} payouts are`} listed below, ready to pay.`
          : !ended
            ? 'Prizes saved. They show on the event page now, and the payouts are made when the event ends.'
            : payouts.length > 0
              ? 'Prizes saved. The payouts below are unchanged: press Regenerate payouts now to rebuild the unpaid ones.'
              : 'Prizes saved. There is nothing to pay out yet: the prizes come to 0 gp, or nobody is on a placed team.',
      );
    } finally {
      setSavingSplit(false);
    }
  }

  async function generate() {
    setErr(null);
    const amounts = mode === 'fixed' ? typedAmounts() : [];
    if (!amounts) return;
    // Rebuilding over existing rows replaces every unpaid one — including amounts edited by hand.
    const unpaid = data?.payouts.filter((p) => p.status !== 'paid').length ?? 0;
    if (
      unpaid > 0 &&
      !(await confirm({
        title: 'Rebuild the unpaid payouts?',
        body: `The ${unpaid === 1 ? 'unpaid payout is' : `${unpaid} unpaid payouts are`} replaced from the split above, so any amount you changed by hand is lost. Paid payouts stay as they are.`,
        confirmLabel: 'Rebuild',
        tone: 'gold',
      }))
    ) {
      return;
    }
    setGenerating(true);
    setErr(null);
    setNotice(null);
    try {
      // Shares are saved as shares first and the server turns them into gp: sending gp here used the
      // amounts the page opened with, and froze a share of the pool into a fixed prize.
      if (mode === 'share' && !(await postSplit({ placePercents: typedPercents() }))) return;
      const res = await clanFetch(`/api/admin/events/${eventId}/payouts/generate`, {
        method: 'POST',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({ paidPlaces, includeSubbed, ...(mode === 'fixed' ? { placeAmounts: amounts } : {}) }),
      });
      if (!res.ok) {
        const d = await res.json().catch(() => ({}));
        setErr(d.error || 'Generate failed.');
        return;
      }
      await load();
      setNotice('Payouts generated — review and edit amounts, then mark each paid.');
    } finally {
      setGenerating(false);
    }
  }

  async function addManual() {
    const rsn = newRsn.trim();
    const amount = parseGpInput(newAmount);
    if (!rsn || amount == null) {
      setErr(rsn && newAmount.trim() ? notGp(newAmount) : 'Enter a recipient name and an amount, like 20m.');
      return;
    }
    setAdding(true);
    setErr(null);
    try {
      const res = await clanFetch(`/api/admin/events/${eventId}/payouts`, {
        method: 'POST',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({ rsn, amount }),
      });
      if (!res.ok) {
        const d = await res.json().catch(() => ({}));
        setErr(d.error || 'Could not add payout.');
        return;
      }
      setNewRsn('');
      setNewAmount('');
      await load();
    } finally {
      setAdding(false);
    }
  }

  async function announce() {
    // It posts straight to Discord, where it can't be taken back from here.
    if (
      !(await confirm({
        title: data?.announcedAt ? 'Post the winners again?' : 'Announce the winners?',
        body: data?.announcedAt
          ? 'This posts the winners to your bingo Discord channel a second time.'
          : 'This posts the winners and their prizes to your bingo Discord channel now.',
        confirmLabel: data?.announcedAt ? 'Post again' : 'Announce',
        tone: 'gold',
      }))
    ) {
      return;
    }
    setAnnouncing(true);
    setErr(null);
    setNotice(null);
    try {
      const res = await clanFetch(`/api/admin/events/${eventId}/payouts/announce`, { method: 'POST' });
      const d = await res.json().catch(() => ({}));
      if (!res.ok) {
        setErr(d.error || 'Announce failed.');
        return;
      }
      await load();
      setNotice('Winners announced to the bingo Discord channel.');
    } finally {
      setAnnouncing(false);
    }
  }

  if (loading) return <p className="text-text-muted text-sm">Loading payouts…</p>;
  if (!data) return <p className="text-red-400 text-sm">{err || 'Failed to load.'}</p>;

  const { payouts, pool, standings, announcedAt } = data;
  const payoutNeedle = payoutSearch.trim().toLowerCase();
  const shownPayouts = payoutNeedle
    ? payouts.filter((p) => `${p.rsn} ${p.teamName ?? ''}`.toLowerCase().includes(payoutNeedle))
    : payouts;
  const totalPending = payouts.filter((p) => p.status !== 'paid').reduce((s, p) => s + p.amount, 0);
  const totalPaid = payouts.filter((p) => p.status === 'paid').reduce((s, p) => s + p.amount, 0);
  const paidCount = payouts.filter((p) => p.status === 'paid').length;
  const maxPlaces = Math.max(1, standings.length);
  // What the split currently pays out. In share mode that's the percentages resolved against the
  // live pool — the same arithmetic the event page does, so the two never disagree.
  const rewardsTotal =
    mode === 'share'
      ? placePercents
          .slice(0, paidPlaces)
          .reduce((sum, p) => sum + Math.round((pool.total * cleanNum(p)) / 100), 0)
      : placeAmounts.slice(0, paidPlaces).reduce((sum, a) => sum + (gpOf(a) ?? 0), 0);
  const sharesTotal = placePercents.slice(0, paidPlaces).reduce((sum, p) => sum + cleanNum(p), 0);

  return (
    <div className="space-y-6">
      <div>
        <h2 className="text-lg font-bold flex items-center gap-2">
          <span className="w-1 h-5 bg-gold rounded-full" />
          Prize payouts
        </h2>
        <p className="text-sm text-text-muted mt-1">
          Set the prize per placement (shown on the event page), then mark each winner paid — with an optional
          screenshot — and announce them to Discord. {ended ? 'The event is over: saving the prizes makes the payouts.' : 'Payouts are made from the split when the event ends.'}
        </p>
      </div>

      {err && <p className="text-sm text-red-400">{err}</p>}
      {notice && <p className="text-sm text-accent-green-light">{notice}</p>}

      {/* Prize pool + generation */}
      <div className="border border-card-border rounded-xl p-5 bg-card-bg space-y-4">
        <div className="flex flex-wrap items-center gap-x-6 gap-y-1 text-sm">
          <div>
            <span className="text-text-muted">Prize pool collected </span>
            <span className="font-bold text-gold">{pool.total.toLocaleString()} gp</span>
          </div>
          <div className="text-xs text-text-muted">
            {pool.added.toLocaleString()} added
            {pool.cofferFunded > 0 && ` + ${pool.cofferFunded.toLocaleString()} from the coffer`} +{' '}
            {pool.paidFeesGp.toLocaleString()} in fees from {pool.paidCount} paid entr
            {pool.paidCount === 1 ? 'y' : 'ies'}
            {pool.approvedCount > pool.paidCount &&
              ` · ${(pool.owedFeesGp ?? (pool.approvedCount - pool.paidCount) * pool.signupFee).toLocaleString()} still owed by ${pool.approvedCount - pool.paidCount}`}
            {(pool.selfMarkedCount ?? 0) > 0 && (
              <span className="text-yellow-300" title="Marked paid by the person who owed it: see Fees for who">
                {` · ${pool.selfMarkedCount} self-marked`}
              </span>
            )}
          </div>
        </div>

        <CofferPoolCard eventId={eventId} canManage={canManage} onSaved={load} />

        {canManage && (
          <div className="space-y-3">
            {/* How the prizes are expressed. Shares are the default because a pool that grows with
                every approved entry should carry prizes that grow with it — the fixed mode froze
                them at whatever the pool was the day they were typed, and nothing ever told the
                host it had gone stale. */}
            <div className="flex flex-wrap gap-1.5">
              {(
                [
                  ['share', 'Share of the pool'],
                  ['fixed', 'Fixed gp'],
                ] as const
              ).map(([k, label]) => (
                <button
                  key={k}
                  type="button"
                  onClick={() => setMode(k)}
                  className={`text-xs font-semibold rounded-lg px-3 py-1.5 border transition-colors ${
                    mode === k
                      ? 'bg-gold text-brown-dark border-gold'
                      : 'border-card-border text-text-muted hover:text-foreground'
                  }`}
                >
                  {label}
                </button>
              ))}
              <span className="text-xs text-text-muted self-center ml-1">
                {mode === 'share'
                  ? 'Recalculates as entries are approved.'
                  : 'Stays exactly as typed, whatever the pool does.'}
              </span>
            </div>

            <div className="flex flex-wrap items-end gap-3">
              {mode === 'fixed' && (
                <label className="text-xs text-text-muted">
                  Prize pool basis (gp)
                  <Input
                    value={poolBasis}
                    onChange={(e) => setPoolBasis(e.target.value)}
                    inputMode="text"
                    className="mt-1 block w-40 rounded-lg px-2 py-1.5"
                  />
                </label>
              )}
              <div className="text-xs text-text-muted">
                Paid places
                <Select
                  value={String(paidPlaces)}
                  onChange={(v) => changePaidPlaces(Number(v))}
                  ariaLabel="Paid places"
                  className="mt-1 w-40"
                  options={Array.from({ length: maxPlaces }, (_, i) => i + 1).map((n) => ({
                    value: String(n),
                    label: n === 1 ? '1st only' : n === maxPlaces ? `Top ${n} (all)` : `Top ${n}`,
                  }))}
                />
              </div>
              <button
                type="button"
                onClick={() =>
                  mode === 'share'
                    ? setPlacePercents(defaultPercents(paidPlaces))
                    : setPlaceAmounts(suggestAmounts(paidPlaces, gpOf(poolBasis) ?? 0))
                }
                className="text-xs font-medium px-3 py-2 rounded-lg border border-card-border text-text-muted hover:text-gold hover:border-gold/40 transition-colors"
              >
                Reset to calc
              </button>
            </div>

            {/* Editable reward per placement — prefilled from the calculation, override any of them.
                In share mode the input is a percentage and the line under it says what that is
                worth against today's pool, so the number stays legible as gp. */}
            <div className="grid grid-cols-2 sm:grid-cols-3 gap-2">
              {(mode === 'share' ? placePercents : placeAmounts).slice(0, paidPlaces).map((val, i) => (
                <label key={i} className="text-xs text-text-muted">
                  <span className="flex items-center gap-1">
                    {medal(i + 1)} {ordinal(i + 1)} place
                  </span>
                  <span className="relative mt-1 block">
                    <Input
                      value={val}
                      onChange={(e) => {
                        setErr(null);
                        const set = mode === 'share' ? setPlacePercents : setPlaceAmounts;
                        set((prev) => prev.map((v, idx) => (idx === i ? e.target.value : v)));
                      }}
                      // A digits-only phone keyboard cannot type "20m".
                      inputMode={mode === 'share' ? 'decimal' : 'text'}
                      // Room on the right for the % sign drawn over the field, so the number stops short of it.
                      className={`block rounded-lg px-2 py-1.5 text-right ${mode === 'share' ? 'pr-7' : ''}`}
                    />
                    {mode === 'share' && (
                      <span className="pointer-events-none absolute right-2 top-1/2 -translate-y-1/2 text-xs text-text-muted">
                        %
                      </span>
                    )}
                  </span>
                  {mode === 'fixed' && !/^[\d, ]*$/.test(val) && (
                    <span className={`mt-0.5 block text-right text-[11px] ${gpOf(val) == null ? 'text-red-400' : 'text-gold'}`}>
                      {gpOf(val) == null ? 'Not an amount' : `${gpOf(val)!.toLocaleString()} gp`}
                    </span>
                  )}
                  {mode === 'share' && (
                    <span className="mt-0.5 block text-right text-[11px] text-gold">
                      {Math.round((pool.total * cleanNum(val)) / 100).toLocaleString()} gp
                    </span>
                  )}
                </label>
              ))}
            </div>

            <div className="flex flex-wrap items-center gap-x-4 gap-y-1 text-xs">
              {/* What the places add up to. Not the pool above: that is the gp collected so far. */}
              <span className="text-text-muted">
                Prizes set: <span className="text-gold font-semibold">{rewardsTotal.toLocaleString()} gp</span>
              </span>
              {mode === 'share' && (
                <span className={sharesTotal > 100 ? 'text-red-400' : 'text-text-muted'}>
                  {sharesTotal}% of the pool
                  {sharesTotal > 100 ? ' — more than there is' : sharesTotal < 100 ? ' (the rest stays with the clan)' : ''}
                </span>
              )}
              {rewardsTotal > pool.total && (
                <span className="text-yellow-300">
                  {(rewardsTotal - pool.total).toLocaleString()} gp more than the pool has collected ({pool.total.toLocaleString()} gp)
                </span>
              )}
              {rewardsTotal < pool.total && (
                <span className="text-text-muted">
                  {(pool.total - rewardsTotal).toLocaleString()} gp of the pool ({pool.total.toLocaleString()} gp) is not given out
                </span>
              )}
            </div>

            <Checkbox checked={includeSubbed} onChange={setIncludeSubbed} label="Include subbed-out (benched) players in the split" className="text-xs text-text-muted" />

            <div className="flex flex-wrap gap-2">
              <button
                onClick={saveSplit}
                disabled={savingSplit || generating}
                className="text-sm font-medium bg-gold/15 text-gold border border-gold/40 px-4 py-2 rounded-lg hover:bg-gold/25 transition-colors disabled:opacity-50"
              >
                {savingSplit ? 'Saving…' : 'Save prize split'}
              </button>
              <UnsavedIndicator dirty={splitDirty} />
              <button
                onClick={generate}
                disabled={generating || savingSplit}
                className="text-sm font-medium border border-card-border text-foreground px-4 py-2 rounded-lg hover:border-gold/40 hover:text-gold transition-colors disabled:opacity-50"
              >
                {generating ? 'Generating…' : payouts.length ? 'Regenerate payouts now' : 'Generate payouts now'}
              </button>
            </div>

            <p className="text-[11px] text-text-muted">
              <span className="text-foreground/80">Save prize split</span> to advertise the reward per placement on the
              event page. {ended ? 'The event is over, so saving also makes the payouts if there are none.' : 'The payouts are made when the event ends.'}
              <span className="text-foreground/80"> Generate now</span> builds the per-player rows immediately. Rewards
              are prefilled from the pool (one place 100%, two 60/40, three 50/30/20), editable per placement,
              and each place is split equally among the winning team&apos;s members. Paid rows are never overwritten.
            </p>
          </div>
        )}

        {/* Standings reference */}
        {standings.length > 0 && (
          <div className="text-xs text-text-muted">
            <span className="uppercase tracking-wide">Standings: </span>
            {standings.slice(0, 5).map((s, i) => (
              <span key={s.teamId} className="mr-3">
                {medal(i + 1)} <span className="text-foreground/80">{s.name}</span> ({s.score}/{s.total} {s.unit})
              </span>
            ))}
          </div>
        )}
      </div>

      {/* Payout rows */}
      {payouts.length === 0 ? (
        <p className="text-sm text-text-muted border border-dashed border-card-border rounded-xl p-4">
          No payouts yet. Generate them from the standings above, or add a recipient manually below.
        </p>
      ) : (
        <div className="space-y-2">
          {payouts.length > PAYOUT_CHUNK && (
            <Input
              value={payoutSearch}
              onChange={(e) => setPayoutSearch(e.target.value)}
              placeholder="Find a name or team…"
              aria-label="Find a payout by name or team"
              className="rounded-lg"
            />
          )}
          {/* Grouped by what is left to do: the ones still owed first, each with its count. */}
          {(
            [
              ['To pay', shownPayouts.filter((p) => p.status !== 'paid')],
              ['Paid', shownPayouts.filter((p) => p.status === 'paid')],
            ] as const
          ).map(([label, group], gi, all) => {
            // The "Show more" limit runs across both groups in order.
            const before = all.slice(0, gi).reduce((n, [, g]) => n + g.length, 0);
            const rows = group.slice(0, Math.max(0, payoutLimit - before));
            if (group.length === 0) return null;
            return (
              <div key={label} className="space-y-2">
                <h3 className="flex items-center gap-2 pt-1 text-xs font-semibold uppercase tracking-[0.12em] text-text-muted">
                  {label}
                  <span className="rounded-full bg-white/[0.06] px-1.5 py-0.5 text-[11px] font-medium tabular-nums text-foreground/80">{group.length}</span>
                </h3>
                {rows.map((p) => (
            <div
              key={p.id}
              className="border border-card-border rounded-xl p-4 bg-card-bg flex flex-wrap items-center gap-x-4 gap-y-3"
            >
              <div className="flex items-center gap-2 min-w-0 flex-1 max-sm:basis-full">
                <span className="text-lg w-7 text-center shrink-0">{medal(p.place)}</span>
                <div className="min-w-0">
                  <div className="font-medium truncate">{p.rsn}</div>
                  {p.teamName && <div className="text-xs text-text-muted truncate">{p.teamName}</div>}
                </div>
              </div>

              <AmountCell
                payout={p}
                eventId={eventId}
                canManage={canManage}
                onChanged={load}
              />

              <StatusPill status={p.status} paidAt={p.paidAt} />

              {canManage && (
                <PayoutRowControls payout={p} eventId={eventId} viewerRole={viewerRole} onChanged={load} />
              )}
            </div>
          ))}
              </div>
            );
          })}
          {shownPayouts.length === 0 && <p className="text-sm text-text-muted">No payout matches that.</p>}
          <ShowMoreButton total={shownPayouts.length} shown={payoutLimit} chunk={PAYOUT_CHUNK} onMore={() => setPayoutLimit((n) => n + PAYOUT_CHUNK)} />
        </div>
      )}

      {/* Totals + manual add + announce */}
      {payouts.length > 0 && (
        <div className="flex flex-wrap gap-x-6 gap-y-1 text-sm border-t border-card-border pt-3">
          <span className="text-text-muted">
            Pending: <span className="text-foreground font-medium">{totalPending.toLocaleString()} gp</span>
          </span>
          <span className="text-text-muted">
            Paid: <span className="text-accent-green-light font-medium">{totalPaid.toLocaleString()} gp</span>
          </span>
        </div>
      )}

      {canManage && (
        <div className="border border-card-border rounded-xl p-4 bg-card-bg space-y-3">
          <h3 className="text-sm font-bold flex items-center gap-2">
            <span className="w-1 h-4 bg-gold rounded-full" />
            Add a recipient manually
          </h3>
          <div className="flex flex-wrap items-end gap-2">
            <Input
              value={newRsn}
              onChange={(e) => setNewRsn(e.target.value)}
              placeholder="Recipient (RSN)"
              className="flex-1 min-w-[10rem] rounded-lg"
            />
            <Input
              value={newAmount}
              onChange={(e) => setNewAmount(e.target.value)}
              inputMode="text"
              placeholder="Amount (gp)"
              className="w-40 rounded-lg"
            />
            <button
              onClick={addManual}
              disabled={adding}
              className="text-sm font-medium bg-accent-green/15 text-accent-green-light border border-accent-green/30 px-4 py-2 rounded-lg hover:bg-accent-green/25 transition-colors disabled:opacity-50"
            >
              {adding ? 'Adding…' : 'Add'}
            </button>
          </div>
        </div>
      )}

      {canManage && (
        <div className="border border-card-border rounded-xl p-4 bg-card-bg flex flex-wrap items-center justify-between gap-3">
          <div className="text-sm">
            <div className="font-medium">Announce winners to Discord</div>
            <div className="text-xs text-text-muted">
              {announcedAt
                ? `Last announced ${new Date(announcedAt).toLocaleString()}. Auto-posts when every payout is paid.`
                : `Auto-posts to the bingo channel once every payout is marked paid — or send it now (${paidCount} paid).`}
            </div>
            <div className="mt-2 flex items-center gap-2">
              <div
                role="progressbar"
                aria-label="Payouts paid"
                aria-valuemin={0}
                aria-valuemax={payouts.length}
                aria-valuenow={paidCount}
                className="h-1.5 w-40 overflow-hidden rounded-full bg-brown-dark"
              >
                <div
                  className="h-full rounded-full bg-accent-green"
                  style={{ width: `${payouts.length ? Math.round((paidCount / payouts.length) * 100) : 0}%` }}
                />
              </div>
              <span className="text-xs text-text-muted">
                {paidCount} of {payouts.length} paid
              </span>
            </div>
          </div>
          <button
            onClick={announce}
            disabled={announcing || paidCount === 0}
            className="text-sm font-medium bg-gold/15 text-gold border border-gold/40 px-4 py-2 rounded-lg hover:bg-gold/25 transition-colors disabled:opacity-50"
          >
            {announcing ? 'Posting…' : announcedAt ? 'Re-announce' : 'Announce now'}
          </button>
        </div>
      )}
    </div>
  );
}

function StatusPill({ status, paidAt }: { status: string; paidAt: string | null }) {
  const paid = status === 'paid';
  return (
    <span
      className={`px-2 py-0.5 rounded-full border text-xs font-medium shrink-0 ${
        paid
          ? 'bg-accent-green/15 text-accent-green-light border-accent-green/25'
          : 'bg-text-muted/15 text-text-muted border-text-muted/25'
      }`}
      title={paid && paidAt ? `Paid ${new Date(paidAt).toLocaleString()}` : undefined}
    >
      {paid ? 'Paid' : 'Pending'}
    </span>
  );
}

// Inline editable amount. Locked once paid (unpay to edit). Saves via PATCH on the Save affordance.
function AmountCell({
  payout,
  eventId,
  canManage,
  onChanged,
}: {
  payout: Payout;
  eventId: number;
  canManage: boolean;
  onChanged: () => void;
}) {
  const [value, setValue] = useState(String(payout.amount));
  const [saving, setSaving] = useState(false);
  const [bad, setBad] = useState(false);
  const dirty = value.replace(/[, ]/g, '') !== String(payout.amount);
  const locked = payout.status === 'paid' || !canManage;
  useUnsavedChanges(!locked && dirty);

  async function save() {
    const amount = parseGpInput(value);
    setBad(amount == null);
    if (amount == null) return;
    // What was typed ("20m") becomes the number it was read as, so the cell is no longer unsaved.
    setValue(String(amount));
    setSaving(true);
    try {
      await clanFetch(`/api/admin/events/${eventId}/payouts/${payout.id}`, {
        method: 'PATCH',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({ amount }),
      });
      onChanged();
    } finally {
      setSaving(false);
    }
  }

  if (locked) {
    return <div className="text-sm font-semibold text-gold shrink-0 w-32 text-right">{payout.amount.toLocaleString()} gp</div>;
  }

  return (
    <div className="flex items-center gap-1 shrink-0">
      <Input
        value={value}
        onChange={(e) => setValue(e.target.value)}
        inputMode="text"
        aria-invalid={bad}
        title={bad ? notGp(value) : undefined}
        className={`w-28 rounded-lg px-2 py-1 text-right ${bad ? 'border-red-500/60' : ''}`}
      />
      <span className="text-xs text-text-muted">gp</span>
      {dirty && (
        <button
          onClick={save}
          disabled={saving}
          className="text-xs font-medium px-2 py-1 rounded border border-gold/40 text-gold hover:bg-gold/10 transition-colors disabled:opacity-50"
        >
          {saving ? '…' : 'Save'}
        </button>
      )}
      <UnsavedIndicator dirty={dirty} />
    </div>
  );
}
