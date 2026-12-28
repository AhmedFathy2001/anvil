'use client';

import { useTileNavBoard } from '@/hooks/useTileNav';
import TileCell from './TileCell';
import { tileComingSoon } from '@/lib/pluginFeatureGate';
import { winChip } from '@/lib/tileWinWords';
import { isManualTile } from '@/lib/clogManual';
import { gridDims } from '@/lib/gridDims';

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
  /** How it's won (lib/tileWinWords): the hover card says "Most wins", "First to finish"… */
  compete?: string | null;
  firstOnly?: number | boolean | null;
  mission?: number | null;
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

interface BingoBoardProps {
  tiles: Tile[];
  /** Classic grid: the row count (and the column count when boardCols is unset). */
  boardSize: number;
  /** Classic grid columns (events.board_cols); null/absent = square. See lib/gridDims. */
  boardCols?: number | null;
  completions: Completion[];
  teams: Team[];
  activeTeamId?: number;
  interactive?: boolean;
  onTileClick?: (tileId: number) => void;
  dropProgress?: Map<number, { current: number; required: number }>;
  statProgress?: Map<number, { current: number; goal: number; statType?: string }>;
  expanded?: boolean;
  /** Drawn in a small slot on a wide screen (the landing): see TileCell. */
  compact?: boolean;
  pointsMode?: boolean;
  matchedTileIds?: Set<number> | null;
  /** Tiles only THIS viewer (staff) can see — members get a board without them. */
  staffOnlyTileIds?: Set<number> | null;
  /** Team view: teammates planning each tile (lib/tileClaims). */
  claimedBy?: Map<number, import('@/lib/tileClaimsView').ClaimMarker[]> | null;
  /** Board POSITIONS on a line the viewed team has completed (lib/bingoLines). */
  linePositions?: Set<number> | null;
  /** Board POSITIONS that would finish a line for the viewed team. */
  neededPositions?: Set<number> | null;
  /** Steady hover/focus on a tile: warm what its dialog needs. */
  onTileIntent?: (tileId: number) => void;
}

export default function BingoBoard({
  tiles,
  boardSize,
  boardCols,
  completions,
  teams,
  activeTeamId,
  interactive,
  onTileClick,
  dropProgress,
  statProgress,
  expanded,
  compact,
  pointsMode,
  matchedTileIds,
  staffOnlyTileIds,
  claimedBy,
  linePositions,
  neededPositions,
  onTileIntent,
}: BingoBoardProps) {
  const sortedTiles = [...tiles].sort((a, b) => a.position - b.position);
  const teamMap = new Map(teams.map((t) => [t.id, t]));
  const { cols } = gridDims({ boardSize, boardCols });
  // The dialog's Left / Right walk the grid in reading order, skipping tiles a filter dimmed.
  const nav = useTileNavBoard(onTileClick ? sortedTiles.filter((t) => !matchedTileIds || matchedTileIds.has(t.id)).map((t) => t.id) : []);

  return (
    <div
      {...nav}
      // The board fills its container (the page decides how wide that is), not a fixed cap inside it.
      className={`w-full overflow-x-auto overflow-y-hidden p-1.5 ${compact ? 'sm:p-2' : 'sm:p-4'} bg-brown-dark/50 rounded-xl border border-card-border`}
    >
      <div
        className={`grid gap-1 ${compact ? 'sm:gap-1.5' : 'sm:gap-2'}`}
        style={{
          gridTemplateColumns: `repeat(${cols}, minmax(0, 1fr))`,
          // Floor each cell at ~44px (incl. gap) so a large board stays tappable and legible on a
          // phone — it scrolls horizontally instead of shrinking cells into unreadable specks. On
          // wider screens the grid fills the container and cells expand evenly (1fr). A wide board
          // (any column count, lib/gridDims) scrolls the same way. Up to 7 across fits a phone whole:
          // at the old floor a 7x7 lost most of its last column with nothing to say it was there.
          minWidth: `${cols * (cols <= 7 ? 2.75 : 3.25)}rem`,
        }}
      >
      {sortedTiles.map((tile) => {
        const tileCompletions = completions
          .filter((c) => c.tileId === tile.id)
          .filter((c) => (activeTeamId ? c.teamId === activeTeamId : true))
          .map((c) => {
            const team = teamMap.get(c.teamId);
            return {
              teamId: c.teamId,
              teamName: team?.name || 'Unknown',
              color: team?.color || '#888',
            };
          });

        const progress = dropProgress?.get(tile.id);
        const tileStat = statProgress?.get(tile.id);

        return (
          <TileCell
            key={tile.id}
            label={tile.label}
            icon={tile.icon}
            completedBy={tileCompletions}
            interactive={interactive}
            onIntent={onTileIntent ? () => onTileIntent(tile.id) : undefined}
            onClick={onTileClick ? () => onTileClick(tile.id) : undefined}
            size={cols}
            tileType={tile.tileType}
            progress={progress}
            statProgress={tileStat}
            expanded={expanded}
            compact={compact}
            points={pointsMode && !tile.optional ? (tile.points ?? 1) : undefined}
            dimmed={matchedTileIds ? !matchedTileIds.has(tile.id) : false}
            manualOnly={isManualTile(tile)}
            comingSoon={tileComingSoon(tile).length > 0}
            win={winChip(tile)}
            staffOnly={staffOnlyTileIds?.has(tile.id) ?? false}
            claimedBy={claimedBy?.get(tile.id)}
            markersOnly={!activeTeamId}
            inLine={linePositions?.has(tile.position) ?? false}
            needed={neededPositions?.has(tile.position) ?? false}
          />
        );
      })}
      </div>
    </div>
  );
}
