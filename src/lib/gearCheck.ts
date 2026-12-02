// The prices and names judging an encounter's gear needs (lib/gearRules), for the facts route.
import { formatGp, getItemPrices } from '@/lib/itemPrices';
import { getItemMapping } from '@/lib/osrsItems';
import type { GearCheck } from '@/lib/pluginFacts/match';

let names: { at: number; map: Map<number, string> } | null = null;

/** Item id to its in-game name, cached for six hours. */
export async function itemNames(): Promise<Map<number, string>> {
  if (names && Date.now() - names.at < 6 * 60 * 60 * 1000) return names.map;
  const map = new Map((await getItemMapping()).map((i) => [i.id, i.gameName ?? i.name] as [number, string]));
  names = { at: Date.now(), map };
  return map;
}

/**
 * Null when prices can't be read: an empty price list would make every item look untradeable and
 * every kit cost nothing, so a gear-ruled credit waits rather than pass on no data.
 */
export async function loadGearCheck(): Promise<GearCheck | undefined> {
  const [prices, nm] = await Promise.all([getItemPrices(), itemNames().catch(() => new Map<number, string>())]);
  if (prices.size === 0) return undefined;
  return { price: (id) => prices.get(id), name: (id) => nm.get(id), fmt: formatGp };
}
