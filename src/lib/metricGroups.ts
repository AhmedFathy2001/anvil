// Ready-made sets of bosses and skills that count together as one competition: what a clan calls them,
// so nobody ticks four God Wars bosses by hand and nobody reads "Vardorvis + The Whisperer + 2 more".
//
// Pure. Each fits one competition (lib/weeklyMetricInput MAX_WEEKLY_METRIC_KEYS).

import { metricKeys } from './constants.ts';

export interface MetricGroup {
  type: 'skill' | 'boss';
  label: string;
  /** Comma-separated keys, in the order they are named. */
  metric: string;
  keywords?: string[];
}

export const METRIC_GROUPS: readonly MetricGroup[] = [
  { type: 'boss', label: 'DT2 bosses', metric: 'vardorvis,whisperer,dukeSucellus,leviathan', keywords: ['desert treasure'] },
  { type: 'boss', label: 'God Wars bosses', metric: 'generalGraardor,commanderZilyana,krilTsutsaroth,kreeArra', keywords: ['gwd'] },
  {
    type: 'boss',
    label: 'All raids',
    metric: 'chambersOfXeric,chambersOfXericChallengeMode,theatreOfBlood,theatreOfBloodHardMode,tombsOfAmascut,tombsOfAmascutExpertMode',
    keywords: ['cox', 'tob', 'toa'],
  },
  { type: 'boss', label: 'Nightmare and Phosani’s', metric: 'nightmare,phosanisNightmare' },
  { type: 'boss', label: 'Dagannoth Kings', metric: 'dagannothRex,dagannothPrime,dagannothSupreme', keywords: ['dks'] },
  { type: 'boss', label: 'Wilderness bosses', metric: 'callisto,artio,venenatis,spindel,vetion,calvarion', keywords: ['wildy'] },
  { type: 'boss', label: 'Slayer bosses', metric: 'abyssalSire,alchemicalHydra,araxxor,cerberus,grotesqueGuardians,kraken,thermonuclearSmokeDevil' },
  { type: 'boss', label: 'Both Gauntlets', metric: 'gauntlet,corruptedGauntlet', keywords: ['cg'] },
  { type: 'boss', label: 'Barrows and Moons', metric: 'barrows,lunarChests' },
  { type: 'skill', label: 'Gathering skills', metric: 'mining,fishing,woodcutting,hunter,farming' },
  { type: 'skill', label: 'Crafting skills', metric: 'crafting,smithing,fletching,herblore,cooking,runecraft,construction', keywords: ['artisan', 'production'] },
  { type: 'skill', label: 'Combat skills', metric: 'attack,strength,defence,ranged,magic,hitpoints,prayer' },
];

const setOf = (metric: string) => [...new Set(metricKeys(metric))].sort().join(',');
const BY_SET = new Map(METRIC_GROUPS.map((g) => [`${g.type}:${setOf(g.metric)}`, g]));

/** The ready-made set these keys are, in any order. Null when they are not exactly one. */
export function metricGroupOf(type: string, metric: string): MetricGroup | null {
  return BY_SET.get(`${type}:${setOf(metric)}`) ?? null;
}
