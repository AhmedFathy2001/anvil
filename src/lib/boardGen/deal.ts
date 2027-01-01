// What both generators share: seeded luck, round amounts, and turning a dealt tile into a title, a price
// and the row the importer stores. Pure and small: the browser runs it on every tap.

import { ALL_BONUS, ladderPoints, levelPoints, priceTogether, roundPoints, XP_RATE } from '@/lib/contentLevels';
import type { TileCsvRow } from '@/lib/csvTiles';
import { DEFAULT_TIER_BANDS, type TierBand } from '@/lib/tileFilter';
import type { DealtTile, Pace, PoolTask } from './types';

export type Difficulty = 'easy' | 'mid' | 'hard';
export const DIFFICULTIES: { key: Difficulty; name: string; text: string }[] = [
  { key: 'easy', name: 'Relaxed', text: 'Things most players can do.' },
  { key: 'mid', name: 'Mixed', text: 'Something for everybody, with a few for your best players.' },
  { key: 'hard', name: 'Hard', text: 'Raids, the toughest bosses and clean, fast runs.' },
];

export const PACES: { key: Pace; name: string; text: string }[] = [
  { key: 'casual', name: 'Casual', text: 'Mid-level gear, plenty of breaks.' },
  { key: 'regular', name: 'Regular', text: 'A normal clan: decent gear, average trips.' },
  { key: 'sweaty', name: 'Sweaty', text: 'Max gear, tight trips, few deaths.' },
];
/** Hours for one of a task in a clan like this. */
export const timeOf = (task: Pick<PoolTask, 'hours' | 'strong' | 'casual'>, pace: Pace) => (pace === 'sweaty' ? task.strong : pace === 'casual' ? task.casual : task.hours);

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

const COUNTS = [1, 2, 3, 5, 8, 10, 15, 20, 25, 30, 40, 50, 75, 100, 150, 200, 250, 300, 400, 500, 750, 1000, 1500, 2000, 3000, 5000, 10000];
/** In thousands of XP. */
const XP = [50, 100, 250, 500, 750, 1000, 1500, 2000, 3000, 5000, 7500, 10000, 15000, 20000, 30000, 50000, 75000, 100000, 200000];

/** The round amounts a task can ask for, smallest first. One entry for things done once. */
export function amountsOf(task: PoolTask): readonly number[] {
  if (task.kind === 'xp') return XP;
  if (task.kind !== 'count') return [1];
  // "2 Zulrah kills" is not a tile. A raid or a clue is long enough to ask for one or two.
  return task.hours >= 0.15 ? COUNTS : COUNTS.filter((n) => n >= 5);
}

/** The most a host can ask for by typing it: 100,000 of something, or 2B XP. */
export const maxAmount = (task: PoolTask) => (task.kind === 'xp' ? 2_000_000 : task.kind === 'count' ? 100_000 : 1);

export function deal(task: PoolTask, n = 1, pace: Pace = 'regular'): DealtTile {
  return { task, n, hours: timeOf(task, pace) * n };
}

const xpText = (k: number) => (k >= 1000 ? `${(k / 1000).toLocaleString('en')}M` : `${k}k`);

export function amountText(task: PoolTask, n: number): string {
  return task.kind === 'xp' ? `${xpText(n)} XP` : n.toLocaleString('en');
}

export function titleOf({ task, n }: Pick<DealtTile, 'task' | 'n'>): string {
  if (task.kind === 'xp') return `${xpText(n)} ${task.label} XP`;
  if (task.amountIn === 'gp') return `${n.toLocaleString('en')}M of ${task.label}`;
  if (task.kind === 'count') return `${n.toLocaleString('en')} ${n === 1 ? (task.labelOne ?? task.label) : task.label}`;
  return task.label;
}

/** Past `pay` hours a drop's points climb slowly, so a Scythe is still worth more than the hilt beside it. */
export const paidHours = (hours: number, pay: number) => (hours <= pay ? hours : pay * (1 + 0.25 * Math.log2(hours / pay)));
/** What a drop is paid for in full where nothing says how long the event is. */
const DROP_PAY = 20;

/** A set's points: each piece at its own, and the bonus for all of them. Null for anything else. */
export function setPoints(t: PoolTask, pay = DROP_PAY): { pieces: number[]; bonus: number; total: number } | null {
  if (!t.pieces) return null;
  const hours = priceTogether(t.pieces.map((p) => paidHours(p.hours, pay)));
  const pieces = t.pieces.map((p, i) => levelPoints(hours[i], p.level, true, p.skill));
  const sum = pieces.reduce((a, x) => a + x, 0);
  const bonus = Math.max(5, roundPoints(sum * ALL_BONUS));
  return { pieces, bonus, total: sum + bonus };
}

/** How many bosses or raids a count asks for, all of them needed. */
export const partsOf = (t: PoolTask) => (t.amountIn === 'parts' ? (t.row.parts?.length ?? 1) : 1);

/** Player kills are easy to fake, so they never pay like the work beside them. */
const PVP_RATE = 0.6;
/**
 * One raid gives everybody in it a clear. Each of them still spends the time, so it isn't cut by the
 * party, but a clear in company is done sooner, with others to carry it and a chest at the end. A full
 * five pays about three quarters of what the same clears would alone, a duo nearly nine tenths.
 */
const COMPANY = 0.18;
const MOST_COMPANY = 5;
const companyRate = (party: number) => Math.min(MOST_COMPANY, Math.max(1, party)) ** -COMPANY;
/** Training pays more for its time than the easy bosses at its level: laps are XP by another name. */
export const rateOf = (t: PoolTask) => (t.kind === 'xp' || t.style === 'laps' ? XP_RATE : t.pvp ? PVP_RATE : t.mix === 'raids' ? companyRate(t.party ?? 1) : 1);

/** A clan's own task keeps the points the clan gave it. */
export const pointsOf = (t: DealtTile) => (t.task.kind === 'own' && t.task.row.points) || setPoints(t.task)?.total || (t.task.kind === 'count' || t.task.kind === 'xp'
  ? ladderPoints([t.task.hours * t.n], t.task.level, t.task.skill, partsOf(t.task), rateOf(t.task))[0]
  : levelPoints(t.task.hours * t.n, t.task.level, true, t.task.skill));

/** The row the tile importer stores. `points` only on a board that scores them. */
export function rowOf(t: DealtTile, points: number | null, pay?: number): TileCsvRow {
  const { row, kind, amountIn = 'stat', level } = t.task;
  // How hard it is travels with it, so a hard tile that pays little still reads as hard. A clan's own keeps its own.
  const tier = points != null && kind !== 'own' ? { tier: DEFAULT_TIER_BANDS[level - 1].key } : {};
  const goal: TileCsvRow = {};
  if (kind === 'xp') goal.statGoal = t.n * 1000;
  if (kind === 'count') {
    if (amountIn === 'stat') goal.statGoal = t.n;
    if (amountIn === 'required') goal.requiredAmount = t.n;
    if (amountIn === 'gp') goal.requiredAmount = t.n * 1_000_000;
    if (amountIn === 'parts') goal.parts = row.parts?.map((p) => ({ ...p, label: `${t.n.toLocaleString('en')} ${p.label}`, statGoal: t.n }));
    // A time Anvil can't work out travels with the tile, so the balance check agrees with the generator.
    if (row.effortConfig?.expectedHours) goal.effortConfig = { ...row.effortConfig, expectedHours: Math.max(0.1, Math.round((t.task.ordinary ?? t.task.hours) * t.n * 10) / 10) };
  }
  // A set's own points are its bonus; the pieces carry theirs.
  const set = points != null ? setPoints(t.task, pay) : null;
  if (set) return { ...row, label: titleOf(t), points: set.bonus, ...tier, parts: row.parts?.map((p, i) => ({ ...p, points: set.pieces[i] })) };
  return { ...row, ...goal, label: titleOf(t), ...(points != null ? { points, ...tier } : {}) };
}

/** A clan with tiers of its own: Anvil's six fall onto them in order, easiest to hardest. */
export function toClanTiers(rows: TileCsvRow[], bands: readonly Pick<TierBand, 'key' | 'min'>[]): TileCsvRow[] {
  const keys = [...bands].sort((a, b) => a.min - b.min).map((b) => b.key);
  const six = DEFAULT_TIER_BANDS.map((b) => b.key);
  if (!keys.length || six.every((k) => keys.includes(k))) return rows;
  return rows.map((r) => {
    const i = six.indexOf(r.tier ?? '');
    return i < 0 ? r : { ...r, tier: keys[Math.round((i / (six.length - 1)) * (keys.length - 1))] };
  });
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
