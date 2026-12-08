// The goals page's own editor (app/goals/[id]): what an owner may add, as plain choices, and the
// tile each becomes. Pure, so the client form and the route agree on every word and limit. The full
// tile editor stays one link away for anything these don't cover.

import { BOSSES, CA_TIERS, SKILLS } from '@/lib/constants';
import { caTierSelector } from '@/lib/caTierTiles';
import { LEVEL_PREFIX } from '@/lib/statLevels';

export type GoalAddKind = 'level' | 'kc' | 'item' | 'ca' | 'clog' | 'custom';

export const GOAL_ADD_KINDS: { key: GoalAddKind; label: string; hint: string }[] = [
  { key: 'level', label: 'Level', hint: 'A skill level, or total level' },
  { key: 'kc', label: 'Kill count', hint: 'Kills of one boss' },
  { key: 'item', label: 'Item', hint: 'Get an item, or a number of them' },
  { key: 'ca', label: 'Combat achievements', hint: 'Reach a tier' },
  { key: 'clog', label: 'Log page', hint: 'Finish a collection log page' },
  { key: 'custom', label: 'Something else', hint: 'You tick it off yourself' },
];

export interface GoalAddInput {
  kind?: unknown;
  /** level: a skill key or 'overall'; kc: a boss key; ca: a tier name; clog: a page name. */
  metric?: unknown;
  /** level: the level; kc: kills; item: how many. */
  target?: unknown;
  /** item: the item ids (any of them counts) and their names, for the label. */
  itemIds?: unknown;
  itemNames?: unknown;
  /** Optional wording; custom goals need it. */
  label?: unknown;
}

export interface GoalTileFields {
  label: string;
  tileType: string;
  trackedStat?: string | null;
  statType?: string | null;
  statGoal?: number | null;
  statBasis?: string;
  trackedItemIds?: string | null;
  requiredAmount?: number | null;
  targetNpcs?: string | null;
  countMode?: string | null;
  points: number;
}

export type GoalAddCheck = { ok: true; tile: GoalTileFields } | { ok: false; error: string };

export const MAX_GOAL_LABEL = 60;
const cap = (s: string) => s.charAt(0).toUpperCase() + s.slice(1);
const int = (v: unknown) => (typeof v === 'number' ? v : typeof v === 'string' ? Number(v.replace(/[, ]/g, '')) : NaN);

/** What the given words make, or why not. `clogPages` checks a log page name (server side). */
export function checkGoalAdd(input: GoalAddInput, clogPages?: readonly string[]): GoalAddCheck {
  const kind = input.kind as GoalAddKind;
  const metric = typeof input.metric === 'string' ? input.metric.trim() : '';
  const target = Math.floor(int(input.target));
  const custom = typeof input.label === 'string' ? input.label.trim().replace(/\s+/g, ' ') : '';
  if (custom.length > MAX_GOAL_LABEL) return { ok: false, error: `Keep the name under ${MAX_GOAL_LABEL} characters.` };
  const named = (fallback: string) => custom || fallback;

  if (kind === 'level') {
    const skill = metric.toLowerCase();
    if (!(SKILLS as readonly string[]).includes(skill)) return { ok: false, error: 'Pick a skill.' };
    const max = skill === 'overall' ? 2376 : 99;
    const min = skill === 'overall' ? 33 : 2;
    if (!(target >= min && target <= max)) return { ok: false, error: skill === 'overall' ? 'A total level up to 2,376.' : 'A level between 2 and 99.' };
    const label = skill === 'overall' ? `${target.toLocaleString('en-US')} total level` : `${target} ${cap(skill)}`;
    return { ok: true, tile: { label: named(label), tileType: 'standard', trackedStat: `${LEVEL_PREFIX}${skill}`, statType: 'skill', statGoal: target, statBasis: 'milestone', points: 1 } };
  }
  if (kind === 'kc') {
    const boss = BOSSES.find((b) => b.key === metric);
    if (!boss) return { ok: false, error: 'Pick a boss.' };
    if (!(target >= 1 && target <= 100_000)) return { ok: false, error: 'A kill count between 1 and 100,000.' };
    return { ok: true, tile: { label: named(`${target.toLocaleString('en-US')} ${boss.label} kills`), tileType: 'standard', trackedStat: boss.key, statType: 'boss', statGoal: target, statBasis: 'milestone', points: 1 } };
  }
  if (kind === 'item') {
    const ids = Array.isArray(input.itemIds) ? [...new Set(input.itemIds.map(Number).filter((n) => Number.isInteger(n) && n > 0))].slice(0, 20) : [];
    if (ids.length === 0) return { ok: false, error: 'Pick an item.' };
    const count = Number.isFinite(target) && target > 0 ? Math.min(target, 100_000) : 1;
    const names = Array.isArray(input.itemNames) ? input.itemNames.filter((n): n is string => typeof n === 'string' && n.trim() !== '').map((n) => n.trim()).slice(0, 3) : [];
    const what = names.length ? names.join(' / ') : 'Item';
    return { ok: true, tile: { label: named(count > 1 ? `${count.toLocaleString('en-US')} ${what}` : what), tileType: 'drop', trackedItemIds: JSON.stringify(ids), requiredAmount: count, points: 1 } };
  }
  if (kind === 'ca') {
    const tier = CA_TIERS.find((t) => t.toLowerCase() === metric.toLowerCase());
    if (!tier) return { ok: false, error: 'Pick a tier.' };
    return { ok: true, tile: { label: named(`${tier} combat achievements`), tileType: 'ca', targetNpcs: JSON.stringify([caTierSelector(tier)]), requiredAmount: 1, points: 1 } };
  }
  if (kind === 'clog') {
    const page = clogPages ? clogPages.find((p) => p.toLowerCase() === metric.toLowerCase()) : metric;
    if (!page) return { ok: false, error: 'Pick a log page.' };
    return { ok: true, tile: { label: named(`${page} log`), tileType: 'clog', countMode: 'complete', targetNpcs: JSON.stringify([page]), requiredAmount: 1, points: 1 } };
  }
  if (kind === 'custom') {
    if (!custom) return { ok: false, error: 'Say what the goal is.' };
    return { ok: true, tile: { label: custom, tileType: 'standard', points: 1 } };
  }
  return { ok: false, error: 'Pick what kind of goal it is.' };
}

/** A goal the owner ticks off by hand: nothing tracks it. */
export function isManualGoal(t: { tileType: string | null; trackedStat: string | null }): boolean {
  return t.tileType === 'standard' && !t.trackedStat;
}
