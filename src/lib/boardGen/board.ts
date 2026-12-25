// Dealing a board: a bingo grid, a race track or a plain list. Fills the blank squares and leaves
// everything else alone.
//
// Three promises: no two tiles ask for the same thing, nothing takes longer than the event allows, and
// on a grid every row and column is about the same amount of work.

import type { ContentLevel } from '@/lib/contentLevels';
import { amountsOf, deal, seeded, shuffled, type Difficulty } from './deal';
import { MIXES, type BoardSquare, type DealtTile, type Mix, type PoolTask } from './types';

/** Hours a tile can take, short to long. */
export const BANDS: readonly [number, number][] = [[0.4, 2], [2, 6], [6, 16], [16, 75]];
/** Share of the tiles from each band. */
const SHARES: Record<Difficulty, number[]> = { easy: [0.6, 0.4, 0, 0], mid: [0.36, 0.42, 0.22, 0], hard: [0.12, 0.36, 0.4, 0.12] };
export const MAX_LEVEL: Record<Difficulty, ContentLevel> = { easy: 2, mid: 3, hard: 5 };

/** Longest tile worth asking for, by the event's length. */
export function maxHours(days: number): number {
  const points = [[1, 4], [2, 7], [7, 18], [14, 40], [30, 75]];
  if (days <= points[0][0]) return points[0][1];
  for (let i = 1; i < points.length; i++) {
    const [d0, h0] = points[i - 1];
    const [d1, h1] = points[i];
    if (days <= d1) return h0 + ((days - d0) / (d1 - d0)) * (h1 - h0);
  }
  return 75;
}

export interface BoardSettings {
  days: number;
  difficulty: Difficulty;
  /** 0 none, 1 some, 2 lots. */
  mix: Record<Mix, 0 | 1 | 2>;
  /** Draw from the clan's own library tasks too. */
  own: boolean;
  /** Families the host asked to leave out. */
  out: string[];
}

export const DEFAULT_MIX: BoardSettings['mix'] = { bosses: 2, slayer: 1, raids: 1, skilling: 1, clues: 1 };

export type Slot =
  | { kind: 'kept'; square: BoardSquare }
  | { kind: 'dealt'; tile: DealtTile; lock: boolean }
  | { kind: 'empty' };

const slotHours = (s: Slot) => (s.kind === 'dealt' ? s.tile.hours : s.kind === 'kept' ? (s.square.hours ?? 0) : 0);
export const slotFamilies = (s: Slot): string[] => (s.kind === 'dealt' ? [s.tile.task.family] : s.kind === 'kept' ? s.square.families : []);

/** Whether a tile suits the settings, whatever else is on the board. */
export function fits(t: DealtTile, s: BoardSettings): boolean {
  const { task } = t;
  if (s.out.includes(task.family) || t.hours > maxHours(s.days) || task.level > MAX_LEVEL[s.difficulty]) return false;
  return task.kind === 'own' ? s.own : task.star && s.mix[task.mix] > 0;
}

/** Every task at every amount. */
export function candidates(pool: readonly PoolTask[]): DealtTile[] {
  return pool.flatMap((task) => amountsOf(task).map((n) => deal(task, n)));
}

function pick(cands: DealtTile[], band: number, used: Map<string, number>, s: BoardSettings, rand: () => number): DealtTile | null {
  // The band asked for, then its neighbours. A family appears twice only when nothing new is left.
  for (const cap of [1, 2]) {
    for (const k of cap === 1 ? [band, band - 1, band + 1] : [band, band - 1, band + 1, band - 2, band + 2, band - 3, band + 3]) {
      if (!BANDS[k]) continue;
      const src = cands.filter((c) => c.hours >= BANDS[k][0] && c.hours < BANDS[k][1] && (used.get(c.task.family) ?? 0) < cap);
      if (!src.length) continue;
      // Kind of content first, then the boss or skill, then the amount: otherwise whatever has the most
      // entries in the pool would own the board.
      const kindOf = (c: DealtTile) => (c.task.kind === 'own' ? 'own' : c.task.mix);
      const kinds = [...new Set(src.map(kindOf))];
      const weights = kinds.map((m) => (m === 'own' ? 2 : s.mix[m] === 2 ? 3 : 1));
      let r = rand() * weights.reduce((a, x) => a + x, 0);
      const kind = kinds[weights.findIndex((w) => (r -= w) <= 0)] ?? kinds[0];
      const ofKind = src.filter((c) => kindOf(c) === kind);
      const families = [...new Set(ofKind.map((c) => c.task.family))];
      const family = families[Math.floor(rand() * families.length)];
      const tasks = [...new Set(ofKind.filter((c) => c.task.family === family).map((c) => c.task))];
      const task = tasks[Math.floor(rand() * tasks.length)];
      const sizes = ofKind.filter((c) => c.task === task);
      return sizes[Math.floor(rand() * sizes.length)];
    }
  }
  return null;
}

/** Row and column index lists of a grid. */
export function gridLines(grid: { rows: number; cols: number }): { rows: number[][]; cols: number[][] } {
  const span = (n: number) => Array.from({ length: n }, (_, i) => i);
  return {
    rows: span(grid.rows).map((r) => span(grid.cols).map((c) => r * grid.cols + c)),
    cols: span(grid.cols).map((c) => span(grid.rows).map((r) => r * grid.cols + c)),
  };
}

export const lineHours = (slots: readonly Slot[], line: number[]) => line.reduce((a, i) => a + (slots[i] ? slotHours(slots[i]) : 0), 0);

/** How uneven a set of lines is: 0 = every line the same work. */
const spread = (sums: number[]) => {
  const mean = sums.reduce((a, x) => a + x, 0) / sums.length;
  return sums.reduce((a, x) => a + (x - mean) ** 2, 0);
};

/** Fill every slot that is not the host's own tile and not locked. */
export function dealBoard(input: {
  slots: readonly Slot[];
  pool: readonly PoolTask[];
  settings: BoardSettings;
  shape: 'grid' | 'track' | 'list';
  grid: { rows: number; cols: number } | null;
  seed: number;
}): Slot[] {
  const { pool, settings, shape, grid } = input;
  const rand = seeded(input.seed);
  const slots: Slot[] = input.slots.map((s) => (s.kind === 'kept' || (s.kind === 'dealt' && s.lock) ? s : { kind: 'empty' }));
  const used = new Map<string, number>();
  for (const s of slots) for (const f of slotFamilies(s)) used.set(f, (used.get(f) ?? 0) + 1);

  const free = slots.flatMap((s, i) => (s.kind === 'empty' ? [i] : []));
  const cands = candidates(pool).filter((c) => fits(c, settings));
  const bands: number[] = [];
  let share = 0;
  SHARES[settings.difficulty].forEach((x, k) => {
    share += x;
    while (bands.length < Math.round(share * free.length)) bands.push(k);
  });
  // Longest first: long tiles have the fewest candidates.
  const dealt = bands.reverse().map((band): Slot => {
    const tile = pick(cands, band, used, settings, rand);
    if (!tile) return { kind: 'empty' };
    used.set(tile.task.family, (used.get(tile.task.family) ?? 0) + 1);
    return { kind: 'dealt', tile, lock: false };
  });

  if (shape === 'track') dealt.sort((a, b) => (a.kind === 'empty' ? 1 : b.kind === 'empty' ? -1 : slotHours(a) - slotHours(b)));
  const placed = shape === 'track' ? dealt : shuffled(dealt, rand);
  free.forEach((i, j) => (slots[i] = placed[j] ?? { kind: 'empty' }));

  if (shape === 'grid' && grid && free.length > 1) {
    const lines = gridLines(grid);
    const score = () => spread(lines.rows.map((l) => lineHours(slots, l))) + spread(lines.cols.map((l) => lineHours(slots, l)));
    let best = score();
    for (let q = 0; q < 1500; q++) {
      const i = free[Math.floor(rand() * free.length)];
      const j = free[Math.floor(rand() * free.length)];
      if (i === j) continue;
      [slots[i], slots[j]] = [slots[j], slots[i]];
      const now = score();
      if (now <= best) best = now;
      else [slots[i], slots[j]] = [slots[j], slots[i]];
    }
  }
  return slots;
}

/** Up to `limit` other tiles about as long as this one, none already on the board. */
export function swapsFor(tile: DealtTile, slots: readonly Slot[], pool: readonly PoolTask[], settings: BoardSettings, seed: number, limit = 4): DealtTile[] {
  const taken = new Set(slots.flatMap(slotFamilies));
  const near = candidates(pool).filter((c) => !taken.has(c.task.family) && c.hours > tile.hours * 0.7 && c.hours < tile.hours * 1.4 && fits(c, settings));
  const seen = new Set<string>();
  return shuffled(near, seeded(seed)).filter((c) => !seen.has(c.task.family) && seen.add(c.task.family)).slice(0, limit);
}
