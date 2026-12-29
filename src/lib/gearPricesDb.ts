// The clans' own gear prices (lib/gearPrices), read for judging and saved as new versions.

import { and, eq, inArray, isNull, or } from 'drizzle-orm';

import { db } from '@/db';
import { events, gearPriceLists, tiles } from '@/db/schema';
import { gearPriceMap, mergedGearPrices, storedGearPrices, versionAt, type GearPrice, type GearPriceVersion } from '@/lib/gearPrices';

/** Every saved version of these clans' lists, and of these events' own. */
async function versionsFor(clanIds: number[], eventIds: number[]): Promise<Map<number, GearPriceVersion[]>> {
  const out = new Map<number, GearPriceVersion[]>();
  if (!clanIds.length) return out;
  // clan-scope: the clans and events the caller already resolved (its own, or its tiles').
  const rows = await db
    .select()
    .from(gearPriceLists)
    .where(and(inArray(gearPriceLists.clanId, clanIds), eventIds.length ? or(isNull(gearPriceLists.eventId), inArray(gearPriceLists.eventId, eventIds)) : isNull(gearPriceLists.eventId)))
    .orderBy(gearPriceLists.id);
  for (const r of rows) out.set(r.clanId, [...(out.get(r.clanId) ?? []), { eventId: r.eventId, at: r.createdAt.getTime(), prices: storedGearPrices(r.prices) }]);
  return out;
}

/** The newest list of a clan, or of one event of it. */
export async function currentGearPrices(clanId: number, eventId: number | null): Promise<GearPrice[]> {
  return versionAt((await versionsFor([clanId], eventId != null ? [eventId] : [])).get(clanId) ?? [], eventId, null);
}

/** Save a list as a new version. Tiles already open keep the version they opened on. */
export async function saveGearPrices(clanId: number, eventId: number | null, prices: GearPrice[]): Promise<void> {
  await db.insert(gearPriceLists).values({ clanId, eventId, prices });
}

/** Each tile's own prices as they stood when it opened (`opened` from lib/priceSnapshots tileOpenTimes); a tile with none is left out. */
export async function gearPricesForTiles(tileIds: readonly number[], opened: ReadonlyMap<number, number>): Promise<Map<number, { clan: GearPrice[]; event: GearPrice[] }>> {
  const out = new Map<number, { clan: GearPrice[]; event: GearPrice[] }>();
  const ids = [...new Set(tileIds.filter((id) => Number.isInteger(id) && id > 0))];
  if (!ids.length) return out;
  // clan-scope: global -- only the event and clan of tiles the caller's own config or board already named.
  const rows = await db.select({ id: tiles.id, eventId: events.id, clanId: events.clanId }).from(tiles).innerJoin(events, eq(events.id, tiles.eventId)).where(inArray(tiles.id, ids));
  const versions = await versionsFor([...new Set(rows.map((r) => r.clanId))], [...new Set(rows.map((r) => r.eventId))]);
  for (const r of rows) {
    const mine = versions.get(r.clanId);
    if (!mine) continue;
    const at = opened.get(r.id) ?? null;
    const clan = versionAt(mine, null, at);
    const event = versionAt(mine, r.eventId, at);
    if (clan.length || event.length) out.set(r.id, { clan, event });
  }
  return out;
}

/** What each tile's own prices make each item count for, by plugin id. */
export async function gearPriceMapsForTiles(tileIds: readonly number[], opened: ReadonlyMap<number, number>): Promise<Map<number, Map<number, number>>> {
  return new Map([...(await gearPricesForTiles(tileIds, opened))].map(([id, l]) => [id, gearPriceMap(l.clan, l.event)]));
}

/** One tile's prices as players read them, or [] when the clan set none. */
export async function gearPricesShown(tileId: number, opened: ReadonlyMap<number, number>): Promise<GearPrice[]> {
  const l = (await gearPricesForTiles([tileId], opened)).get(tileId);
  return l ? mergedGearPrices(l.clan, l.event) : [];
}
