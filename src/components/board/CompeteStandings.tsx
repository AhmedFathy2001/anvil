'use client';

// A competitive tile's leaderboard (lib/competeRules): each team's best result, leader first. The
// leader holds the tile until the event ends, when it becomes theirs.

import { useEffect, useState } from 'react';

import { COMPETE_LABEL, type CompeteMeasure, isCompeteMeasure, resultWords } from '@/lib/competeRules';
import { formatGp } from '@/lib/itemPrices';
import { clanFetch } from '@/lib/clanFetch';

interface Row {
  teamId: number;
  team: string;
  value: number;
  by: string | null;
}

export default function CompeteStandings({ eventId, tileId, measure, ended, myTeamId }: { eventId: number; tileId: number; measure: string | null | undefined; ended: boolean; myTeamId?: number | null }) {
  const [rows, setRows] = useState<Row[] | null>(null);
  useEffect(() => {
    if (!isCompeteMeasure(measure)) return;
    let live = true;
    clanFetch(`/api/events/${eventId}/compete`)
      .then((r) => (r.ok ? r.json() : null))
      .then((d: { tiles?: { tileId: number; standings: Row[] }[] } | null) => {
        if (live) setRows(d?.tiles?.find((t) => t.tileId === tileId)?.standings ?? []);
      })
      .catch(() => live && setRows([]));
    return () => {
      live = false;
    };
  }, [eventId, tileId, measure]);
  if (!isCompeteMeasure(measure)) return null;
  const m: CompeteMeasure = measure;
  return (
    <div className="rounded-lg border border-gold/30 bg-gold/5 p-3 space-y-2">
      <p className="text-xs text-foreground/85">
        <span className="font-semibold text-gold">{COMPETE_LABEL[m]} wins.</span>{' '}
        {ended ? 'The leader at the end took this tile.' : 'The leader holds this tile until the event ends; beat their result to take it.'}
      </p>
      {rows == null ? (
        <p className="text-xs text-text-muted">Loading the standings…</p>
      ) : rows.length === 0 ? (
        <p className="text-xs text-text-muted">No results yet.</p>
      ) : (
        <ol className="space-y-1">
          {rows.slice(0, 10).map((r, i) => (
            <li key={r.teamId} className={`flex items-baseline justify-between gap-3 text-xs ${r.teamId === myTeamId ? 'text-gold' : 'text-foreground/85'}`}>
              <span className="truncate">
                <span className="text-text-muted tabular-nums">{i + 1}.</span> {r.team}
                {r.by && <span className="text-text-muted"> ({r.by})</span>}
              </span>
              <span className="tabular-nums shrink-0">{resultWords(m, r.value, formatGp)}</span>
            </li>
          ))}
        </ol>
      )}
    </div>
  );
}
