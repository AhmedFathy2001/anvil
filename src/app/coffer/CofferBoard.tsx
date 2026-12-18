'use client';

import { useEffect, useMemo, useState, type ReactNode } from 'react';
import { useRouter } from 'next/navigation';

import ClanLink from '@/components/ClanLink';
import GuideLink from '@/components/GuideLink';
import LocalTime from '@/components/LocalTime';
import SideDrawer from '@/app/admin/events/[eventId]/tiles/SideDrawer';
import { clanFetch } from '@/lib/clanFetch';
import { formatGp } from '@/lib/adminEventsFormat';
import { countsTowardBalance, type CofferMoneyOut } from '@/lib/cofferMath';
import { monthLabel, type CofferInsights } from '@/lib/cofferInsights';
import { currencyWords, type PrizeCurrency } from '@/lib/competitionGame';
import type { FeeBoard, FeeCompetition } from '@/lib/feeBoards';
import { feeBoardSummary, useFeeBoardActions } from '@/app/admin/fees/useFeeBoardActions';
import CofferPotTabs from './CofferPotTabs';
import CofferDonateCard from './CofferDonateCard';
import RecordDonationForm, { type DonorSeat } from './RecordDonationForm';
import CorrectPotForm from './CorrectPotForm';
import CofferSettings from './CofferSettings';

/** One ledger line as the page draws it. `who` is already "a member" for readers outside the clan. */
export interface LedgerItem {
  id: number;
  kind: string;
  status: string;
  amount: number;
  /** Milliseconds, or null when the stored time could not be read. */
  at: number | null;
  who: string | null;
  /** Staff only: the note typed with it. */
  note: string | null;
  place: number | null;
  itemId: number | null;
  proofBlobUrl: string | null;
}

export interface StaffPart {
  viewerRole: string;
  /** Every row still waiting on a person, however old: donations to confirm and prizes to send. */
  waiting: LedgerItem[];
  roster: DonorSeat[];
  moneyOut: CofferMoneyOut;
  /** Last amount a member's plugin read from the in-game Clan Coffer (main pot only). */
  physical: { balance: number; observedAt: string } | null;
  /** Boards and competitions still holding entry fees; null when entry fees are off. */
  fees: { boards: FeeBoard[]; competitions: FeeCompetition[]; required: number } | null;
}

type Drawer = 'record' | 'correct' | 'settings' | 'donate';
type Filter = 'all' | 'in' | 'out' | 'wait';

// Old links into the long page's sections (settings search, guides) open the matching panel.
const HASH_DRAWER: Record<string, Drawer> = {
  '#coffer-record-donation': 'record',
  '#coffer-correct': 'correct',
  '#coffer-hcw': 'settings',
};

const GOLD_BTN =
  'inline-flex min-h-9 items-center rounded-lg border border-gold bg-gold px-3.5 text-sm font-bold text-background transition-colors hover:bg-gold/90 disabled:opacity-50';
const GHOST_BTN =
  'inline-flex min-h-9 items-center rounded-lg border border-card-border bg-card-bg px-3.5 text-sm text-text-muted transition-colors hover:border-gold/40 hover:text-foreground disabled:opacity-50';
const SMALL_GOLD =
  'rounded-lg border border-gold bg-gold px-3 py-1.5 text-xs font-bold text-background transition-colors hover:bg-gold/90 disabled:opacity-50';
const SMALL_GHOST =
  'rounded-lg border border-card-border px-3 py-1.5 text-xs text-text-muted transition-colors hover:border-gold/40 hover:text-foreground disabled:opacity-50';

/**
 * The clan coffer on one screen: the pot and where it is heading, one "Needs you" list for everything
 * waiting on staff, then one ledger beside who fills the pot and where it goes. Recording, correcting,
 * settings and a member's "I donated" open in a side panel instead of taking up the page.
 */
export default function CofferBoard({
  pot,
  hcwCoffer,
  available,
  confirmed,
  insights,
  ledger,
  donorsAll,
  donorsMonth,
  staff,
  me,
  thisMonth,
}: {
  pot: PrizeCurrency;
  hcwCoffer: boolean;
  /** Free to promise: what a new prize may be funded against. */
  available: number;
  /** Donated all time (confirmed by staff). */
  confirmed: number;
  insights: CofferInsights;
  ledger: LedgerItem[];
  donorsAll: { name: string | null; total: number }[];
  donorsMonth: { name: string | null; total: number }[];
  /** Treasurers and admins only; null for everyone else. */
  staff: StaffPart | null;
  me: { signedIn: boolean; seats: { id: number; rsn: string }[]; total: number; monthRank: number | null };
  /** The current month's ledger heading, from the server's clock. */
  thisMonth: string;
}) {
  const hcw = pot === 'hcw';
  const unit = currencyWords(pot);
  const [drawer, setDrawer] = useState<Drawer | null>(null);
  const [filter, setFilter] = useState<Filter>('all');
  const [range, setRange] = useState<'month' | 'all'>('month');
  const [shown, setShown] = useState(60);

  useEffect(() => {
    if (!staff) return;
    const sync = () => {
      const d = HASH_DRAWER[window.location.hash];
      if (d) setDrawer(d);
    };
    // After the first paint: the server drew every panel closed.
    const frame = requestAnimationFrame(sync);
    window.addEventListener('hashchange', sync);
    return () => {
      cancelAnimationFrame(frame);
      window.removeEventListener('hashchange', sync);
    };
  }, [staff]);

  const close = () => setDrawer(null);
  const held = available + insights.wonNotSent;

  return (
    <div className="space-y-4">
      <header className="flex flex-wrap items-end justify-between gap-3">
        <div className="min-w-0">
          <h1 className="flex items-center gap-2 text-2xl font-bold">
            <span className="h-6 w-1 rounded-full bg-gold" />
            Clan coffer
            <GuideLink href="/guide/coffer">How the coffer works</GuideLink>
          </h1>
          <p className="mt-1 text-sm text-text-muted">
            {hcw
              ? 'The clan’s Hardcore Worlds pot, in HCW gp. There is no in-game clan coffer there, so staff keep it by hand.'
              : 'What mission and event prizes are paid from. In-game coffer moves are tracked by the plugin.'}
          </p>
        </div>
        <div className="flex flex-wrap items-center gap-2">
          {hcwCoffer && <CofferPotTabs pot={pot} />}
          {staff ? (
            <>
              <button type="button" className={GOLD_BTN} onClick={() => setDrawer('record')}>
                Record a donation
              </button>
              <button type="button" className={GHOST_BTN} onClick={() => setDrawer('correct')}>
                Correct the pot
              </button>
              <button type="button" className={GHOST_BTN} onClick={() => setDrawer('settings')}>
                Settings
              </button>
            </>
          ) : (
            <button type="button" className={GOLD_BTN} onClick={() => setDrawer('donate')}>
              I donated
            </button>
          )}
        </div>
      </header>

      {/* THE POT */}
      <section className="grid gap-3 sm:grid-cols-2 xl:grid-cols-[1.35fr_1fr_1fr_1fr]">
        <div className="flex flex-col gap-2.5 rounded-xl border border-card-border bg-card-bg p-4 sm:col-span-2 xl:col-span-1">
          <div className="flex flex-wrap items-baseline gap-x-3 gap-y-1">
            <span className="text-xs text-text-muted">Free to promise</span>
            {staff && !hcw && (
              <span
                className="ml-auto text-[11px] text-text-muted"
                title={staff.physical ? "For checking against, not a second balance: deposits there fund this pot, and moving coins to a bank isn't counted as spending." : "Open the Clan Coffer in game with Anvil on and its amount shows here."}
              >
                {staff.physical ? (
                  <>
                    In game, last seen <LocalTime date={staff.physical.observedAt} format="short" />: {formatGp(staff.physical.balance)}
                  </>
                ) : (
                  'In game: not seen yet'
                )}
              </span>
            )}
          </div>
          <p className="text-4xl font-extrabold leading-none text-gold">
            {formatGp(available)}
            {hcw && <span className="ml-1.5 text-base font-semibold text-text-muted">HCW gp</span>}
          </p>
          <div className="flex h-2 overflow-hidden rounded-full bg-card-border/60" aria-hidden>
            {held > 0 && (
              <>
                <span className="bg-gold" style={{ width: `${(available / held) * 100}%` }} />
                <span className="bg-gold/40" style={{ width: `${(insights.wonNotSent / held) * 100}%` }} />
              </>
            )}
          </div>
          <div className="flex flex-wrap gap-x-4 gap-y-1 text-xs text-text-muted">
            <Swatch className="bg-gold">{formatGp(available)} free</Swatch>
            <Swatch className="bg-gold/40">{formatGp(insights.wonNotSent)} won, not sent yet</Swatch>
            <span className="ml-auto">{formatGp(held)} held</span>
          </div>
        </div>

        <Insight
          label="This month"
          value={`${insights.month.net > 0 ? '+' : insights.month.net < 0 ? '−' : ''}${formatGp(Math.abs(insights.month.net))}`}
          tone={insights.month.net > 0 ? 'text-accent-green-light' : insights.month.net < 0 ? 'text-red-300' : ''}
          sub={
            insights.month.in === 0 && insights.month.out === 0
              ? 'Nothing has moved yet this month.'
              : `${formatGp(insights.month.in)} in${insights.month.donors ? ` from ${insights.month.donors} ${insights.month.donors === 1 ? 'person' : 'people'}` : ''}, ${formatGp(insights.month.out)} out in prizes`
          }
        />
        <Insight
          label="Pot over 12 weeks"
          value={trendWord(insights)}
          sub={
            insights.trendChange === 0
              ? 'No change in 12 weeks.'
              : `${insights.trendChange > 0 ? 'Up' : 'Down'} ${formatGp(Math.abs(insights.trendChange))} in 12 weeks`
          }
        >
          <Sparkline points={insights.trend} />
        </Insight>
        <Insight
          label="Runway"
          value={
            insights.runway
              ? insights.runway.events === 0
                ? 'Under 1 event'
                : `${insights.runway.events} ${insights.runway.events === 1 ? 'event' : 'events'}`
              : 'Not yet known'
          }
          sub={
            insights.runway
              ? `At your usual ${formatGp(insights.runway.perEvent)}${hcw ? ' HCW gp' : ''} in prizes per event.`
              : 'Shows once the coffer has paid prizes for an event.'
          }
        />
      </section>

      {staff && <NeedsYou staff={staff} hcw={hcw} />}

      {/* LEDGER + DONORS */}
      <section className="grid gap-3 lg:grid-cols-[1.55fr_1fr]">
        <Ledger
          items={ledger}
          filter={filter}
          setFilter={setFilter}
          shown={shown}
          showMore={() => setShown((n) => n + 60)}
          staff={!!staff}
          thisMonth={thisMonth}
        />

        <div className="flex flex-col gap-3 self-start">
          <Card title="Who fills it" right={<Chips value={range} onChange={setRange} options={[['month', 'This month'], ['all', 'All time']]} />}>
            <DonorBars donors={range === 'month' ? donorsMonth : donorsAll} empty={range === 'month' ? 'No confirmed donations this month yet.' : 'Nobody has donated yet.'} />
            {range === 'all' && confirmed > 0 && (
              <p className="mt-2 text-xs text-text-muted">
                {formatGp(confirmed)} {unit} donated all time, confirmed by staff.
              </p>
            )}
          </Card>

          <Card
            title="Where it goes"
            right={
              insights.goes.length > 0 && (
                <span className="text-xs text-text-muted">
                  last 3 months, {formatGp(insights.goes.reduce((n, g) => n + g.gp, 0))} out
                </span>
              )
            }
          >
            <WhereItGoes goes={insights.goes} />
            {staff && staff.moneyOut.count > 0 && (
              <p className="mt-2 text-xs text-text-muted">
                All time: <span className="font-semibold text-accent-green-light">{formatGp(staff.moneyOut.paidOut)}</span> paid out,{' '}
                <span className="font-semibold text-gold">{formatGp(staff.moneyOut.stillOwed)}</span> still owed.
              </p>
            )}
          </Card>

          {!staff && me.signedIn && me.seats.length > 0 && (
            <p className="rounded-xl border border-dashed border-card-border p-3 text-sm leading-relaxed text-text-muted">
              {me.total > 0
                ? `You’ve put in ${formatGp(me.total)} ${unit}${me.monthRank ? `, ${ordinal(me.monthRank)} this month` : ''}. `
                : ''}
              “I donated” tells staff about gp you handed over in game. It shows in the pot once they confirm it.
            </p>
          )}
        </div>
      </section>

      {staff && (
        <>
          <SideDrawer narrow open={drawer === 'record'} onClose={close} title="Record a donation" subtitle={hcw ? 'In Hardcore Worlds gp' : undefined}>
            <RecordDonationForm pot={pot} roster={staff.roster} onDone={close} />
          </SideDrawer>
          <SideDrawer narrow open={drawer === 'correct'} onClose={close} title="Correct the pot" subtitle={hcw ? 'In Hardcore Worlds gp' : undefined}>
            <CorrectPotForm pot={pot} onDone={close} />
          </SideDrawer>
          <SideDrawer narrow open={drawer === 'settings'} onClose={close} title="Coffer settings" subtitle="Things you set once.">
            <CofferSettings pot={pot} hcwCoffer={hcwCoffer} feeConfirmations={staff.fees?.required ?? null} />
          </SideDrawer>
        </>
      )}
      {!staff && (
        <SideDrawer narrow open={drawer === 'donate'} onClose={close} title="I donated">
          <CofferDonateCard key={pot} bare seats={me.seats} signedIn={me.signedIn} hcwCoffer={hcwCoffer} pot={pot} />
        </SideDrawer>
      )}
    </div>
  );
}

// ---- Needs you --------------------------------------------------------------------------------

function NeedsYou({ staff, hcw }: { staff: StaffPart; hcw: boolean }) {
  const router = useRouter();
  const [busy, setBusy] = useState<number | null>(null);
  const [msg, setMsg] = useState('');
  const fees = useFeeBoardActions(staff.viewerRole);

  // Member-filed donations, and in-game coffer readings only one client has seen so far (a second
  // member's client confirms those on its own; until then they are the treasurer's to confirm).
  const toConfirm = staff.waiting.filter(
    (e) => (e.kind === 'donation' || e.kind === 'adjustment' || e.kind === 'withdrawal') && e.status === 'pending',
  );
  // Pools too: gp set aside for a board is money a treasurer still has to send. A planned pool is
  // here as well: unpaid money owed to a board, whether or not it is held.
  const toSend = staff.waiting.filter((e) => (e.kind === 'award' || e.kind === 'pool') && (e.status === 'reserved' || e.status === 'planned'));
  const boards = staff.fees?.boards ?? [];
  const comps = staff.fees?.competitions ?? [];
  const count = toConfirm.length + toSend.length + boards.length + comps.length;
  const hcwWord = hcw ? ' HCW gp' : '';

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

  return (
    <section id="coffer-to-confirm" className="scroll-mt-24 rounded-xl border border-gold/35 bg-card-bg p-3">
      <div className="flex flex-wrap items-center gap-2 px-1 pb-2">
        <span className="h-[18px] w-1 rounded-full bg-gold" />
        <h2 className="text-[15px] font-bold">Needs you</h2>
        {count > 0 && <span className="rounded-full bg-gold px-2 text-[11px] font-bold text-background">{count}</span>}
        <span className="ml-auto text-xs text-text-muted">Nothing counts until a treasurer says it happened.</span>
      </div>
      {msg && <p className="px-1 pb-2 text-sm text-amber-300">{msg}</p>}
      {fees.notice && <p className="px-1 pb-2 text-sm text-accent-green-light">{fees.notice}</p>}
      {fees.error && <p className="px-1 pb-2 text-sm text-red-400">{fees.error}</p>}

      {count === 0 ? (
        <p className="px-1 pb-1 text-sm text-text-muted">
          Nothing waiting. Members file donations from the “I donated” button on this page
          {hcw ? '.' : '; in-game coffer readings land here when only one client saw them.'}
        </p>
      ) : (
        <div className="flex flex-col gap-1.5">
          {toConfirm.map((e) => (
            <NeedRow
              key={`c${e.id}`}
              tag="Donation"
              tagClass="bg-accent-green/15 text-accent-green-light"
              title={
                e.kind === 'adjustment' ? (
                  <>
                    In-game coffer {e.amount >= 0 ? 'up' : 'down'} <Gp n={e.amount} />, seen by one client
                  </>
                ) : e.kind === 'withdrawal' ? (
                  <>
                    {e.who ?? 'Someone'} took <Gp n={e.amount} /> out, seen by one client
                  </>
                ) : (
                  <>
                    {e.who ?? 'Someone'} says they gave <Gp n={e.amount} />
                    {hcwWord}
                  </>
                )
              }
              sub={<When item={e} />}
            >
              {e.proofBlobUrl && (
                <a href={e.proofBlobUrl} target="_blank" rel="noreferrer" className="text-xs text-text-muted underline hover:text-foreground">
                  Proof
                </a>
              )}
              <button type="button" disabled={busy === e.id} onClick={() => act(e.id, 'approve')} className={SMALL_GOLD}>
                Confirm
              </button>
              <button type="button" disabled={busy === e.id} onClick={() => act(e.id, 'reject')} className={SMALL_GHOST}>
                Reject
              </button>
            </NeedRow>
          ))}

          <span id="coffer-prizes" className="scroll-mt-24" />
          {toSend.map((e) => (
            <NeedRow
              key={`p${e.id}`}
              tag="Prize to send"
              tagClass="bg-gold/15 text-gold"
              title={
                <>
                  <Gp n={e.amount} />
                  {hcwWord} {e.kind === 'pool' ? 'for a board' : `to ${e.who ?? 'a winner'}`}
                </>
              }
              sub={
                <>
                  {e.note ?? (e.kind === 'pool' ? 'Prize pool' : 'Mission prize')}
                  {e.place ? `, place ${e.place}` : ''}
                  {e.status === 'planned' ? '. Promised, not held' : ''}
                </>
              }
            >
              <button type="button" disabled={busy === e.id} onClick={() => act(e.id, 'pay')} className={SMALL_GOLD}>
                Sent it
              </button>
              <button type="button" disabled={busy === e.id} onClick={() => act(e.id, 'cancel')} className={SMALL_GHOST}>
                Cancel
              </button>
            </NeedRow>
          ))}

          <span id="fees" className="scroll-mt-24" />
          {boards.map((b) => (
            <NeedRow
              key={`f${b.eventId}`}
              tag="Entry fees"
              tagClass="bg-sky-500/15 text-sky-300"
              title={
                <>
                  {b.name}
                  <span className="ml-2 text-[11px] font-normal text-text-muted">{b.stage === 'wrap' ? 'Ended' : b.stage === 'run' ? 'Running' : 'Upcoming'}</span>
                </>
              }
              sub={
                <>
                  {feeBoardSummary(b, formatGp)}
                  {b.toSign > 0 && staff.fees && staff.fees.required > 0
                    ? `. Settling takes ${staff.fees.required} confirmation${staff.fees.required === 1 ? '' : 's'}`
                    : ''}
                </>
              }
            >
              <ClanLink href={`/admin/events/${b.eventId}/signups`} className={SMALL_GOLD}>
                Open sign-ups
              </ClanLink>
              {fees.canRemind && b.unpaid > 0 && (
                <button type="button" disabled={fees.remindingId === b.eventId} onClick={() => fees.remind(b)} className={SMALL_GHOST} title="DM everyone who hasn't paid yet">
                  {fees.remindingId === b.eventId ? 'Checking…' : 'Remind unpaid'}
                </button>
              )}
              {fees.canCloseOut(b) && (
                <button
                  type="button"
                  disabled={fees.busyId === b.eventId}
                  onClick={() => fees.closeOut(b)}
                  className={SMALL_GHOST}
                  title="Settle what was collected and write off what never came in"
                >
                  {fees.busyId === b.eventId ? 'Closing…' : 'Close out'}
                </button>
              )}
            </NeedRow>
          ))}

          {comps.map((c) => (
            <NeedRow
              key={`w${c.id}`}
              tag="Entry fees"
              tagClass="bg-sky-500/15 text-sky-300"
              title={
                <>
                  {c.title}
                  <span className="ml-2 text-[11px] font-normal text-text-muted">
                    {c.status === 'completed' ? 'Ended' : c.status === 'active' ? 'Running' : 'Upcoming'}
                  </span>
                </>
              }
              sub={[
                c.owes > 0 ? `${c.owes} ${c.owes === 1 ? 'owes' : 'owe'}, ${formatGp(c.owedGp)} gp` : null,
                c.toConfirm > 0 ? `${c.toConfirm} to confirm` : null,
              ]
                .filter(Boolean)
                .join(', ')}
            >
              <ClanLink href={`/admin/events/weekly/${c.id}/participants`} className={SMALL_GOLD}>
                Open its fees
              </ClanLink>
            </NeedRow>
          ))}
        </div>
      )}
    </section>
  );
}

function NeedRow({ tag, tagClass, title, sub, children }: { tag: string; tagClass: string; title: ReactNode; sub: ReactNode; children: ReactNode }) {
  return (
    <div className="flex flex-wrap items-center gap-x-3 gap-y-2 rounded-lg bg-background/40 px-3 py-2">
      <span className={`w-28 shrink-0 rounded-md px-2 py-0.5 text-center text-[11px] font-bold ${tagClass}`}>{tag}</span>
      <div className="min-w-0 flex-1">
        <p className="text-sm font-semibold">{title}</p>
        <p className="truncate text-xs text-text-muted">{sub}</p>
      </div>
      <div className="flex shrink-0 items-center gap-2">{children}</div>
    </div>
  );
}

// ---- Ledger -----------------------------------------------------------------------------------

function Ledger({
  items,
  filter,
  setFilter,
  shown,
  showMore,
  staff,
  thisMonth,
}: {
  items: LedgerItem[];
  filter: Filter;
  setFilter: (f: Filter) => void;
  shown: number;
  showMore: () => void;
  staff: boolean;
  thisMonth: string;
}) {
  const kept = useMemo(() => items.filter((e) => keep(e, filter)), [items, filter]);
  const months = useMemo(() => {
    const out: { label: string; net: number; rows: LedgerItem[] }[] = [];
    for (const e of kept.slice(0, shown)) {
      const label = e.at == null ? 'Undated' : monthLabel(e.at);
      let m = out[out.length - 1];
      if (!m || m.label !== label) {
        m = { label, net: 0, rows: [] };
        out.push(m);
      }
      m.rows.push(e);
    }
    // The month's net over every row in it, not just the ones the filter left or the page shows.
    for (const m of out) m.net = items.filter((e) => (e.at == null ? 'Undated' : monthLabel(e.at)) === m.label && countsTowardBalance(e)).reduce((n, e) => n + e.amount, 0);
    return out;
  }, [items, kept, shown]);

  const filters: [Filter, string][] = [
    ['all', 'All'],
    ['in', 'In'],
    ['out', 'Out'],
    ...(staff ? ([['wait', 'Waiting']] as [Filter, string][]) : []),
  ];

  return (
    <div id="coffer-ledger" className="flex min-h-0 scroll-mt-24 flex-col self-start rounded-xl border border-card-border bg-card-bg p-3">
      <div className="flex flex-wrap items-center gap-2 px-1 pb-1">
        <span className="h-[18px] w-1 rounded-full bg-gold" />
        <h2 className="text-[15px] font-bold">Every move</h2>
        <span className="ml-auto">
          <Chips value={filter} onChange={setFilter} options={filters} />
        </span>
      </div>
      {kept.length === 0 ? (
        <p className="px-1 py-4 text-sm text-text-muted">{items.length === 0 ? 'Nothing has moved yet.' : 'Nothing here for that filter.'}</p>
      ) : (
        <div className="max-h-[640px] overflow-y-auto overscroll-contain">
          {months.map((m) => (
            <div key={m.label}>
              <div className="sticky top-0 flex items-center gap-2 border-b border-card-border bg-card-bg px-1 py-1.5 text-[11px] uppercase tracking-widest text-text-muted">
                <span>{m.label}</span>
                <span className={`ml-auto text-xs normal-case tracking-normal ${m.net > 0 ? 'text-accent-green-light' : m.net < 0 ? 'text-red-300' : ''}`}>
                  {m.net > 0 ? '+' : m.net < 0 ? '−' : ''}
                  {formatGp(Math.abs(m.net))}
                  {m.label === thisMonth ? ' this month' : ''}
                </span>
              </div>
              {m.rows.map((e) => (
                <div key={e.id} className="flex items-center gap-3 border-b border-card-border/40 px-1 py-2 text-sm last:border-b-0">
                  <span className={`w-16 shrink-0 font-bold ${e.amount >= 0 ? 'text-accent-green-light' : 'text-red-300'}`}>
                    {e.amount >= 0 ? '+' : '−'}
                    {formatGp(Math.abs(e.amount))}
                  </span>
                  <span className="min-w-0 flex-1">
                    <span className="block truncate">{describe(e)}</span>
                    <span className="block truncate text-[11.5px] text-text-muted">
                      <When item={e} />
                    </span>
                  </span>
                  <span className={`shrink-0 text-[11.5px] ${statusTone(e.status)}`}>{statusLabel(e)}</span>
                </div>
              ))}
            </div>
          ))}
          {kept.length > shown && (
            <button type="button" onClick={showMore} className="mt-2 w-full rounded-lg border border-card-border py-2 text-xs text-text-muted hover:text-foreground">
              Show older moves
            </button>
          )}
        </div>
      )}
    </div>
  );
}

function keep(e: LedgerItem, f: Filter): boolean {
  const waiting = e.status === 'pending' || e.status === 'reserved' || e.status === 'planned';
  if (f === 'wait') return waiting;
  if (f === 'in') return e.amount > 0 && !waiting;
  if (f === 'out') return e.amount < 0;
  return true;
}

function describe(e: LedgerItem): string {
  const who = e.who;
  switch (e.kind) {
    case 'donation':
      return `Donation from ${who ?? 'a member'}`;
    case 'withdrawal':
      return `Moved to a bank by ${who ?? 'the clan'} (not spent)`;
    case 'award':
      return `${e.itemId ? 'Bounty' : 'Prize'} for ${who ?? 'a winner'}${e.place ? `, place ${e.place}` : ''}`;
    case 'pool':
      // A challenge tile's ladder held whole (lib/challengePrizes) is marked place 0.
      return e.place === 0 ? 'Challenge prizes for a tile' : 'Prize pool for a board';
    case 'refund':
      return 'Refund';
    default:
      return e.amount >= 0 ? 'Added by hand' : 'Taken out by hand';
  }
}

function statusLabel(e: LedgerItem): string {
  switch (e.status) {
    case 'unfunded':
      return 'pot was empty';
    case 'reserved':
      return 'to send';
    case 'planned':
      return 'promised, not held';
    case 'pending':
      return 'waiting';
    case 'approved':
      return e.kind === 'donation' ? 'confirmed' : 'done';
    default:
      return e.status;
  }
}

function statusTone(status: string): string {
  if (status === 'pending') return 'text-sky-300';
  if (status === 'reserved') return 'text-gold';
  // Not gold: a promise the coffer is still free to spend is a weaker claim than a hold.
  if (status === 'planned') return 'text-blue-300/80';
  if (status === 'rejected' || status === 'cancelled') return 'text-text-muted/60 line-through';
  if (status === 'unfunded') return 'text-amber-300';
  return 'text-text-muted';
}

// ---- Side column ------------------------------------------------------------------------------

function DonorBars({ donors, empty }: { donors: { name: string | null; total: number }[]; empty: string }) {
  if (donors.length === 0) return <p className="py-1 text-sm text-text-muted">{empty}</p>;
  const top = donors[0].total || 1;
  return (
    <ol className="flex flex-col gap-1.5">
      {donors.map((d, i) => (
        <li key={`${d.name ?? 'member'}-${i}`} className="flex items-center gap-2.5 text-sm">
          <span className="w-4 text-text-muted">{i + 1}</span>
          <span className="w-28 truncate">{d.name ?? 'A member'}</span>
          <span className="h-1.5 flex-1 overflow-hidden rounded-full bg-card-border/60">
            <span className="block h-full bg-gold" style={{ width: `${Math.max(4, (d.total / top) * 100)}%` }} />
          </span>
          <span className="w-14 text-right text-gold">{formatGp(d.total)}</span>
        </li>
      ))}
    </ol>
  );
}

const GOES_TONE = ['bg-gold', 'bg-gold/65', 'bg-gold/40', 'bg-gold/20'];

function WhereItGoes({ goes }: { goes: CofferInsights['goes'] }) {
  if (goes.length === 0) return <p className="py-1 text-sm text-text-muted">Nothing has gone out in the last 3 months.</p>;
  const total = goes.reduce((n, g) => n + g.gp, 0);
  return (
    <>
      <div className="flex h-3 overflow-hidden rounded-full" aria-hidden>
        {goes.map((g, i) => (
          <span key={g.key} className={GOES_TONE[i]} style={{ width: `${(g.gp / total) * 100}%` }} />
        ))}
      </div>
      <ul className="mt-2 flex flex-col gap-1 text-[13px]">
        {goes.map((g, i) => (
          <li key={g.key}>
            <Swatch className={GOES_TONE[i]}>
              {g.label}, {formatGp(g.gp)}
            </Swatch>
          </li>
        ))}
      </ul>
    </>
  );
}

// ---- Small parts ------------------------------------------------------------------------------

function Insight({ label, value, sub, tone = '', children }: { label: string; value: string; sub: string; tone?: string; children?: ReactNode }) {
  return (
    <div className="flex flex-col gap-1.5 rounded-xl border border-card-border bg-card-bg p-4">
      <span className="text-xs text-text-muted">{label}</span>
      <span className={`text-2xl font-extrabold ${tone}`}>{value}</span>
      <span className="text-xs leading-relaxed text-text-muted">{sub}</span>
      {children && <div className="mt-auto pt-1">{children}</div>}
    </div>
  );
}

function trendWord(i: CofferInsights): string {
  const base = Math.max(1, Math.abs(i.trend[i.trend.length - 1] - i.trendChange));
  if (i.trendChange === 0 || Math.abs(i.trendChange) / base < 0.02) return 'Steady';
  return i.trendChange > 0 ? 'Growing' : 'Shrinking';
}

function Sparkline({ points }: { points: number[] }) {
  const min = Math.min(...points);
  const max = Math.max(...points);
  const span = max - min || 1;
  const step = 120 / Math.max(1, points.length - 1);
  const d = points.map((p, i) => `${(i * step).toFixed(1)},${(24 - ((p - min) / span) * 20).toFixed(1)}`).join(' ');
  return (
    <svg viewBox="0 0 120 28" className="h-7 w-full" aria-hidden preserveAspectRatio="none">
      <polyline fill="none" stroke="currentColor" strokeWidth="2" className="text-gold" points={d} />
    </svg>
  );
}

function Card({ title, right, children }: { title: string; right?: ReactNode; children: ReactNode }) {
  return (
    <div className="rounded-xl border border-card-border bg-card-bg p-3">
      <div className="mb-2 flex flex-wrap items-center gap-2 px-1">
        <span className="h-[18px] w-1 rounded-full bg-gold" />
        <h2 className="text-[15px] font-bold">{title}</h2>
        <span className="ml-auto">{right}</span>
      </div>
      <div className="px-1">{children}</div>
    </div>
  );
}

function Chips<T extends string>({ value, onChange, options }: { value: T; onChange: (v: T) => void; options: [T, string][] }) {
  return (
    <span className="inline-flex flex-wrap gap-1.5" role="group">
      {options.map(([k, label]) => (
        <button
          key={k}
          type="button"
          aria-pressed={value === k}
          onClick={() => onChange(k)}
          className={`rounded-full border px-2.5 py-0.5 text-xs transition-colors ${
            value === k ? 'border-gold bg-gold/15 font-semibold text-gold' : 'border-card-border text-text-muted hover:text-foreground'
          }`}
        >
          {label}
        </button>
      ))}
    </span>
  );
}

function Swatch({ className, children }: { className: string; children: ReactNode }) {
  return (
    <span className="inline-flex items-center gap-1.5">
      <span className={`inline-block h-2 w-2 rounded-sm ${className}`} />
      {children}
    </span>
  );
}

function Gp({ n }: { n: number }) {
  return <span className="text-gold">{formatGp(Math.abs(n))}</span>;
}

function When({ item }: { item: LedgerItem }) {
  return (
    <>
      {item.at != null ? <LocalTime date={new Date(item.at)} format="date" /> : 'Undated'}
      {item.note ? `. ${item.note}` : ''}
    </>
  );
}

function ordinal(n: number): string {
  const s = n % 100 >= 11 && n % 100 <= 13 ? 'th' : ({ 1: 'st', 2: 'nd', 3: 'rd' } as Record<number, string>)[n % 10] ?? 'th';
  return `${n}${s}`;
}
