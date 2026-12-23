'use client';

import { CROWD_MIN } from '@/lib/standingsWindow';
import { useEffect, useRef, useState } from 'react';
import { useDialog } from '@/components/Confirm';
import { blackout, completedLines, lineProgress, nearlyLines, positionsOf, type LineGrid } from '@/lib/bingoLines';

/**
 * What a classic board is actually played for.
 *
 * The grid scores by tiles, but everyone in the clan is chasing rows, columns and the blackout —
 * and the page never said a word about them. This computes each team's lines from the completions
 * the board already has, and leads with the sentence that changes what someone does next: which
 * team is one tile from a line, and which tile it is.
 *
 * Multi-claim matters here. A tile another team already finished is still open to you, so "Ember
 * has it" is never a reason a line is out of reach — the panel says so out loud, because the dots
 * on the grid make it look otherwise.
 */

export interface LineWatchTeam {
  id: number;
  name: string;
  color: string;
  /** Board positions this team has completed. */
  owned: Set<number>;
}

export function computeLineState(size: LineGrid, teams: LineWatchTeam[], existingPositions: Set<number>) {
  return teams.map((team) => {
    const progress = lineProgress(size, team.owned, existingPositions);
    return {
      team,
      complete: completedLines(progress),
      nearly: nearlyLines(progress),
      black: blackout(team.owned, existingPositions.size),
    };
  });
}

/** Teams whose finished-line count went up since `prev` (a team seen for the first time is not a rise). */
export function risenTeams(prev: Map<number, number>, now: { id: number; name: string; count: number }[]): { id: number; name: string; count: number }[] {
  return now.filter((t) => prev.has(t.id) && t.count > (prev.get(t.id) ?? 0));
}

export default function LineWatch({
  size,
  teams,
  existingPositions,
  labelFor,
  ownerNamesFor,
  lensTeamId,
  mine = [],
  ended = false,
}: {
  size: LineGrid;
  teams: LineWatchTeam[];
  existingPositions: Set<number>;
  /** Tile label for a board position. */
  labelFor: (position: number) => string;
  /** Which teams already have that tile — the "doesn't stop you" note. */
  ownerNamesFor: (position: number) => string[];
  lensTeamId: number | null;
  /** The viewer's own teams: always in the key, and the only ones announced on a crowded board. */
  mine?: number[];
  /** The event is over: the lines each team made, and nothing about what they still need. */
  ended?: boolean;
}) {
  const state = computeLineState(size, teams, existingPositions);
  const crowd = teams.length > CROWD_MIN;
  // A key for a few teams; with hundreds, the five nearest to done and your own.
  const best = crowd ? new Set([...state].sort((a, b) => b.complete.length - a.complete.length || b.black.pct - a.black.pct).slice(0, 5).map((s) => s.team.id)) : null;
  const keyed = best ? state.filter((s) => best.has(s.team.id) || mine.includes(s.team.id) || s.team.id === lensTeamId) : state;
  const dialog = useDialog();
  const seen = useRef<Map<number, number> | null>(null);
  const [pulse, setPulse] = useState<Set<number>>(new Set());
  const counts = state.map((s) => ({ id: s.team.id, name: s.team.name, count: s.complete.length }));
  const countKey = counts.map((c) => `${c.id}:${c.count}`).join(',');
  useEffect(() => {
    const now = countKey ? countKey.split(',').map((p) => p.split(':').map(Number)) : [];
    const prev = seen.current;
    seen.current = new Map(now.map(([id, n]) => [id, n]));
    if (!prev) return;
    const risen = risenTeams(prev, counts);
    if (risen.length === 0) return;
    for (const t of crowd ? risen.filter((r) => mine.includes(r.id)) : risen) dialog.notify(`${t.name} completed a line (${t.count} now)`);
    setPulse(new Set(risen.map((t) => t.id)));
    const timer = setTimeout(() => setPulse(new Set()), 4000);
    return () => clearTimeout(timer);
    // counts and dialog derive from countKey / are stable enough; the key is what changes.
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [countKey]);
  const shown = lensTeamId === null ? state : state.filter((s) => s.team.id === lensTeamId);
  const totalLines = state.reduce((n, s) => n + s.complete.length, 0);
  const chases = shown
    .flatMap((s) => s.nearly.map((n) => ({ ...n, team: s.team })))
    .sort((a, b) => a.missing.length - b.missing.length)
    .slice(0, 5);

  return (
    <div className="mt-5 rounded-xl border border-card-border bg-card-bg p-4">
      <h3 className="flex flex-wrap items-baseline gap-2 text-sm font-bold">
        {ended ? 'Lines' : 'Line watch'}
        <span className="text-xs font-normal text-text-muted">
          {totalLines === 0 ? (ended ? 'nobody finished a line' : 'no lines claimed yet') : `${totalLines} line${totalLines === 1 ? '' : 's'} claimed`}
        </span>
      </h3>

      {ended ? null : chases.length === 0 ? (
        <p className="mt-2.5 text-xs text-text-muted">
          {lensTeamId === null
            ? 'Nobody is within one tile of a line yet.'
            : 'This team is more than one tile from every line.'}
        </p>
      ) : (
        <div className="mt-2">
          {chases.map((c) => {
            const owners = c.missing.length === 1 ? ownerNamesFor(c.missing[0]) : [];
            return (
              <div
                key={`${c.team.id}-${c.line.key}`}
                className="flex items-start gap-2.5 border-t border-card-border/60 py-2 text-[13px] first:border-t-0"
              >
                <span className="mt-1.5 h-2 w-2 shrink-0 rounded-full" style={{ backgroundColor: c.team.color }} />
                <span className="min-w-0 text-text-muted">
                  <b className="font-semibold text-foreground">{c.team.name}</b> need only{' '}
                  <b className="font-semibold text-foreground">{labelFor(c.missing[0])}</b> for {c.line.name.toLowerCase()}.
                  {owners.length > 0 && (
                    <span className="text-text-muted/80">
                      {' '}{owners.join(' and ')} already {owners.length === 1 ? 'has' : 'have'} it, but that doesn&apos;t stop them.
                    </span>
                  )}
                </span>
              </div>
            );
          })}
        </div>
      )}

      <div className="mt-3 flex flex-wrap gap-x-4 gap-y-1.5 border-t border-card-border/60 pt-2.5 text-[13px] text-text-muted">
        {keyed.map((s) => (
          <span key={s.team.id} className="inline-flex items-center gap-1.5">
            <span className="h-2 w-2 rounded-full" style={{ backgroundColor: s.team.color }} />
            <b className="font-semibold text-foreground">{s.team.name}</b>
            {s.complete.length > 0 && <span className={pulse.has(s.team.id) ? 'animate-pulse font-bold text-gold' : undefined}> {s.complete.length} line{s.complete.length === 1 ? '' : 's'},</span>} {s.black.pct}% of the board
          </span>
        ))}
        {keyed.length < state.length && <span>{(state.length - keyed.length).toLocaleString()} more in the standings</span>}
      </div>
    </div>
  );
}

/** The board positions to outline for the lens team: the lines they've completed. */
export function completedLinePositions(size: LineGrid, owned: Set<number>, existingPositions: Set<number>): Set<number> {
  return positionsOf(completedLines(lineProgress(size, owned, existingPositions)));
}

/** The single tiles that would finish a line for the lens team. */
export function needyPositions(size: LineGrid, owned: Set<number>, existingPositions: Set<number>): Set<number> {
  const out = new Set<number>();
  for (const n of nearlyLines(lineProgress(size, owned, existingPositions))) out.add(n.missing[0]);
  return out;
}
