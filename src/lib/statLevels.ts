// LEVEL goals on stat tiles: "reach 1500 total level", "reach 80 Slayer".
//
// A stat tile counts a skill's XP. A level goal names the same skill with a `level:` prefix
// ("level:overall", "level:slayer") and reads the LEVEL instead, so every milestone and gain path
// works on it unchanged: they all ask lib/statTracking's snapshotValue for a number, and this is
// what it answers for these keys. Total level is the reason this exists: overall XP says nothing
// about it (13m XP is 99 in one skill or a spread of 70s).
//
// Pure: tests run it without a database.

import type { HiscoresSnapshot } from '@/lib/hiscores';
import { SKILLS } from '@/lib/constants';
import { levelFromXp } from '@/lib/xp';

export const LEVEL_PREFIX = 'level:';

/** The skill a level key reads ("level:overall" → "overall"), or null for any other key. */
export function levelKeySkill(key: string): string | null {
  if (!key.startsWith(LEVEL_PREFIX)) return null;
  const skill = key.slice(LEVEL_PREFIX.length);
  return (SKILLS as readonly string[]).includes(skill) ? skill : null;
}

/** A tile's trackedStat is a level goal: every key is a level key. */
export function isLevelStat(trackedStat: string | null | undefined): boolean {
  const keys = (trackedStat ?? '').split(',').map((s) => s.trim()).filter(Boolean);
  return keys.length > 0 && keys.every((k) => levelKeySkill(k) != null);
}

/**
 * One skill's level from a snapshot. The hiscores give a level for ranked skills; an unranked one
 * (−1) still has its XP when the plugin pushed it, and otherwise is the floor (10 Hitpoints, 1 else).
 */
function skillLevel(snap: HiscoresSnapshot, skill: string): number {
  const s = snap.skills?.[skill];
  if (s && s.level > 0) return s.level;
  if (s && s.xp > 0) return levelFromXp(s.xp);
  return skill === 'hitpoints' ? 10 : 1;
}

/**
 * The level a level key reads. Total level: the hiscores' own overall level when ranked, else the
 * sum of every skill's level (an unranked overall still has its skills).
 */
export function levelValue(snap: HiscoresSnapshot | null | undefined, skill: string): number {
  if (!snap) return 0;
  if (skill !== 'overall') return skillLevel(snap, skill);
  const overall = snap.skills?.overall;
  if (overall && overall.level > 0) return overall.level;
  let total = 0;
  for (const k of SKILLS) if (k !== 'overall') total += skillLevel(snap, k);
  return total;
}

/**
 * Did a push or read that moved these keys move this tile key? A level key moves with its skill's XP,
 * total level ("level:overall") and overall XP with any skill's.
 */
export function statKeyMoved(key: string, moved: ReadonlySet<string>): boolean {
  if (moved.has(key)) return true;
  const skill = levelKeySkill(key) ?? (key === 'overall' ? 'overall' : null);
  if (skill == null) return false;
  if (skill !== 'overall') return moved.has(skill);
  for (const k of moved) if (k !== 'overall' && (SKILLS as readonly string[]).includes(k)) return true;
  return false;
}
