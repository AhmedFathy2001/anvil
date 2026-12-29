// The prices and names judging an encounter's gear needs (lib/gearRules), for the facts route, the
// head-to-head runs (lib/h2h) and the competitive standings' kits.
//
// Prices are frozen per tile (lib/frozenPrices): `forTile` gives the check for one tile, priced as
// the market stood when that tile opened; `gearCheckAt` the same for any opening time (a head-to-head
// challenge's start). The worth of an untradeable copy of a tradeable item (lib/gearWorth) is built on
// whichever prices are in force.
import { pluginItemId } from '@/lib/bannedGear';
import { frozenPrices } from '@/lib/frozenPrices';
import { withGearPrices } from '@/lib/gearPrices';
import { gearPriceMapsForTiles } from '@/lib/gearPricesDb';
import { makeWorth, type WorthPrices, type WorthRoute } from '@/lib/gearWorth';
import { worthRoutes } from '@/lib/gearWorthData';
import { formatGp, getItemPrices } from '@/lib/itemPrices';
import { getItemMapping } from '@/lib/osrsItems';
import type { GearCheck } from '@/lib/pluginFacts/match';
import { pricesAsOf, tileOpenTimes } from '@/lib/priceSnapshots';

let names: { at: number; map: Map<number, string> } | null = null;

/** Item id to its in-game name, cached for six hours. */
// The plugin reports an item under its family's first id, which for a few (an Infernal cape) is the broken one.
export async function itemNames(): Promise<Map<number, string>> {
  if (names && Date.now() - names.at < 6 * 60 * 60 * 1000) return names.map;
  const map = new Map((await getItemMapping()).map((i) => [i.id, (i.gameName ?? i.name).replace(/ \(broken\)$/, '')] as [number, string]));
  names = { at: Date.now(), map };
  return map;
}

/** What a check was built from, to build the same check on other prices. */
interface Parts {
  current: Map<number, number>;
  names: Map<number, string>;
  route: (id: number) => WorthRoute | null;
}
const partsOf = new WeakMap<GearCheck, Parts>();

function build(p: Parts, prices: WorthPrices, extra: Partial<GearCheck> = {}): GearCheck {
  const check: GearCheck = { price: (id) => prices.price(id), name: (id) => p.names.get(id), worth: makeWorth(prices, p.route), base: pluginItemId, fmt: formatGp, ...extra };
  partsOf.set(check, p);
  return check;
}

/**
 * Null when prices can't be read: an empty price list would make every item look untradeable and
 * every kit cost nothing, so a gear-ruled credit waits rather than pass on no data. At current prices.
 */
export async function loadGearCheck(): Promise<GearCheck | undefined> {
  const [prices, nm, route] = await Promise.all([getItemPrices(), itemNames().catch(() => new Map<number, string>()), worthRoutes().catch(() => () => null)]);
  if (prices.size === 0) return undefined;
  return build({ current: prices, names: nm, route }, { price: (id) => prices.get(id) });
}

/** The check priced as of `openMs` (the snapshot nearest before it, the current price where it has none). */
export async function gearCheckAt(check: GearCheck, openMs: number | null): Promise<GearCheck> {
  const p = partsOf.get(check);
  if (!p) return check;
  const snap = openMs != null ? await pricesAsOf(openMs).catch(() => null) : null;
  return build(p, frozenPrices(snap?.prices ?? null, p.current), { frozen: snap != null });
}

/** The check with `forTile`: each tile priced as of its own opening. Tiles not found use `check`'s current prices, marked live. */
export async function gearCheckForTiles(check: GearCheck, tileIds: readonly number[]): Promise<GearCheck> {
  const p = partsOf.get(check);
  if (!p || !tileIds.length) return check;
  const opened = await tileOpenTimes(tileIds).catch(() => new Map<number, number>());
  const byOpen = new Map<number, GearCheck>();
  for (const ms of new Set(opened.values())) byOpen.set(ms, await gearCheckAt(check, ms));
  const unfrozen = build(p, frozenPrices(null, p.current), { frozen: false });
  // The clan's own prices over the market's, as they too stood when the tile opened (lib/gearPrices).
  const own = await gearPriceMapsForTiles(tileIds, opened);
  const priced = new Map<number, GearCheck>();
  const forTile = (tileId: number) => {
    const ms = opened.get(tileId);
    const market = (ms != null ? byOpen.get(ms) : undefined) ?? unfrozen;
    const prices = own.get(tileId);
    if (!prices) return market;
    let check = priced.get(tileId);
    if (!check) priced.set(tileId, (check = { ...market, worth: withGearPrices(market.worth!, prices, pluginItemId) }));
    return check;
  };
  return build(p, { price: (id) => p.current.get(id) }, { forTile });
}
