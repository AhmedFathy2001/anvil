'use client';

import { useState } from 'react';
import LocalTime from '@/components/LocalTime';
import { formatTileAmount, formatContributionAmount, statUnit } from '@/lib/tileKinds';
import { submissionHasProof } from '@/lib/submissionProof';
import { countTurnIns, turnInsOnTile } from '@/lib/turnIns';
import { formatEst } from '@/components/MemberBreakdown';

interface Submission {
  /** lib/tileCaps: null = the tile's own credit; 'cap:N' = a capped tile's cap counter. */
  goal?: string | null;
  id: number;
  tileId: number;
  teamId: number;
  playerId: number | null;
  creditPlayerId: number | null;
  amount: number;
  imageUrl: string | null;
  note: string | null;
  createdAt: string;
  uploaderName?: string | null;
  creditPlayerName?: string | null;
  /** Set when the system wants staff to look at it (it still counts meanwhile). */
  flaggedReason?: string | null;
}

interface Tile {
  id: number;
  label: string;
  icon?: string | null;
  tileType?: string | null;
  /** A combo's parts and a race tile's easier options: proof is filed on those. */
  parts?: Tile[];
  easier?: Tile[];
}

// Skill/boss tiles are tracked from the hiscores, not submissions — so they never appear in the
// submission list. These carry the member's XP / KC gain toward such a tile (from the member
// breakdown) so the panel shows their skilling and boss-kill contributions too.
interface StatContribution {
  tileId: number;
  label: string;
  tileType?: string | null;
  statType: string | null; // 'skill' | 'boss'
  amount: number; // XP or KC gained
  completed: boolean;
}

interface Props {
  submissions: Submission[];
  tiles: Tile[];
  playerName: string;
  statContributions?: StatContribution[];
  // Points mode: open tiles' estimated points for this member (lib/memberBreakdown estPoints),
  // tileId → points. Absent/empty on a non-points board.
  estByTile?: Map<number, number>;
  /** Start with every tile's proofs open. */
  open?: boolean;
}

const EST_TITLE = "Estimated: the tile's points × how much of its goal this member has done. Scores when the tile completes.";

function EstChip({ points }: { points: number | undefined }) {
  if (!points || points <= 0) return null;
  return (
    <span className="text-xs text-yellow-500/80 flex-shrink-0 tabular-nums" title={EST_TITLE}>
      ≈{formatEst(points)} pts
    </span>
  );
}

export default function PlayerContributions({ submissions, tiles, playerName, statContributions = [], estByTile, open = false }: Props) {
  // Each tile's individual submission rows start collapsed — the header (label + Total) is enough
  // at a glance; click a tile to expand its per-submission breakdown.
  const [expanded, setExpanded] = useState<Set<number>>(() => new Set(open ? submissions.map((s) => s.tileId) : []));
  const toggle = (id: number) =>
    setExpanded((prev) => {
      const next = new Set(prev);
      if (next.has(id)) next.delete(id);
      else next.add(id);
      return next;
    });
  const tileMap = new Map(tiles.flatMap((t) => [t, ...(t.parts ?? []), ...(t.easier ?? [])]).map((t) => [t.id, t]));

  // Group by tile
  const grouped = new Map<number, Submission[]>();
  for (const s of submissions) {
    // A capped tile's cap-counter pings (energy — lib/tileCaps) aren't the tile's own
    // credits; summed in here they would read as items.
    if (s.goal != null) continue;
    const arr = grouped.get(s.tileId) || [];
    arr.push(s);
    grouped.set(s.tileId, arr);
  }

  // Skill/boss tiles the member gained on — completed first, then by gain size.
  const stats = [...statContributions]
    .filter((c) => c.amount > 0)
    .sort((a, b) => Number(b.completed) - Number(a.completed) || b.amount - a.amount);

  if (submissions.length === 0 && stats.length === 0) {
    return (
      <div className="text-center py-4 text-text-muted text-sm">
        No contributions from {playerName} yet.
      </div>
    );
  }

  const tileCount = grouped.size + stats.length;
  // A kill tile writes a row per kill — count turn-ins, not rows (lib/turnIns).
  const turnIns = countTurnIns(submissions, (id) => tileMap.get(id)?.tileType);
  const estTotal = estByTile ? [...estByTile.values()].reduce((sum, p) => sum + p, 0) : 0;

  return (
    <div className="space-y-3">
      <h3 className="text-sm font-bold text-foreground">
        {playerName}&apos;s Contributions{' '}
        <span className="text-text-muted font-normal">
          ({tileCount} tile{tileCount !== 1 ? 's' : ''}
          {turnIns > 0 && `, ${turnIns} submission${turnIns !== 1 ? 's' : ''}`})
        </span>
      </h3>
      {estTotal > 0 && (
        <p className="text-xs text-text-muted -mt-1" title={EST_TITLE}>
          <span className="text-yellow-500/80 font-medium">≈{formatEst(estTotal)} pts</span> estimated from tiles still in progress
        </p>
      )}

      {/* Skill XP / boss KC contributions — hiscores-tracked, so no per-submission drill-down. */}
      {stats.map((c) => {
        const tile = tileMap.get(c.tileId);
        const isBoss = c.statType === 'boss';
        return (
          <div key={`stat-${c.tileId}`} className="border border-card-border rounded-lg bg-card-bg">
            <div className="w-full flex items-center gap-2 p-3">
              {tile?.icon && (
                // eslint-disable-next-line @next/next/no-img-element
                <img src={tile.icon} alt="" className="w-5 h-5 object-contain" />
              )}
              <span className="text-sm font-medium">{c.label}</span>
              <span
                className={`text-[10px] px-1.5 py-0.5 rounded flex-shrink-0 ${
                  isBoss ? 'bg-red-500/20 text-red-400' : 'bg-blue-500/20 text-blue-400'
                }`}
              >
                {statUnit(null, c.statType)}
              </span>
              {c.completed && <span className="text-accent-green-light text-xs flex-shrink-0">✓</span>}
              <span className="text-xs text-accent-green-light ml-auto flex-shrink-0">
                +{formatContributionAmount(c)}
              </span>
              <EstChip points={estByTile?.get(c.tileId)} />
            </div>
          </div>
        );
      })}

      {Array.from(grouped.entries()).map(([tileId, subs]) => {
        const tile = tileMap.get(tileId);
        const tileTotal = subs.reduce((sum, s) => sum + s.amount, 0);
        // A kill-count tile lands one submission per kill with no screenshot — 500 kills would be
        // 500 identical log rows. Only submissions with real proof (an image or a note) are worth
        // listing individually; the rest collapse into one aggregated line. A tile with no proof at
        // all needs no drill-down — its header total already says everything (e.g. "500 kills").
        const proofSubs = subs.filter(submissionHasProof);
        const bareSubs = subs.filter((s) => !submissionHasProof(s));
        const bareTotal = bareSubs.reduce((sum, s) => sum + s.amount, 0);
        const canExpand = proofSubs.length > 0;
        const isOpen = canExpand && expanded.has(tileId);
        const header = (
          <>
            {canExpand ? (
              <span
                className={`text-text-muted text-[10px] flex-shrink-0 transition-transform ${isOpen ? 'rotate-90' : ''}`}
                aria-hidden
              >
                &#9656;
              </span>
            ) : (
              <span className="w-[10px] flex-shrink-0" aria-hidden />
            )}
            {tile?.icon && (
              // eslint-disable-next-line @next/next/no-img-element
              <img src={tile.icon} alt="" className="w-5 h-5 object-contain" />
            )}
            <span className="text-sm font-medium">{tile?.label || `Tile #${tileId}`}</span>
            {turnInsOnTile(tile?.tileType, subs.length) > 1 && (
              <span className="text-xs text-text-muted flex-shrink-0">({subs.length})</span>
            )}
            {/* A player looking at their own proof wants to know it counted. A flag doesn't undo that;
                it means staff will glance at it, which is worth saying rather than leaving them to guess. */}
            {subs.some((s) => s.flaggedReason) && (
              <span className="text-[10px] px-1.5 py-0.5 rounded bg-amber-500/15 text-amber-300 flex-shrink-0">
                counts · staff checking
              </span>
            )}
            <span className="text-xs text-accent-green-light ml-auto flex-shrink-0">
              {tile ? formatTileAmount(tile, tileTotal) : `x${tileTotal}`}
            </span>
            <EstChip points={estByTile?.get(tileId)} />
          </>
        );
        return (
          <div key={tileId} className="border border-card-border rounded-lg bg-card-bg">
            {canExpand ? (
              <button
                type="button"
                onClick={() => toggle(tileId)}
                aria-expanded={isOpen}
                className="w-full flex items-center gap-2 p-3 text-left"
              >
                {header}
              </button>
            ) : (
              <div className="w-full flex items-center gap-2 p-3">{header}</div>
            )}
            {isOpen && (
              <div className="space-y-1 px-3 pb-3">
                {proofSubs.map((s) => (
                  <div key={s.id} className="flex items-center gap-2 text-xs text-text-muted">
                    <span className="text-gold font-medium">{tile ? formatTileAmount(tile, s.amount) : `x${s.amount}`}</span>
                    {s.uploaderName && s.uploaderName !== s.creditPlayerName && (
                      <span className="text-text-muted truncate min-w-0">(uploaded by {s.uploaderName})</span>
                    )}
                    {s.note && <span className="truncate">&mdash; {s.note}</span>}
                    <span className="ml-auto flex-shrink-0">
                      <LocalTime date={s.createdAt} format="date" />
                    </span>
                    {s.imageUrl && (
                      <a
                        href={s.imageUrl}
                        target="_blank"
                        rel="noopener noreferrer"
                        aria-label="Open the screenshot"
                        className="block shrink-0 overflow-hidden rounded border border-card-border hover:border-gold"
                      >
                        {/* eslint-disable-next-line @next/next/no-img-element */}
                        <img src={s.imageUrl} alt="" loading="lazy" className="h-12 w-20 bg-brown-dark object-cover" />
                      </a>
                    )}
                  </div>
                ))}
                {bareSubs.length > 0 && (
                  <div className="flex items-center gap-2 text-xs text-text-muted pt-0.5">
                    <span className="text-gold font-medium">
                      {tile ? formatTileAmount(tile, bareTotal) : `x${bareTotal}`}
                    </span>
                    <span className="truncate">· {bareSubs.length} more without a screenshot</span>
                  </div>
                )}
              </div>
            )}
          </div>
        );
      })}
    </div>
  );
}
