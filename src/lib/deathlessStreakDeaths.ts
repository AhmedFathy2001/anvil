/**
 * Which of the player's own deaths break a deathless streak (lib/deathlessStreak). Pure; kept apart
 * from lib/deathlessStreak so the board's bundle doesn't pull in the facts matcher.
 */
import { bossKeyForName } from '@/lib/pluginStats';
import { killTargetKeys } from '@/lib/pluginFacts/match';
import type { StreakRule } from '@/lib/deathlessStreak';

/** One of the player's own deaths, as the moments ingest read it. */
export interface StreakDeath {
  /** What killed them (lib/deathSource settled a guessed one to a boss or nothing). */
  source?: string | null;
  /** Monsters close by when it happened (newer plugins). */
  near?: string[] | null;
  /** Not a death: the player left the boss (`source`) after a kill in a row; breaks that boss's streaks only. */
  left?: boolean;
}

const keysOf = (name: string): string[] => {
  const keys = killTargetKeys(name);
  const boss = bossKeyForName(name.trim());
  return boss ? [...keys, `boss:${boss}`] : keys;
};

/**
 * Does this death break a streak on a tile with these kill targets? With `anyDeath`, always; else
 * only when the killer or a monster close by is one of the targets.
 */
export function deathBreaks(rule: StreakRule, targets: readonly string[], death: StreakDeath): boolean {
  if (rule.anyDeath && !death.left) return true;
  const want = new Set(targets.flatMap(keysOf));
  if (want.size === 0) return false;
  const names = [death.source, ...(death.near ?? [])].filter((n): n is string => typeof n === 'string' && !!n.trim());
  return names.some((n) => keysOf(n).some((k) => want.has(k)));
}

