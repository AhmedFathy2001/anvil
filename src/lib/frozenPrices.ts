/**
 * Prices frozen when a tile opened (lib/priceSnapshots, lib/gearCheck): a gear-budget tile judges
 * every run on the market as it stood at the tile's opening, so two players doing the same run a day
 * apart are judged on the same numbers and a mid-event price spike can't fail a run.
 *
 * When a tile opens: its event's start (a lab session is an event, so its start too), or, for a tile
 * revealed later (a reveal-policy board, an announced mission), when it went live. A combo's part or
 * a race's easier option opens with the board tile it belongs to. Prices are the day's snapshot taken
 * nearest before that moment. An item missing from it (newly released), or a tile with no snapshot
 * before its opening (events older than the snapshots), is priced at the current price, which on the
 * facts route is the day of the run; the kit list says so.
 *
 * Pure: the stamps and price maps come in.
 */
import { parseStamp } from '@/lib/dbTime';
import type { WorthPrices } from '@/lib/gearWorth';

/** When a tile opened, ms; null when its event has no start. */
export function tileOpenedAt(t: { eventStart: string | null | undefined; revealedAt?: string | null; parentRevealedAt?: string | null }): number | null {
  const start = parseStamp(t.eventStart);
  const reveal = parseStamp(t.revealedAt ?? t.parentRevealedAt ?? null);
  if (start == null) return reveal;
  return reveal != null && reveal > start ? reveal : start;
}

/** Prices as of a snapshot, falling back to the current ones (marked live). Null snapshot: all current. */
export function frozenPrices(snapshot: ReadonlyMap<number, number> | null, current: ReadonlyMap<number, number>): Required<WorthPrices> {
  return {
    price: (id) => snapshot?.get(id) ?? current.get(id),
    live: (id) => !snapshot?.has(id) && current.has(id),
  };
}

/** A snapshot's stored { id: gp } as a map; anything unreadable left out. */
export function snapshotMap(raw: unknown): Map<number, number> {
  const out = new Map<number, number>();
  if (!raw || typeof raw !== 'object') return out;
  for (const [k, v] of Object.entries(raw as Record<string, unknown>)) {
    const id = Number(k);
    if (Number.isInteger(id) && id > 0 && typeof v === 'number' && Number.isFinite(v) && v > 0) out.set(id, v);
  }
  return out;
}
