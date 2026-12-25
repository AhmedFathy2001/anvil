/**
 * "Most" on the tiles that aren't fights (lib/competeRules): items dropped or gained, an item set's
 * items, XP in a skill and boss KC off the hiscores. Pure: the standings (lib/competeSettle) turn the
 * tile's credits or its stat gains into runs here, and rankCompete ranks them like any 'most' tile.
 *
 *   - Drops and gains: each credit's amount, added up (a plain drop tile, an item gain tile).
 *   - An item set: how many of the set's items, each up to its own count (a second Ahrim's hood
 *     past the one the set needs adds nothing).
 *   - XP and KC: each player's gain since the event started (lib/statStandings), summed per team, or
 *     the best player's on a Solo tile. The hiscores still never complete the tile: the end settles it.
 */
import type { CompeteRun } from '@/lib/competeRules';
import { isLevelStat } from '@/lib/statLevels';

export interface CompeteUnit {
  one: string;
  many: string;
}

export const KILLS_UNIT: CompeteUnit = { one: 'kill', many: 'kills' };

/** Loot value (a 'valuetotal' tile): gp hauled, added up. */
export const GP_UNIT: CompeteUnit = { one: 'gp', many: 'gp' };

/** What a 'most' count is of, for the words ("12 items", "4,200,000 XP"). */
export function competeUnit(tile: { tileType?: string | null; statType?: string | null; trackedStat?: string | null }): CompeteUnit {
  if (tile.trackedStat && tile.statType === 'skill') return isLevelStat(tile.trackedStat) ? { one: 'level', many: 'levels' } : { one: 'XP', many: 'XP' };
  if (tile.tileType === 'drop' || tile.tileType === 'gain') return { one: 'item', many: 'items' };
  if (tile.tileType === 'valuetotal') return GP_UNIT;
  return KILLS_UNIT;
}

/** A Solo ("any one member") tile ranks each player's own total, the team's best standing for it. */
export function isSoloMode(trackingMode: string | null | undefined): boolean {
  return trackingMode === 'solo' || trackingMode === 'individual';
}

export interface ItemCredit {
  id: number;
  teamId: number;
  playerId: number | null;
  itemId: number | null;
  amount: number;
  at: number;
}

/**
 * An item set's credits as runs: each item counts up to the set's own number of it, per team (per
 * player on a Solo tile), in the order they were credited. An item the set doesn't list adds nothing.
 */
export function cappedItemRuns(rows: readonly ItemCredit[], reqs: readonly { itemId: number; requiredAmount: number }[], solo = false): CompeteRun[] {
  const need = new Map(reqs.map((r) => [r.itemId, Math.max(1, r.requiredAmount)]));
  const had = new Map<string, number>();
  const out: CompeteRun[] = [];
  for (const r of [...rows].sort((a, b) => a.at - b.at || a.id - b.id)) {
    if (r.itemId == null || !need.has(r.itemId)) continue;
    const key = `${solo ? `${r.teamId}:${r.playerId ?? 0}` : r.teamId}:${r.itemId}`;
    const before = had.get(key) ?? 0;
    const after = Math.min(need.get(r.itemId)!, before + Math.max(0, r.amount));
    had.set(key, after);
    if (after > before) out.push({ teamId: r.teamId, playerId: r.playerId, value: after - before, at: r.at, seq: r.id });
  }
  return out;
}

/** Each player's stat gain as one run: rankCompete adds a team's up (or keeps the best player's, Solo). */
export function statGainRuns(players: readonly { playerId: number; teamId: number | null; gained: number }[]): CompeteRun[] {
  return players
    .filter((p): p is typeof p & { teamId: number } => p.teamId != null && p.gained > 0)
    .map((p) => ({ teamId: p.teamId, playerId: p.playerId, value: p.gained, at: 0, seq: p.playerId }));
}
