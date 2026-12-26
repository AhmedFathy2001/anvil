// Ready-made starts for a board: what goes on it, and how hard where that is the point. Everything a
// theme sets can be changed afterwards, so the one that is lit is read back from the settings. Pure.

import { DEFAULT_MIX, type BoardSettings } from './board';
import type { Difficulty } from './deal';
import { MIXES } from './types';
import { itemIconUrl } from '@/lib/tileIcons';

export interface Theme {
  key: string;
  name: string;
  what: string;
  icon: string;
  mix: BoardSettings['mix'];
  /** Only for these. A theme without it takes any. */
  difficulty?: readonly Difficulty[];
}

const none: BoardSettings['mix'] = { bosses: 0, slayer: 0, raids: 0, skilling: 0, clues: 0, wild: 0, other: 0 };
export const THEMES: readonly Theme[] = [
  { key: 'all', name: 'A bit of everything', what: 'Raids, bosses, skills and a laugh', icon: itemIconUrl(6570), mix: DEFAULT_MIX },
  { key: 'raids', name: 'Raid week', what: 'Purples, clean runs and times', icon: itemIconUrl(20997), mix: { ...none, raids: 2, bosses: 1 }, difficulty: ['mid', 'hard'] },
  { key: 'bosses', name: 'Boss hunters', what: 'Uniques, pets and speed', icon: itemIconUrl(12921), mix: { ...none, bosses: 2, slayer: 1 } },
  { key: 'wild', name: 'Wilderness', what: 'Bosses, loot and player kills', icon: itemIconUrl(27690), mix: { ...none, wild: 2, slayer: 1, other: 1 } },
  { key: 'skill', name: 'Skillers', what: 'Laps, outfits and long grinds', icon: itemIconUrl(11850), mix: { ...none, skilling: 2, clues: 1 } },
  { key: 'new', name: 'New players', what: 'No raids, nothing brutal', icon: itemIconUrl(314), mix: { ...none, bosses: 1, skilling: 2, clues: 1, other: 1 }, difficulty: ['easy'] },
];

/** What a theme changes. Keeps the difficulty where it suits; leaving New players goes back to Mixed. */
export function applyTheme(t: Theme, s: BoardSettings): Pick<BoardSettings, 'mix' | 'difficulty'> {
  const from = themeOf(s);
  const keep = t.difficulty ? t.difficulty.includes(s.difficulty) : from?.key !== 'new';
  return { mix: { ...t.mix }, difficulty: keep ? s.difficulty : (t.difficulty?.[0] ?? 'mid') };
}

/** The theme the settings still match, if any. */
export const themeOf = (s: Pick<BoardSettings, 'mix' | 'difficulty'>): Theme | null =>
  THEMES.find((t) => MIXES.every((m) => t.mix[m] === s.mix[m]) && (!t.difficulty || t.difficulty.includes(s.difficulty))) ?? null;
