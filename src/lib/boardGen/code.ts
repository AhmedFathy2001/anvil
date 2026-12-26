// A generated bingo board as a short text: the whole board travels in its link, so sharing one needs no
// account and nothing stored. "5x5.7m.k3f01e-…": the grid, the days and difficulty it was dealt for, then
// one piece per square (four characters for the task, the rest for the amount; "0" is a blank).
// A list has a letter and its length instead of a grid: "h20" is a Point Hunt, "r15" a Tile race, "d12" a
// Lucky draw. "7mg20" adds how much of it and the players on a team; a link without them is steady, for ten.
// "7mc" and "7mw" are a casual and a sweaty clan. A Hard board used to be timed for strong players, so a
// bare "h" still is, and "hr" is Hard for an ordinary clan.
//
// Tasks are named by a hash of their id, so adding tasks never changes what an old link says. One that has
// left the pool reads as a blank.

import { deal, maxAmount, type Difficulty } from './deal';
import { DEFAULT_TEAM, MAX_DAYS, MAX_TEAM, MUCH, MUCHES, type Much, type Slot } from './board';
import { BOARD_KINDS, KINDS, MAX_LIST, MIN_LIST, type BoardKind } from './kinds';
import type { Pace, PoolTask } from './types';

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
const PACE: Record<Pace, string> = { casual: 'c', regular: 'r', sweaty: 'w' };
const usualPace = (d: Difficulty): Pace => (d === 'hard' ? 'sweaty' : 'regular');

export function taskCode(id: string): string {
  let h = 0x811c9dc5;
  for (let i = 0; i < id.length; i++) h = Math.imul(h ^ id.charCodeAt(i), 0x01000193) >>> 0;
  return (h % SPACE).toString(36).padStart(4, '0');
}

export interface SharedBoard {
  kind: BoardKind;
  /** Null on a list. */
  grid: { rows: number; cols: number } | null;
  days: number;
  difficulty: Difficulty;
  much: Much;
  pace: Pace;
  team: number;
  slots: Slot[];
}

export function encodeBoard({ kind, grid, days, difficulty, much, pace, team, slots }: SharedBoard): string {
  const size = much === 'steady' && team === DEFAULT_TEAM ? '' : `${MUCH[much].code}${team}`;
  const tiles = slots.map((s) => (s.kind === 'dealt' ? taskCode(s.tile.task.id) + s.tile.n.toString(36) : '0'));
  return `${grid ? `${grid.cols}x${grid.rows}` : `${KINDS[kind].letter}${slots.length}`}.${days}${LETTER[difficulty]}${pace === usualPace(difficulty) ? '' : PACE[pace]}${size}.${tiles.join('-')}`;
}

/** Null when it is not a board at all. */
export function decodeBoard(code: string | null | undefined, pool: readonly PoolTask[]): SharedBoard | null {
  const m = /^(?:([3-7])x([3-7])|([hrd])(\d{1,2}))\.(\d{1,2})([emh])([crw])?(?:([lsgx])(\d{1,3}))?\.([0-9a-z-]{1,600})$/.exec(code ?? '');
  if (!m) return null;
  const kind = BOARD_KINDS.find((k) => KINDS[k].letter === (m[3] ?? ''))!;
  const grid = m[3] ? null : { cols: Number(m[1]), rows: Number(m[2]) };
  const count = grid ? grid.cols * grid.rows : Number(m[4]);
  if (!grid && (count < MIN_LIST || count > MAX_LIST)) return null;
  const days = Math.min(MAX_DAYS, Math.max(1, Number(m[5])));
  const difficulty = (Object.keys(LETTER) as Difficulty[]).find((d) => LETTER[d] === m[6])!;
  const much = MUCHES.find((k) => MUCH[k].code === m[8]) ?? 'steady';
  const pace = (Object.keys(PACE) as Pace[]).find((p) => PACE[p] === m[7]) ?? usualPace(difficulty);
  const team = m[9] ? Math.min(MAX_TEAM, Math.max(1, Number(m[9]))) : DEFAULT_TEAM;
  const byCode = new Map(pool.map((t) => [taskCode(t.id), t]));
  const parts = m[10].split('-').slice(0, count);
  const slots = Array.from({ length: count }, (_, i): Slot => {
    const task = byCode.get((parts[i] ?? '').slice(0, 4));
    const n = parseInt((parts[i] ?? '').slice(4), 36);
    return task && n >= 1 && n <= maxAmount(task) ? { kind: 'dealt', tile: deal(task, n, pace), lock: false } : { kind: 'empty' };
  });
  if (!slots.some((s) => s.kind === 'dealt')) return null;
  return { kind, grid, days, difficulty, much, pace, team, slots };
}
