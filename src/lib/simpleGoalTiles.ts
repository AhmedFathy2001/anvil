// Simple goals ("99 Slayer", "500 Vorkath", "finish the Barrows page") as tiles on a character's
// default goals board (lib/goals). Pure: the shapes both ways, so the profile card and the plugin's
// You tab keep reading goals exactly as before while the goals themselves live on the board.

import { BOSSES } from '@/lib/constants';
import { LEVEL_PREFIX, levelKeySkill } from '@/lib/statLevels';
import type { GoalKind } from '@/lib/goalRules';
import type { GoalRow } from '@/lib/goalProgress';

/** The board quick-add goals land on, made on first use. */
export const DEFAULT_GOALS_BOARD_NAME = 'My goals';

export interface SimpleGoal {
  kind: GoalKind;
  metric: string;
  target: number;
  dueOn: string | null;
}

/** The tile columns a simple goal is stored as. */
export interface SimpleGoalTile {
  label: string;
  tileType: string;
  trackedStat: string | null;
  statType: string | null;
  statGoal: number | null;
  statBasis: string;
  countMode: string | null;
  targetNpcs: string | null;
  requiredAmount: number | null;
  /** The goal's own deadline, kept in the tile's rules (mission scoring reads only its own keys). */
  rules: string | null;
  points: number;
}

export interface TileForGoal {
  id: number;
  tileType: string | null;
  trackedStat: string | null;
  statType: string | null;
  statGoal: number | null;
  countMode: string | null;
  targetNpcs: string | null;
  rules: string | null;
}

const cap = (s: string) => s.charAt(0).toUpperCase() + s.slice(1);
const bossLabel = (key: string) => BOSSES.find((b) => b.key === key)?.label ?? key;

export function simpleGoalLabel(g: Pick<SimpleGoal, 'kind' | 'metric' | 'target'>): string {
  if (g.kind === 'skill') return `${g.target} ${cap(g.metric)}`;
  if (g.kind === 'boss') return `${g.target.toLocaleString('en-US')} ${bossLabel(g.metric)} kills`;
  return `${g.metric} log`;
}

export function simpleGoalTile(g: SimpleGoal): SimpleGoalTile {
  const rules = g.dueOn ? JSON.stringify({ dueOn: g.dueOn }) : null;
  const base = { label: simpleGoalLabel(g), rules, points: 1, countMode: null, targetNpcs: null, requiredAmount: null };
  if (g.kind === 'skill') {
    return { ...base, tileType: 'standard', trackedStat: `${LEVEL_PREFIX}${g.metric}`, statType: 'skill', statGoal: g.target, statBasis: 'milestone' };
  }
  if (g.kind === 'boss') {
    return { ...base, tileType: 'standard', trackedStat: g.metric, statType: 'boss', statGoal: g.target, statBasis: 'milestone' };
  }
  return { ...base, tileType: 'clog', trackedStat: null, statType: null, statGoal: null, statBasis: 'gain', countMode: 'complete', targetNpcs: JSON.stringify([g.metric]), requiredAmount: 1 };
}

function dueOnOf(rules: string | null): string | null {
  if (!rules) return null;
  try {
    const v = (JSON.parse(rules) as { dueOn?: unknown }).dueOn;
    return typeof v === 'string' && /^\d{4}-\d{2}-\d{2}$/.test(v) ? v : null;
  } catch {
    return null;
  }
}

/** A board tile read back as a simple goal, or null when it is any other kind of goal. */
export function tileAsSimpleGoal(t: TileForGoal): GoalRow | null {
  const dueOn = dueOnOf(t.rules);
  if (t.tileType === 'standard' && t.trackedStat && t.statGoal != null) {
    const skill = levelKeySkill(t.trackedStat);
    if (t.statType === 'skill' && skill && skill !== 'overall') return { id: t.id, kind: 'skill', metric: skill, target: t.statGoal, dueOn };
    if (t.statType === 'boss') return { id: t.id, kind: 'boss', metric: t.trackedStat, target: t.statGoal, dueOn };
    return null;
  }
  if (t.tileType === 'clog' && t.countMode === 'complete') {
    let pages: unknown = null;
    try {
      pages = JSON.parse(t.targetNpcs ?? 'null');
    } catch {
      /* not one page */
    }
    if (Array.isArray(pages) && pages.length === 1 && typeof pages[0] === 'string') return { id: t.id, kind: 'clog', metric: pages[0], target: 0, dueOn };
  }
  return null;
}
