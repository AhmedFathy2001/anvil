// Territory war's map picture in Discord (lib/territoryMapImage): when it is due, who held what at
// the moment it shows, and the words of the post. PURE: the tick, the image route and the tests share
// every answer. The posting itself is lib/gameModes/territoryMapPostDb.
//
// One picture a day while the war runs, every 24 hours from the start like the daily digest (so it
// lands at the hour the host picked to begin), and one at the end. None while the standings curtain
// is down: the picture is nothing but who holds what (lib/standingsVisibility).

import { type Holdings } from '@/lib/gameModes/territory';
import { REGION_KEYS, isRegionKey } from '@/lib/gameModes/territoryMap';

export const MAP_POST_DAY_MS = 24 * 3_600_000;

/** A day's picture this close to the end is skipped: the final picture is about to go out. */
export const MAP_POST_END_GAP_MS = 3 * 3_600_000;

/**
 * Which day's picture is due now (1 = a day after the start), or null for none. The caller posts it
 * once per day number (a box that was down posts the latest day only, never a backlog).
 */
export function dueMapDay(nowMs: number, startMs: number, endMs: number | null): number | null {
  if (nowMs < startMs) return null;
  if (endMs != null && nowMs >= endMs - MAP_POST_END_GAP_MS) return null;
  const day = Math.floor((nowMs - startMs) / MAP_POST_DAY_MS);
  return day >= 1 ? day : null;
}

export interface HoldSpan {
  regionKey: string;
  teamId: number;
  fromMs: number;
  /** Null = still held. */
  toMs: number | null;
}

/** Region → holder at one instant, from the hold history (a hold covers [from, to)). */
export function holdingsAt(holds: readonly HoldSpan[], atMs: number): Holdings {
  const out: Holdings = Object.fromEntries(REGION_KEYS.map((k) => [k, null]));
  for (const h of holds) {
    if (!isRegionKey(h.regionKey)) continue;
    if (h.fromMs <= atMs && (h.toMs == null || h.toMs > atMs)) out[h.regionKey] = h.teamId;
  }
  return out;
}

export interface MapStanding {
  teamId: number;
  name: string;
  color: string;
  regions: number;
  points: number;
}

/** The standings strip: most points first, then most regions, then name. */
export function mapStandings(
  teams: readonly { id: number; name: string; color: string }[],
  holdings: Holdings,
  points: ReadonlyMap<number, { points: number }>,
): MapStanding[] {
  const count = new Map<number, number>();
  for (const t of Object.values(holdings)) if (t != null) count.set(t, (count.get(t) ?? 0) + 1);
  return teams
    .map((t) => ({ teamId: t.id, name: t.name, color: t.color, regions: count.get(t.id) ?? 0, points: points.get(t.id)?.points ?? 0 }))
    .sort((a, b) => b.points - a.points || b.regions - a.regions || a.name.localeCompare(b.name));
}

/** The post's words. `day` null = the final picture. */
export function mapPostText(day: number | null, standings: readonly MapStanding[]): { title: string; description: string } {
  const title = day == null ? 'The final map' : `The map after day ${day}`;
  const top = standings[0];
  const tied = standings.length > 1 && standings[1].points === top?.points;
  let lead: string;
  if (!top || (top.points <= 0 && top.regions <= 0)) lead = 'Nobody holds a region yet.';
  else if (tied) lead = `It is level at the top on ${top.points} points.`;
  // The final post names the map's best, not the event's winner: the end post ranks every point.
  else if (day == null) lead = `${top.name} earned the most from the map: ${top.points} points, with ${plural(top.regions, 'region')} held at the end.`;
  else lead = `${top.name} lead with ${top.points} points and ${plural(top.regions, 'region')}.`;
  return { title, description: day == null ? lead : `Who holds what after day ${day}. ${lead}` };
}

function plural(n: number, word: string): string {
  return `${n} ${n === 1 ? word : `${word}s`}`;
}
