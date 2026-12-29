'use client';

import { useState, type ReactNode } from 'react';

import type { Ladder, ReviewEntry } from '@/lib/rankLadders';

import { Btn, Card, DAYS, Fold, LinkBtn, RankIcon, RANKS_API, send, type LaddersView } from './shared';

type Line = { e: ReviewEntry; ladder: Ladder; reviewId: number | null };

const staffPart = (m: string) => (m.startsWith('Staff: ') ? m.slice(7) : null);

/** Who the last check found: earned the next rank, stopped keeping theirs, or approved and waiting to be promoted in game. */
export default function EarnedCard({ ladders, view, onDecided }: { ladders: Ladder[]; view: LaddersView; onDecided: () => Promise<void> }) {
  const [now, setNow] = useState<Line[] | null>(null);
  const [busy, setBusy] = useState<string | null>(null);
  const [error, setError] = useState<string | null>(null);

  const lines: Line[] = ladders.flatMap((ladder) => {
    const review = view.reviews.find((r) => r.ladderId === ladder.id);
    return (review?.entries ?? []).map((e) => ({ e, ladder, reviewId: review!.id }));
  });
  const open = lines.filter((l) => !l.e.decision);
  const earned = open.filter((l) => l.e.status === 'ready' || l.e.status === 'staff');
  const drops = open.filter((l) => l.e.status === 'drop');
  const waiting = lines.filter((l) => l.e.decision === 'approved');
  const slipping = open.filter((l) => l.e.status === 'slipped');
  const close = open.filter((l) => l.e.status === 'almost');
  const handled = lines.filter((l) => l.e.decision === 'done' || l.e.decision === 'declined');
  const days = [...new Set(ladders.map((l) => DAYS[l.reviewDay]))];

  async function checkNow() {
    setBusy('now');
    setError(null);
    const found: Line[] = [];
    for (const ladder of ladders) {
      const r = await send<{ list: ReviewEntry[] }>(`${RANKS_API}/preview`, 'POST', { ladder });
      if (!r.data) setError('The check didn’t run. Try again.');
      else found.push(...r.data.list.map((e) => ({ e, ladder, reviewId: null })));
    }
    setBusy(null);
    setNow(found);
  }

  async function decide(l: Line, decision: 'approved' | 'declined') {
    setBusy(`${l.reviewId}:${l.e.seatId}`);
    setError(null);
    const r = await send(`${RANKS_API}/review`, 'POST', { reviewId: l.reviewId, seatId: l.e.seatId, decision });
    if (r.error) setError(r.error);
    await onDecided();
    setBusy(null);
  }

  const row = (l: Line, note: ReactNode, buttons?: [string, string]) => (
    <li key={`${l.ladder.id}-${l.e.seatId}-${l.e.status}`} className="flex flex-wrap items-center gap-x-4 gap-y-1.5 border-t border-card-border-soft py-2.5 text-sm">
      <b className="w-32 font-semibold">{l.e.rsn}</b>
      <span className="flex min-w-60 items-center gap-2">
        {l.ladder.kind === 'ingame' && l.e.from && <RankIcon rank={l.e.from} />}
        {l.e.from ?? 'No rank'}
        {l.e.to !== l.e.from && (
          <>
            <span className="text-text-muted">to</span>
            {l.ladder.kind === 'ingame' && l.e.to && <RankIcon rank={l.e.to} />}
            {l.e.to ?? 'no rank'}
          </>
        )}
      </span>
      <span className="min-w-0 flex-1 basis-48 text-[13px] text-text-muted">{note}</span>
      {buttons && (
        <span className="flex gap-2">
          <Btn tone="gold" disabled={busy !== null} onClick={() => void decide(l, 'approved')}>{buttons[0]}</Btn>
          <Btn disabled={busy !== null} onClick={() => void decide(l, 'declined')}>{buttons[1]}</Btn>
        </span>
      )}
    </li>
  );
  const why = (l: Line) => {
    if (l.e.status === 'ready') return 'Meets everything';
    if (l.e.status === 'staff') return `You check: ${l.e.missing.map(staffPart).filter(Boolean).join(', ')}`;
    if (l.e.status === 'almost') return `Still needs: ${l.e.missing.map((m) => staffPart(m) ?? m).join(', ')}`;
    return `No longer has: ${l.e.missing.join(', ')}`;
  };

  const n = earned.length;
  return (
    <Card
      gold={n > 0 || drops.length > 0}
      title={n === 0 ? 'Nobody is waiting for a new rank' : `${n} ${n === 1 ? 'member has' : 'members have'} earned a new rank`}
      side={
        <>
          Checked every {days.join(' and ')}.{' '}
          <LinkBtn onClick={() => void checkNow()} disabled={busy !== null}>{busy === 'now' ? 'Checking…' : 'Check now'}</LinkBtn>
        </>
      }
    >
      {n > 0 && <ul>{earned.map((l) => row(l, why(l), ['Approve', 'Not yet']))}</ul>}
      {n > 0 && earned.some((l) => l.ladder.kind === 'ingame') && <p className="mt-2 text-[12.5px] text-text-muted">After you approve, promote them in game. Anvil can’t change ranks in game.</p>}
      {drops.length > 0 && (
        <div className="mt-4">
          <h3 className="mb-1.5 text-sm font-semibold">No longer keeping their rank up</h3>
          <ul>{drops.map((l) => row(l, why(l), ['Drop them', 'Keep them']))}</ul>
        </div>
      )}
      {waiting.length > 0 && (
        <div className="mt-4">
          <h3 className="mb-1.5 text-sm font-semibold">Approved: now change it in game</h3>
          <ul>{waiting.map((l) => row(l, 'Leaves this list once the roster shows the new rank.'))}</ul>
        </div>
      )}
      <div className="mt-1 space-y-0.5">
        {close.length > 0 && <Fold title={`${close.length} close to the next rank`}><ul>{close.map((l) => row(l, why(l)))}</ul></Fold>}
        {slipping.length > 0 && <Fold title={`${slipping.length} starting to slip`}><ul>{slipping.map((l) => row(l, why(l)))}</ul></Fold>}
        {handled.length > 0 && <Fold title={`${handled.length} already handled`}><ul>{handled.map((l) => row(l, l.e.decision === 'done' ? 'Done' : l.e.status === 'drop' ? 'Kept' : 'Not yet'))}</ul></Fold>}
      </div>
      {error && <p role="alert" className="mt-2 text-[13px] text-accent-red">{error}</p>}
      {now && (
        <div className="mt-4 rounded-lg border border-card-border bg-brown-dark p-4">
          <div className="flex items-baseline justify-between gap-3">
            <h3 className="text-sm font-semibold">Right now</h3>
            <LinkBtn onClick={() => setNow(null)}>Close</LinkBtn>
          </div>
          <p className="mb-2 text-[12.5px] text-text-muted">A look ahead. Nobody has been told, and you approve people after the next check on {days.join(' and ')}.</p>
          {now.length === 0 ? <p className="text-sm text-text-muted">Nobody is ready or close today.</p> : <ul>{now.map((l) => row(l, why(l)))}</ul>}
        </div>
      )}
    </Card>
  );
}
