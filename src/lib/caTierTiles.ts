// "Reach the Elite Combat Achievements tier": a combat task tile whose selector names a whole TIER
// ("Tier: Elite") instead of tasks.
//
// The plugin already reports the account's highest cleared tier (member_progress `caTier`, 0 = none,
// then Easy…Grandmaster), so these tiles are credited on the site when that number moves; no plugin
// change. Like a milestone stat tile, a tier counts only when it is CROSSED while the event runs:
// someone already at Elite never completes "reach Elite".
//
// Pure: tests run it without a database.

import { CA_TIER_NAMES } from '@/lib/memberProgress';

export const CA_TIER_SELECTOR_PREFIX = 'Tier: ';

/** The selector a tier tile stores ("Tier: Elite"). */
export function caTierSelector(tier: string): string {
  return `${CA_TIER_SELECTOR_PREFIX}${tier}`;
}

/** A selector's tier as the stored 1–6, or null when it names tasks instead. */
export function caTierOfSelector(sel: string): number | null {
  if (!sel.toLowerCase().startsWith(CA_TIER_SELECTOR_PREFIX.toLowerCase())) return null;
  const name = sel.slice(CA_TIER_SELECTOR_PREFIX.length).trim().toLowerCase();
  const i = CA_TIER_NAMES.findIndex((n, idx) => idx > 0 && n.toLowerCase() === name);
  return i > 0 ? i : null;
}

/**
 * The tier a tile asks for, or null when it isn't a tier tile. Several tier selectors mean any of
 * them, so the lowest is the bar.
 */
export function caTierGoal(selectors: readonly string[]): number | null {
  const tiers = selectors.map(caTierOfSelector).filter((t): t is number => t != null);
  return tiers.length ? Math.min(...tiers) : null;
}

/**
 * Did this report cross the tile's tier? `before` is the tier stored before the report, or null when
 * nothing was stored yet: then this report is the starting point and crosses nothing.
 */
export function caTierCrossed(before: number | null, after: number, goal: number): boolean {
  return before != null && before < goal && after >= goal;
}

/**
 * Where a game-mode world's progress is kept: its own key, so a Hardcore Worlds save's tier never
 * mixes with the main game's ("hardcore:caTier").
 */
export function modeProgressKey(mode: string, key: string): string {
  return `${mode}:${key}`;
}
