'use client';

import { useMemo, useState } from 'react';
import BingoBoard from './BingoBoard';
import TileRaceBoard from './TileRaceBoard';
import LeaguesBoard from './LeaguesBoard';
import BoardStatusTabs, { type StatusFilter, type TileStatus } from './BoardStatusTabs';
import Select from './Select';
import { isTileRaceFormat } from '@/lib/utils';
import { deriveTileIcon } from '@/lib/tileIcons';
import { isManualTile } from '@/lib/clogManual';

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
  // Structured tracking config — used to derive a display icon when `icon` is unset
  // (the icon column is legacy; callers pass full API tiles so these ride along).
  trackedItemIds?: string | null;
  itemRequirements?: string | null;
  timedActivity?: string | null;
  targetNpcs?: string | null;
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

interface EventBoardProps {
  /** Event format — 'tilerace' renders the linear track, anything else the grid. */
  format?: string | null;
  tiles: Tile[];
  boardSize: number;
  /** Classic grid columns (events.board_cols); null/absent = square. See lib/gridDims. */
  boardCols?: number | null;
  completions: Completion[];
  teams: Team[];
  activeTeamId?: number;
  interactive?: boolean;
  onTileClick?: (tileId: number) => void;
  /** Steady hover/focus on a tile (grid and race boards): warm what its dialog needs. */
  onTileIntent?: (tileId: number) => void;
  dropProgress?: Map<number, { current: number; required: number; started?: boolean; combo?: import('@/lib/comboProgress').ComboView }>;
  statProgress?: Map<number, { current: number; goal: number; statType?: string }>;
  expanded?: boolean;
  pointsMode?: boolean;
  /** When set, tiles outside this set are de-emphasised (grid/track) or hidden (list). */
  matchedTileIds?: Set<number> | null;
  /** Show the complete/incomplete/in-progress status filter (mirrors the plugin). Default on. */
  showStatusFilter?: boolean;
  /**
   * Tiles this viewer can see but members can't (staff looking at a reveal-policy board before its
   * tiles open). Marked rather than hidden — staff still need to configure them, but the board
   * should not read as "this is what everyone sees".
   */
  staffOnlyTileIds?: Set<number> | null;
  /** Team view only: teammates planning each tile (lib/tileClaims). Never pass on a public board. */
  claimedBy?: Map<number, import('@/lib/tileClaimsView').ClaimMarker[]> | null;
  /** Classic boards only: the line overlay for whichever team the viewer is looking at. */
  linePositions?: Set<number> | null;
  neededPositions?: Set<number> | null;
  /** Difficulty bands, so a long points list can group under them. */
  tierBands?: import('@/lib/tileFilter').TierBand[];
  /** Tile race on the event page: the Race track card only (components/board/RaceEventSections has the rest). */
  raceLayout?: 'full' | 'track';
  /** The race map scales up to fill its box (the race track's fullscreen overlay). */
  raceFit?: boolean;
  raceLens?: number | null;
  /** Manage: how many teams play. A task list then says how many have each tile, instead of ticking it. */
  staffTeams?: number;
  staffNoun?: 'teams' | 'players';
  /** Manage, a drawn board: whether each tile is open, closed or not drawn yet. */
  tileState?: Map<number, 'open' | 'waiting' | 'closed'>;
}

/**
 * Renders the right board for an event's format. Drop-in replacement for BingoBoard —
 * pass the same props plus `format`. Keeps the format branch in one place so every
 * board surface (scoreboard, captain, player, admin) stays consistent.
 */
export default function EventBoard({
  format,
  boardSize,
  boardCols,
  pointsMode,
  tiles,
  showStatusFilter = true,
  raceLayout,
  raceFit,
  raceLens,
  onTileIntent,
  staffTeams,
  staffNoun,
  tileState,
  ...rest
}: EventBoardProps) {
  const { completions, activeTeamId, dropProgress, statProgress, matchedTileIds } = rest;
  const [statusFilter, setStatusFilter] = useState<StatusFilter>('all');
  const [closestFirst, setClosestFirst] = useState(false);

  // Per-tile completion status — mirrors the plugin's ClogTaskModel.statusOf: completed when the
  // (active team's) tile is claimed, else in-progress when any partial progress exists, else
  // not-started. Every surface already feeds EventBoard the completion + progress it needs, so this
  // one derivation gives every board the same status filter for free.
  const statusById = useMemo(() => {
    const completedSet = new Set(
      completions.filter((c) => (activeTeamId ? c.teamId === activeTeamId : true)).map((c) => c.tileId),
    );
    const m = new Map<number, TileStatus>();
    for (const t of tiles) {
      if (completedSet.has(t.id)) {
        m.set(t.id, 'completed');
      } else {
        const started = (dropProgress?.get(t.id)?.current ?? 0) > 0 || !!dropProgress?.get(t.id)?.started
          || (statProgress?.get(t.id)?.current ?? 0) > 0
          // A combo whose parts have moved, before any part is done.
          || !!dropProgress?.get(t.id)?.combo?.parts.some((p) => p.fraction > 0);
        m.set(t.id, started ? 'in_progress' : 'not_started');
      }
    }
    return m;
  }, [tiles, completions, activeTeamId, dropProgress, statProgress]);

  const counts = useMemo(() => {
    let inProgress = 0;
    let notStarted = 0;
    let completed = 0;
    for (const s of statusById.values()) {
      if (s === 'completed') completed++;
      else if (s === 'in_progress') inProgress++;
      else notStarted++;
    }
    return { all: statusById.size, open: inProgress + notStarted, inProgress, notStarted, completed };
  }, [statusById]);

  // Fold the status filter into whatever text/category/tier filter the surface already applied.
  const combinedMatched = useMemo(() => {
    if (statusFilter === 'all') return matchedTileIds ?? null;
    const statusSet = new Set<number>();
    for (const [id, s] of statusById) {
      if (statusFilter === 'open' ? s !== 'completed' : s === statusFilter) statusSet.add(id);
    }
    if (!matchedTileIds) return statusSet;
    return new Set([...statusSet].filter((id) => matchedTileIds.has(id)));
  }, [statusFilter, statusById, matchedTileIds]);

  // One derivation point for every board surface: tiles without an explicit icon get one
  // derived from their tracking config (item / skill / signature-reward / coins).
  const iconedTiles = tiles.map((t) => (t.icon ? t : { ...t, icon: deriveTileIcon(t) }));
  const boardRest = { ...rest, matchedTileIds: combinedMatched };

  const board = isTileRaceFormat(format) ? (
    <TileRaceBoard tiles={iconedTiles} {...boardRest} onTileIntent={onTileIntent} raceLayout={raceLayout} raceFit={raceFit} raceLens={raceLens} />
  ) : pointsMode ? (
    // Point Hunt (points scoring) renders as a task-list accordion, not a square grid —
    // so it isn't bound to a perfect-square tile count. The status map lets it sort
    // incomplete-first by default, like the plugin's collection-log list.
    <LeaguesBoard tiles={iconedTiles} {...boardRest} statusById={statusById} closestFirst={closestFirst} staffTeams={staffTeams} staffNoun={staffNoun} tileState={tileState} />
  ) : (
    <BingoBoard boardSize={boardSize} boardCols={boardCols} pointsMode={pointsMode} tiles={iconedTiles} {...boardRest} onTileIntent={onTileIntent} />
  );

  // The ✋ corner mark explains itself only on hover, which a phone never does. One visible line under
  // the grid, only on boards that have such tiles.
  const legend = isTileRaceFormat(format) || pointsMode || !tiles.some((t) => isManualTile(t)) ? null : (
    <p className="mt-2 text-xs text-text-muted">✋ needs a screenshot. Tap any tile to see how it counts.</p>
  );

  // Only worth showing once a board actually has some progress to sort by.
  const showTabs = showStatusFilter && tiles.length > 0 && (counts.completed > 0 || counts.inProgress > 0);
  if (!showTabs && !legend) return board;
  return (
    <div>
      {showTabs && (
        <div className="flex flex-wrap gap-x-2">
          <BoardStatusTabs value={statusFilter} onChange={setStatusFilter} counts={counts} />
          {/* The task list only — a grid's order IS its layout. */}
          {pointsMode && !isTileRaceFormat(format) && (
            <Select
              value={closestFirst ? 'closest' : 'board'}
              onChange={(v) => setClosestFirst(v === 'closest')}
              options={[
                { value: 'board', label: 'Board order' },
                { value: 'closest', label: 'Closest first' },
              ]}
              ariaLabel="Sort tiles"
              className="mb-3 sm:w-44"
            />
          )}
        </div>
      )}
      {board}
      {legend}
    </div>
  );
}
