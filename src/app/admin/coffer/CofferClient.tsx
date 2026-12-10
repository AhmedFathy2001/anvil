'use client';

import { useState } from 'react';
import { useRouter } from 'next/navigation';

import Input from '@/components/Input';
import { clanFetch } from '@/lib/clanFetch';
import { formatGp, parseGpInput } from '@/lib/adminEventsFormat';
import { splitEvenly } from '@/lib/splitGp';
import GuideLink from '@/components/GuideLink';
import { useDialog } from '@/components/Confirm';
import LocalTime from '@/components/LocalTime';
import { parseStamp } from '@/lib/dbTime';
import type { CofferBalance, CofferMoneyOut } from '@/lib/cofferMath';
import type { CofferLedgerRow } from '@/lib/coffer';
import Checkbox from '@/components/Checkbox';
import { currencyWords, type PrizeCurrency } from '@/lib/competitionGame';
import CofferPotTabs from '@/app/coffer/CofferPotTabs';

/**
 * The coffer, from the treasurer's chair.
 *
 * Ordered by what needs a person: donations waiting to be believed, then prizes waiting to be sent,
 * then the history that explains both. The headline numbers are three because they answer three
 * different questions, and collapsing them into one "balance" is how a clan promises gp it has
 * already spent.
 */
export interface DonorSeat {
  id: number;
  rsn: string;
  kind: string;
}

export default function CofferClient({
  pot,
  hcwCoffer,
  balance,
  entries,
  waiting,
  moneyOut,
  roster,
  physicalState,
}: {
  /** Which pot this page is showing: the main game coffer, or the Hardcore Worlds one. */
  pot: PrizeCurrency;
  /** Whether the clan keeps a Hardcore Worlds coffer at all (the tabs and the switch below). */
  hcwCoffer: boolean;
  balance: CofferBalance;
  /** The newest movements, for the ledger list. */
  entries: CofferLedgerRow[];
  /** Every row still waiting on a person, however old: the two queues are built from this. */
  waiting: CofferLedgerRow[];
  /** Still owed and paid out over the whole ledger. */
  moneyOut: CofferMoneyOut;
  /** Who a donation can be credited to — every current seat, guests included. */
  roster: DonorSeat[];
  /** Last amount a member's plugin read from the physical in-game Clan Coffer. */
  physicalState: { balance: number; observedAt: string } | null;
}) {
  const router = useRouter();
  const { confirm } = useDialog();
  const [busy, setBusy] = useState<number | null>(null);
  const [msg, setMsg] = useState('');
  const [adjustAmount, setAdjustAmount] = useState('');
  const [adjustNote, setAdjustNote] = useState('');
  const [adjusting, setAdjusting] = useState(false);

  // Recording a donation on somebody's behalf. `shares` is keyed by seat id so a name can be added
  // or dropped without disturbing what the others were typed as.
  const [donorSearch, setDonorSearch] = useState('');
  const [shares, setShares] = useState<Record<number, string>>({});
  const [donationTotal, setDonationTotal] = useState('');
  const [donationNote, setDonationNote] = useState('');
  const [recording, setRecording] = useState(false);
  const [savingHcw, setSavingHcw] = useState(false);

  const hcw = pot === 'hcw';
  const unit = currencyWords(pot);

  async function setHcwCoffer(on: boolean) {
    setSavingHcw(true);
    setMsg('');
    try {
      const res = await clanFetch('/api/admin/coffer', {
        method: 'PUT',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({ hcwCoffer: on }),
      });
      const data = await res.json().catch(() => ({}));
      if (!res.ok) {
        setMsg(data.error || 'That did not go through.');
        return;
      }
      // Switched off while looking at it: back to the main pot, which is the only one left.
      if (!on && hcw) router.replace(window.location.pathname, { scroll: false });
      else router.refresh();
    } finally {
      setSavingHcw(false);
    }
  }

  const chosen = roster.filter((r) => r.id in shares);
  const matches = donorSearch.trim()
    ? roster
        .filter((r) => !(r.id in shares) && r.rsn.toLowerCase().includes(donorSearch.trim().toLowerCase()))
        .slice(0, 8)
    : [];
  const donationSum = chosen.reduce((sum, r) => sum + (parseGpInput(shares[r.id] ?? '') ?? 0), 0);

  function addDonor(seat: DonorSeat) {
    setShares((prev) => ({ ...prev, [seat.id]: '' }));
    setDonorSearch('');
  }

  function dropDonor(id: number) {
    setShares((prev) => {
      const next = { ...prev };
      delete next[id];
      return next;
    });
  }

  /** Divide the typed total between everyone chosen, to the gp. */
  function splitTotal() {
    const total = parseGpInput(donationTotal);
    if (!total || chosen.length === 0) {
      setMsg('Pick who it came from, then enter the total.');
      return;
    }
    const amounts = splitEvenly(total, chosen.length);
    setShares(Object.fromEntries(chosen.map((r, i) => [r.id, String(amounts[i])])));
    setMsg('');
  }

  async function recordDonation() {
    const donors = chosen
      .map((r) => ({ clanMemberId: r.id, rsn: r.rsn, amount: parseGpInput(shares[r.id] ?? '') ?? 0 }))
      .filter((d) => d.amount > 0);
    if (donors.length === 0) {
      setMsg('Give at least one donor an amount.');
      return;
    }
    setRecording(true);
    setMsg('');
    try {
      const res = await clanFetch('/api/admin/coffer', {
        method: 'POST',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({ donors, note: donationNote || null, currency: pot }),
      });
      const data = await res.json().catch(() => ({}));
      if (res.ok) {
        setShares({});
        setDonationTotal('');
        setDonationNote('');
        router.refresh();
      } else {
        setMsg(data.error || 'That did not go through.');
      }
    } finally {
      setRecording(false);
    }
  }

  // Member-filed donations, and in-game coffer readings only one client has seen so far (a second
  // member's client confirms those on its own; until then they are the treasurer's to confirm).
  const pendingDonations = waiting.filter(
    (e) => (e.kind === 'donation' || e.kind === 'adjustment' || e.kind === 'withdrawal') && e.status === 'pending',
  );
  // Pools belong in this queue too: gp set aside for a board is money a treasurer still has to send,
  // and leaving it out would mean the one movement nobody is ever prompted to complete. A planned
  // pool is here as well — it is unpaid money owed to a board, whether or not it is held.
  const owedPrizes = waiting.filter(
    (e) => (e.kind === 'award' || e.kind === 'pool') && (e.status === 'reserved' || e.status === 'planned'),
  );

  /**
   * Where the gp went, and what is still promised.
   *
   * The full ledger below answers "what happened" and is mostly donations; this answers the question
   * a treasurer is actually asked in Discord — what has this clan promised, and what has it paid.
   * Prizes and pools are the site's own movements; a negative adjustment is the same thing done by
   * hand, so both belong here or the log quietly under-reports what was spent. A physical coffer to
   * bank transfer does not: the clan still owns that gp.
   */
  // Summed on the server over the whole ledger (lib/coffer getCofferMoneyOut): the rows on this page
  // are only the newest ones, and adding those up under-reported both numbers.
  const { stillOwed, paidOut } = moneyOut;

  async function act(entryId: number, action: 'approve' | 'reject' | 'pay' | 'cancel') {
    setBusy(entryId);
    setMsg('');
    try {
      const res = await clanFetch(`/api/admin/coffer/${entryId}`, {
        method: 'POST',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({ action }),
      });
      const data = await res.json().catch(() => ({}));
      if (res.ok) router.refresh();
      else setMsg(data.error || 'That did not go through.');
    } finally {
      setBusy(null);
    }
  }

  async function adjust(direction: 1 | -1, force = false) {
    const parsed = parseGpInput(adjustAmount);
    if (!parsed) {
      setMsg('Enter an amount, like 50m.');
      return;
    }
    setAdjusting(true);
    setMsg('');
    try {
      const res = await clanFetch('/api/admin/coffer', {
        method: 'POST',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({ amount: parsed * direction, note: adjustNote || null, force, currency: pot }),
      });
      const data = await res.json().catch(() => ({}));
      if (res.ok) {
        setAdjustAmount('');
        setAdjustNote('');
        router.refresh();
        return;
      }
      // TAKING IT BELOW ZERO IS A DECISION, NOT A MISTAKE — usually. The server refuses by default
      // because the common case is a typo or gp that is already promised elsewhere; but the ledger's
      // job is to match reality, and gp really can leave in game before anyone writes it down. So
      // the refusal is offered back as a choice, with the balance it would create named in it.
      if (data.needsConfirm) {
        const ok = await confirm({
          title: hcw ? 'Take the Hardcore Worlds coffer below zero?' : 'Take the coffer below zero?',
          body: `${data.error} Recording it anyway leaves the coffer at ${formatGp(data.wouldLeave)} ${unit} — a debt the clan owes, shown to everyone who opens this page.`,
          confirmLabel: 'Record it anyway',
          tone: 'danger',
        });
        if (ok) await adjust(direction, true);
        return;
      }
      setMsg(data.error || 'That did not go through.');
    } finally {
      setAdjusting(false);
    }
  }

  return (
    <div>
      <div className="flex flex-wrap items-end justify-between gap-3 mb-5">
        <div>
          <h2 className="text-lg font-semibold mb-1 flex items-center gap-2">
            <span className="w-1 h-5 bg-gold rounded-full" />
            Coffer
            <GuideLink href="/guide/coffer">How the coffer works</GuideLink>
          </h2>
          <p className="text-sm text-text-muted">
            The pot event and mission prizes are paid from. Members report what they hand in; nothing counts
            until you say it happened.
          </p>
        </div>
        {hcwCoffer && <CofferPotTabs pot={pot} />}
      </div>

      <div className="grid sm:grid-cols-3 gap-3 mb-6">
        <Figure
          label="Available"
          value={formatGp(balance.available)}
          accent
          hint={hcw ? 'HCW gp a new prize can be funded against' : 'What a new prize can be funded against'}
        />
        <Figure label="Promised" value={formatGp(balance.reserved)} hint="Won, not yet sent" />
        <Figure label="Confirmed total" value={formatGp(balance.confirmed)} hint="Everything approved, before promises" />
      </div>

      {/* A reading, not a balance. It sat in its own card beside the three figures and read as a
          fourth — "which one is the real pot?" — when it is only there to cross-check them against. */}
      {hcw ? (
        <p className="text-[11px] text-text-muted -mt-3 mb-6">
          Hardcore Worlds has no in-game clan coffer: this pot is only what your staff log here. Coins are
          usually traded to a staff member&apos;s HCW character.
        </p>
      ) : (
        <p className="text-[11px] text-text-muted -mt-3 mb-6">
          <span className="text-foreground/80">In-game Clan Coffer:</span>{' '}
          {physicalState ? (
            <>
              {formatGp(physicalState.balance)} when a member&apos;s plugin last saw it (
              <LocalTime date={physicalState.observedAt} />)
            </>
          ) : (
            'not seen yet — open it in game with Anvil enabled'
          )}
          . It&apos;s for checking the numbers above against, not a second balance: deposits there fund this pot,
          and moving coins to a bank isn&apos;t counted as spending.
        </p>
      )}

      {msg && <p className="text-sm text-amber-300 mb-4">{msg}</p>}

      <Section id="coffer-to-confirm" title="To confirm" count={pendingDonations.length}>
        {pendingDonations.length === 0 ? (
          <Empty>
            {hcw
              ? 'Nothing waiting. Members file Hardcore Worlds donations from the clan’s Coffer page.'
              : <>Nothing waiting. Members file donations from the clan&apos;s Coffer page; in-game coffer readings land here when only one client saw them.</>}
          </Empty>
        ) : (
          pendingDonations.map((e) => (
            <Row key={e.id}>
              <div className="min-w-0">
                {/* Phones: wraps, so the amount is never the part that gets cut off. */}
                <p className="text-sm font-medium sm:truncate">
                  {e.kind === 'adjustment' ? (
                    <>
                      In-game coffer {e.amount >= 0 ? 'up' : 'down'}{' '}
                      <span className="text-gold">{formatGp(Math.abs(e.amount))}</span>, seen by one client
                    </>
                  ) : e.kind === 'withdrawal' ? (
                    <>
                      {e.memberName ?? e.rsn ?? 'Someone'} took{' '}
                      <span className="text-gold">{formatGp(Math.abs(e.amount))}</span> out, seen by one client
                    </>
                  ) : (
                    <>
                      {e.memberName ?? e.rsn ?? 'Someone'} says they donated{' '}
                      <span className="text-gold">{formatGp(Math.abs(e.amount))}</span>
                      {hcw && ' HCW gp'}
                    </>
                  )}
                </p>
                <p className="text-[11px] text-text-muted truncate">
                  <Stamp value={e.createdAt} />
                  {e.note ? ` · ${e.note}` : ''}
                </p>
              </div>
              <div className="flex items-center gap-2 flex-shrink-0">
                {e.proofBlobUrl && (
                  <a
                    href={e.proofBlobUrl}
                    target="_blank"
                    rel="noreferrer"
                    className="text-xs text-text-muted hover:text-foreground underline"
                  >
                    Proof
                  </a>
                )}
                <button
                  type="button"
                  disabled={busy === e.id}
                  onClick={() => act(e.id, 'approve')}
                  className="text-xs font-semibold px-2.5 py-1 rounded-lg bg-gold/20 border border-gold text-gold hover:bg-gold/30 disabled:opacity-50 transition-colors"
                >
                  Confirm
                </button>
                <button
                  type="button"
                  disabled={busy === e.id}
                  onClick={() => act(e.id, 'reject')}
                  className="text-xs px-2.5 py-1 rounded-lg border border-card-border text-text-muted hover:text-red-400 disabled:opacity-50 transition-colors"
                >
                  Reject
                </button>
              </div>
            </Row>
          ))
        )}
      </Section>

      <Section id="coffer-prizes" title="Prizes to send" count={owedPrizes.length}>
        {owedPrizes.length === 0 ? (
          <Empty>Nothing is waiting to be sent.</Empty>
        ) : (
          owedPrizes.map((e) => (
            <Row key={e.id}>
              <div className="min-w-0">
                <p className="text-sm font-medium truncate">
                  <span className="text-gold">{formatGp(Math.abs(e.amount))}{hcw && ' HCW gp'}</span>{' '}
                  {e.kind === 'pool' ? 'for a board' : `to ${e.memberName ?? e.rsn ?? 'a winner'}`}
                </p>
                <p className="text-[11px] text-text-muted truncate">
                  {e.note ?? (e.kind === 'pool' ? 'Prize pool' : 'Mission prize')}
                  {e.place ? ` · place ${e.place}` : ''}
                </p>
              </div>
              <div className="flex items-center gap-2 flex-shrink-0">
                <button
                  type="button"
                  disabled={busy === e.id}
                  onClick={() => act(e.id, 'pay')}
                  className="text-xs font-semibold px-2.5 py-1 rounded-lg bg-gold/20 border border-gold text-gold hover:bg-gold/30 disabled:opacity-50 transition-colors"
                >
                  Sent it
                </button>
                <button
                  type="button"
                  disabled={busy === e.id}
                  onClick={() => act(e.id, 'cancel')}
                  className="text-xs px-2.5 py-1 rounded-lg border border-card-border text-text-muted hover:text-red-400 disabled:opacity-50 transition-colors"
                >
                  Cancel
                </button>
              </div>
            </Row>
          ))
        )}
      </Section>

      <Section id="coffer-record-donation" title="Record a donation" aside={hcw ? 'in Hardcore Worlds gp' : undefined}>
        <div className="p-3 space-y-3">
          <p className="text-[11px] text-text-muted">
            For gp handed over in game rather than reported through the site. Credited to whoever gave
            it, so the top-donor list can thank them — split it between several people if they chipped
            in together. It lands approved: you entering it is the approval.
          </p>

          <div className="flex flex-wrap gap-1.5">
            {chosen.map((seat) => (
              <span
                key={seat.id}
                className="inline-flex items-center gap-1.5 text-xs px-2 py-1 rounded-lg bg-gold/10 border border-gold/30"
              >
                <span className="text-gold">{seat.rsn}</span>
                <Input
                  type="text"
                  inputMode="numeric"
                  value={shares[seat.id] ?? ''}
                  onChange={(e) => setShares((prev) => ({ ...prev, [seat.id]: e.target.value }))}
                  placeholder="amount"
                  className="w-20 !py-0.5 !px-1.5 text-[11px]"
                  aria-label={`Amount from ${seat.rsn}`}
                />
                <button
                  type="button"
                  onClick={() => dropDonor(seat.id)}
                  className="text-text-muted hover:text-red-400 transition-colors"
                  aria-label={`Remove ${seat.rsn}`}
                >
                  ×
                </button>
              </span>
            ))}
          </div>

          <div className="relative">
            <Input
              type="text"
              value={donorSearch}
              onChange={(e) => setDonorSearch(e.target.value)}
              placeholder="Who gave it? Search the roster…"
              className="w-64"
              aria-label="Search the roster for a donor"
            />
            {matches.length > 0 && (
              <div className="absolute z-10 mt-1 w-64 rounded-lg border border-card-border bg-card-bg shadow-lg overflow-hidden">
                {matches.map((seat) => (
                  <button
                    key={seat.id}
                    type="button"
                    onClick={() => addDonor(seat)}
                    className="w-full text-left px-3 py-1.5 text-xs hover:bg-gold/10 transition-colors flex items-center justify-between gap-2"
                  >
                    <span className="truncate">{seat.rsn}</span>
                    {seat.kind === 'guest' && <span className="text-[10px] text-text-muted">guest</span>}
                  </button>
                ))}
              </div>
            )}
          </div>

          {chosen.length > 1 && (
            <div className="flex flex-wrap items-center gap-2 text-[11px] text-text-muted">
              <span>Chipped in together?</span>
              <Input
                type="text"
                inputMode="numeric"
                value={donationTotal}
                onChange={(e) => setDonationTotal(e.target.value)}
                placeholder="total, e.g. 100m"
                className="w-32"
                aria-label="Total donation to split"
              />
              <button
                type="button"
                onClick={splitTotal}
                className="text-[11px] font-semibold px-2 py-1 rounded-md bg-card-border/40 hover:text-foreground transition-colors"
              >
                Split {chosen.length} ways
              </button>
            </div>
          )}

          <div className="flex flex-wrap items-center gap-2">
            <Input
              type="text"
              value={donationNote}
              onChange={(e) => setDonationNote(e.target.value)}
              placeholder="What was it for?"
              className="w-64"
              aria-label="Donation note"
            />
            <button
              type="button"
              disabled={recording || donationSum <= 0}
              onClick={recordDonation}
              className="text-xs font-semibold px-2.5 py-1 rounded-lg bg-gold/20 border border-gold text-gold hover:bg-gold/30 disabled:opacity-50 transition-colors"
            >
              {recording ? 'Recording…' : 'Record donation'}
            </button>
            {donationSum > 0 && (
              <span className="text-[11px] text-text-muted">
                {formatGp(donationSum)} {unit} from {chosen.filter((r) => (parseGpInput(shares[r.id] ?? '') ?? 0) > 0).length}{' '}
                {chosen.length === 1 ? 'person' : 'people'}
              </span>
            )}
          </div>
        </div>
      </Section>

      <Section id="coffer-correct" title="Correct the pot" aside={hcw ? 'in Hardcore Worlds gp' : undefined}>
        <div className="p-3 space-y-2">
          <p className="text-[11px] text-text-muted">
            For gp that moved outside Anvil — seeding the pot, spending it on something else, fixing a
            confirmed mistake. Recorded as its own line with your name on it.
          </p>
          <div className="flex flex-wrap items-center gap-2">
            <Input
              type="text"
              value={adjustAmount}
              onChange={(e) => setAdjustAmount(e.target.value)}
              placeholder="50m"
              className="w-28"
              aria-label="Adjustment amount"
            />
            <Input
              type="text"
              value={adjustNote}
              onChange={(e) => setAdjustNote(e.target.value)}
              placeholder="What happened?"
              className="w-64"
              aria-label="Adjustment note"
            />
            <button
              type="button"
              disabled={adjusting}
              onClick={() => adjust(1)}
              className="text-xs font-semibold px-2.5 py-1 rounded-lg bg-gold/20 border border-gold text-gold hover:bg-gold/30 disabled:opacity-50 transition-colors"
            >
              Add
            </button>
            <button
              type="button"
              disabled={adjusting}
              onClick={() => adjust(-1)}
              className="text-xs px-2.5 py-1 rounded-lg border border-card-border text-text-muted hover:text-foreground disabled:opacity-50 transition-colors"
            >
              Take out
            </button>
          </div>
        </div>
      </Section>

      {/* What has gone out, as one line over the ledger. It used to be its own list, so a single 30m
          prize showed three times on one page — under Prizes to send, here, and in the ledger. The
          rows are all in the ledger; the totals are the part only this added. */}
      <Section id="coffer-ledger" title="Everything that has moved" count={entries.length}>
        {moneyOut.count > 0 && (
          <div className="px-3 py-2 flex flex-wrap items-center gap-x-5 gap-y-1 text-[11px] text-text-muted border-b border-card-border/60">
            <span>
              <span className="text-gold font-semibold">{formatGp(stillOwed)}</span> still owed
            </span>
            <span>
              <span className="text-accent-green-light font-semibold">{formatGp(paidOut)}</span> paid out
            </span>
            <span className="text-text-muted/70">Prizes, board pools and gp taken out by hand.</span>
          </div>
        )}
        {entries.length === 0 ? (
          <Empty>The ledger is empty.</Empty>
        ) : (
          <div className="divide-y divide-card-border/60">
            {entries.map((e) => (
              <div key={e.id} className="flex items-center justify-between gap-3 px-3 py-2">
                <div className="min-w-0">
                  <p className="text-xs truncate">
                    <span className={e.amount >= 0 ? 'text-accent-green-light' : 'text-foreground'}>
                      {e.amount >= 0 ? '+' : '−'}
                      {formatGp(Math.abs(e.amount))}
                    </span>
                    <span className="text-text-muted"> · {kindLabel(e)}</span>
                    {(e.memberName ?? e.rsn) && <span className="text-text-muted"> · {e.memberName ?? e.rsn}</span>}
                  </p>
                  <p className="text-[10px] text-text-muted truncate">
                    <Stamp value={e.createdAt} />
                    {e.note ? ` · ${e.note}` : ''}
                  </p>
                </div>
                <span className={`text-[10px] flex-shrink-0 ${statusTone(e.status)}`}>{statusLabel(e.status)}</span>
              </div>
            ))}
          </div>
        )}
      </Section>

      {/* Here rather than under Clan settings: the people who keep the coffer are the ones who know
          whether the clan hands HCW gp around, and Clan settings is closed to a treasurer. */}
      <div id="coffer-hcw" className="scroll-mt-24 border border-dashed border-card-border rounded-xl p-4">
        <Checkbox
          checked={hcwCoffer}
          disabled={savingHcw}
          onChange={setHcwCoffer}
          label={
            <>
              Keep a Hardcore Worlds coffer
              {savingHcw && <span className="ml-2 text-xs font-normal text-text-muted">Saving…</span>}
            </>
          }
          description="A second pot, in HCW gp, that your staff keep by hand. Off, every prize is paid from the main game coffer."
        />
      </div>
    </div>
  );
}

/** A ledger time in the reader's own clock. The column holds two formats — see lib/dbTime. */
function Stamp({ value }: { value: string }) {
  const ms = parseStamp(value);
  return ms === null ? <>{value}</> : <LocalTime date={new Date(ms)} />;
}

function kindLabel(e: CofferLedgerRow): string {
  if (e.kind === 'donation') return 'donation';
  if (e.kind === 'withdrawal') return 'coffer → bank transfer';
  if (e.kind === 'award') return e.itemId ? 'bounty' : e.place ? `prize (place ${e.place})` : 'prize';
  // A challenge tile's ladder held whole (lib/challengePrizes) is marked place 0.
  if (e.kind === 'pool') return e.place === 0 ? 'challenge prizes' : 'prize pool';
  if (e.kind === 'refund') return 'refund';
  return 'adjustment';
}

function statusLabel(status: string): string {
  if (status === 'unfunded') return 'not funded';
  if (status === 'reserved') return 'to send';
  // A pool the host chose not to hold: promised to a board, but the coffer can still spend it.
  if (status === 'planned') return 'promised, not held';
  return status;
}

function statusTone(status: string): string {
  if (status === 'pending' || status === 'reserved') return 'text-gold';
  // Deliberately not gold: a promise the coffer is still free to spend is a weaker claim than a
  // hold, and colouring them alike is how the two get read as the same thing.
  if (status === 'planned') return 'text-blue-300/80';
  if (status === 'rejected' || status === 'cancelled') return 'text-text-muted/60 line-through';
  if (status === 'unfunded') return 'text-amber-300';
  return 'text-text-muted';
}

function Figure({ label, value, hint, accent }: { label: string; value: string; hint: string; accent?: boolean }) {
  return (
    <div className="border border-card-border rounded-xl bg-card-bg p-4">
      <p className="text-xs text-text-muted">{label}</p>
      <p className={`text-2xl font-bold ${accent ? 'text-gold' : 'text-foreground'}`}>{value}</p>
      <p className="text-[10px] text-text-muted mt-0.5">{hint}</p>
    </div>
  );
}

function Section({
  id,
  title,
  aside,
  count,
  children,
}: {
  id?: string;
  title: string;
  /** A muted word after the title, like which pot the form writes to. */
  aside?: string;
  count?: number;
  children: React.ReactNode;
}) {
  return (
    <div id={id} className="mb-6 scroll-mt-24">
      <h2 className="text-lg font-bold mb-2 flex items-center gap-2">
        <span className="w-1 h-5 bg-gold rounded-full" />
        {title}
        {aside && <span className="text-xs font-medium text-text-muted">{aside}</span>}
        {count != null && count > 0 && <span className="text-sm font-normal text-text-muted">({count})</span>}
      </h2>
      <div className="border border-card-border rounded-xl bg-card-bg overflow-hidden">{children}</div>
    </div>
  );
}

function Row({ children }: { children: React.ReactNode }) {
  return (
    <div className="flex items-center justify-between gap-3 px-3 py-2.5 border-b border-card-border/60 last:border-b-0">
      {children}
    </div>
  );
}

function Empty({ children }: { children: React.ReactNode }) {
  return <p className="px-3 py-4 text-sm text-text-muted">{children}</p>;
}
