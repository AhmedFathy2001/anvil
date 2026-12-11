'use client';

import { useCallback, useEffect, useState } from 'react';

import Select from '@/components/Select';
import { clanFetch } from '@/lib/clanFetch';
import { gpText, sourceLabel } from '@/lib/clanPoints';

interface SeatPoints {
  seatId: number;
  rsn: string;
  recent: number;
  lifetime: number;
  given: number;
  givenGp: number;
  got: number;
}
interface OpenDrop {
  id: number;
  rsn: string;
  item: string;
  value: number;
  at: string;
  proofUrl: string | null;
  staffCheck: string | null;
}
interface ToConfirm {
  splitId: number;
  item: string;
  share: number;
  from: string;
  proofUrl: string | null;
  staffCheck: string | null;
}
interface Waiting {
  splitId: number;
  item: string;
  value: number;
  from: string;
}
interface LedgerRow {
  id: number;
  rsn: string;
  source: string;
  points: number;
  reason: string | null;
  giver: string | null;
  at: string;
}
interface View {
  on: boolean;
  windowDays: number;
  thanks: { perWeek: number } | null;
  splitsOn: boolean;
  seats: SeatPoints[];
  ledger: LedgerRow[];
  open: OpenDrop[];
  confirm: ToConfirm[];
  waiting?: Waiting[];
  roster: { id: number; rsn: string }[];
  maxPeople: number;
}

const day = (iso: string) => new Date(iso).toLocaleDateString(undefined, { day: 'numeric', month: 'short' });

/** The member's own clan points and splits on the clan home, with drops to split and shares to confirm. */
export default function MyPoints() {
  const [view, setView] = useState<View | null>(null);
  const load = useCallback(async () => {
    const r = await clanFetch('/api/points').catch(() => null);
    if (r?.ok) setView((await r.json()) as View);
  }, []);
  useEffect(() => {
    let live = true;
    clanFetch('/api/points')
      .then((r) => (r.ok ? (r.json() as Promise<View>) : null))
      .then((d) => {
        if (live && d) setView(d);
      })
      .catch(() => null);
    return () => {
      live = false;
    };
  }, []);
  if (!view?.on || !view.seats.length) return null;
  const many = view.seats.length > 1;

  return (
    <section className="mb-9">
      <div className="mb-3.5 flex flex-wrap items-center gap-3">
        <h2 className="flex items-center gap-2.5 text-[17px] font-semibold">
          <span className="molten h-5 w-1 shrink-0 rounded-sm" />
          Clan points
        </h2>
        <span className="text-xs text-text-muted">only you see this</span>
      </div>

      {view.confirm.length > 0 && (
        <div className="mb-3.5 rounded-xl border border-gold/40 bg-card-bg p-5">
          <p className="mb-2 text-sm font-semibold">Did you get your split?</p>
          <ul className="space-y-2">
            {view.confirm.map((c) => (
              <ConfirmRow key={c.splitId} c={c} onDone={load} />
            ))}
          </ul>
        </div>
      )}

      {(view.waiting?.length ?? 0) > 0 && (
        <div className="mb-3.5 rounded-xl border border-card-border bg-card-bg p-5">
          <p className="text-sm font-semibold">Waiting for staff (no screenshot)</p>
          <p className="mb-2 text-xs text-text-muted">There’s no picture of these drops, so a clan moderator checks them before they count.</p>
          <ul className="space-y-1 text-sm">
            {view.waiting!.map((w) => (
              <li key={w.splitId}>
                <strong>{w.from}</strong>: {w.item} ({gpText(w.value)})
              </li>
            ))}
          </ul>
        </div>
      )}

      {view.open.length > 0 && (
        <div className="mb-3.5 rounded-xl border border-card-border bg-card-bg p-5">
          <p className="text-sm font-semibold">Your drops: did you split them?</p>
          <p className="mb-3 text-xs text-text-muted">Pick who was there. Each of them confirms their share, then it counts for you all.</p>
          <ul className="space-y-3">
            {view.open.map((d) => (
              <OpenRow key={d.id} drop={d} roster={view.roster} max={view.maxPeople} showRsn={many} onDone={load} />
            ))}
          </ul>
        </div>
      )}

      <div className="grid grid-cols-1 gap-3.5 lg:grid-cols-2">
        {view.seats.map((s) => (
          <div key={s.seatId} className="rounded-xl border border-card-border bg-card-bg p-5">
            {many && <span className="text-[10px] font-bold uppercase tracking-[0.14em] text-text-muted">{s.rsn}</span>}
            <div className="flex items-baseline gap-2">
              <span className="text-3xl font-bold text-gold">{s.recent}</span>
              <span className="text-sm text-text-muted">points in the last {view.windowDays} days</span>
            </div>
            <p className="text-xs text-text-muted">{s.lifetime} in all</p>
            {view.splitsOn && (
              <p className="mt-2 text-sm">
                {s.given} drop{s.given === 1 ? '' : 's'} split{s.givenGp > 0 ? ` (${gpText(s.givenGp)} given)` : ''}, {s.got} split{s.got === 1 ? '' : 's'} received
              </p>
            )}
          </div>
        ))}
      </div>

      <p className="mt-2 text-xs text-text-muted">
        Points come from playing clan events, active weeks and SOTW/BOTW, and from people
        {view.thanks ? `: members can /thanks you in Discord (${view.thanks.perWeek} a week each)` : ''}, and staff.
        {view.splitsOn ? ' Record a split the plugin missed with /split.' : ''}
      </p>

      {view.ledger.length > 0 && (
        <details className="mt-2 text-sm">
          <summary className="cursor-pointer text-xs text-text-muted hover:text-gold">Latest points</summary>
          <ul className="mt-2 space-y-1">
            {view.ledger.map((r) => (
              <li key={r.id} className="flex flex-wrap gap-x-2">
                <span className={r.points < 0 ? 'text-red-400' : 'text-gold'}>
                  {r.points > 0 ? '+' : ''}
                  {r.points}
                </span>
                <span>{sourceLabel(r.source)}</span>
                {r.giver && <span className="text-text-muted">by {r.giver}</span>}
                {r.reason && <span className="text-text-muted">“{r.reason}”</span>}
                {many && <span className="text-text-muted">({r.rsn})</span>}
                <span className="ml-auto text-xs text-text-muted">{day(r.at)}</span>
              </li>
            ))}
          </ul>
        </details>
      )}
    </section>
  );
}

function ConfirmRow({ c, onDone }: { c: ToConfirm; onDone: () => void }) {
  const [busy, setBusy] = useState(false);
  return (
    <li className="flex flex-wrap items-center gap-2 text-sm">
      <span>
        <strong>{c.from}</strong> split <strong>{c.item}</strong> with you: {gpText(c.share)} each.
      </span>
      <ProofNote proofUrl={c.proofUrl} staffCheck={c.staffCheck} />
      <button
        type="button"
        disabled={busy}
        onClick={async () => {
          setBusy(true);
          await clanFetch('/api/points', { method: 'POST', headers: { 'Content-Type': 'application/json' }, body: JSON.stringify({ action: 'confirm', splitId: c.splitId }) }).catch(() => null);
          setBusy(false);
          onDone();
        }}
        className="ml-auto rounded-lg bg-gold px-3 py-1.5 text-xs font-semibold text-brown-dark disabled:opacity-50"
      >
        Got my split
      </button>
    </li>
  );
}

/** The drop's screenshot, or that a moderator checks it because there's none. */
function ProofNote({ proofUrl, staffCheck }: { proofUrl: string | null; staffCheck: string | null }) {
  if (proofUrl) {
    return (
      <a href={proofUrl} target="_blank" rel="noopener noreferrer" className="text-xs text-gold hover:underline">
        Screenshot
      </a>
    );
  }
  if (staffCheck === 'waiting') return <span className="text-xs text-text-muted">Waiting for staff (no screenshot)</span>;
  return null;
}

function OpenRow({ drop, roster, max, showRsn, onDone }: { drop: OpenDrop; roster: { id: number; rsn: string }[]; max: number; showRsn: boolean; onDone: () => void }) {
  const [picked, setPicked] = useState<number[]>([]);
  const [busy, setBusy] = useState(false);
  const [err, setErr] = useState<string | null>(null);
  const name = new Map(roster.map((r) => [r.id, r.rsn]));
  const send = async (body: Record<string, unknown>) => {
    setBusy(true);
    setErr(null);
    const r = await clanFetch('/api/points', { method: 'POST', headers: { 'Content-Type': 'application/json' }, body: JSON.stringify({ splitId: drop.id, ...body }) }).catch(() => null);
    setBusy(false);
    if (!r?.ok) {
      setErr(((await r?.json().catch(() => null)) as { error?: string } | null)?.error ?? 'That didn’t work.');
      return;
    }
    onDone();
  };
  const each = picked.length ? Math.floor(drop.value / (picked.length + 1)) : 0;
  return (
    <li className="space-y-2 border-t border-card-border pt-3 first:border-0 first:pt-0">
      <p className="text-sm">
        <strong>{drop.item}</strong> ({gpText(drop.value)}), {day(drop.at)}
        {showRsn ? ` on ${drop.rsn}` : ''} <ProofNote proofUrl={drop.proofUrl} staffCheck={drop.staffCheck} />
      </p>
      <div className="flex flex-wrap items-center gap-2">
        {picked.map((id) => (
          <span key={id} className="flex items-center gap-1 rounded-full border border-card-border px-2 py-0.5 text-xs">
            {name.get(id)}
            <button type="button" aria-label={`Remove ${name.get(id)}`} onClick={() => setPicked(picked.filter((x) => x !== id))} className="text-text-muted hover:text-red-400">
              ✕
            </button>
          </span>
        ))}
        {picked.length < max && (
          <Select
            className="w-52"
            value=""
            searchable
            placeholder="+ Who was there…"
            ariaLabel="Who you split with"
            options={roster.filter((r) => !picked.includes(r.id)).map((r) => ({ value: String(r.id), label: r.rsn }))}
            onChange={(v) => setPicked([...picked, Number(v)])}
          />
        )}
      </div>
      <div className="flex flex-wrap items-center gap-2">
        <button
          type="button"
          disabled={busy || picked.length === 0}
          onClick={() => send({ action: 'split', with: picked })}
          className="rounded-lg bg-gold px-3 py-1.5 text-xs font-semibold text-brown-dark disabled:opacity-50"
        >
          {picked.length ? `Split it: ${gpText(each)} each` : 'Split it'}
        </button>
        <button type="button" disabled={busy} onClick={() => send({ action: 'skip' })} className="rounded-lg border border-card-border px-3 py-1.5 text-xs hover:border-gold/50 disabled:opacity-50">
          Not a split
        </button>
        {err && <span className="text-xs text-red-400">{err}</span>}
      </div>
    </li>
  );
}
