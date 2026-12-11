// LEVEL REQUIREMENTS on a goals board's goal: the levels its item needs before it is any use
// ("Zeal (Horn of Bran)" needs 84 Prayer and 70 Defence). Shown as lines under the goal, with the
// character's level beside each. They never gate the goal: it still completes on the drop.
//
// Stored on the tile (tiles.goal_reqs) as JSON `[{"skill":"prayer","level":84}, ...]`. Filled from
// KNOWN_UNLOCKS when an item goal is added or set to count other items; the owner or a helper can
// add or remove lines by hand after.
//
// Pure: tests run it without a database.

import { SKILLS, SKILL_LABELS } from '@/lib/constants';

export interface LevelReq {
  skill: string;
  level: number;
}

/** At most this many lines under one goal. */
export const MAX_LEVEL_REQS = 6;

const REQ_SKILLS: ReadonlySet<string> = new Set(SKILLS.filter((s) => s !== 'overall'));

/** Items whose use has known level requirements, by item id. Small on purpose: add as boards need. */
export const KNOWN_UNLOCKS: Readonly<Record<number, readonly LevelReq[]>> = {
  // Arcane prayer scroll: Augury.
  21079: [{ skill: 'prayer', level: 77 }, { skill: 'defence', level: 70 }],
  // Dexterous prayer scroll: Rigour.
  21034: [{ skill: 'prayer', level: 74 }, { skill: 'defence', level: 70 }],
  // Horn of Bran: Zeal.
  34679: [{ skill: 'prayer', level: 84 }, { skill: 'defence', level: 70 }],
};

/** Stored JSON to lines; anything malformed is dropped, never thrown. */
export function parseLevelReqs(raw: string | null | undefined): LevelReq[] {
  if (!raw) return [];
  try {
    const v: unknown = JSON.parse(raw);
    return Array.isArray(v) ? normalizeLevelReqs(v) : [];
  } catch {
    return [];
  }
}

/** One line per skill (the higher level wins), real skills only, levels 2..99, in a fixed order. */
function normalizeLevelReqs(rows: unknown[]): LevelReq[] {
  const best = new Map<string, number>();
  for (const r of rows) {
    if (!r || typeof r !== 'object') continue;
    const { skill, level } = r as { skill?: unknown; level?: unknown };
    if (typeof skill !== 'string' || !REQ_SKILLS.has(skill)) continue;
    const n = Number(level);
    if (!Number.isInteger(n) || n < 2 || n > 99) continue;
    best.set(skill, Math.max(best.get(skill) ?? 0, n));
  }
  return SKILLS.filter((s) => best.has(s)).map((skill) => ({ skill, level: best.get(skill)! }));
}

/** The stored form, or null when there are none. */
export function levelReqsJson(reqs: readonly LevelReq[]): string | null {
  return reqs.length ? JSON.stringify(reqs.map(({ skill, level }) => ({ skill, level }))) : null;
}

/** A hand edit that cleared every line: kept as an empty list, so the item's own lines don't come back. */
export const NO_LEVEL_REQS = '[]';

/** What an edit sent: an array of lines, or null to clear. */
export function checkLevelReqs(raw: unknown): { ok: true; value: string | null } | { ok: false; error: string } {
  if (raw == null || (Array.isArray(raw) && raw.length === 0)) return { ok: true, value: NO_LEVEL_REQS };
  if (!Array.isArray(raw)) return { ok: false, error: 'Pick a skill and a level.' };
  for (const r of raw) {
    const { skill, level } = (r ?? {}) as { skill?: unknown; level?: unknown };
    if (typeof skill !== 'string' || !REQ_SKILLS.has(skill)) return { ok: false, error: 'Pick a skill.' };
    const n = Number(level);
    if (!Number.isInteger(n) || n < 2 || n > 99) return { ok: false, error: 'A level is 2 to 99.' };
  }
  const reqs = normalizeLevelReqs(raw);
  if (reqs.length > MAX_LEVEL_REQS) return { ok: false, error: `Up to ${MAX_LEVEL_REQS} levels on one goal.` };
  return { ok: true, value: levelReqsJson(reqs) ?? NO_LEVEL_REQS };
}

/**
 * The lines a goal shows. Stored ones when the goal has any (or a hand edit cleared them, `[]`); a goal
 * never given any (made before these existed, like the first goals boards) gets its items' own unlock
 * levels, worked out on read, so no backfill is needed.
 */
export function goalLevelReqs(t: { goalReqs: string | null; tileType: string | null; trackedItemIds: string | null; itemRequirements: string | null }): LevelReq[] {
  if (t.goalReqs != null) return parseLevelReqs(t.goalReqs);
  const { ids, match } = goalItemIds(t);
  return unlockReqsFor(ids, match);
}

/** An item goal's item ids, whether it counts any one of them or all of them. */
export function goalItemIds(t: { tileType: string | null; trackedItemIds: string | null; itemRequirements: string | null }): { ids: number[]; match: 'any' | 'all' } {
  if (t.tileType !== 'drop') return { ids: [], match: 'any' };
  const read = (raw: string | null): unknown[] => {
    try {
      const v: unknown = JSON.parse(raw ?? '');
      return Array.isArray(v) ? v : [];
    } catch {
      return [];
    }
  };
  if (t.trackedItemIds) return { ids: read(t.trackedItemIds).map(Number).filter((n) => Number.isInteger(n) && n > 0), match: 'any' };
  const ids = read(t.itemRequirements)
    .map((r) => Number((r as { itemId?: unknown } | null)?.itemId))
    .filter((n) => Number.isInteger(n) && n > 0);
  return { ids, match: 'all' };
}

/**
 * The known requirements for a goal's items. Needing all of them: every line of every item (the
 * higher level per skill). Any one of them: only what every known item asks, at the lowest level
 * (Augury or Rigour: 74 Prayer and 70 Defence gets you one). Items with nothing known are ignored.
 */
export function unlockReqsFor(ids: readonly number[], match: 'any' | 'all'): LevelReq[] {
  const known = ids.map((id) => KNOWN_UNLOCKS[id]).filter((r): r is readonly LevelReq[] => !!r);
  if (known.length === 0) return [];
  if (match === 'all') return normalizeLevelReqs(known.flat());
  const out: LevelReq[] = [];
  for (const { skill } of known[0]) {
    const levels = known.map((reqs) => reqs.find((r) => r.skill === skill)?.level);
    if (levels.every((l) => l != null)) out.push({ skill, level: Math.min(...(levels as number[])) });
  }
  return normalizeLevelReqs(out);
}

export interface LevelReqLine {
  skill: string;
  level: number;
  /** The character's level now, or null when nothing has been read. */
  current: number | null;
  met: boolean;
  /** "Prayer 61 / 84", "Defence 70 ✓", or "Prayer — / 84" when unknown. */
  text: string;
}

/** A line as the page shows it. */
export function levelReqLine(req: LevelReq, current: number | null): LevelReqLine {
  const name = SKILL_LABELS[req.skill] ?? req.skill;
  const met = current != null && current >= req.level;
  const text = met ? `${name} ${req.level} ✓` : `${name} ${current ?? '—'} / ${req.level}`;
  return { skill: req.skill, level: req.level, current, met, text };
}
