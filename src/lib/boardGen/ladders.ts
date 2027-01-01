// Dealing a Point Hunt: hundreds of tiles as ladders. Each boss, skill and raid version is one group with
// rising steps (10, 25, 50 kills) and its drops. A later step pays only for the extra work, and no group
// holds more than a small share of the points, so nobody wins by camping one boss.

import { ladderPoints, levelPoints, type ContentLevel } from '@/lib/contentLevels';
import type { TileConditions } from '@/lib/tileConditions';
import { AREAS, areaOf, type Area } from './areas';
import { activePlayers } from './board';
import { amountsOf, deal, paidHours, partsOf, rateOf, seeded, setPoints, shuffled, timeOf, type Difficulty } from './deal';
import { isOff, type DrawKey } from './draws';
import type { DealtTile, Pace, PoolTask } from './types';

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

export interface LadderSettings {
  days: number;
  /** Players on a team. */
  team: number;
  /** How sweaty the clan is: how long its players are on, and how many of them can do the hard things. */
  pace: Pace;
  /** Players the host expects in one raid. A full party when absent. */
  raidTeam?: number;
  /** Steps per ladder. */
  steps: number;
  /** Tiles wanted from each level, level 1 first. */
  perLevel: number[];
  /** How many tiles of a kind the host asked for. The kinds without a number share what is left. */
  amounts?: Partial<Record<Area, number>>;
  /** Kinds of tile the host keeps off (./draws). Only player kills when absent. */
  off?: readonly DrawKey[];
  /** Groups the host asked to leave out. */
  out: string[];
  /** Families the board already covers. */
  taken: string[];
}

/** Past this many days a hunt gets more tiles, not longer ones. */
const MAX_LONG = 60;

const LEVEL_SHARES: Record<Difficulty, number[]> = {
  easy: [0.55, 0.38, 0.07, 0, 0, 0],
  mid: [0.34, 0.33, 0.23, 0.07, 0.02, 0.01],
  hard: [0.15, 0.24, 0.31, 0.17, 0.08, 0.05],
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
export const pacedPool = (pool: readonly PoolTask[], pace: Pace, raid?: Pick<LadderSettings, 'days' | 'team' | 'raidTeam'>): PoolTask[] => {
  const paced = pace === 'regular' ? [...pool] : pool.map((t) => ({ ...t, hours: timeOf(t, pace), ordinary: t.hours, ...(t.pieces ? { pieces: t.pieces.map((p) => ({ ...p, hours: timeOf(p, pace) })) } : {}) }));
  // What a clear pays depends on how many share the raid, so the raid team the host expects goes in too.
  return raid ? paced.map((t) => (t.party ? { ...t, party: partyFor(t, { ...raid, pace }) } : t)) : paced;
};

/** The top of a ladder, in hours, for an event this long and a team this size. Ten players a team is the yardstick. */
export const topHours = (days: number, team = 10) =>
  Math.max(3, Math.min(28, days) + Math.max(0, Math.min(MAX_LONG, days) - 28) * 0.5) * Math.min(2, Math.max(0.6, Math.sqrt(activePlayers({ days, team }) / activePlayers({ days, team: 10 }))));

/** Hours a day somebody who is playing the event puts in. Our estimate. */
export const HOURS_A_DAY: Record<Pace, number> = { casual: 1, regular: 2, sweaty: 5 };
/** Who in a clan like this can do each level of content, level 1 first. Our estimate. */
const ABLE: Record<Pace, number[]> = { casual: [1, 0.7, 0.3, 0.1, 0.05, 0.05], regular: [1, 0.9, 0.65, 0.35, 0.15, 0.15], sweaty: [1, 1, 0.95, 0.8, 0.6, 0.6] };
/** One ladder never asks for more than this share of the team's time. */
const LADDER_SHARE = 0.045;

type Crowd = Pick<LadderSettings, 'days' | 'team' | 'pace'>;
/** Hours the whole team has for the hunt. */
export const huntHours = (s: Crowd) => activePlayers(s) * HOURS_A_DAY[s.pace] * s.days;

/**
 * The top of a ladder at one level, in hours. The ladders share out the time the team has, so forty sweaty
 * players with a month get hundreds of raids, not twenty five. `topHours` is the least it can be: a list
 * may always hold more than a small team gets through.
 */
export function ladderTop(s: Crowd & Pick<LadderSettings, 'steps' | 'perLevel'>, level: ContentLevel): number {
  const time = huntHours(s);
  // About seven in ten tiles are steps of a ladder, and a ladder averages two thirds of the top.
  const ladders = Math.max(1, (s.perLevel.reduce((a, x) => a + x, 0) * 0.7) / s.steps);
  const share = Math.min(time * LADDER_SHARE, time / ladders / 0.65);
  return Math.max(topHours(s.days, s.team), share * (0.4 + 0.6 * ABLE[s.pace][level - 1]));
}

/** What that limit never goes under. */
const DROP_PAY_HOURS = 20;
/** Hours a drop is paid for at most. Past this it is luck, not work, but a big drop keeps up with the longer ladders. */
export const dropPay = (s: Parameters<typeof ladderTop>[0]) => Math.max(DROP_PAY_HOURS, ladderTop(s, 4) / 2);
const DROPS_PER_GROUP = [1, 2, 5];
/** The share of the team's time one drop may be expected to take. */
const DROP_REACH = 0.1;
const SET_SHARE = 0.2;

/** Of the drops, how many are pets. They are luck, so a few, but a list without any isn't a bingo. */
const PET_SHARE = 0.1;

/** On show in a house, not what anyone goes there for. */
const TROPHY = /^jar of|^(kq|kbd|hydra|alchemical hydra|vorkath's|abyssal) heads?$/i;

/** Drops nobody is glad to see. Never dealt; a search still finds them. */
const FILLER = /^(parasitic egg|steel ring|immaculate mole skin|big harpoonfish|mud battlestaff|abyssal (blue|green|red) dye)$/i;

/** Each boss's big drops first: the Scythe before the hilt, the Venator shard before the icon. */
function bestFirst(drops: readonly PoolTask[]): PoolTask[] {
  const chase = (t: PoolTask) => t.style !== 'pet' && !TROPHY.test(t.label);
  const best = new Map<string, number>();
  for (const t of drops) if (chase(t)) best.set(t.group, Math.max(best.get(t.group) ?? 0, t.hours));
  const top = (t: PoolTask) => chase(t) && t.hours >= best.get(t.group)! * 0.6;
  // Of two as rare as each other, the one people name: the Staff of the dead, not the Steam battlestaff.
  const named = new Set(drops.filter((t) => top(t) && t.star).map((t) => t.group));
  const big = (t: PoolTask) => top(t) && (t.star || !named.has(t.group));
  return [...drops.filter(big), ...drops.filter((t) => !big(t) && chase(t)), ...drops.filter((t) => !chase(t))];
}

export interface Rung extends DealtTile {
  /** Hours this step adds over the one before. */
  extra: number;
  points: number;
}

export function rungsOf(g: LadderGroup): Rung[] {
  const { task } = g;
  if (!task) return [];
  const tiles = g.steps.map((n) => deal(task, n));
  const points = ladderPoints(tiles.map((t) => t.hours), task.level, task.skill, partsOf(task), rateOf(task));
  return tiles.map((t, i) => ({ ...t, extra: i ? t.hours - tiles[i - 1].hours : t.hours, points: points[i] }));
}

export const extraPoints = (t: PoolTask, pay: number) => setPoints(t, pay)?.total ?? levelPoints(paidHours(t.hours, pay), t.level, true, t.skill);
export const groupPoints = (g: LadderGroup, pay: number) => rungsOf(g).reduce((a, r) => a + r.points, 0) + g.extras.reduce((a, t) => a + extraPoints(t, pay), 0);
export const groupSize = (g: LadderGroup) => g.steps.length + g.extras.length;
export const groupLevel = (g: LadderGroup): ContentLevel => g.task?.level ?? (Math.max(...g.extras.map((e) => e.level)) as ContentLevel);

/** The longest single grind in it: a set is several people's work. */
const longest = (t: PoolTask) => (t.pieces ? Math.max(...t.pieces.map((p) => p.hours)) : t.hours);

/** A drop most teams won't see in the time: under even odds with someone on it eight hours a day. */
export const isLongShot = (t: PoolTask, days: number) => t.kind === 'drop' && 1 - Math.exp(-(days * 8) / longest(t)) < 0.5;

/** The party a first step is made for. Chambers takes far more, but most clans run it with fewer. */
const USUAL_PARTY = 8;

/** Players this team can put in one raid, everybody's clear counting. 1 for anything that isn't a raid. */
export const partyFor = (t: PoolTask, s: Pick<LadderSettings, 'days' | 'team' | 'pace' | 'raidTeam'>) => Math.min(t.party ?? 1, activePlayers(s), (t.mix === 'raids' && s.raidTeam) || Infinity);

/** Players a raid tile can't be done without: "five or more inside", "three of your team". */
function playersNeeded(t: PoolTask): number {
  const c = t.mix === 'raids' ? (t.row.conditions as TileConditions | null | undefined) : null;
  const sizes = (c?.raids ?? []).map((r) => (r.party && r.party.op !== 'lte' ? r.party.n : 1));
  return Math.max(t.mix === 'raids' ? t.crew ?? 1 : 1, sizes.length ? Math.min(...sizes) : 1);
}

function ladder(task: PoolTask, steps: number, longest: number, rand: () => number, party = 1): number[] {
  // One raid with a full party already gives everybody's clear, so nothing smaller is worth a step.
  const all = amountsOf(task);
  const fit = all.filter((n) => n >= Math.min(party, USUAL_PARTY) && n * task.hours <= longest * 2.2);
  const amounts = fit.length ? fit : all;
  // Some ladders stay short, so there is something to finish early.
  // Never past the biggest amount there is, or every step would be that one.
  const top = Math.min(longest * (0.3 + 0.7 * rand()), amounts[amounts.length - 1] * task.hours);
  const low = Math.max(0.35, party > 1 ? amounts[0] * task.hours : 0, task.hours * (task.level > 3 ? 1 : 3) * (task.kind === 'xp' ? 0 : 1), top / 2.8 ** (steps - 1));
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
export function nextStep(g: LadderGroup, s: Parameters<typeof ladderTop>[0], factor = 1.4): number | null {
  if (!g.task || !g.steps.length) return null;
  const n = amountsOf(g.task).find((x) => x >= g.steps[g.steps.length - 1] * factor);
  return n != null && n * g.task.hours <= ladderTop(s, g.task.level) * 2.5 ? n : null;
}

/** Every step one size up or down; null when an end is reached. */
export function shiftSteps(g: LadderGroup, by: 1 | -1): number[] | null {
  if (!g.task) return null;
  const amounts = amountsOf(g.task);
  const out = g.steps.map((n) => amounts[amounts.indexOf(n) + by]);
  return out.some((n) => n == null) ? null : out;
}

/** Tiles on a list long enough for all of the raids. */
const EVERY_RAID = 200;

/** About this share of a list is XP, and at most this share of its level's ladders. */
const SKILL_SHARE = 0.12;
const SKILL_ROOM = 0.7;

/** Share `n` tiles over the levels in step with `want`, never past what each has room for. */
function spread(n: number, want: readonly number[], room: readonly number[]): number[] {
  const out = want.map(() => 0);
  for (let left = n; left > 0; left--) {
    let best = -1;
    let most = 0;
    for (let i = 0; i < out.length; i++) {
      const due = out[i] < room[i] ? (want[i] + 0.01) / (out[i] + 1) : 0;
      if (due > most) [best, most] = [i, due];
    }
    if (best < 0) break;
    out[best]++;
  }
  return out;
}

/** About this share of a list is drops. */
const DROP_SHARE = 0.3;

/** No group may hold more than this share of the points: a shorter list has fewer groups to share them. */
const shareCap = (tiles: number) => (tiles < 100 ? 0.1 : tiles < 200 ? 0.075 : 0.05);

/** Player kill ladders stay short even when asked for. */
const PVP_TOP = 0.25;

export function dealLadders(input: { pool: readonly PoolTask[]; settings: LadderSettings; locked?: readonly LadderGroup[]; seed: number }): { groups: LadderGroup[]; short: number } {
  const { pool, settings: s } = input;
  const rand = seeded(input.seed);
  const locked = input.locked ?? [];
  const groups: LadderGroup[] = locked.map((g) => ({ ...g, steps: [...g.steps], extras: [...g.extras] }));
  const byGroup = new Map(groups.map((g) => [g.group, g]));
  const total = s.perLevel.reduce((a, x) => a + x, 0);
  // A set scored piece by piece stands in for the same thing as one tile, unless the host left it out.
  const replaced = new Set(pool.flatMap((t) => (t.replaces && !isOff(t, s.off) && t.kind !== 'own' && s.amounts?.[areaOf(t)] !== 0 && !s.out.includes(t.group) ? t.replaces : [])));
  const takenIds = new Set(pool.filter((t) => s.taken.includes(t.family)).map((t) => t.id));
  /** A piece and its set never both: whichever was dealt first stays. */
  const dealt = new Set(locked.flatMap((g) => g.extras.map((t) => t.id)));
  const covered = new Set(locked.flatMap((g) => g.extras.flatMap((t) => t.covers ?? [])));
  const clashes = (t: PoolTask) => covered.has(t.id) || (t.covers ?? []).some((id) => dealt.has(id));
  const allowed = (t: PoolTask) => t.kind !== 'own' && !t.again && (t.kind === 'drop' || t.star) && !isOff(t, s.off) && s.amounts?.[areaOf(t)] !== 0 && !((t.crew ?? 0) * 1.6 > activePlayers(s)) && !(s.raidTeam && playersNeeded(t) > s.raidTeam) && !s.out.includes(t.group) && !s.taken.includes(t.family) && !replaced.has(t.id) && !(t.covers ?? []).some((id) => takenIds.has(id));
  const bases = new Map(pool.filter((t) => t.kind === 'count' || t.kind === 'xp').map((t) => [t.group, t]));
  // Of tiles that fill each other, one for this list, drawn here so it isn't always the hardest.
  const theOne = new Map<string, string | null>(locked.flatMap((g) => (g.task?.oneOf ? [[g.task.oneOf, null] as const] : [])));
  for (const t of shuffled(pool.filter((x) => x.oneOf && allowed(x) && s.perLevel[x.level - 1] > 0), rand)) if (!theOne.has(t.oneOf!)) theOne.set(t.oneOf!, t.id);
  /** Deal this many from each level, out of the tasks `mine` lets through. Says how many it couldn't. */
  const round = (perLevel: readonly number[], mine: (t: PoolTask) => boolean, dropShare: number): number => {
    let carry = 0;
    // A boss an earlier round dealt only a drop from can still get its ladder.
    const early = new Set(groups.filter((g) => !g.lock && !g.steps.length));
    const open = (t: PoolTask) => !byGroup.has(t.group) || early.has(byGroup.get(t.group)!);
    for (let level = 6; level >= 1; level--) {
      const held = locked.reduce((a, g) => a + (g.task?.level === level && mine(g.task) ? g.steps.length : 0) + g.extras.filter((e) => e.level === level && mine(e)).length, 0);
      const need = Math.max(0, perLevel[level - 1] + carry - held);
      const at = pool.filter((t) => t.level === level && mine(t) && allowed(t) && (!t.oneOf || theOne.get(t.oneOf) === t.id));
      const mixed = shuffled(at.filter((t) => t.kind !== 'drop' && open(t)), rand);
      // A long list has every raid on it, not only the ones the shuffle brought up.
      const main = (t: PoolTask) => total >= EVERY_RAID && t.mix === 'raids' && t.id.startsWith('kc:');
      // Skills are all at the first level, where every easy boss is too: some of the room is theirs.
      const forSkills = Math.min(total * SKILL_SHARE, (need - Math.round(need * dropShare)) * SKILL_ROOM);
      const skills = new Set(mixed.filter((t) => t.kind === 'xp').slice(0, Math.round(forSkills / s.steps)));
      const first = (t: PoolTask) => main(t) || skills.has(t);
      const goals = [...mixed.filter(first), ...mixed.filter((t) => !first(t))];
      // A big hunt has room for a real long shot at the top levels. A small one doesn't.
      // A team with thousands of hours to spend can go for a Scythe.
      const reach = Math.max(topHours(s.days, s.team) * (level > 3 && total >= 100 ? 9 : 1.8), huntHours(s) * DROP_REACH);
      const found = at.filter((t) => t.kind === 'drop' && !FILLER.test(t.label));
      const ordered = bestFirst(shuffled(found.filter((t) => longest(t) <= reach), rand));
      // Asked for by number: past what the team can expect, the nearest ones make it up, shown as long shots.
      if (dropShare === 1) ordered.push(...found.filter((t) => longest(t) > reach).sort((a, b) => longest(a) - longest(b)));
      const dropCount = Math.min(ordered.length, Math.round(need * dropShare));
      // One in five is a set that pays piece by piece, where the team has the time for one.
      const sets = new Set(ordered.filter((t) => t.pieces).slice(0, Math.ceil(dropCount * SET_SHARE)));
      // "Any boss pet" before one boss's own: everybody has a shot at it, whatever they are killing.
      const likely = ordered.filter((t) => t.style === 'pet' && !isLongShot(t, s.days));
      const anyOf = (t: PoolTask) => (t.row.items?.length ?? 0) > 1;
      const petCount = Math.min(likely.length, Math.round(dropCount * PET_SHARE));
      const drops = [...sets, ...ordered.filter((t) => !sets.has(t))];

      let room = need - dropCount;
      for (const t of goals) {
        if (room <= 0) break;
        const steps = t.kind === 'feat' ? [] : ladder(t, s.steps, ladderTop(s, t.level) * (t.pvp ? PVP_TOP : 1), rand, partyFor(t, s)).slice(0, room);
        if (t.kind !== 'feat' && !steps.length) continue;
        const g: LadderGroup = { group: t.group, name: t.groupName, task: t.kind === 'feat' ? null : t, steps, extras: t.kind === 'feat' ? [t] : [], lock: false };
        const had = byGroup.get(t.group);
        if (had && early.delete(had)) Object.assign(had, { task: g.task ?? had.task, steps, extras: [...g.extras, ...had.extras] });
        else {
          groups.push(g);
          byGroup.set(g.group, g);
        }
        room -= groupSize(g);
      }

      let left = dropCount + Math.max(0, room);
      const give = (list: readonly PoolTask[], cap: number, keep = 0) => {
        for (const d of list) {
          if (left <= keep) break;
          if (clashes(d)) continue;
          let g = byGroup.get(d.group);
          if (g && (g.lock || g.extras.length >= cap || g.extras.some((e) => e.id === d.id))) continue;
          if (!g) {
            g = { group: d.group, name: d.groupName, task: bases.get(d.group) ?? null, steps: [], extras: [], lock: false };
            groups.push(g);
            byGroup.set(g.group, g);
          }
          g.extras.push(d);
          dealt.add(d.id);
          for (const id of d.covers ?? []) covered.add(id);
          left--;
        }
      };
      give(drops, DROPS_PER_GROUP[0], petCount);
      // A boss's own pet comes on top of its big drop, never instead of it.
      const beside = (t: PoolTask) => !anyOf(t) && !!byGroup.get(t.group)?.extras.length;
      const pets = [...likely.filter(anyOf), ...likely.filter(beside), ...likely.filter((t) => !anyOf(t) && !beside(t))];
      give(pets, DROPS_PER_GROUP[1], Math.max(0, left - petCount));
      for (const cap of DROPS_PER_GROUP) give(drops, cap);
      // Still short: longer ladders before giving the tiles to an easier level.
      for (let grew = true; left > 0 && grew; ) {
        grew = false;
        for (const g of groups) {
          if (left <= 0) break;
          if (g.lock || g.task?.level !== level || !mine(g.task) || g.steps.length > s.steps) continue;
          const n = nextStep(g, s);
          if (n == null) continue;
          g.steps.push(n);
          left--;
          grew = true;
        }
      }
      carry = Math.max(0, left);
    }
    return carry;
  };

  // The kinds with a number of their own first. The tiers say where theirs come from, as far as they go.
  const fixed = (t: PoolTask) => s.amounts?.[areaOf(t)] != null;
  const countOf = (mine: (t: PoolTask) => boolean, level?: number) =>
    groups.reduce((a, g) => a + (g.task && mine(g.task) && (!level || g.task.level === level) ? g.steps.length : 0) + g.extras.filter((e) => mine(e) && (!level || e.level === level)).length, 0);
  for (const { key } of AREAS) {
    const n = Math.min(s.amounts?.[key] ?? 0, total - countOf((t) => fixed(t) && areaOf(t) !== key));
    if (n <= 0) continue;
    const mine = (t: PoolTask) => areaOf(t) === key;
    const room = s.perLevel.map((_, i) => {
      const at = pool.filter((t) => t.level === i + 1 && mine(t) && allowed(t));
      return at.reduce((a, t) => a + (t.kind === 'count' || t.kind === 'xp' ? s.steps : 1), 0);
    });
    round(spread(n, s.perLevel, room), mine, key === 'drops' || key === 'pets' ? 1 : 0);
  }
  // What they left of each tier is for the rest, and so is anything a kind ran out of.
  const levels = s.perLevel.map((n, i) => Math.max(0, n - countOf(fixed, i + 1)));
  const auto = (key: Area) => s.amounts?.[key] == null;
  let short = round(spread(Math.max(0, total - countOf(fixed)), levels, levels.map(() => Infinity)), (t) => !fixed(t), auto('drops') ? DROP_SHARE : auto('pets') ? DROP_SHARE * PET_SHARE : 0);

  const cap = shareCap(total);
  // A number the host chose stands, whatever share of the points it comes to.
  const stays = (g: LadderGroup) => g.lock || (!!g.task && g.steps.length > 0 && fixed(g.task)) || g.extras.some(fixed);
  const pay = dropPay(s);
  for (let q = 0; q < 200; q++) {
    const sum = groups.reduce((a, g) => a + groupPoints(g, pay), 0);
    const top = groups.filter((g) => !stays(g)).sort((a, b) => groupPoints(b, pay) - groupPoints(a, pay))[0];
    if (!top || groupPoints(top, pay) <= cap * sum) break;
    const rungs = rungsOf(top);
    const dearest = top.extras.reduce((m, e, i) => (m < 0 || extraPoints(e, pay) > extraPoints(top.extras[m], pay) ? i : m), -1);
    if (dearest >= 0 && extraPoints(top.extras[dearest], pay) >= (rungs[rungs.length - 1]?.points ?? 0)) top.extras.splice(dearest, 1);
    else top.steps.pop();
    if (!groupSize(top)) groups.splice(groups.indexOf(top), 1);
    const heir = shuffled(groups.filter((g) => g !== top && !stays(g) && groupPoints(g, pay) < cap * sum * 0.5), rand)
      .sort((a, b) => a.steps.length - b.steps.length)
      .find((g) => nextStep(g, s) != null);
    if (heir) heir.steps.push(nextStep(heir, s)!);
    else short++;
  }
  return { groups, short };
}
