// One format's board on the landing, drawn by that format's OWN component: the grid, the task list,
// the battleship sea, the elimination pool, the war map, the road. Fed a real public board
// (lib/landingShowcase) or that format's sample (lib/landingSamples), never a drawing of its own.
//
// Server component. The grid and list boards are the client components the event page uses;
// the sea and the pool render here with no JS; the map and the road are their boards' preview modes.

import BingoBoard from '@/components/BingoBoard';
import LeaguesBoard from '@/components/LeaguesBoard';
import { BattleshipSeaPreview } from '@/components/board/BattleshipSea';
import EliminationPool from '@/components/board/EliminationPool';
import TerritoryBoard from '@/components/board/TerritoryBoard';
import SnakesBoard from '@/components/board/SnakesBoard';
import type { TileStatus } from '@/components/BoardStatusTabs';
import { gridDims } from '@/lib/gridDims';
import { cropGrid, leadTeam } from '@/lib/landingShowcaseRules';
import type { ShowcaseBoard } from '@/lib/landingShowcaseTypes';

/** How big a slot the board is drawn into: the hero's panel, the hero on a phone, or a format card. */
export type BoardSize = 'hero' | 'phone' | 'card';

/** On a card the road stops after this many steps: two full rows at the card's size. */
const CARD_STEPS = 9;
/** On a card the sea is this many rows deep, . */
const CARD_SEA_ROWS = 4;

/** The most of a grid each slot shows. Past this the tile names stop fitting; the hero says how much it left out. */
export const GRID_CAP: Record<Exclude<BoardSize, 'card'>, { maxCols: number; maxRows: number }> = {
  hero: { maxCols: 5, maxRows: 5 },
  phone: { maxCols: 4, maxRows: 5 },
};

export default function ShowcaseBoardView({ board, size }: { board: ShowcaseBoard; size: BoardSize }) {
  const g = board.game;
  if (g?.kind === 'battleship') {
    // The first rival's waters, as a spectator sees them.
    const target = board.teams[1] ?? board.teams[0];
    const n = size === 'hero' ? g.n : Math.min(g.n, 6);
    const rows = size === 'card' ? Math.min(n, CARD_SEA_ROWS) : n;
    const squares = g.squares.filter((s) => s.cell % g.n < n && Math.floor(s.cell / g.n) < rows).map((s) => ({ ...s, cell: Math.floor(s.cell / g.n) * n + (s.cell % g.n) }));
    const remap = (cell: number) => (cell % g.n < n && Math.floor(cell / g.n) < rows ? Math.floor(cell / g.n) * n + (cell % g.n) : -1);
    return (
      <BattleshipSeaPreview
        n={n}
        rows={rows}
        squares={squares}
        shots={g.shots.map((s) => ({ ...s, cell: remap(s.cell) })).filter((s) => s.cell >= 0)}
        wrecks={g.wrecks.filter((w) => remap(w.ship.cell) >= 0 && fits(w.ship, g.n, n, rows)).map((w) => ({ ...w, ship: { ...w.ship, cell: remap(w.ship.cell) } }))}
        targetTeamId={target?.id ?? -1}
        flag={target?.color ?? '#8f8170'}
      />
    );
  }
  if (g?.kind === 'elimination') return <EliminationPool v={g} compact />;
  if (g?.kind === 'territory') return <TerritoryBoard eventId={board.eventId} initial={g.view} preview />;
  if (g?.kind === 'snakes') {
    const v = g.view;
    if (size !== 'card' || v.steps <= CARD_STEPS) return <SnakesBoard eventId={board.eventId} initial={v} preview />;
    // The opening stretch, ending on a step: the finish is further on, so none is drawn.
    const view = { ...v, steps: CARD_STEPS - 1, road: v.road.slice(0, CARD_STEPS), teams: v.teams.filter((t) => t.place == null && t.step <= CARD_STEPS).map((t) => ({ ...t, last: null })) };
    return <SnakesBoard eventId={board.eventId} initial={view} preview openEnded />;
  }

  if (board.pointsMode) {
    const done = new Set(board.completions.map((c) => c.tileId));
    const tiles = board.tiles.slice(0, 5);
    const statusById = new Map<number, TileStatus>(tiles.map((t) => [t.id, done.has(t.id) ? 'completed' : 'not_started']));
    return <LeaguesBoard tiles={tiles} completions={board.completions} teams={board.teams} statusById={statusById} />;
  }

  // A grid: the whole board, or its top-left corner when it is bigger than the slot shows.
  const { cols } = gridDims({ boardSize: board.boardSize, boardCols: board.boardCols });
  const { maxCols, maxRows } = GRID_CAP[size === 'phone' ? 'phone' : 'hero'];
  const tiles = cols > maxCols || Math.ceil(board.tiles.length / cols) > maxRows ? cropGrid(board.tiles, cols, maxCols, maxRows) : board.tiles;
  const shownCols = Math.min(cols, maxCols);
  const rows = Math.max(1, Math.ceil(tiles.length / shownCols));
  const ids = new Set(tiles.map((t) => t.id));
  const done = board.completions.filter((c) => ids.has(c.tileId));
  return (
    <BingoBoard
      // One team's view, the one in the lead: its finished tiles light up the way they do for its
      // own players. Every team's marker on every tile reads as noise at this size.
      activeTeamId={leadTeam(board.completions) ?? undefined}
      tiles={tiles}
      boardSize={rows}
      boardCols={shownCols}
      compact
      completions={done}
      teams={board.teams}
    />
  );
}

/** A wreck drawn on a cropped sea must sit wholly inside the crop. */
function fits(ship: { cell: number; len: number; vertical: boolean }, n: number, keepCols: number, keepRows: number): boolean {
  const r = Math.floor(ship.cell / n);
  const c = ship.cell % n;
  return ship.vertical ? r + ship.len <= keepRows && c < keepCols : c + ship.len <= keepCols && r < keepRows;
}

