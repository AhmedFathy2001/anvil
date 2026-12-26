// Dealing a Point Hunt: hundreds of tiles as ladders. Each boss, skill and raid version is one group with
// rising steps (10, 25, 50 kills) and its drops. A later step pays only for the extra work, and no group
// holds more than a small share of the points, so nobody wins by camping one boss.

import { levelPoints, type ContentLevel } from '@/lib/contentLevels';
import { activePlayers } from './board';
import { amountsOf, deal, seeded, shuffled, timeOf, type Difficulty } from './deal';
import type { DealtTile, Pace, PoolTask, TaskKind } from './types';

export interface LadderGroup {
  group: string;
  name: string;
  /** What the steps count; null for a group that only holds drops or one-off feats. */
  task: PoolTask | null;
  /** Amounts, smallest first. */
  steps: number[];
  extras: PoolTask[];
  lock: boolean;
}

export type LadderKind = Exclude<TaskKind, 'own'>;
export const LADDER_KINDS: { key: LadderKind; name: string }[] = [
  { key: 'count', name: 'Bosses, raids and clues' },
  { key: 'xp', name: 'Skills' },
  { key: 'feat', name: 'One-off feats' },
  { key: 'drop', name: 'Drops' },
];

export interface LadderSettings {
  days: number;
  /** Players on a team. */
  team: number;
  /** Steps per ladder. */
  steps: number;
  /** Tiles wanted from each level, level 1 first. */
  perLevel: number[];
  kinds: Record<LadderKind, boolean>;
  /** Groups the host asked to leave out. */
  out: string[];
  /** Families the board already covers. */
  taken: string[];
}

/** Past this many days a hunt gets more tiles, not longer ones. */
const MAX_LONG = 60;

const LEVEL_SHARES: Record<Difficulty, number[]> = {
  easy: [0.55, 0.38, 0.07, 0, 0],
  mid: [0.34, 0.33, 0.23, 0.07, 0.03],
  hard: [0.15, 0.24, 0.31, 0.17, 0.13],
};

export function levelSplit(difficulty: Difficulty, count: number): number[] {
  const out = LEVEL_SHARES[difficulty].map((x) => Math.round(x * count));
  out[0] += count - out.reduce((a, x) => a + x, 0);
  return out;
}

/**
 * The pool at a clan's pace: everything here reads `hours`, so a sweaty clan climbs further in the same
 * time. Points follow, and only compare with each other. `ordinary` keeps what the tile itself records.
 */
export const pacedPool = (pool: readonly PoolTask[], pace: Pace): PoolTask[] =>
  pace === 'regular' ? [...pool] : pool.map((t) => ({ ...t, hours: timeOf(t, pace), ordinary: t.hours }));

/** The top of a ladder, in hours, for an event this long and a team this size. Ten players a team is the yardstick. */
export const topHours = (days: number, team = 10) =>
  Math.max(3, Math.min(28, days) + Math.max(0, Math.min(MAX_LONG, days) - 28) * 0.5) * Math.min(2, Math.max(0.6, Math.sqrt(activePlayers({ days, team }) / activePlayers({ days, team: 10 }))));

/** Hours a drop is paid for at most. Past this it is luck, not work. */
const DROP_PAY_HOURS = 20;
const DROPS_PER_GROUP = [2, 5];

export interface Rung extends DealtTile {
  /** Hours this step adds over the one before. */
  extra: number;
  points: number;
}

export function rungsOf(g: LadderGroup): Rung[] {
  const { task } = g;
  if (!task) return [];
  return g.steps.map((n, i) => {
    const t = deal(task, n);
    const extra = i ? t.hours - g.steps[i - 1] * task.hours : t.hours;
    return { ...t, extra, points: levelPoints(extra, task.level, i === 0) };
  });
}

export const extraPoints = (t: PoolTask) => levelPoints(Math.min(t.hours, DROP_PAY_HOURS), t.level);
export const groupPoints = (g: LadderGroup) => rungsOf(g).reduce((a, r) => a + r.points, 0) + g.extras.reduce((a, t) => a + extraPoints(t), 0);
export const groupSize = (g: LadderGroup) => g.steps.length + g.extras.length;
export const groupLevel = (g: LadderGroup): ContentLevel => g.task?.level ?? (Math.max(...g.extras.map((e) => e.level)) as ContentLevel);

/** A drop most teams won't see in the time: under even odds with someone on it eight hours a day. */
export const isLongShot = (t: PoolTask, days: number) => t.kind === 'drop' && 1 - Math.exp(-(days * 8) / t.hours) < 0.5;

function ladder(task: PoolTask, steps: number, longest: number, rand: () => number): number[] {
  const amounts = amountsOf(task);
  // Most ladders stay short; one in a few runs to the length of the event.
  const top = longest * (0.15 + 0.85 * rand() ** 2);
  const low = Math.max(0.35, task.hours * (task.level > 3 ? 1 : 3) * (task.kind === 'xp' ? 0 : 1), top / 2.8 ** (steps - 1));
  const high = Math.max(top, low * 1.5);
  const out: number[] = [];
  for (let i = 0; i < steps; i++) {
    const want = low * (high / low) ** (steps === 1 ? 0.5 : i / (steps - 1));
    const n = amounts.reduce((a, x) => (Math.abs(x * task.hours - want) < Math.abs(a * task.hours - want) ? x : a), amounts[0]);
    if (!out.includes(n) && n * task.hours <= longest * 2.2) out.push(n);
  }
  return out.sort((a, b) => a - b);
}

/** The next step up a ladder, or null when it would run past the event. */
export function nextStep(g: LadderGroup, s: Pick<LadderSettings, 'days' | 'team'>, factor = 1.4): number | null {
  if (!g.task || !g.steps.length) return null;
  const n = amountsOf(g.task).find((x) => x >= g.steps[g.steps.length - 1] * factor);
  return n != null && n * g.task.hours <= topHours(s.days, s.team) * 2.5 ? n : null;
}

/** Every step one size up or down; null when an end is reached. */
export function shiftSteps(g: LadderGroup, by: 1 | -1): number[] | null {
  if (!g.task) return null;
  const amounts = amountsOf(g.task);
  const out = g.steps.map((n) => amounts[amounts.indexOf(n) + by]);
  return out.some((n) => n == null) ? null : out;
}

/** No group may hold more than this share of the points. */
const shareCap = (tiles: number) => (tiles < 100 ? 0.1 : 0.05);

export function dealLadders(input: { pool: readonly PoolTask[]; settings: LadderSettings; locked?: readonly LadderGroup[]; seed: number }): { groups: LadderGroup[]; short: number } {
  const { pool, settings: s } = input;
  const rand = seeded(input.seed);
  const locked = input.locked ?? [];
  const groups: LadderGroup[] = locked.map((g) => ({ ...g, steps: [...g.steps], extras: [...g.extras] }));
  const byGroup = new Map(groups.map((g) => [g.group, g]));
  const total = s.perLevel.reduce((a, x) => a + x, 0);
  const allowed = (t: PoolTask) => t.kind !== 'own' && s.kinds[t.kind] && !((t.crew ?? 0) * 1.6 > activePlayers(s)) && !s.out.includes(t.group) && !s.taken.includes(t.family);
  const bases = new Map(pool.filter((t) => t.kind === 'count' || t.kind === 'xp').map((t) => [t.group, t]));
  let carry = 0;

  for (let level = 5; level >= 1; level--) {
    const held = locked.reduce((a, g) => a + (g.task?.level === level ? g.steps.length : 0) + g.extras.filter((e) => e.level === level).length, 0);
    const need = Math.max(0, s.perLevel[level - 1] + carry - held);
    const at = pool.filter((t) => t.level === level && allowed(t));
    const goals = shuffled(at.filter((t) => t.kind !== 'drop' && !byGroup.has(t.group)), rand);
    // A big hunt has room for a real long shot at the top levels. A small one doesn't.
    const reach = topHours(s.days, s.team) * (level > 3 && total >= 100 ? 9 : 1.6);
    const drops = shuffled(at.filter((t) => t.kind === 'drop' && t.hours <= reach), rand);
    const dropCount = Math.min(drops.length, Math.round(need * 0.3));

    let room = need - dropCount;
    for (const t of goals) {
      if (room <= 0) break;
      const steps = t.kind === 'feat' ? [] : ladder(t, Math.min(s.steps, room), topHours(s.days, s.team), rand);
      if (t.kind !== 'feat' && !steps.length) continue;
      const g: LadderGroup = { group: t.group, name: t.groupName, task: t.kind === 'feat' ? null : t, steps, extras: t.kind === 'feat' ? [t] : [], lock: false };
      groups.push(g);
      byGroup.set(g.group, g);
      room -= groupSize(g);
    }

    let left = dropCount + Math.max(0, room);
    for (const cap of DROPS_PER_GROUP) {
      for (const d of drops) {
        if (left <= 0) break;
        let g = byGroup.get(d.group);
        if (g && (g.lock || g.extras.length >= cap || g.extras.some((e) => e.id === d.id))) continue;
        if (!g) {
          g = { group: d.group, name: d.groupName, task: s.kinds.count ? (bases.get(d.group) ?? null) : null, steps: [], extras: [], lock: false };
          groups.push(g);
          byGroup.set(g.group, g);
        }
        g.extras.push(d);
        left--;
      }
    }
    // Still short: longer ladders before giving the tiles to an easier level.
    for (let grew = true; left > 0 && grew; ) {
      grew = false;
      for (const g of groups) {
        if (left <= 0) break;
        if (g.lock || g.task?.level !== level || g.steps.length > s.steps) continue;
        const n = nextStep(g, s);
        if (n == null) continue;
        g.steps.push(n);
        left--;
        grew = true;
      }
    }
    carry = Math.max(0, left);
  }
  let short = carry;

  const cap = shareCap(total);
  for (let q = 0; q < 200; q++) {
    const sum = groups.reduce((a, g) => a + groupPoints(g), 0);
    const top = groups.filter((g) => !g.lock).sort((a, b) => groupPoints(b) - groupPoints(a))[0];
    if (!top || groupPoints(top) <= cap * sum) break;
    const rungs = rungsOf(top);
    const dearest = top.extras.reduce((m, e, i) => (m < 0 || extraPoints(e) > extraPoints(top.extras[m]) ? i : m), -1);
    if (dearest >= 0 && extraPoints(top.extras[dearest]) >= (rungs[rungs.length - 1]?.points ?? 0)) top.extras.splice(dearest, 1);
    else top.steps.pop();
    if (!groupSize(top)) groups.splice(groups.indexOf(top), 1);
    const heir = shuffled(groups.filter((g) => g !== top && !g.lock && groupPoints(g) < cap * sum * 0.5), rand)
      .sort((a, b) => a.steps.length - b.steps.length)
      .find((g) => nextStep(g, s) != null);
    if (heir) heir.steps.push(nextStep(heir, s)!);
    else short++;
  }
  return { groups, short };
}
