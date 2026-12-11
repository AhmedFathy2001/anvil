// The shape of a classic bingo grid.
//
// A classic grid used to be N×N, with `events.board_size` = N. It may now be any rectangle:
// `board_size` stays the ROW count and `events.board_cols` (0349) holds the column count, null when the
// board is square (cols = rows). Positions are row-major, so position p sits at row floor(p / cols),
// column p % cols. Every place that needs a classic grid's shape reads it through here.
//
// Pure and dependency-free so tests can import it without a database.

/** The most tiles any board may have, whatever its shape (the cap every other format uses too). */
export const MAX_BOARD_TILES = 1000;

/** The smallest a classic grid may be on either side. */
export const MIN_GRID_SIDE = 2;

export interface GridDims {
  cols: number;
  rows: number;
}

/** A classic grid's columns and rows. `boardCols` null/absent/invalid means square. */
export function gridDims(event: { boardSize: number; boardCols?: number | null }): GridDims {
  const rows = Math.max(0, Math.floor(event.boardSize || 0));
  const c = event.boardCols;
  const cols = typeof c === 'number' && Number.isInteger(c) && c > 0 ? c : rows;
  return { cols, rows };
}

/** True when the grid is as wide as it is tall: only then do the two diagonals count as lines. */
export function isSquareGrid(dims: GridDims): boolean {
  return dims.cols === dims.rows;
}

/** What to store in `events.board_cols` for a grid of this shape: null when it is square. */
export function storedBoardCols(cols: number, rows: number): number | null {
  return cols === rows ? null : cols;
}

/** "5×7" for a 5 wide, 7 tall board. */
export function gridLabel(dims: GridDims): string {
  return `${dims.cols}×${dims.rows}`;
}

/**
 * Checks a requested classic grid. `boardCols` may be absent (square). Returns the shape, or a
 * plain-English error. Each side is a positive whole number and the whole board is at most
 * MAX_BOARD_TILES tiles (the forms hold each side to MIN_GRID_SIDE; the API keeps allowing 1, as before).
 */
export function validateGrid(rows: unknown, boardCols: unknown): { ok: true; dims: GridDims } | { ok: false; error: string } {
  if (!Number.isInteger(rows) || (rows as number) < 1) return { ok: false, error: 'boardSize must be a positive integer' };
  if (boardCols != null && (!Number.isInteger(boardCols) || (boardCols as number) < 1)) {
    return { ok: false, error: 'boardCols must be a positive integer' };
  }
  const r = rows as number;
  const c = boardCols == null ? r : (boardCols as number);
  if (r * c > MAX_BOARD_TILES) {
    return { ok: false, error: `A board is capped at ${MAX_BOARD_TILES} tiles (${c}×${r} is ${r * c}).` };
  }
  return { ok: true, dims: { cols: c, rows: r } };
}

/**
 * Where an old grid's tiles land on a reshaped one, keeping each tile at its row and column.
 * Returns new position -> old position for every cell that existed on the old grid.
 */
export function reshapeGridPositions(from: GridDims, to: GridDims): Map<number, number> {
  const out = new Map<number, number>();
  const rows = Math.min(from.rows, to.rows);
  const cols = Math.min(from.cols, to.cols);
  for (let r = 0; r < rows; r++) for (let c = 0; c < cols; c++) out.set(r * to.cols + c, r * from.cols + c);
  return out;
}

/**
 * The top-left corner of a grid, at most `maxCols` by `maxRows`, in board order: what a small picture
 * of a big board draws (OG cards, reveal images) so its rows still line up. Tiles off the grid
 * (missions, past the last row) are left out.
 */
export function gridCorner<T extends { position: number }>(
  tiles: T[],
  dims: GridDims,
  maxCols: number,
  maxRows: number,
): { tiles: T[]; cols: number; rows: number } {
  const cols = Math.max(1, Math.min(maxCols, dims.cols));
  const rows = Math.max(1, Math.min(maxRows, dims.rows));
  const step = Math.max(1, dims.cols);
  const out = tiles
    .filter((t) => t.position >= 0 && t.position % step < cols && Math.floor(t.position / step) < rows)
    .sort((a, b) => a.position - b.position);
  return { tiles: out, cols, rows };
}
