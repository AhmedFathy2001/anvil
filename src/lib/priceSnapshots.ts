// The daily market price snapshot (db item_price_snapshots) and when each tile opened, for judging
// gear value on frozen prices (lib/frozenPrices, lib/gearCheck).
//
// One row a UTC day, about 4,000 prices (~70KB of jsonb). Taken by the per-minute cron's first tick
// of the day; a snapshot is never changed after, so a loaded one is kept in memory.

import { desc, eq, inArray, lte } from 'drizzle-orm';
import { alias } from 'drizzle-orm/pg-core';

import { db } from '@/db';
import { events, itemPriceSnapshots, tiles } from '@/db/schema';
import { snapshotMap, tileOpenedAt } from '@/lib/frozenPrices';
import { getItemPrices } from '@/lib/itemPrices';

let takenDay: string | null = null;

/** Take today's snapshot if there is none yet. Cheap on every tick after the first of the day. */
export async function takeDailyPriceSnapshot(now = new Date()): Promise<boolean> {
  const day = now.toISOString().slice(0, 10);
  if (takenDay === day) return false;
  const have = await db.select({ day: itemPriceSnapshots.day }).from(itemPriceSnapshots).where(eq(itemPriceSnapshots.day, day)).limit(1);
  if (have.length) {
    takenDay = day;
    return false;
  }
  const prices = await getItemPrices();
  // A failed or partial read is no snapshot: the next tick tries again.
  if (prices.size < 1000) return false;
  await db.insert(itemPriceSnapshots).values({ day, takenAt: now, prices: Object.fromEntries(prices) }).onConflictDoNothing();
  takenDay = day;
  return true;
}

const byDay = new Map<string, Map<number, number>>();
const dayAt = new Map<number, { at: number; day: string | null }>();

/** The snapshot taken nearest before `ms`, or null when there is none. */
export async function pricesAsOf(ms: number): Promise<{ day: string; prices: Map<number, number> } | null> {
  // Once an opening time has passed, no snapshot taken later can be nearer before it: the answer
  // looked up after it is final. One still ahead is looked up again every few minutes.
  const hit = dayAt.get(ms);
  let day: string | null;
  if (hit && (hit.at > ms || Date.now() - hit.at < 5 * 60_000)) day = hit.day;
  else {
    const row = await db.select({ day: itemPriceSnapshots.day }).from(itemPriceSnapshots).where(lte(itemPriceSnapshots.takenAt, new Date(ms))).orderBy(desc(itemPriceSnapshots.takenAt)).limit(1);
    day = row[0]?.day ?? null;
    if (dayAt.size > 500) dayAt.clear();
    dayAt.set(ms, { at: Date.now(), day });
  }
  if (!day) return null;
  let prices = byDay.get(day);
  if (!prices) {
    const row = await db.select({ prices: itemPriceSnapshots.prices }).from(itemPriceSnapshots).where(eq(itemPriceSnapshots.day, day)).limit(1);
    if (!row.length) return null;
    prices = snapshotMap(row[0].prices);
    // A handful of opening days are live at once; keep the newest few.
    if (byDay.size >= 8) byDay.delete(byDay.keys().next().value!);
    byDay.set(day, prices);
  }
  return { day, prices };
}

/** When each tile opened (lib/frozenPrices tileOpenedAt), ms; a tile not found or with no start is left out. */
export async function tileOpenTimes(tileIds: readonly number[]): Promise<Map<number, number>> {
  const ids = [...new Set(tileIds.filter((id) => Number.isInteger(id) && id > 0))];
  const out = new Map<number, number>();
  if (!ids.length) return out;
  const parent = alias(tiles, 'parent');
  // clan-scope: global -- only start and reveal times of tiles the caller's own config or board already named.
  const rows = await db
    .select({ id: tiles.id, revealedAt: tiles.revealedAt, parentRevealedAt: parent.revealedAt, eventStart: events.startDate })
    .from(tiles)
    .innerJoin(events, eq(events.id, tiles.eventId))
    .leftJoin(parent, eq(parent.id, tiles.parentTileId))
    .where(inArray(tiles.id, ids));
  for (const r of rows) {
    const at = tileOpenedAt(r);
    if (at != null) out.set(r.id, at);
  }
  return out;
}
