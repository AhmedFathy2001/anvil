// The goals page's own editor (app/goals/[id]): what an owner may add, as plain choices, and the
// tile each becomes. Pure, so the client form and the route agree on every word and limit. A goals
// board never sends its owner into the event admin: this covers every goal a board holds.

import { BOSSES, CA_TIERS, SKILLS } from '@/lib/constants';
import { caTierSelector } from '@/lib/caTierTiles';
import { LEVEL_PREFIX } from '@/lib/statLevels';

export type GoalAddKind = 'level' | 'kc' | 'item' | 'raid' | 'pvp' | 'pk' | 'bank' | 'ca' | 'clog' | 'custom';

export const GOAL_ADD_KINDS: { key: GoalAddKind; label: string; hint: string }[] = [
  { key: 'level', label: 'Level', hint: 'A skill level, or total level' },
  { key: 'kc', label: 'Kill count', hint: 'Kills of one boss' },
  { key: 'item', label: 'Item', hint: 'Get an item, or a number of them' },
  { key: 'raid', label: 'Raid or delve', hint: 'A raid, an invocation, a delve or a wave' },
  { key: 'pvp', label: 'PvP kills', hint: 'Player kills in the Wilderness or on PvP worlds' },
  { key: 'pk', label: 'PK loot', hint: 'Loot value from player kills' },
  { key: 'bank', label: 'Bank value', hint: 'What your bank is worth' },
  { key: 'ca', label: 'Combat achievements', hint: 'Reach a tier' },
  { key: 'clog', label: 'Log page', hint: 'Finish a collection log page' },
  { key: 'custom', label: 'Something else', hint: 'You tick it off yourself' },
];

export interface GoalAddInput {
  kind?: unknown;
  /** level: a skill key or 'overall'; kc: a boss key; ca: a tier name; clog: a page name. */
  metric?: unknown;
  /** level: the level; kc: kills; item: how many; pvp: kills; pk / bank: gp ('10m', '1b'); raid: completions. */
  target?: unknown;
  /** raid: the delve or wave a run reaches, or the ToA invocation level. */
  depth?: unknown;
  /** item: the item ids and their names, in the same order. */
  itemIds?: unknown;
  itemNames?: unknown;
  /** item: 'any' (the default) = one of them counts; 'all' = every one of them, `target` of each. */
  match?: unknown;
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
  sourceNpcs?: string | null;
  conditions?: string | null;
  /** An all-of-these item goal: one requirement per item (lib/collectionSets), ungrouped = all needed. */
  itemRequirements?: string | null;
  points: number;
}

export type GoalAddCheck = { ok: true; tile: GoalTileFields } | { ok: false; error: string };

export const MAX_GOAL_LABEL = 60;
const cap = (s: string) => s.charAt(0).toUpperCase() + s.slice(1);
/** The raids and runs a goal can name, with the short name a label uses. */
export const GOAL_RAIDS: { id: string; label: string; short: string; depth?: { word: string; min: number; max: number } }[] = [
  { id: 'cox', label: 'Chambers of Xeric', short: 'CoX' },
  { id: 'tob', label: 'Theatre of Blood', short: 'ToB' },
  { id: 'toa', label: 'Tombs of Amascut', short: 'ToA', depth: { word: 'invocation', min: 0, max: 600 } },
  { id: 'doom', label: 'Doom of Mokhaiotl', short: 'Doom', depth: { word: 'delve', min: 1, max: 50 } },
  { id: 'colo', label: 'Fortis Colosseum', short: 'Colosseum', depth: { word: 'wave', min: 1, max: 12 } },
  { id: 'inferno', label: 'Inferno', short: 'Inferno', depth: { word: 'wave', min: 1, max: 69 } },
  { id: 'caves', label: 'Fight Caves', short: 'Fight Caves', depth: { word: 'wave', min: 1, max: 63 } },
];

/** '10m', '1.5b', '500k', '10,000,000' → gp, or NaN. */
export function parseGoalGp(v: unknown): number {
  if (typeof v === 'number') return v;
  if (typeof v !== 'string') return NaN;
  const m = /^\s*([\d.,]+)\s*([kmb]?)\s*$/i.exec(v);
  if (!m) return NaN;
  const n = Number(m[1].replace(/,/g, ''));
  return Math.round(n * ({ k: 1e3, m: 1e6, b: 1e9 } as Record<string, number>)[m[2].toLowerCase()] || n);
}

/** 10000000 → '10m', 1500000000 → '1.5b'. */
export function shortGp(n: number): string {
  const f = (x: number) => String(Math.round(x * 10) / 10);
  if (n >= 1e9) return `${f(n / 1e9)}b`;
  if (n >= 1e6) return `${f(n / 1e6)}m`;
  if (n >= 1e3) return `${f(n / 1e3)}k`;
  return String(n);
}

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
    const ids = goalItemIds(input.itemIds);
    if (ids.length === 0) return { ok: false, error: 'Pick an item.' };
    const count = Number.isFinite(target) && target > 0 ? Math.min(target, 100_000) : 1;
    const allNames = Array.isArray(input.itemIds) && Array.isArray(input.itemNames) ? nameByIdOf(input.itemIds, input.itemNames) : new Map<number, string>();
    const names = ids.map((id) => allNames.get(id)).filter((n): n is string => !!n).slice(0, 3);
    if (input.match === 'all' && ids.length > 1) {
      // Every one of them: a collection tile with each item required, nothing grouped.
      const reqs = ids.map((id) => ({ itemId: id, name: allNames.get(id) ?? `Item ${id}`, requiredAmount: count }));
      const what = names.length ? names.join(' + ') : 'Items';
      return { ok: true, tile: { label: named(count > 1 ? `${count.toLocaleString('en-US')} each of ${what}` : what), tileType: 'drop', trackedItemIds: null, itemRequirements: JSON.stringify(reqs), requiredAmount: null, points: 1 } };
    }
    const what = names.length ? names.join(' / ') : 'Item';
    return { ok: true, tile: { label: named(count > 1 ? `${count.toLocaleString('en-US')} ${what}` : what), tileType: 'drop', trackedItemIds: JSON.stringify(ids), requiredAmount: count, points: 1 } };
  }
  if (kind === 'pvp') {
    if (!(target >= 1 && target <= 100_000)) return { ok: false, error: 'A number of kills between 1 and 100,000.' };
    return { ok: true, tile: { label: named(`${target.toLocaleString('en-US')} PvP kills`), tileType: 'pvp', targetNpcs: '["any"]', requiredAmount: target, points: 1 } };
  }
  if (kind === 'pk' || kind === 'bank') {
    const gp = Math.floor(parseGoalGp(input.target));
    if (!(gp >= 1000 && gp <= 2_147_000_000)) return { ok: false, error: 'An amount like 10m or 1b.' };
    return kind === 'pk'
      ? { ok: true, tile: { label: named(`${shortGp(gp)} PK`), tileType: 'valuetotal', sourceNpcs: '["PvP"]', requiredAmount: gp, points: 1 } }
      : { ok: true, tile: { label: named(`${shortGp(gp).toUpperCase()} bank`), tileType: 'value', sourceNpcs: '["Bank"]', requiredAmount: gp, points: 1 } };
  }
  if (kind === 'raid') {
    const raid = GOAL_RAIDS.find((r) => r.id === metric);
    if (!raid) return { ok: false, error: 'Pick a raid.' };
    const count = Number.isFinite(target) && target > 0 ? Math.min(target, 10_000) : 1;
    const depthRaw = input.depth === '' || input.depth == null ? NaN : Math.floor(int(input.depth));
    let pick: Record<string, unknown> = { raid: raid.id, modes: ['normal'] };
    let label = count > 1 ? `${count.toLocaleString('en-US')} ${raid.short}` : raid.label;
    if (raid.depth && Number.isFinite(depthRaw)) {
      const d = raid.depth;
      if (!(depthRaw >= d.min && depthRaw <= d.max)) return { ok: false, error: `A ${d.word} between ${d.min} and ${d.max}.` };
      if (raid.id === 'toa') {
        pick = { raid: 'toa', toa: { min: depthRaw, entry: false } };
        label = `${count > 1 ? `${count.toLocaleString('en-US')} ` : ''}ToA ${depthRaw}`;
      } else {
        pick = { raid: raid.id, modes: ['normal'], depth: depthRaw };
        label = `${count > 1 ? `${count.toLocaleString('en-US')} ` : ''}${raid.short} ${d.word} ${depthRaw}`;
      }
    }
    return { ok: true, tile: { label: named(label), tileType: 'raid', conditions: JSON.stringify({ v: 1, raids: [pick] }), requiredAmount: count, points: 1 } };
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

/** Item id to the name sent alongside it (same order), for labels and requirements. */
function nameByIdOf(ids: unknown[], names: unknown[]): Map<number, string> {
  const out = new Map<number, string>();
  ids.forEach((raw, i) => {
    const id = Number(raw);
    const name = names[i];
    if (Number.isInteger(id) && id > 0 && typeof name === 'string' && name.trim()) out.set(id, name.trim().slice(0, 80));
  });
  return out;
}

/** An item goal's picked items: whole positive ids, no repeats, at most 20. */
export function goalItemIds(raw: unknown): number[] {
  return Array.isArray(raw) ? [...new Set(raw.map(Number).filter((n) => Number.isInteger(n) && n > 0))].slice(0, 20) : [];
}

/** A goal's own finish-by date: 'YYYY-MM-DD', or null/'' for none. */
export function checkGoalDue(raw: unknown): { ok: true; value: string | null } | { ok: false; error: string } {
  if (raw == null || raw === '') return { ok: true, value: null };
  if (typeof raw !== 'string' || !/^\d{4}-\d{2}-\d{2}$/.test(raw) || !Number.isFinite(Date.parse(`${raw}T00:00:00Z`))) return { ok: false, error: 'Pick a date.' };
  const year = Number(raw.slice(0, 4));
  if (year < 2013 || year > 2100) return { ok: false, error: 'Pick a date.' };
  return { ok: true, value: raw };
}

/** A goal the owner ticks off by hand: nothing tracks it. */
export function isManualGoal(t: { tileType: string | null; trackedStat: string | null }): boolean {
  return t.tileType === 'standard' && !t.trackedStat;
}

/**
 * The one number a goal's owner can change in place, and what it counts: the level or kills a stat
 * goal reaches, the gp a loot or bank goal needs, or how many of a thing. null when there is none to
 * change (a tier, a log page, a raid's own invocation or delve, a goal ticked by hand).
 */
export function goalAmountOf(t: { tileType: string | null; statGoal: number | null; requiredAmount: number | null; trackedStat: string | null }): { amount: number; unit: 'level' | 'kills' | 'gp' | 'count' } | null {
  if (t.tileType === 'standard') return t.trackedStat && t.statGoal != null ? { amount: t.statGoal, unit: t.trackedStat.startsWith(LEVEL_PREFIX) ? 'level' : 'kills' } : null;
  if (t.requiredAmount == null) return null;
  if (t.tileType === 'value' || t.tileType === 'valuetotal') return { amount: t.requiredAmount, unit: 'gp' };
  if (t.tileType === 'pvp') return { amount: t.requiredAmount, unit: 'kills' };
  if (t.tileType === 'drop' || t.tileType === 'raid') return { amount: t.requiredAmount, unit: 'count' };
  return null;
}

export const MAX_GOAL_DESCRIPTION = 300;

export type GoalEditCheck = { ok: true; patch: { label?: string; statGoal?: number; requiredAmount?: number; description?: string | null } } | { ok: false; error: string };

/** A rename and/or a new amount for one goal, checked against what it tracks. */
export function checkGoalEdit(
  t: { tileType: string | null; statGoal: number | null; requiredAmount: number | null; trackedStat: string | null; label?: string },
  input: { label?: unknown; amount?: unknown; description?: unknown },
): GoalEditCheck {
  const patch: { label?: string; statGoal?: number; requiredAmount?: number; description?: string | null } = {};
  if (input.description !== undefined) {
    const text = typeof input.description === 'string' ? input.description.trim() : '';
    if (text.length > MAX_GOAL_DESCRIPTION) return { ok: false, error: `Keep the description under ${MAX_GOAL_DESCRIPTION} characters.` };
    patch.description = text || null;
  }
  if (input.label !== undefined) {
    const label = typeof input.label === 'string' ? input.label.trim().replace(/\s+/g, ' ') : '';
    if (!label) return { ok: false, error: 'A goal needs a name.' };
    if (label.length > MAX_GOAL_LABEL) return { ok: false, error: `Keep the name under ${MAX_GOAL_LABEL} characters.` };
    patch.label = label;
  }
  if (input.amount !== undefined && input.amount !== '') {
    const cur = goalAmountOf(t);
    if (!cur) return { ok: false, error: 'This goal has no amount to change.' };
    const n = Math.floor(cur.unit === 'gp' ? parseGoalGp(input.amount) : int(input.amount));
    if (cur.unit === 'level') {
      const overall = t.trackedStat === `${LEVEL_PREFIX}overall`;
      if (!(n >= (overall ? 33 : 2) && n <= (overall ? 2376 : 99))) return { ok: false, error: overall ? 'A total level up to 2,376.' : 'A level between 2 and 99.' };
    } else if (cur.unit === 'gp') {
      if (!(n >= 1000 && n <= 2_147_000_000)) return { ok: false, error: 'An amount like 10m or 1b.' };
    } else if (!(n >= 1 && n <= 100_000)) return { ok: false, error: 'A number between 1 and 100,000.' };
    if (t.tileType === 'standard') patch.statGoal = n;
    else patch.requiredAmount = n;
    // The name carries the old number ("500 Vorkath kills", "10m PK"): it follows the new one,
    // unless the owner wrote a name of their own in the same edit.
    const name = patch.label ?? ('label' in t && typeof t.label === 'string' ? t.label : null);
    if (name && (patch.label === undefined || patch.label === (t as { label?: string }).label)) {
      const old = cur.amount;
      const forms = cur.unit === 'gp' ? [[shortGp(old), shortGp(n)], [shortGp(old).toUpperCase(), shortGp(n).toUpperCase()]] : [[old.toLocaleString('en-US'), n.toLocaleString('en-US')], [String(old), String(n)]];
      for (const [from, to] of forms) {
        const re = new RegExp(`(^|[^\\d.,])${from.replace(/[.]/g, '\\.')}(?![\\d.,]|[kmbKMB])`);
        if (re.test(name)) {
          patch.label = name.replace(re, `$1${to}`);
          break;
        }
      }
    }
  }
  return { ok: true, patch };
}
