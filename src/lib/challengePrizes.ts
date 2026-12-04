// Coin prizes on a competitive tile (a challenge event's challenge): gp per place, paid from the clan
// coffer to each placed team when the event settles, alongside the points the place already pays.
//
// No database here, so the editor, the board and the tests can all read what a tile promises.
//
// STORAGE. The prize rides in `tiles.places`, the column that already says what each place is worth.
// A tile with no coin prize keeps the bare points list it always had ([5,3,1]); one with a prize holds
//   { "points": [5,3,1], "gp": [10000000, 5000000], "hold": true }
// `points` may be absent (a challenge's default 5, 3, 1). lib/competeRules parsePlaces reads both
// shapes, so nothing that only wants the points has to know the prize is there.
//
// HOLD. Like a weekly ladder (lib/coffer setWeeklyPool), the host chooses whether saving the prize
// holds its gp in the coffer now, or only records the promise. At settle the hold is released FIRST,
// then each placed team's award is funded against what is available; a place the pot can't cover is
// written unfunded and the team still scores its points.

import { CHALLENGE_PLACES } from '@/lib/competeRules';
import { formatGp } from '@/lib/itemPrices';

/** The most places a tile can pay, matching parsePlaces. */
export const MAX_PRIZE_PLACES = 10;
/** No single place pays more than this (a typo guard: 1,000b gp). */
const MAX_PLACE_GP = 1_000_000_000_000;

export interface PlacePrize {
  /** Gp per place, best first. A 0 pays that place nothing. */
  gp: number[];
  /** Hold the total in the coffer from the moment it is saved. */
  hold: boolean;
}

/** Normalize a prize from a body or a stored object: whole gp, trailing zeros dropped. Null when it pays nothing. */
export function normalizePlacePrize(raw: unknown): PlacePrize | null {
  if (!raw || typeof raw !== 'object') return null;
  const o = raw as { gp?: unknown; hold?: unknown };
  if (!Array.isArray(o.gp)) return null;
  const gp = o.gp.slice(0, MAX_PRIZE_PLACES).map((n) => {
    const v = Math.floor(Number(n));
    return Number.isFinite(v) && v > 0 ? Math.min(v, MAX_PLACE_GP) : 0;
  });
  while (gp.length && gp[gp.length - 1] === 0) gp.pop();
  if (gp.length === 0) return null;
  return { gp, hold: o.hold !== false };
}

/** The coin prize stored in a tile's `places` column, or null (the bare points list carries none). */
export function parsePlacePrize(raw: unknown): PlacePrize | null {
  let v = raw;
  if (typeof raw === 'string') {
    try {
      v = JSON.parse(raw);
    } catch {
      return null;
    }
  }
  if (!v || typeof v !== 'object' || Array.isArray(v)) return null;
  return normalizePlacePrize(v);
}

/** The `places` column for these points and this prize. No prize keeps the bare list. */
export function encodePlaces(points: number[] | null, prize: PlacePrize | null): string | null {
  if (!prize) return points ? JSON.stringify(points) : null;
  return JSON.stringify({ ...(points ? { points } : {}), gp: prize.gp, hold: prize.hold });
}

/** Everything the prize promises, in gp. */
export function prizeTotal(prize: PlacePrize | null): number {
  return prize ? prize.gp.reduce((a, b) => a + b, 0) : 0;
}

/** Same prize, same hold: no coffer write needed. */
export function samePrize(a: PlacePrize | null, b: PlacePrize | null): boolean {
  if (!a || !b) return a === b;
  return a.hold === b.hold && a.gp.length === b.gp.length && a.gp.every((n, i) => n === b.gp[i]);
}

/**
 * The points each place pays at the end, best first (what lib/competeSettle settles): the tile's own
 * list, or a challenge's default. Null on a board that isn't scored by points (the leader alone takes
 * the tile) or a points tile that sets no places (the leader alone, at the tile's own points).
 */
export function settledPlaces(points: number[] | null, opts: { pointsBoard: boolean; challenge: boolean }): number[] | null {
  if (!opts.pointsBoard) return null;
  return points ?? (opts.challenge ? CHALLENGE_PLACES : null);
}

/**
 * How many places a coin prize can pay: every place that scores (a place worth 0 points takes no
 * completion, so no prize either), or the leader alone.
 */
export function prizeSlots(places: number[] | null): number {
  return places ? places.length : 1;
}

/**
 * Who is owed what once a tile settles. `placed` is each team that took a place (1 = the leader), as
 * the settle wrote their completions; each takes its place's gp. A place worth nothing is left out.
 */
export function prizeAwards(placed: { teamId: number; place: number }[], prize: PlacePrize | null): { teamId: number; place: number; gp: number }[] {
  if (!prize) return [];
  return placed.map((p) => ({ ...p, gp: prize.gp[p.place - 1] ?? 0 })).filter((a) => a.gp > 0);
}

export function ordinal(n: number): string {
  const tens = n % 100;
  if (tens >= 11 && tens <= 13) return `${n}th`;
  return `${n}${n % 10 === 1 ? 'st' : n % 10 === 2 ? 'nd' : n % 10 === 3 ? 'rd' : 'th'}`;
}

/**
 * What each place wins, for the board: "1st: 5 points and 10m gp, 2nd: 3 points and 5m gp, 3rd: 1 point".
 * `places` are the points as settled (settledPlaces): null means the leader alone takes the tile, so
 * only their gp is said. A place worth 0 points takes nothing. Null when there is nothing to say.
 */
export function prizeLine(places: number[] | null, prize: PlacePrize | null): string | null {
  const parts: string[] = [];
  const slots = places ?? [0];
  for (let i = 0; i < slots.length; i++) {
    const pts = slots[i];
    if (places && pts <= 0) continue;
    const gp = prize?.gp[i] ?? 0;
    const bits = [pts > 0 ? `${pts} point${pts === 1 ? '' : 's'}` : null, gp > 0 ? `${formatGp(gp)} gp` : null].filter(Boolean);
    if (bits.length) parts.push(`${ordinal(i + 1)}: ${bits.join(' and ')}`);
  }
  return parts.length ? parts.join(', ') : null;
}

/** What a tile delete says when coffer money hangs on the tile and the caller isn't a treasurer. */
export const TILE_DELETE_TREASURER_ERROR = 'This tile holds coin prizes from the clan coffer. Ask an admin or treasurer to delete it, or clear its prizes first.';

/**
 * May this caller delete the tile? A tile with a live prize hold or award rows moves coffer money when it
 * goes, so it takes a treasurer (lib/auth verifyEventTreasurer), like every other coffer path.
 */
export function tileDeleteNeedsTreasurer(money: { pool: boolean; awards: number }): boolean {
  return money.pool || money.awards > 0;
}
