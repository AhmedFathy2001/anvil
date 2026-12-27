import { statKeys } from '@/lib/tileKinds';

/**
 * A team's XP gained, for the event page's "XP gained" panel: what its players really gained.
 *
 * Not a sum of tiles: two Herblore tiles are one Herblore, kill counts are not XP, and a finished tile
 * stops at its goal (lib/overshoot), which read every team past a 200M tile as exactly 200M. Total XP,
 * when a tile tracks it, already is the answer; without one, each tracked skill counts once.
 */
export function teamXpGained(
  statTiles: { trackedStat?: string | null; statType?: string | null; statBasis?: string | null }[],
  players: { gains?: Record<string, number> }[],
): number {
  const keys = new Set(statTiles.filter((t) => t.statType === 'skill' && t.statBasis !== 'milestone' && t.trackedStat).map((t) => t.trackedStat!));
  const overall = [...keys].find((k) => statKeys(k).includes('overall'));
  const read = overall ? [overall] : [...keys];
  return players.reduce((sum, p) => sum + read.reduce((n, k) => n + (p.gains?.[k] ?? 0), 0), 0);
}
