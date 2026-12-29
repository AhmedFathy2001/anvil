// Content levels: how few people can do something, 1 to 6, named like the game's combat
// achievement tiers: Easy, Medium, Hard, Elite, Master, Grandmaster.
//
// Hours say how long a tile takes; the level says who can take it on. The board generator pays for
// both: points = hours × 10 × the level's multiplier, never under the level's floor. The hours already
// count failed tries, so the multiplier stays small: one Zuk must not outpay a week of Maggot King.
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
  /** What an hour here pays next to an hour of open-to-all content. */
  multiplier: number;
  /** The least a first tile at this level is worth, however quick it is. */
  minPoints: number;
}

export const LEVELS: readonly LevelInfo[] = [
  { level: 1, name: 'Easy', multiplier: 1, minPoints: 5 },
  { level: 2, name: 'Medium', multiplier: 1.1, minPoints: 10 },
  { level: 3, name: 'Hard', multiplier: 1.25, minPoints: 15 },
  { level: 4, name: 'Elite', multiplier: 1.5, minPoints: 25 },
  { level: 5, name: 'Master', multiplier: 2, minPoints: 40 },
  // An hour is an hour: what sets the top apart is learning it (SKILL below).
  { level: 6, name: 'Grandmaster', multiplier: 2, minPoints: 40 },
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
  'kc:tzTokJad': 10,
  'kc:tzKalZuk': 35,
  'kc:solHeredit': 30,
  'idea:colo-fast': 30,
  'idea:inferno-fast': 60,
  'idea:doom-12': 50,
  'feat:duke sucellus (awakened)': 60,
  'feat:vardorvis (awakened)': 80,
  'feat:whisperer (awakened)': 90,
  'feat:leviathan (awakened)': 110,
  // More than the four apart: one player's worth of all of them.
  'feat:awakened-set': 375,
  "feat:tzhaar-ket-rak's third challenge": 35,
  "feat:tzhaar-ket-rak's fourth challenge": 45,
  "feat:tzhaar-ket-rak's fifth challenge": 70,
  "feat:tzhaar-ket-rak's sixth challenge": 90,
  'feat:sigil': 45,
  'feat:sigil-set': 200,
};
/** The rest, by level: a fast or deathless one-off, and the first step of a ladder. */
const FEAT_SKILL: Record<ContentLevel, number> = { 1: 0, 2: 5, 3: 10, 4: 20, 5: 45, 6: 45 };
const COUNT_SKILL: Record<ContentLevel, number> = { 1: 0, 2: 0, 3: 0, 4: 10, 5: 25, 6: 25 };

/** Points for learning it. Drops, XP, diaries and task lists are time: 0. */
export function skillPoints(t: { id: string; kind: string; style: string; level: ContentLevel }): number {
  if (SKILL[t.id] != null) return SKILL[t.id];
  if (t.style === 'tasks' || t.style === 'loot') return 0;
  if (t.kind === 'feat') return FEAT_SKILL[t.level];
  return t.kind === 'count' ? COUNT_SKILL[t.level] : 0;
}

/**
 * Points for `hours` of work at a level, in fives. `opener` is false for a later step of the same ladder
 * (25 kills after 10): the level's floor and `skill` were already paid by the first step.
 */
export function levelPoints(hours: number, level: ContentLevel, opener = true, skill = 0): number {
  const info = LEVELS[level - 1];
  return Math.max(opener ? info.minPoints : 5, Math.round((hours * 10 * info.multiplier + (opener ? skill : 0)) / 5) * 5);
}
