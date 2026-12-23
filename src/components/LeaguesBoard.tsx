'use client';

import { useTileNavBoard } from '@/hooks/useTileNav';
import ClaimAvatars from '@/components/ClaimAvatars';

import { useState, useEffect, useRef } from 'react';
import ManualOnlyBadge from './ManualOnlyBadge';
import { isManualTile } from '@/lib/clogManual';
import { tileTierKey, tierColor, DEFAULT_TIER_BANDS, type TierBand } from '@/lib/tileFilter';
import { tierPointsOf, tileFullPoints } from '@/lib/boardScoring';
import { scoresPieces } from '@/lib/combo';
import type { TileStatus } from './BoardStatusTabs';
import type { ComboView } from '@/lib/comboProgress';
import { comboCellLine, comboPartLines, comboSegments } from '@/lib/comboPartView';
import ComboPartsBar from '@/components/board/ComboPartsBar';

interface Tile {
  id: number;
  position: number;
  label: string;
  icon?: string | null;
  description?: string | null;
  tileType?: string;
  requiredAmount?: number | null;
  trackedStat?: string | null;
  statGoal?: number | null;
  statType?: string | null;
  optional?: number | null;
  points?: number | null;
  trackedItemIds?: string | null;
  autoTrackDisabled?: number | null;
}

interface Completion {
  teamId: number;
  tileId: number;
}

interface Team {
  id: number;
  name: string;
  color: string;
}

interface LeaguesBoardProps {
  tiles: Tile[];
  completions: Completion[];
  teams: Team[];
  activeTeamId?: number;
  interactive?: boolean;
  onTileClick?: (tileId: number) => void;
  dropProgress?: Map<number, { current: number; required: number; combo?: ComboView }>;
  statProgress?: Map<number, { current: number; goal: number; statType?: string }>;
  expanded?: boolean;
  matchedTileIds?: Set<number> | null;
  /** Per-tile status — when present the list sorts incomplete-first (like the plugin). */
  statusById?: Map<number, TileStatus>;
  /** Tiles only THIS viewer (staff) can see — members get a board without them. */
  staffOnlyTileIds?: Set<number> | null;
  /** Team view: teammates planning each tile (lib/tileClaims). */
  claimedBy?: Map<number, import('@/lib/tileClaimsView').ClaimMarker[]> | null;
  /** Difficulty bands (admin-configured). A long board groups under them instead of running flat. */
  tierBands?: TierBand[];
  /** One flat list, the tiles nearest done on top (completed last) — instead of grouping by band. */
  closestFirst?: boolean;
  /** Manage: how many teams play. Each row then says how many have it, instead of a tick for any one team. */
  staffTeams?: number;
  staffNoun?: 'teams' | 'players';
  /** Manage, a drawn board: whether each tile is open, closed or not drawn yet. */
  tileState?: Map<number, 'open' | 'waiting' | 'closed'>;
}

const STATE_ORDER = { open: 0, waiting: 1, closed: 2 } as const;
const STATE_WORDS = { open: 'Open now', waiting: 'Not drawn yet', closed: 'Closed' } as const;

// Plugin parity: in-progress first, then not-started, then completed. Within a status group the
// board's own position order (difficulty / shuffle) is preserved.
const STATUS_ORDER: Record<TileStatus, number> = { in_progress: 0, not_started: 1, completed: 2 };

/**
 * Leagues-style board: a vertical task list (icon, title, points, progress, completion),
 * mirroring the in-game collection-log accordion. No grid — works for any tile count.
 */
export default function LeaguesBoard({
  tiles,
  completions,
  teams,
  activeTeamId,
  interactive,
  onTileClick,
  dropProgress,
  statProgress,
  expanded: wide,
  matchedTileIds,
  statusById,
  staffOnlyTileIds,
  claimedBy,
  tierBands = DEFAULT_TIER_BANDS,
  closestFirst = false,
  staffTeams,
  staffNoun = 'teams',
  tileState,
}: LeaguesBoardProps) {
  const visibleTiles = [...tiles].filter((t) => (matchedTileIds ? matchedTileIds.has(t.id) : true));

  // A 200-task board is a document, not a list: without a spine you scroll it looking for where the
  // 250-pointers start. Long boards group under their difficulty band (hardest first — that's where
  // the event is decided); short ones keep the plugin's incomplete-first order exactly as it was.
  const bandOrder = [...tierBands].sort((a, b) => b.min - a.min);
  const bandIndex = new Map(bandOrder.map((b, i) => [b.key, i]));
  const grouped = !closestFirst && visibleTiles.length > 40 && bandOrder.length > 1;
  // How far along a tile is, 0..1 — its count against the goal, drop or KC/XP alike.
  const fraction = (id: number) => {
    const d = dropProgress?.get(id);
    if (d) return d.current / Math.max(1, d.required);
    const s = statProgress?.get(id);
    return s ? s.current / Math.max(1, s.goal) : 0;
  };

  const sorted = visibleTiles.sort((a, b) => {
    if (grouped) {
      const ta = bandIndex.get(tileTierKey(tierPointsOf(a), tierBands) ?? '') ?? 99;
      const tb = bandIndex.get(tileTierKey(tierPointsOf(b), tierBands) ?? '') ?? 99;
      if (ta !== tb) return ta - tb;
    }
    if (staffTeams != null && !closestFirst) {
      const oa = STATE_ORDER[tileState?.get(a.id) ?? 'open'];
      return oa - STATE_ORDER[tileState?.get(b.id) ?? 'open'] || a.position - b.position;
    }
    const sa = statusById ? STATUS_ORDER[statusById.get(a.id) ?? 'not_started'] : 0;
    const sb = statusById ? STATUS_ORDER[statusById.get(b.id) ?? 'not_started'] : 0;
    if (closestFirst) {
      const doneA = sa === STATUS_ORDER.completed ? 1 : 0;
      const doneB = sb === STATUS_ORDER.completed ? 1 : 0;
      return doneA - doneB || fraction(b.id) - fraction(a.id) || a.position - b.position;
    }
    return sa - sb || a.position - b.position;
  });

  // Per-band totals for the headers — counted over the WHOLE board, not just the page in view, so
  // "12 of 30 done" doesn't change as you scroll.
  const bandStats = new Map<string, { done: number; total: number; points: number }>();
  for (const t of tiles) {
    const key = tileTierKey(tierPointsOf(t), tierBands) ?? '';
    const row = bandStats.get(key) ?? { done: 0, total: 0, points: 0 };
    row.total++;
    if (statusById?.get(t.id) === 'completed') row.done++;
    else row.points += tileFullPoints(t);
    bandStats.set(key, row);
  }
  const teamMap = new Map(teams.map((t) => [t.id, t]));
  // The dialog's Left / Right follow the list as sorted and filtered (every page, not just the loaded one).
  const nav = useTileNavBoard(onTileClick ? sorted.map((t) => t.id) : []);
  const [expanded, setExpanded] = useState<Set<number>>(new Set());

  // A points/task board can carry 150+ tiles — render them in pages so the list isn't a wall.
  // Only long lists page (short ones render whole); reset to the first page whenever the filtered
  // set changes size so a newly-applied filter starts from the top.
  const PAGE_SIZE = 30;
  const paginated = sorted.length > 50;
  const [visibleCount, setVisibleCount] = useState(PAGE_SIZE);
  useEffect(() => {
    setVisibleCount(PAGE_SIZE);
  }, [sorted.length]);
  const visible = paginated ? sorted.slice(0, visibleCount) : sorted;
  const remaining = sorted.length - visible.length;

  // Infinite scroll: reveal the next page whenever the sentinel scrolls near the viewport, instead
  // of a "show more" click. rootMargin pre-loads ahead of the fold so scrolling stays smooth; the
  // observer re-arms each time `remaining` changes and disconnects once the list is fully shown.
  const sentinelRef = useRef<HTMLDivElement | null>(null);
  useEffect(() => {
    // Manage has more under the list, so there it grows by a button instead of running away.
    if (!paginated || remaining <= 0 || staffTeams != null) return;
    const el = sentinelRef.current;
    if (!el) return;
    const io = new IntersectionObserver(
      (entries) => {
        if (entries[0]?.isIntersecting) setVisibleCount((c) => Math.min(c + PAGE_SIZE, sorted.length));
      },
      { rootMargin: '600px 0px' },
    );
    io.observe(el);
    return () => io.disconnect();
  }, [paginated, remaining, sorted.length, staffTeams]);

  function toggle(id: number) {
    setExpanded((prev) => {
      const next = new Set(prev);
      if (next.has(id)) next.delete(id);
      else next.add(id);
      return next;
    });
  }

  return (
    <div {...nav} className={`w-full ${wide ? 'mx-auto max-w-5xl' : ''}`}>
      <div className="bg-brown-dark/50 rounded-xl border border-card-border divide-y divide-card-border overflow-hidden">
      {visible.map((tile, visibleIndex) => {
        const bandKey = tileTierKey(tierPointsOf(tile), tierBands) ?? '';
        const prevBandKey =
          visibleIndex > 0 ? tileTierKey(tierPointsOf(visible[visibleIndex - 1]), tierBands) ?? '' : null;
        const bandHeader =
          grouped && bandKey !== prevBandKey ? bandOrder.find((b) => b.key === bandKey) ?? null : null;
        const stats = bandStats.get(bandKey);
        const tileCompletions = completions
          .filter((c) => c.tileId === tile.id)
          .filter((c) => (activeTeamId ? c.teamId === activeTeamId : true))
          .map((c) => teamMap.get(c.teamId))
          .filter((t): t is Team => !!t);
        const claims = tileCompletions.length;
        const done = staffTeams == null && claims > 0;
        const state = tileState?.get(tile.id);

        const prog = dropProgress?.get(tile.id);
        const stat = statProgress?.get(tile.id);
        // The row's own progress line. A done row needs none, and neither does a one-off ("0/1").
        const pct = done || (prog && prog.required <= 1 && !stat)
          ? null
          : prog
          ? Math.min(100, Math.round((prog.current / Math.max(1, prog.required)) * 100))
          : stat
            ? Math.min(100, Math.round((stat.current / Math.max(1, stat.goal)) * 100))
            : null;
        // A combo: one segment per part, each filled to that part's own progress (lib/comboPartView).
        const combo = !done && prog?.combo?.parts.length ? prog.combo : null;
        const isOpen = expanded.has(tile.id);
        // Staff see the whole board on a reveal-policy event, which made an armed board look
        // identical to a fully-revealed one. Mark what members can't see yet.
        const staffOnly = staffOnlyTileIds?.has(tile.id) ?? false;
        // A teammate has called it: the whole row says so, not just a pair of initials beside the
        // title, so scanning the list for "free" tiles doesn't mean reading every row.
        const claimers = !done ? claimedBy?.get(tile.id) ?? [] : [];
        const claimed = claimers.length > 0;
        const claimedByMe = claimers.some((c) => c.mine);

        return (
          <div
            key={tile.id}
            className={`border-l-4 ${
              claimed ? (claimedByMe ? 'border-l-gold bg-gold/[0.06]' : 'border-l-sky-400 bg-sky-500/[0.07]') : 'border-l-transparent'
            } ${done ? 'bg-accent-green/5' : ''} ${staffOnly ? 'bg-brown-dark/40' : ''}`}
          >
            {bandHeader && (
              <div className="sticky top-0 z-[1] flex items-center gap-2.5 border-b border-card-border bg-brown-dark/95 px-3 py-1.5 backdrop-blur">
                <span
                  className="h-2 w-2 rounded-full"
                  style={{ backgroundColor: tierColor(bandOrder.length - 1 - (bandIndex.get(bandHeader.key) ?? 0), bandOrder.length) }}
                  aria-hidden
                />
                <span className="text-xs font-bold">{bandHeader.label}</span>
                {stats && (
                  <span className="ml-auto text-[11px] text-text-muted">
                    {stats.done}/{stats.total} done
                    {stats.points > 0 && <>, {stats.points.toLocaleString()} pts left</>}
                  </span>
                )}
              </div>
            )}
            <div className={`flex items-center gap-3 px-3 py-2.5 ${staffOnly ? 'opacity-60' : ''}`}>
              {/* Icon */}
              <div className="w-9 h-9 shrink-0 flex items-center justify-center rounded bg-brown-dark/60 border border-card-border">
                {tile.icon ? (
                  // eslint-disable-next-line @next/next/no-img-element
                  <img src={tile.icon} alt="" className="max-w-7 max-h-7" />
                ) : (
                  <span className="text-text-muted text-xs">#{tile.position + 1}</span>
                )}
              </div>

              {/* Title + click target */}
              <button
                type="button"
                onClick={onTileClick ? () => onTileClick(tile.id) : undefined}
                className={`flex-1 min-w-0 text-left transition-colors ${
                  onTileClick ? 'cursor-pointer' : 'cursor-default'
                } ${interactive ? 'hover:text-gold' : ''}`}
              >
                <div className="flex items-center gap-2">
                  <span className={`text-sm font-medium truncate ${done ? 'text-accent-green-light' : 'text-foreground'}`}>
                    {tile.label}
                  </span>
                  {done && <span className="text-accent-green-light text-xs shrink-0">✓</span>}
                  {claimed && (
                    <>
                      <ClaimAvatars claims={claimers} size="sm" />
                      <span
                        className={`shrink-0 rounded px-1.5 py-0.5 text-[10px] font-semibold uppercase tracking-wide ${
                          claimedByMe ? 'border border-gold/40 bg-gold/15 text-gold' : 'border border-sky-400/40 bg-sky-500/15 text-sky-200'
                        }`}
                      >
                        {claimedByMe
                          ? claimers.length > 1 ? `You + ${claimers.length - 1}` : 'You’re on it'
                          : `Claimed by ${claimers[0].name}${claimers.length > 1 ? ` +${claimers.length - 1}` : ''}`}
                      </span>
                    </>
                  )}
                  {staffOnly && (
                    <span
                      className="shrink-0 text-[10px] uppercase tracking-wide rounded px-1.5 py-0.5 border border-gold/30 bg-gold/10 text-gold"
                      title="Not revealed yet — you can see this because you're staff. Members don't."
                    >
                      Staff only
                    </span>
                  )}
                  {isManualTile(tile) && <ManualOnlyBadge compact byStaff={!!tile.autoTrackDisabled} className="shrink-0" />}
                </div>
                {staffTeams != null && (
                  <span className="mt-0.5 block text-xs text-text-muted">
                    {state && <span className={state === 'open' ? 'text-accent-green-light' : ''}>{STATE_WORDS[state]}, </span>}
                    {claims === 0 ? (state ? 'nobody has it' : 'Nobody has it yet') : `${claims.toLocaleString()} of ${staffTeams.toLocaleString()} ${staffNoun}`}
                  </span>
                )}
                {combo && (
                  <div className="mt-1 flex items-center gap-2" title={comboPartLines(combo).map((p) => `${p.label}: ${p.text}`).join('\n')}>
                    <ComboPartsBar segments={comboSegments(combo)} className="h-1.5 flex-1 max-w-[180px] rounded-full overflow-hidden" label={`${comboCellLine(combo)}: ${comboPartLines(combo).map((p) => `${p.label} ${p.text}`).join('; ')}`} />
                    <span className="text-[10px] text-text-muted">{comboCellLine(combo)}</span>
                  </div>
                )}
                {!combo && pct !== null && (
                  <div className="mt-1 flex items-center gap-2">
                    <div className="h-1.5 flex-1 max-w-[180px] bg-brown-dark rounded-full overflow-hidden">
                      <div className="h-full bg-gold/80 rounded-full" style={{ width: `${pct}%` }} />
                    </div>
                    <span className="text-[10px] text-text-muted">
                      {prog ? `${prog.current}/${prog.required}` : `${stat!.current.toLocaleString()}/${stat!.goal.toLocaleString()}`}
                    </span>
                  </div>
                )}
              </button>

              {/* Completion team dots */}
              {!activeTeamId && claims > 0 && (staffTeams == null || claims <= 5) && (
                <div className="flex -space-x-1 shrink-0">
                  {tileCompletions.slice(0, 5).map((t) => (
                    <span
                      key={t.id}
                      className="w-3 h-3 rounded-full border border-brown-dark"
                      style={{ backgroundColor: t.color }}
                      title={t.name}
                    />
                  ))}
                </div>
              )}

              {/* Points */}
              {!tile.optional && !scoresPieces(tile) && (
                <span className="text-xs font-semibold px-2 py-0.5 rounded-full bg-purple-500/15 text-purple-300 shrink-0">
                  {tile.points ?? 1} pt{(tile.points ?? 1) !== 1 ? 's' : ''}
                </span>
              )}
              {/* "Score each piece" (lib/combo): the whole set's worth, the set bonus named on hover. */}
              {!tile.optional && scoresPieces(tile) && (
                <span
                  className="text-xs font-semibold px-2 py-0.5 rounded-full bg-purple-500/15 text-purple-300 shrink-0"
                  title={(tile.points ?? 0) > 0 ? `Each piece scores its own points, plus a set bonus of ${tile.points}` : 'Each piece scores its own points'}
                >
                  {tileFullPoints(tile)} pts{(tile.points ?? 0) > 0 ? `, set +${tile.points}` : ''}
                </span>
              )}
              {tile.optional ? (
                <span className="text-[10px] px-1.5 py-0.5 rounded-full bg-yellow-500/15 text-yellow-400 shrink-0">Optional</span>
              ) : null}

              {/* Expand description */}
              {tile.description && (
                <button
                  type="button"
                  onClick={() => toggle(tile.id)}
                  className="text-text-muted hover:text-foreground text-sm shrink-0 w-9 h-9 -my-2 flex items-center justify-center"
                  aria-label={isOpen ? 'Collapse' : 'Expand'}
                >
                  {isOpen ? '▾' : '▸'}
                </button>
              )}
            </div>
            {isOpen && tile.description && (
              <p className="px-3 pb-2.5 -mt-1 text-xs text-text-muted leading-relaxed pl-[60px]">{tile.description}</p>
            )}
          </div>
        );
      })}
      {sorted.length === 0 && (
        <div className="px-3 py-6 text-center text-sm text-text-muted">
          {matchedTileIds ? 'No tiles match this filter.' : 'No tiles yet.'}
        </div>
      )}
      </div>
      {paginated && remaining > 0 && staffTeams != null && (
        <button
          type="button"
          onClick={() => setVisibleCount((c) => c + PAGE_SIZE)}
          className="mt-3 min-h-11 w-full rounded-lg border border-card-border text-sm text-text-muted transition-colors hover:border-gold/50 hover:text-gold"
        >
          Show {Math.min(PAGE_SIZE, remaining)} more, {remaining} left
        </button>
      )}
      {paginated && remaining > 0 && staffTeams == null && (
        <div ref={sentinelRef} className="mt-3 py-3 text-center text-xs text-text-muted" aria-hidden>
          Loading more… <span className="text-text-muted/70">{remaining} left</span>
        </div>
      )}
    </div>
  );
}
