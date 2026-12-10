'use client';

// The Tiles tab's schedule view for an elimination (lib/gameModes/elimination): every pool tile, how
// hard the board balance thinks it is, and the round it opens in. Before the start it shows the deal
// the start will make (hardest first, by points); once started, the rounds the schedule fixed. The
// rounds come from GET /api/events/:id/elimination (staff only part), the effort from the board
// balance (GET /api/admin/events/:id/balance), which is advisory: a missing rating just reads "Not rated".

import { useEffect, useState } from 'react';

import ThingIcon from '@/components/ThingIcon';
import { clanFetch } from '@/lib/clanFetch';
import type { EliminationView } from '@/lib/gameModes/eliminationDb';

type Effort = 'Hard' | 'Luck' | 'Medium' | 'Easy';

const EFFORT_CLS: Record<Effort, string> = {
  Hard: 'text-[#ff9a85]',
  Luck: 'text-[#c9a2ff]',
  Medium: 'text-foreground',
  Easy: 'text-[#8fd18f]',
};

interface BalanceTile {
  tileId: number;
  pricingHours: number | null;
  pClass: string | null;
}

/** The board balance's estimate as one word: a drop that may never come is luck, else by hours. */
export function effortWord(t: BalanceTile | undefined): Effort | null {
  if (!t) return null;
  if (t.pClass === 'lottery' || t.pClass === 'long-shot') return 'Luck';
  if (t.pricingHours == null || !Number.isFinite(t.pricingHours)) return null;
  if (t.pricingHours >= 3) return 'Hard';
  if (t.pricingHours >= 1) return 'Medium';
  return 'Easy';
}

export default function EliminationRoundsPlan({ eventId, onPick }: { eventId: number; onPick: (tileId: number) => void }) {
  const [view, setView] = useState<EliminationView | null>(null);
  const [effort, setEffort] = useState<Map<number, BalanceTile>>(new Map());
  const [failed, setFailed] = useState(false);

  useEffect(() => {
    let live = true;
    clanFetch(`/api/events/${eventId}/elimination`, { cache: 'no-store' })
      .then((r) => (r.ok ? r.json() : null))
      .then((d: EliminationView | null) => {
        if (!live) return;
        if (d) setView(d);
        else setFailed(true);
      })
      .catch(() => live && setFailed(true));
    clanFetch(`/api/admin/events/${eventId}/balance`)
      .then((r) => (r.ok ? r.json() : null))
      .then((d: { perTile?: BalanceTile[] } | null) => {
        if (live && d?.perTile) setEffort(new Map(d.perTile.map((t) => [t.tileId, t])));
      })
      .catch(() => {});
    return () => {
      live = false;
    };
  }, [eventId]);

  if (failed) return <p className="mb-4 text-sm text-text-muted">Could not load the round plan. Reload to try again.</p>;
  if (!view?.staff) return <p className="mb-4 text-sm text-text-muted">Loading the round plan…</p>;

  const rows = view.staff.schedule;
  const R = view.roundTotal;
  const perRound = view.rules.tilesPerRound;
  const left = rows.filter((t) => t.round == null).length;

  return (
    <div className="mb-4 rounded-xl border border-card-border bg-card-bg p-4 space-y-3">
      <div className="flex flex-wrap items-baseline justify-between gap-2">
        <div className="flex items-center gap-2">
          <div className="h-5 w-1 rounded bg-gold" />
          <h3 className="font-semibold text-foreground">Which round each tile opens in</h3>
        </div>
        <span className="text-xs text-text-muted">{view.staff.fixed ? 'Fixed at the start' : 'Dealt when the event starts'}</span>
      </div>
      <div className="grid grid-cols-[44px_minmax(0,1fr)_auto_auto] items-center gap-x-3 gap-y-1.5">
        <span />
        <span className="text-[11px] text-text-muted">Tile</span>
        <span className="text-[11px] text-text-muted">Effort</span>
        <span className="text-right text-[11px] text-text-muted">Round</span>
        {rows.map((t) => {
          const e = effortWord(effort.get(t.tileId));
          return (
            <div key={t.tileId} className="contents">
              <span className="flex h-11 w-11 items-center justify-center rounded-lg border border-card-border bg-[#141010]">
                <ThingIcon src={t.icon} alt="" size={30} />
              </span>
              <button type="button" onClick={() => onPick(t.tileId)} className="min-h-11 min-w-0 truncate text-left text-sm font-semibold text-foreground hover:text-gold">
                {t.label}
                <span className="ml-2 text-xs font-normal text-text-muted">{t.points} pts</span>
              </button>
              <span className={`text-[11px] font-extrabold ${e ? EFFORT_CLS[e] : 'text-text-muted'}`}>{e ?? 'Not rated'}</span>
              <span className={`text-right text-sm ${t.round == null ? 'text-text-muted' : 'text-foreground/85'}`}>
                {t.round == null ? 'Left out' : t.round === R ? 'Final' : `Round ${t.round}`}
              </span>
            </div>
          );
        })}
      </div>
      <p className="text-xs text-text-muted">
        Each round opens about {perRound} {perRound === 1 ? 'tile' : 'tiles'} from the pool and closes them at the cut. The hardest (most points) go in the early rounds, so the late rounds stay short and frantic.
        {left > 0 ? ` ${left} of the easiest ${left === 1 ? 'tile is' : 'tiles are'} left out: there are more tiles than ${R} rounds need.` : ''}
        {' '}Effort is the board balance estimate, so you can spot an easy tile sitting in an early round and change its points.
        {!view.staff.fixed && ' To use your own times instead, give every tile a reveal time below.'}
      </p>
    </div>
  );
}
