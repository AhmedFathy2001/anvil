// The exact kinds of tile a host can keep off a list: the collection log, Last Man Standing, set party
// sizes. Finer than the mix (./types MIXES) and the Point Hunt's four kinds. Pure.

import type { PoolTask } from './types';

const idea = (t: PoolTask, ...starts: string[]) => starts.some((s) => t.id.startsWith(`idea:${s}`));
/** Any amount or drop of it; XP has its own switch. */
const about = (t: PoolTask, mix: PoolTask['mix']) => t.mix === mix && t.kind !== 'xp';

export interface Draw {
  key: string;
  name: string;
  under: string;
  /** Whole areas of the game. A bingo board sets those with its mix, so only a Point Hunt shows them. */
  area?: boolean;
  is: (t: PoolTask) => boolean;
}

const RAIDS_AND_BOSSES = 'Bosses and raids';
const SKILLS = 'Skilling';
const DROPS = 'Drops';
const REST = 'Everything else';
export const DRAWS = [
  { key: 'raids', name: 'Raids', under: RAIDS_AND_BOSSES, area: true, is: (t) => about(t, 'raids') },
  { key: 'bosses', name: 'Other bosses', under: RAIDS_AND_BOSSES, area: true, is: (t) => about(t, 'bosses') },
  { key: 'slayer', name: 'Slayer bosses and monsters', under: RAIDS_AND_BOSSES, area: true, is: (t) => about(t, 'slayer') },
  { key: 'wild', name: 'Wilderness', under: RAIDS_AND_BOSSES, area: true, is: (t) => about(t, 'wild') },
  { key: 'solo', name: 'Solo raids', under: RAIDS_AND_BOSSES, is: (t) => t.style === 'feat' && t.mix === 'raids' },
  { key: 'small', name: 'Duo and trio raids', under: RAIDS_AND_BOSSES, is: (t) => idea(t, 'tob-duo', 'tob-trio') },
  { key: 'party', name: 'Big raids and team boss kills', under: RAIDS_AND_BOSSES, is: (t) => t.style === 'together' && !idea(t, 'tob-duo', 'tob-trio') },
  { key: 'tombs', name: 'Tombs raid levels (250, 400, 500)', under: RAIDS_AND_BOSSES, is: (t) => idea(t, 'toa-250', 'toa-400', 'toa-500') },
  { key: 'each', name: 'One of each boss', under: RAIDS_AND_BOSSES, is: (t) => t.style === 'each' },
  { key: 'speed', name: 'Speed runs', under: RAIDS_AND_BOSSES, is: (t) => t.style === 'speed' },
  { key: 'streak', name: 'Streaks without dying', under: RAIDS_AND_BOSSES, is: (t) => idea(t, 'zulrah-streak', 'cg-streak', 'hydra-streak', 'callisto-streak', 'vetion-streak') },
  { key: 'feats', name: 'Jads, capes and awakened bosses', under: RAIDS_AND_BOSSES, is: (t) => t.kind === 'feat' && t.style === 'feat' && t.mix !== 'raids' },
  { key: 'combat', name: 'Combat skills', under: SKILLS, is: (t) => !!t.combatXp },
  { key: 'minigames', name: 'Skilling bosses and minigames', under: SKILLS, is: (t) => t.kind === 'count' && t.mix === 'skilling' && t.style === 'kills' },
  { key: 'laps', name: 'Agility laps', under: SKILLS, is: (t) => t.style === 'laps' },
  { key: 'uniques', name: 'Single drops', under: DROPS, is: (t) => t.kind === 'drop' && t.style === 'drop' },
  { key: 'sets', name: 'Sets', under: DROPS, is: (t) => t.style === 'set' },
  { key: 'pets', name: 'Pets', under: DROPS, is: (t) => t.style === 'pet' },
  { key: 'clues', name: 'Clues', under: REST, area: true, is: (t) => about(t, 'clues') },
  { key: 'ca', name: 'Combat tasks', under: REST, is: (t) => idea(t, 'ca-') },
  { key: 'diary', name: 'Diaries', under: REST, is: (t) => idea(t, 'diary-', 'wild-diary') },
  { key: 'log', name: 'Collection log', under: REST, is: (t) => t.style === 'log' },
  { key: 'loot', name: 'Loot value', under: REST, is: (t) => t.style === 'loot' },
  { key: 'lms', name: 'Last Man Standing', under: REST, is: (t) => t.family === 'lms' },
  { key: 'pk', name: 'Player kills', under: REST, is: (t) => !!t.pvp },
  { key: 'odd', name: 'Odd ones (chickens, Herbiboars, rumours)', under: REST, is: (t) => t.style === 'fun' },
] as const satisfies readonly Draw[];
export type DrawKey = (typeof DRAWS)[number]['key'];

/** Player kills are easy to fake and hard to prove, so they are off unless a host turns them on. */
const ALWAYS_OFF: readonly DrawKey[] = ['pk'];
/** What an event starts without. A log slot counts once ever, so a clan that has most of them can't do much with it. */
export const START_OFF: readonly DrawKey[] = ['log', 'pk'];

/** Whether the host keeps this one off. */
export const isOff = (t: PoolTask, off: readonly DrawKey[] = ALWAYS_OFF) => off.some((key) => DRAWS.find((d) => d.key === key)?.is(t));
