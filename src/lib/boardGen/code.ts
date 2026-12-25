// A generated bingo board as a short text: the whole board travels in its link, so sharing one needs no
// account and nothing stored. "5x5.7m.k3f01e-…": the grid, the days and difficulty it was dealt for, then
// one piece per square (four characters for the task, the rest for the amount; "0" is a blank).
//
// Tasks are named by a hash of their id, so adding tasks never changes what an old link says. One that has
// left the pool reads as a blank.

import { amountsOf, deal, type Difficulty } from './deal';
import type { Slot } from './board';
import type { PoolTask } from './types';

export const MIN_SIDE = 3;
export const MAX_SIDE = 7;
/** Where a board waits while somebody signs in or sets up a clan (the New event form reads it). */
export const BOARD_COOKIE = 'anvil_board';
/** Browser only. Keeps the board for a week, or forgets it (null) once it has become an event. */
export function keepBoard(code: string | null): void {
  document.cookie = `${BOARD_COOKIE}=${code ?? ''}; path=/; max-age=${code ? 604800 : 0}; samesite=lax`;
}

const SPACE = 36 ** 4;
const LETTER: Record<Difficulty, string> = { easy: 'e', mid: 'm', hard: 'h' };

export function taskCode(id: string): string {
  let h = 0x811c9dc5;
  for (let i = 0; i < id.length; i++) h = Math.imul(h ^ id.charCodeAt(i), 0x01000193) >>> 0;
  return (h % SPACE).toString(36).padStart(4, '0');
}

export interface SharedBoard {
  grid: { rows: number; cols: number };
  days: number;
  difficulty: Difficulty;
  slots: Slot[];
}

export function encodeBoard({ grid, days, difficulty, slots }: SharedBoard): string {
  const tiles = slots.map((s) => (s.kind === 'dealt' ? taskCode(s.tile.task.id) + s.tile.n.toString(36) : '0'));
  return `${grid.cols}x${grid.rows}.${days}${LETTER[difficulty]}.${tiles.join('-')}`;
}

/** Null when it is not a board at all. */
export function decodeBoard(code: string | null | undefined, pool: readonly PoolTask[]): SharedBoard | null {
  const m = /^([3-7])x([3-7])\.(\d{1,2})([emh])\.([0-9a-z-]{1,600})$/.exec(code ?? '');
  if (!m) return null;
  const grid = { cols: Number(m[1]), rows: Number(m[2]) };
  const days = Math.min(30, Math.max(1, Number(m[3])));
  const byCode = new Map(pool.map((t) => [taskCode(t.id), t]));
  const parts = m[5].split('-').slice(0, grid.cols * grid.rows);
  const slots = Array.from({ length: grid.cols * grid.rows }, (_, i): Slot => {
    const task = byCode.get((parts[i] ?? '').slice(0, 4));
    const n = parseInt((parts[i] ?? '').slice(4), 36);
    // Only the round amounts the generator itself deals.
    return task && amountsOf(task).includes(n) ? { kind: 'dealt', tile: deal(task, n), lock: false } : { kind: 'empty' };
  });
  if (!slots.some((s) => s.kind === 'dealt')) return null;
  return { grid, days, difficulty: (Object.keys(LETTER) as Difficulty[]).find((d) => LETTER[d] === m[4])!, slots };
}
