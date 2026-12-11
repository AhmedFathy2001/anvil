// Resizing a board without losing its tiles (PATCH /api/events/:id action 'resize').
//
// change-mode rebuilds every tile blank; a resize keeps format, scoring, rules and every tile's config
// and only moves cells. Pure: the route reads the tiles, asks this for a plan, and applies it in one
// transaction.
//
//   • Classic grid (lib/gridDims): each board tile keeps its row and column. Old position
//     r*oldCols+c becomes r*newCols+c; new cells get a blank "Tile N"; cells that fall off the new
//     grid are deleted when blank, and the resize is refused when any of them has been written.
//   • List boards (points, race, ladder): boardSize is the tile count. Growing appends blanks after the
//     last tile; shrinking removes trailing tiles, under the same refusal rule.
//
// Missions (tiles.mission = 1) are board rows but not cells: they never count toward the size, never
// fall off, and on a grid move to just past the new last cell, in their old order. Combo parts and a
// race tile's easier options (child rows, parentTileId set) follow their parent's new position: the
// route does that by parent id, so they are not part of this plan.

import type { GridDims } from '@/lib/gridDims';

export interface ResizeTile {
  id: number;
  position: number;
  label: string;
  /** tiles.mission: 1 = a mission, outside the grid and the count. */
  mission: boolean;
  /** lib/placeholderTile isPlaceholderTile: an untouched "Tile N". */
  placeholder: boolean;
}

export type ResizeShape = { kind: 'grid'; from: GridDims; to: GridDims } | { kind: 'list'; from: number; to: number };

export interface ResizePlan {
  /** Tiles whose position changes (children follow their parent by id). */
  moves: { id: number; position: number }[];
  /** Positions to fill with a blank placeholder labelled `Tile ${position + 1}`. */
  creates: number[];
  /** Blank tiles that fall off the board. */
  deletes: number[];
  /** Written tiles that would fall off: when non-empty, refuse the resize and apply nothing. */
  blocked: { id: number; label: string; position: number }[];
}

export function planResize(shape: ResizeShape, boardTiles: ResizeTile[]): ResizePlan {
  const moves: ResizePlan['moves'] = [];
  const creates: number[] = [];
  const deletes: number[] = [];
  const blocked: ResizePlan['blocked'] = [];
  const cells = boardTiles.filter((t) => !t.mission).sort((a, b) => a.position - b.position || a.id - b.id);
  const missions = boardTiles.filter((t) => t.mission).sort((a, b) => a.position - b.position || a.id - b.id);
  const fallOff = (t: ResizeTile) => {
    if (t.placeholder) deletes.push(t.id);
    else blocked.push({ id: t.id, label: t.label, position: t.position });
  };

  if (shape.kind === 'grid') {
    const { from, to } = shape;
    const fromCols = Math.max(1, from.cols);
    const taken = new Set<number>();
    for (const t of cells) {
      const r = Math.floor(t.position / fromCols);
      const c = t.position % fromCols;
      const next = r * to.cols + c;
      // Off the new grid, or a second tile on a cell already kept (a board authored with a duplicate).
      if (r >= to.rows || c >= to.cols || taken.has(next)) {
        fallOff(t);
        continue;
      }
      taken.add(next);
      if (next !== t.position) moves.push({ id: t.id, position: next });
    }
    const total = to.cols * to.rows;
    for (let p = 0; p < total; p++) if (!taken.has(p)) creates.push(p);
    missions.forEach((m, i) => {
      if (m.position !== total + i) moves.push({ id: m.id, position: total + i });
    });
  } else {
    const target = Math.max(0, shape.to);
    if (cells.length > target) {
      for (const t of cells.slice(target)) fallOff(t);
    } else if (cells.length < target) {
      // After every board row, missions included, so nothing shares a position.
      const last = boardTiles.reduce((m, t) => Math.max(m, t.position), -1);
      for (let i = 0; i < target - cells.length; i++) creates.push(last + 1 + i);
    }
  }
  return { moves, creates, deletes, blocked };
}
