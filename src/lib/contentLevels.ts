// Content levels: how few people can do something, 1 to 6, named like the game's combat
// achievement tiers: Easy, Medium, Hard, Elite, Master, Grandmaster.
//
// Hours say how long a tile takes; the level says who can take it on. The board generator pays for
// both: points = work(hours) × the level's multiplier, never under the level's floor. Work climbs slower
// than the clock (100 hours pay about 16 times one hour, not 100), so no single grind decides an event.
// The hours already count failed tries, so the multiplier stays small.
// Learning the fight is paid on top, once (skillPoints): an awakened boss is over in three minutes and
// far harder than the Colosseum, which time alone can't say. A harder version of a fight is its own
// entry (Hard Mode is not the Theatre, an awakened boss is not the boss).
//
// The levels are Anvil's judgement, not a dataset. Pure: no database, no drop tables.

import { BOSSES } from '@/lib/constants';

export type ContentLevel = 1 | 2 | 3 | 4 | 5 | 6;

export interface LevelInfo {
  level: ContentLevel;
  name: string;
  /** What the same time pays here next to open-to-all content. */
  multiplier: number;
  /** The least a first tile at this level is worth, however quick it is. */
  minPoints: number;
}

export const LEVELS: readonly LevelInfo[] = [
  { level: 1, name: 'Easy', multiplier: 1, minPoints: 5 },
  { level: 2, name: 'Medium', multiplier: 1.1, minPoints: 8 },
  { level: 3, name: 'Hard', multiplier: 1.25, minPoints: 12 },
  { level: 4, name: 'Elite', multiplier: 1.5, minPoints: 15 },
  { level: 5, name: 'Master', multiplier: 2, minPoints: 30 },
  // An hour is an hour: what sets the top apart is learning it (SKILL below).
  { level: 6, name: 'Grandmaster', multiplier: 2, minPoints: 30 },
];

/** Named as the game's kill-count line and the kill tile's targets name them (constants COUNTER_TARGETS). */
export const AWAKENED_BOSSES = ['Duke Sucellus (awakened)', 'Vardorvis (awakened)', 'Leviathan (awakened)', 'Whisperer (awakened)'] as const;

export const BLOOD_TORVA_KIT_ID = 28336;

/**
 * Yama's five sigil contracts. Each always gives its own piece, every time, so the piece that drops says
 * which contract was done. All five make the purifying sigil, which turns oathplate radiant.
 */
export const SIGIL_CONTRACTS = [
  { name: 'Contract of Sensory Clouding', itemId: 30783, piece: 'Purifying sigil (left)' },
  { name: 'Contract of Divine Severance', itemId: 30785, piece: 'Purifying sigil (right)' },
  { name: 'Contract of Bloodied Blows', itemId: 30787, piece: 'Purifying sigil (middle)' },
  { name: 'Contract of Forfeit Breath', itemId: 30789, piece: 'Purifying sigil (top)' },
  { name: 'Contract of Glyphic Attenuation', itemId: 30791, piece: 'Purifying sigil (bottom)' },
] as const;

/** Challenge N is N Jads at once. The third and up open only after the Inferno, so they sit with it. */
export const JAD_CHALLENGES = ['First', 'Second', 'Third', 'Fourth', 'Fifth', 'Sixth'].map((n) => `TzHaar-Ket-Rak's ${n} Challenge`);

/** Hiscores bosses by key. A test keeps this complete against BOSSES. */
const BOSS_LEVELS: Record<ContentLevel, string[]> = {
  1: [
    'amoxliatl', 'artio', 'barrows', 'brutus', 'bryophyta', 'calvarion', 'chaosElemental', 'dagannothRex', 'derangedArchaeologist',
    'giantMole', 'hespori', 'kingBlackDragon', 'kraken', 'lunarChests', 'obor', 'royalTitans', 'sarachnis', 'scorpia', 'scurrius',
    'spindel', 'tempoross', 'thermonuclearSmokeDevil', 'wintertodt', 'zalcano',
  ],
  2: [
    'abyssalSire', 'callisto', 'cerberus', 'chaosFanatic', 'crazyArchaeologist', 'dagannothPrime', 'dagannothSupreme', 'gauntlet',
    'generalGraardor', 'grotesqueGuardians', 'hueycoatl', 'kalphiteQueen', 'krilTsutsaroth', 'madAngel', 'mimic', 'skotizo',
    'tzTokJad', 'venenatis', 'vetion', 'vorkath', 'zulrah',
  ],
  3: [
    'alchemicalHydra', 'araxxor', 'chambersOfXeric', 'commanderZilyana', 'corporealBeast', 'corruptedGauntlet', 'dukeSucellus',
    'kreeArra', 'leviathan', 'maggotKing', 'nex', 'nightmare', 'phantomMuspah', 'shellbaneGryphon', 'theatreOfBlood',
    'tombsOfAmascut', 'vardorvis', 'whisperer',
  ],
  4: ['chambersOfXericChallengeMode', 'doomOfMokhaiotl', 'fracturedArchive', 'phosanisNightmare', 'tombsOfAmascutExpertMode', 'yama'],
  5: ['solHeredit', 'theatreOfBloodHardMode', 'tzKalZuk'],
  6: [],
};

/** Everything that is not a hiscores boss of its own. */
const OTHER_LEVELS: Record<ContentLevel, string[]> = {
  1: ['Tombs of Amascut: Entry Mode', 'cluesBeginner', 'cluesEasy', 'cluesMedium', 'riftsClosed'],
  2: ['Theatre of Blood: Entry Mode', JAD_CHALLENGES[0], 'cluesHard', 'cluesElite'],
  3: [JAD_CHALLENGES[1], 'cluesMaster'],
  4: [],
  5: [...SIGIL_CONTRACTS.map((c) => c.name), ...JAD_CHALLENGES.slice(2, 4)],
  6: [...AWAKENED_BOSSES, ...JAD_CHALLENGES.slice(4)],
};

/**
 * One achievement under several names. The Fight Caves, Jad's kill count and the fire cape are the same
 * run, so a board holding two of them asks for one thing twice. Values are what BOSSES calls it.
 */
const SAME_CONTENT: Record<string, string> = {
  'fight caves': 'tzTokJad',
  'fire cape': 'tzTokJad',
  inferno: 'tzKalZuk',
  'infernal cape': 'tzKalZuk',
  'fortis colosseum': 'solHeredit',
  "dizana's quiver": 'solHeredit',
  "dizana's quiver (uncharged)": 'solHeredit',
  'corrupted hunllef': 'corruptedGauntlet',
  'moons of peril': 'lunarChests',
};

const norm = (s: string) => s.trim().toLowerCase().replace(/^the\s+/, '').replace(/:/g, '').replace(/\s+/g, ' ');

// Labels and keys only. Most aliases are group words ("raids", "gwd", "dt2") that name several bosses.
const KEY_BY_NAME = new Map<string, string>([
  ...BOSSES.flatMap((b): [string, string][] => [[norm(b.key), b.key], [norm(b.label), b.key]]),
  ['chambers of xeric challenge mode', 'chambersOfXericChallengeMode'],
  ['theatre of blood hard mode', 'theatreOfBloodHardMode'],
  ['tombs of amascut expert mode', 'tombsOfAmascutExpertMode'],
  ['thermonuclear smoke devil', 'thermonuclearSmokeDevil'],
  ...Object.entries(SAME_CONTENT).map(([name, key]): [string, string] => [norm(name), key]),
]);

const LEVEL_BY_KEY = new Map<string, ContentLevel>(
  ([1, 2, 3, 4, 5, 6] as const).flatMap((level) => [...BOSS_LEVELS[level], ...OTHER_LEVELS[level]].map((name): [string, ContentLevel] => [norm(name), level])),
);

/** One id for a piece of content whatever it is called: "Fire cape", "Fight Caves" and "TzTok-Jad" agree. */
export function contentId(name: string): string {
  const n = norm(name);
  return KEY_BY_NAME.get(n) ?? n;
}

/** The level of a boss, raid mode, clue tier or challenge; null when Anvil has none for that name. */
export function contentLevel(name: string): ContentLevel | null {
  return LEVEL_BY_KEY.get(norm(contentId(name))) ?? null;
}

/**
 * What being good enough is worth, by pool task (lib/boardGen/pool). Paid once and the same whatever the
 * fight's length. Anvil's judgement: what matters is how they compare with each other.
 */
const SKILL: Record<string, number> = {
  'kc:tzTokJad': 5,
  'kc:tzKalZuk': 12,
  'kc:solHeredit': 15,
  'idea:colo-fast': 15,
  'idea:inferno-fast': 30,
  'idea:doom-12': 25,
  // Two players doing five players' jobs, where one mistake ends the run: up with the awakened bosses.
  'idea:tob-duo': 45,
  'feat:duke sucellus (awakened)': 30,
  'feat:vardorvis (awakened)': 40,
  'feat:whisperer (awakened)': 45,
  'feat:leviathan (awakened)': 55,
  // More than the four apart: one player's worth of all of them.
  'feat:awakened-set': 190,
  "feat:tzhaar-ket-rak's third challenge": 18,
  "feat:tzhaar-ket-rak's fourth challenge": 23,
  "feat:tzhaar-ket-rak's fifth challenge": 35,
  "feat:tzhaar-ket-rak's sixth challenge": 45,
  'feat:sigil': 23,
  'feat:sigil-set': 100,
};
/** The rest, by level: a fast or deathless one-off, and the first step of a ladder. */
const FEAT_SKILL: Record<ContentLevel, number> = { 1: 0, 2: 2, 3: 5, 4: 10, 5: 22, 6: 22 };
const COUNT_SKILL: Record<ContentLevel, number> = { 1: 0, 2: 0, 3: 0, 4: 5, 5: 12, 6: 12 };

/** Points for learning it. Drops, XP, diaries and task lists are time: 0. */
export function skillPoints(t: { id: string; kind: string; style: string; level: ContentLevel }): number {
  if (SKILL[t.id] != null) return SKILL[t.id];
  if (t.style === 'tasks' || t.style === 'loot') return 0;
  if (t.kind === 'feat') return FEAT_SKILL[t.level];
  return t.kind === 'count' ? COUNT_SKILL[t.level] : 0;
}

/** How far points climb with time: under 1, so a long grind pays more than a short one but not in step with it. */
const CLIMB = 0.6;
/** What this many hours are worth next to one hour. The balance check (lib/balanceEffort) reads the same curve. */
export const workOf = (hours: number) => Math.max(0, hours) ** CLIMB;
/** Hours to price each of these at when they are one job: together they pay what their total would. */
export function priceTogether(hours: readonly number[]): number[] {
  const apart = hours.reduce((a, h) => a + workOf(h), 0);
  const share = apart > 0 ? workOf(hours.reduce((a, h) => a + h, 0)) / apart : 1;
  return hours.map((h) => h * share ** (1 / CLIMB));
}
/** How big the numbers are. It moves everything together, so nothing gains on anything else. */
const SCALE = 1.5;
/** What an hour of easy content pays. */
const HOUR = 5 * SCALE;
/** Whole points while they are small, in fives after that. */
export const roundPoints = (x: number) => (x < 10 ? Math.round(x) : Math.round(x / 5) * 5);

/**
 * What an hour of XP pays next to an hour of easy bossing. Anyone can train, so the level says Easy, but
 * there is no drop to hope for on the way: every hour is spent on the tile alone.
 */
export const XP_RATE = 1.15;

/**
 * Kills and XP climb closer to the clock than a drop does: 2,000 Rex is 27 hours somebody sat through,
 * while a drop can come on the first kill. The easy levels pay more here too, or a month of them is worth
 * less than one hard raid.
 */
const GRIND_CLIMB = 0.85;
const GRIND: Record<ContentLevel, number> = { 1: 1.3, 2: 1.4, 3: 1.45, 4: 1.6, 5: 2, 6: 2 };

/** What finishing all of a set or a combo adds, as a share of its pieces. */
export const ALL_BONUS = 0.25;

/**
 * Points for `hours` of work at a level. `opener` is false for a later step of the same ladder (25 kills
 * after 10): the level's floor and `skill` were already paid by the first step. `parts` is how many
 * bosses a combo asks for: each is a grind of its own, so it pays what they would as separate tiles,
 * and the same bonus as a finished set.
 */
export function levelPoints(hours: number, level: ContentLevel, opener = true, skill = 0, parts = 1, rate = 1): number {
  const info = LEVELS[level - 1];
  return Math.max(opener ? info.minPoints : 1, roundPoints(parts * workOf(hours / parts) * (parts > 1 ? 1 + ALL_BONUS : 1) * HOUR * info.multiplier * rate + (opener ? skill * SCALE : 0)));
}

/**
 * Points for the steps of a ladder of kills or XP, from the hours each takes in all (15 min, 2 h, 9 h).
 * Together they pay what the last one would alone, so cutting the same grind into more steps never makes it
 * worth more. Where learning the fight would make the first step pay over the next, they share.
 */
export function ladderPoints(hours: readonly number[], level: ContentLevel, skill = 0, parts = 1, rate = 1): number[] {
  const worth = (h: number) => parts * (Math.max(0, h) / parts) ** GRIND_CLIMB * (parts > 1 ? 1 + ALL_BONUS : 1) * HOUR * GRIND[level] * rate;
  const runs: { sum: number; n: number }[] = [];
  hours.forEach((h, i) => {
    runs.push({ sum: i ? worth(h) - worth(hours[i - 1]) : Math.max(LEVELS[level - 1].minPoints, worth(h) + skill * SCALE), n: 1 });
    while (runs.length > 1 && runs[runs.length - 1].sum / runs[runs.length - 1].n < runs[runs.length - 2].sum / runs[runs.length - 2].n) {
      const last = runs.pop()!;
      runs[runs.length - 1].sum += last.sum;
      runs[runs.length - 1].n += last.n;
    }
  });
  return runs.flatMap((r) => Array.from({ length: r.n }, () => Math.max(1, roundPoints(r.sum / r.n))));
}
