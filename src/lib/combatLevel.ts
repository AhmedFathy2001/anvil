// Combat level is worked out from seven skills; it isn't a skill, so 99 of it means nothing and 126, the
// highest there is, is the one worth celebrating. The game announces it with the same line as a skill
// ("you've just advanced your Combat level"), which is how it reaches us as one.

export const MAX_COMBAT_LEVEL = 126;
/** The metric a combat milestone is stored under, beside the skills. */
export const COMBAT_METRIC = 'combat';

export const isCombat = (skill: unknown): boolean => typeof skill === 'string' && skill.trim().toLowerCase() === COMBAT_METRIC;

type Levels = { skills?: Record<string, { level?: number } | undefined> } | null | undefined;

const PARTS = ['attack', 'strength', 'defence', 'hitpoints', 'ranged', 'prayer', 'magic'] as const;

/** Combat level from a hiscores reading, or null without a Hitpoints level. */
export function combatLevelOf(s: Levels): number | null {
  const [attack, strength, defence, hitpoints, ranged, prayer, magic] = PARTS.map((k) => s?.skills?.[k]?.level ?? 0);
  if (!hitpoints) return null;
  const base = 0.25 * (defence + hitpoints + Math.floor(prayer / 2));
  const melee = 0.325 * (attack + strength);
  const range = 0.325 * (Math.floor(ranged / 2) + ranged);
  const mage = 0.325 * (Math.floor(magic / 2) + magic);
  return Math.floor(base + Math.max(melee, range, mage));
}

/** Went from below 126 to 126. A reading missing one of the seven skills can't say, so it never counts. */
export function reachedMaxCombat(before: Levels, after: Levels): boolean {
  if (PARTS.some((k) => !((before?.skills?.[k]?.level ?? 0) > 0))) return false;
  return combatLevelOf(before)! < MAX_COMBAT_LEVEL && (combatLevelOf(after) ?? 0) >= MAX_COMBAT_LEVEL;
}
