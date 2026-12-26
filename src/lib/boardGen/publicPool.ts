// The task pool for anybody: Anvil's own rates, no clan's. It only changes with a release, so it is
// built once. Server side.

import { buildPool } from './pool';
import { pointsOf, rowOf, titleOf } from './deal';
import { KINDS } from './kinds';
import type { SharedBoard } from './code';
import type { PoolTask } from './types';
import type { EventPreset } from '@/lib/eventPresets';

let full: PoolTask[] | null = null;
/** Everything with a time. Only the starred ones get dealt; the rest are there to be searched for. */
export function publicPool(): PoolTask[] {
  return (full ??= buildPool());
}

let light: PoolTask[] | null = null;
/** The same for the browser, without the import rows: a board goes back to the server as its code. */
export function browserPool(): PoolTask[] {
  return (light ??= publicPool().map((t) => ({ ...t, row: {}, region: '' })));
}

/** A generated board as something the New event form can start from. */
export function presetOfBoard(board: SharedBoard): EventPreset {
  const rows = board.slots.map((s, i) => (s.kind === 'dealt' ? rowOf(s.tile, KINDS[board.kind].points ? pointsOf(s.tile) : null) : { label: `Tile ${i + 1}` }));
  return {
    key: 'generated',
    label: 'The board you generated',
    blurb: board.slots.flatMap((s) => (s.kind === 'dealt' ? [titleOf(s.tile)] : [])).slice(0, 3).join(', ') + ' and more',
    emoji: '▦',
    mode: board.kind,
    size: board.grid ? board.grid.rows : board.slots.length,
    cols: board.grid?.cols ?? null,
    csv: { rows, labels: rows.map((r) => r.label ?? '') },
  };
}
