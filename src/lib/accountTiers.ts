// The profile's tier ladder: one metal scale for the whole account, each of its five sides, and every
// boss's kill count (in hours at that boss, so a hard boss climbs on far fewer kills). Pure, so the client can draw it and the tests can pin it.
//
// The metals are the game's own armour ladder, which every player already ranks without being
// told, with a gilded rung on top for the last few percent.

import { SKILLS } from './constants.ts';

/** Every skill at 99 — from the skill list, so a new skill moves it (SKILLS carries 'overall'). */
const MAX_TOTAL = (SKILLS.length - 1) * 99;

export type Metal = 'bronze' | 'iron' | 'steel' | 'black' | 'mithril' | 'adamant' | 'rune' | 'dragon' | 'gilded';

/** Every metal, lowest first. Black is the collection log's own rung (the game's log ranks have it). */
export const METALS: readonly Metal[] = ['bronze', 'iron', 'steel', 'black', 'mithril', 'adamant', 'rune', 'dragon', 'gilded'];

/** The ladder every side but the collection climbs (seven steps), and the account's own. */
const LADDER: readonly Metal[] = ['bronze', 'iron', 'steel', 'mithril', 'adamant', 'rune', 'dragon', 'gilded'];

/** The collection log's ranks, as the game gives them: Bronze at 100 slots … Dragon at 1,200, then Gilded. */
export const CLOG_RANK_STEPS: readonly [number, Metal][] = [
  [100, 'bronze'], [300, 'iron'], [500, 'steel'], [700, 'black'],
  [900, 'mithril'], [1000, 'adamant'], [1100, 'rune'], [1200, 'dragon'],
];

/** The game's Gilded rank: 90% of the log's slots, rounded down to 25. Unknown size: out of reach. */
export function clogGildedAt(totalSlots: number): number {
  return totalSlots > 0 ? Math.floor(Math.floor(totalSlots * 0.9) / 25) * 25 : Number.POSITIVE_INFINITY;
}

/** A metal's place on the account ladder: black sits with steel there (only the collection has it). */
export function metalRank(metal: Metal): number {
  return LADDER.indexOf(metal === 'black' ? 'steel' : metal);
}

export const METAL_LOOK: Record<Metal, { label: string; color: string; light: string; dark: string }> = {
  bronze: { label: 'Bronze', color: '#b4733f', light: '#e0a576', dark: '#5c3518' },
  iron: { label: 'Iron', color: '#8e8e8e', light: '#c9c9c9', dark: '#3c3c3c' },
  steel: { label: 'Steel', color: '#a9b4bd', light: '#e4ecf2', dark: '#4b555d' },
  black: { label: 'Black', color: '#4a4a52', light: '#9a9aa6', dark: '#16161a' },
  mithril: { label: 'Mithril', color: '#6175d6', light: '#a9b6ff', dark: '#26306a' },
  adamant: { label: 'Adamant', color: '#4fa96a', light: '#93e3aa', dark: '#1d4a2b' },
  rune: { label: 'Rune', color: '#41b3d3', light: '#9be6fb', dark: '#145063' },
  dragon: { label: 'Dragon', color: '#d9483b', light: '#ff9a8c', dark: '#661812' },
  gilded: { label: 'Gilded', color: '#e8b33a', light: '#ffe08a', dark: '#6e4c0c' },
};

/** Where a number sits on a ladder: its metal, and the next rung with how far it is. */
export interface TierRead {
  metal: Metal;
  /** The next metal up, or null at the top. */
  next: Metal | null;
  /** The value that reaches `next`. */
  nextAt: number | null;
  /** 0–1 through the current rung toward the next; 1 at the top. */
  progress: number;
}

/**
 * Read a value against a ladder of seven thresholds: the values that reach iron, steel, … gilded.
 * Anything below iron is bronze.
 */
export function readTier(value: number, steps: readonly number[], metals: readonly Metal[] = LADDER): TierRead {
  let i = 0;
  while (i < steps.length && value >= steps[i]) i++;
  const metal = metals[i];
  if (i >= steps.length || !Number.isFinite(steps[i])) return { metal, next: null, nextAt: null, progress: i >= steps.length ? 1 : 0 };
  const from = i === 0 ? 0 : steps[i - 1];
  const to = steps[i];
  return { metal, next: metals[i + 1], nextAt: to, progress: Math.max(0, Math.min(1, (value - from) / (to - from))) };
}

/**
 * The collection side by the game's own log ranks (CLOG_RANK_STEPS), so the profile says what the
 * game's log says. Under 100 slots the game gives no rank; the side starts at bronze like the others.
 */
export function clogTier(slots: number, totalSlots: number): TierRead {
  const metals: Metal[] = ['bronze', ...CLOG_RANK_STEPS.slice(1).map(([, m]) => m), 'gilded'];
  const steps = [...CLOG_RANK_STEPS.slice(1).map(([at]) => at), clogGildedAt(totalSlots)];
  return readTier(slots, steps, metals);
}

/** Kill-count rungs for a boss with no known kill rate: iron at 50 kills up to gilded at 2,000. */
export const KILL_STEPS = [50, 100, 250, 500, 750, 1000, 2000] as const;

/**
 * A boss's rungs are hours spent at it, not kills: 2,000 Scorpia is a weekend, 2,000 Zuk is a
 * lifetime. Iron is a couple of hours in, gilded is 200 hours at an efficient pace.
 */
export const KILL_HOURS = [2, 5, 12, 25, 50, 100, 200] as const;

const NICE = [1, 1.5, 2, 2.5, 3, 4, 5, 6, 7.5, 8, 10];

/** A kill count a player would say out loud: 1560 → 1,500, 38 → 40, 6 stays 6. */
export function niceCount(n: number): number {
  if (n < 10) return Math.max(1, Math.round(n));
  const mag = 10 ** Math.floor(Math.log10(n));
  const r = n / mag;
  let best = NICE[0];
  for (const c of NICE) if (Math.abs(Math.log(c / r)) < Math.abs(Math.log(best / r))) best = c;
  return Math.round(best * mag);
}

/** One boss's seven rungs from its kills per hour (lib/efficiency bossKillsPerHour); the fixed ladder without one. */
export function killStepsFor(killsPerHour: number | null | undefined): number[] {
  if (!killsPerHour || !Number.isFinite(killsPerHour) || killsPerHour <= 0) return [...KILL_STEPS];
  const out: number[] = [];
  for (const h of KILL_HOURS) {
    const v = niceCount(h * killsPerHour);
    out.push(out.length && v <= out[out.length - 1] ? out[out.length - 1] + 1 : v);
  }
  return out;
}

/** A boss with any kills is at least bronze. Pass the boss's own rungs (killStepsFor). */
export function killTier(kc: number, steps: readonly number[] = KILL_STEPS): TierRead {
  return readTier(kc, steps);
}

export type PillarKey = 'skilling' | 'bossing' | 'collection' | 'feats' | 'wealth';

/** The five sides of an account, and what each is measured by. */
export const PILLARS: Record<PillarKey, { label: string; unit: string; steps: readonly number[] }> = {
  skilling: { label: 'Skilling', unit: 'total level', steps: [1000, 1400, 1750, 2000, 2200, 2300, MAX_TOTAL] },
  bossing: { label: 'Bossing', unit: 'hours bossed', steps: [10, 50, 100, 200, 400, 750, 1500] },
  // The game's log ranks (clogTier); these steps are its rungs below gilded, for anything that lists them.
  collection: { label: 'Collection', unit: 'log slots', steps: [300, 500, 700, 900, 1000, 1100, 1200] },
  // Combat achievement tiers: Easy is iron through Grandmaster at dragon, one rung each. A gilded
  // rung would need a tier the game does not have.
  feats: { label: 'Feats', unit: 'combat achievement tier', steps: [1, 2, 3, 4, 5, 6, Number.POSITIVE_INFINITY] },
  wealth: { label: 'Wealth', unit: 'log value', steps: [1e6, 1e7, 5e7, 2.5e8, 1e9, 3e9, 1e10] },
};

export interface PillarRead extends TierRead {
  key: PillarKey;
  value: number;
}

export interface AccountTierInput {
  totalLevel: number;
  ehb: number;
  logSlots: number;
  /** The log's slot count, for the game's Gilded rank (90% of it). 0 when unknown. */
  logTotal?: number;
  /** 0 for none, 1 Easy … 6 Grandmaster. */
  caTier: number;
  logValue: number;
}

export function readPillars(input: AccountTierInput): PillarRead[] {
  const values: Record<PillarKey, number> = {
    skilling: input.totalLevel,
    bossing: input.ehb,
    collection: input.logSlots,
    feats: input.caTier,
    wealth: input.logValue,
  };
  return (Object.keys(PILLARS) as PillarKey[]).map((key) => ({
    key,
    value: values[key],
    ...(key === 'collection' ? clogTier(input.logSlots, input.logTotal ?? 0) : readTier(values[key], PILLARS[key].steps)),
  }));
}

/**
 * The whole account's metal: the one at least three of the five sides have reached (the median).
 * One maxed side can't carry an account, and one neglected side can't sink it.
 */
export function accountMetal(pillars: PillarRead[]): Metal {
  const ranks = pillars.map((p) => metalRank(p.metal)).sort((a, b) => b - a);
  return LADDER[ranks[Math.floor((ranks.length - 1) / 2)] ?? 0];
}

/** How many sides would have to climb for the account to reach the next metal. */
export function sidesToNextMetal(pillars: PillarRead[]): { metal: Metal; sides: number } | null {
  const current = metalRank(accountMetal(pillars));
  if (current >= LADDER.length - 1) return null;
  const need = Math.ceil(pillars.length / 2);
  const above = pillars.filter((p) => metalRank(p.metal) > current).length;
  return { metal: LADDER[current + 1], sides: Math.max(1, need - above) };
}

/** The CA tier name's index: 0 none, 1 Easy … 6 Grandmaster. */
export function caTierIndex(tiers: { name: string; cleared: boolean }[]): number {
  let n = 0;
  tiers.forEach((t, i) => {
    if (t.cleared) n = i + 1;
  });
  return n;
}
