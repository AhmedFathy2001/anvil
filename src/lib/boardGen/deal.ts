// What both generators share: seeded luck, round amounts, and turning a dealt tile into a title, a price
// and the row the importer stores. Pure and small: the browser runs it on every tap.

import { levelPoints } from '@/lib/contentLevels';
import type { TileCsvRow } from '@/lib/csvTiles';
import type { DealtTile, PoolTask } from './types';

export type Difficulty = 'easy' | 'mid' | 'hard';
export const DIFFICULTIES: { key: Difficulty; name: string; text: string }[] = [
  { key: 'easy', name: 'Relaxed', text: 'Shorter goals that most players can do.' },
  { key: 'mid', name: 'Mixed', text: 'Mostly steady goals, a few long ones for the grinders.' },
  { key: 'hard', name: 'Hard', text: 'Long grinds, rare drops and the hardest fights, for experienced clans.' },
];

/** The same seed deals the same board. */
export function seeded(seed: number): () => number {
  let s = seed | 0;
  return () => {
    s = (s + 0x6d2b79f5) | 0;
    let t = Math.imul(s ^ (s >>> 15), 1 | s);
    t = (t + Math.imul(t ^ (t >>> 7), 61 | t)) ^ t;
    return ((t ^ (t >>> 14)) >>> 0) / 4294967296;
  };
}
export const nextSeed = (seed: number) => (seed * 48271 + 11) % 2147483647;

export function shuffled<T>(list: readonly T[], rand: () => number): T[] {
  return list.map((x): [number, T] => [rand(), x]).sort((a, b) => a[0] - b[0]).map((x) => x[1]);
}

const COUNTS = [1, 2, 3, 5, 8, 10, 15, 20, 25, 30, 40, 50, 75, 100, 150, 200, 250, 300, 400, 500, 750, 1000, 1500, 2000];
/** In thousands of XP. */
const XP = [50, 100, 250, 500, 750, 1000, 1500, 2000, 3000, 5000, 7500, 10000, 15000, 20000];

/** The round amounts a task can ask for, smallest first. One entry for things done once. */
export function amountsOf(task: PoolTask): readonly number[] {
  if (task.kind === 'xp') return XP;
  if (task.kind !== 'count') return [1];
  // "2 Zulrah kills" is not a tile. A raid or a clue is long enough to ask for one or two.
  return task.hours >= 0.15 ? COUNTS : COUNTS.filter((n) => n >= 5);
}

export function deal(task: PoolTask, n = 1): DealtTile {
  return { task, n, hours: task.hours * n };
}

const xpText = (k: number) => (k >= 1000 ? `${k / 1000}M` : `${k}k`);

export function amountText(task: PoolTask, n: number): string {
  return task.kind === 'xp' ? `${xpText(n)} XP` : n.toLocaleString('en');
}

export function titleOf({ task, n }: Pick<DealtTile, 'task' | 'n'>): string {
  if (task.kind === 'xp') return `${xpText(n)} ${task.label} XP`;
  if (task.kind === 'count') return `${n.toLocaleString('en')} ${n === 1 ? (task.labelOne ?? task.label) : task.label}`;
  return task.label;
}

/** A clan's own task keeps the points the clan gave it. */
export const pointsOf = (t: DealtTile) => (t.task.kind === 'own' && t.task.row.points) || levelPoints(t.hours, t.task.level);

/** The row the tile importer stores. `points` only on a board that scores them. */
export function rowOf(t: DealtTile, points: number | null): TileCsvRow {
  const goal = t.task.kind === 'count' ? { statGoal: t.n } : t.task.kind === 'xp' ? { statGoal: t.n * 1000 } : {};
  return { ...t.task.row, ...goal, label: titleOf(t), ...(points != null ? { points } : {}) };
}

export function hoursText(h: number): string {
  if (h < 57.5 / 60) return `${Math.max(5, Math.round((h * 60) / 5) * 5)} min`;
  const r = h < 10 ? Math.round(h * 2) / 2 : Math.round(h);
  return `${r.toLocaleString('en')} h`;
}

export const TRACK_TEXT: Record<PoolTask['track'], string> = {
  hiscores: 'Read from the hiscores',
  plugin: 'The plugin sees it',
  screenshot: 'Needs a screenshot',
};
