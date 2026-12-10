// Rectangular classic grids (lib/gridDims), their lines (lib/bingoLines) and resizing (lib/boardResize).
// Run: npx tsx --test tests/grid-dims.test.ts

import { test } from 'node:test';
import assert from 'node:assert/strict';

import { MAX_BOARD_TILES, gridCorner, gridDims, gridLabel, isSquareGrid, reshapeGridPositions, storedBoardCols, validateGrid } from '../src/lib/gridDims.ts';
import { boardLines, completedLines, lineProgress } from '../src/lib/bingoLines.ts';
import { planResize, type ResizeTile } from '../src/lib/boardResize.ts';
import { eventShapeBadge, eventTileCount } from '../src/lib/utils.ts';

test('gridDims: null or missing columns is square; boardSize is the rows', () => {
  assert.deepEqual(gridDims({ boardSize: 5 }), { cols: 5, rows: 5 });
  assert.deepEqual(gridDims({ boardSize: 5, boardCols: null }), { cols: 5, rows: 5 });
  assert.deepEqual(gridDims({ boardSize: 7, boardCols: 5 }), { cols: 5, rows: 7 });
  assert.deepEqual(gridDims({ boardSize: 4, boardCols: 0 }), { cols: 4, rows: 4 }, 'a bad column count reads as square');
  assert.equal(isSquareGrid(gridDims({ boardSize: 4, boardCols: 10 })), false);
  assert.equal(isSquareGrid(gridDims({ boardSize: 4 })), true);
  assert.equal(gridLabel({ cols: 10, rows: 4 }), '10×4');
});

test('storedBoardCols keeps null for a square', () => {
  assert.equal(storedBoardCols(5, 5), null);
  assert.equal(storedBoardCols(7, 5), 7);
});

test('validateGrid: any rectangle up to the tile cap, no 12 cap', () => {
  assert.deepEqual(validateGrid(4, 10), { ok: true, dims: { cols: 10, rows: 4 } });
  assert.deepEqual(validateGrid(20, undefined), { ok: true, dims: { cols: 20, rows: 20 } });
  assert.deepEqual(validateGrid(31, null), { ok: true, dims: { cols: 31, rows: 31 } });
  assert.equal(validateGrid(32, null).ok, false, '32×32 is over 1000 tiles');
  assert.equal(validateGrid(2, 500).ok, true);
  assert.equal(validateGrid(2, 501).ok, false);
  assert.equal(validateGrid(0, 5).ok, false);
  assert.equal(validateGrid(5, 0).ok, false);
  assert.equal(validateGrid(5, 2.5).ok, false);
  assert.equal(validateGrid('5', 5).ok, false);
  assert.equal(MAX_BOARD_TILES, 1000);
});

test('eventTileCount and the shape badge use columns × rows', () => {
  assert.equal(eventTileCount('bingo', 'tiles', 7, 5), 35);
  assert.equal(eventTileCount('bingo', 'tiles', 5), 25);
  assert.equal(eventTileCount('bingo', 'points', 30, null), 30);
  assert.equal(eventShapeBadge('bingo', 'tiles', 4, null, 10), '10×4');
  assert.equal(eventShapeBadge('bingo', 'tiles', 5, null, null), '5×5');
  assert.equal(eventShapeBadge('bingo', 'tiles', null, null, 10), 'Bingo');
});

test('a 5 wide, 3 tall board has 3 rows of 5, 5 columns of 3 and no diagonals', () => {
  const lines = boardLines({ cols: 5, rows: 3 });
  assert.equal(lines.filter((l) => l.key.startsWith('row-')).length, 3);
  assert.equal(lines.filter((l) => l.key.startsWith('col-')).length, 5);
  assert.equal(lines.filter((l) => l.key.startsWith('diag')).length, 0);
  assert.deepEqual(lines.find((l) => l.key === 'row-1')?.positions, [5, 6, 7, 8, 9]);
  assert.deepEqual(lines.find((l) => l.key === 'col-4')?.positions, [4, 9, 14]);
});

test('a square passed as dimensions keeps its diagonals, same as a side length', () => {
  assert.deepEqual(boardLines({ cols: 4, rows: 4 }), boardLines(4));
  assert.equal(boardLines({ cols: 4, rows: 4 }).filter((l) => l.key.startsWith('diag')).length, 2);
});

test('a single row or column still has its one line, and a 1×1 has none', () => {
  assert.deepEqual(boardLines({ cols: 4, rows: 1 }).map((l) => l.key), ['row-0']);
  assert.deepEqual(boardLines({ cols: 1, rows: 3 }).map((l) => l.key), ['col-0']);
  assert.deepEqual(boardLines({ cols: 1, rows: 1 }), []);
});

test('line progress on a tall board: a finished column of 4 and a row of 2', () => {
  // 2 wide, 4 tall: column 1 is 1, 3, 5, 7; row 0 is 0, 1.
  const owned = new Set([0, 1, 3, 5, 7]);
  const done = completedLines(lineProgress({ cols: 2, rows: 4 }, owned)).map((l) => l.key).sort();
  assert.deepEqual(done, ['col-1', 'row-0']);
  // Position 0 + 3 + ... would be the diagonal on a square; there is none here.
  assert.ok(!done.some((k) => k.startsWith('diag')));
});

test('reshapeGridPositions keeps row and column', () => {
  const m = reshapeGridPositions({ cols: 5, rows: 5 }, { cols: 7, rows: 3 });
  assert.equal(m.get(7), 5, 'row 1 col 0 moves from 5 to 7');
  assert.equal(m.get(11), 9, 'row 1 col 4 moves from 9 to 11');
  assert.equal(m.get(12), undefined, 'row 1 col 5 is new');
  assert.equal(m.size, 15);
});

test('gridCorner takes the top-left block of a wide board, in order', () => {
  const tiles = Array.from({ length: 40 }, (_, i) => ({ position: i }));
  const c = gridCorner(tiles, { cols: 20, rows: 2 }, 10, 10);
  assert.equal(c.cols, 10);
  assert.equal(c.rows, 2);
  assert.deepEqual(c.tiles.map((t) => t.position), [...Array.from({ length: 10 }, (_, i) => i), ...Array.from({ length: 10 }, (_, i) => 20 + i)]);
});

const cell = (id: number, position: number, written = false, mission = false): ResizeTile => ({
  id,
  position,
  label: written ? `Kill ${id}` : `Tile ${position + 1}`,
  mission,
  placeholder: !written,
});

test('resize grid: 3×3 to 4×3 keeps each tile at its row and column and adds a blank column', () => {
  const tiles = Array.from({ length: 9 }, (_, i) => cell(i + 1, i, true));
  const plan = planResize({ kind: 'grid', from: { cols: 3, rows: 3 }, to: { cols: 4, rows: 3 } }, tiles);
  assert.deepEqual(plan.blocked, []);
  assert.deepEqual(plan.deletes, []);
  // Row 1 (ids 4..6) moves from 3..5 to 4..6, row 2 (ids 7..9) from 6..8 to 8..10.
  assert.deepEqual(plan.moves, [
    { id: 4, position: 4 },
    { id: 5, position: 5 },
    { id: 6, position: 6 },
    { id: 7, position: 8 },
    { id: 8, position: 9 },
    { id: 9, position: 10 },
  ]);
  assert.deepEqual(plan.creates, [3, 7, 11]);
});

test('resize grid: shrinking drops blank cells, refuses written ones and names them', () => {
  const tiles = Array.from({ length: 9 }, (_, i) => cell(i + 1, i, i === 8));
  const refused = planResize({ kind: 'grid', from: { cols: 3, rows: 3 }, to: { cols: 2, rows: 2 } }, tiles);
  assert.deepEqual(refused.blocked, [{ id: 9, label: 'Kill 9', position: 8 }]);
  const blankOnly = Array.from({ length: 9 }, (_, i) => cell(i + 1, i, i === 0 || i === 4));
  const ok = planResize({ kind: 'grid', from: { cols: 3, rows: 3 }, to: { cols: 2, rows: 2 } }, blankOnly);
  assert.deepEqual(ok.blocked, []);
  assert.deepEqual(ok.deletes.sort((a, b) => a - b), [3, 6, 7, 8, 9]);
  assert.deepEqual(ok.moves, [{ id: 4, position: 2 }, { id: 5, position: 3 }]);
  assert.deepEqual(ok.creates, []);
});

test('resize grid: missions move past the new last cell and never fall off', () => {
  const tiles = [...Array.from({ length: 4 }, (_, i) => cell(i + 1, i)), cell(50, 4, true, true)];
  const plan = planResize({ kind: 'grid', from: { cols: 2, rows: 2 }, to: { cols: 3, rows: 2 } }, tiles);
  assert.ok(plan.moves.some((m) => m.id === 50 && m.position === 6));
  assert.deepEqual(plan.blocked, []);
  assert.deepEqual(plan.creates, [2, 5]);
});

test('resize list: grows at the end, shrinks only trailing blanks', () => {
  const tiles = [cell(1, 0, true), cell(2, 1), cell(3, 2)];
  const grow = planResize({ kind: 'list', from: 3, to: 5 }, tiles);
  assert.deepEqual(grow.creates, [3, 4]);
  assert.deepEqual(grow.moves, []);
  const shrink = planResize({ kind: 'list', from: 3, to: 1 }, tiles);
  assert.deepEqual(shrink.deletes, [2, 3]);
  assert.deepEqual(shrink.blocked, []);
  const refused = planResize({ kind: 'list', from: 3, to: 0 }, tiles);
  assert.deepEqual(refused.blocked.map((b) => b.id), [1]);
});
