// The kinds of tile a host can ask for a number of on a Point Hunt. Every task is in exactly one, so the
// numbers add up to the list. Finer switches are in ./draws. Pure.

import type { PoolTask } from './types';

export const AREAS = [
  { key: 'bosses', name: 'Bosses', text: 'Kills, Slayer and the Wilderness' },
  { key: 'raids', name: 'Raids', text: 'Clears of any raid' },
  { key: 'xp', name: 'Skill XP', text: 'XP in one skill' },
  { key: 'training', name: 'Laps and skilling', text: 'Agility laps, Sepulchre, minigames' },
  { key: 'clues', name: 'Clues', text: 'Caskets of each tier' },
  { key: 'feats', name: 'One-off feats', text: 'Capes, Jads, fast and awakened kills' },
  { key: 'drops', name: 'Drops and sets', text: 'Uniques, and sets paid by the piece' },
  { key: 'pets', name: 'Pets', text: 'Any pet, or one boss\u2019s own' },
  { key: 'rest', name: 'Tasks and the rest', text: 'Combat tasks, diaries, loot, chickens' },
] as const;
export type Area = (typeof AREAS)[number]['key'];

export function areaOf(t: Pick<PoolTask, 'kind' | 'style' | 'mix' | 'pvp'>): Area {
  if (t.kind === 'drop') return t.style === 'pet' ? 'pets' : 'drops';
  if (t.kind === 'xp') return 'xp';
  if (t.mix === 'other' || t.style === 'tasks' || t.pvp) return 'rest';
  if (t.style === 'laps') return 'training';
  if (t.kind === 'feat') return 'feats';
  if (t.mix === 'raids' || t.mix === 'clues') return t.mix;
  return t.mix === 'skilling' ? 'training' : 'bosses';
}
