// The item data lib/gearWorth prices an untradeable copy through: the wiki's gear names
// (src/data/gearItems.json), the game's other ids for one item (lib/itemVariants), the cosmetic
// families and upgrades (lib/itemFamilies), and every item's name (lib/osrsItems) to find kits by.
// Server-side only (it reads the variant data); no database.

import gearData from '@/data/gearItems.json';
import { baseItem, upgradeOf, type GearEntry } from '@/lib/itemFamilies';
import { withItemVariants } from '@/lib/itemVariants';
import { getItemMapping } from '@/lib/osrsItems';
import { routeFor, type RouteData, type WorthRoute } from '@/lib/gearWorth';

let built: { at: number; route: (id: number) => WorthRoute | null } | null = null;

/** id → how it is priced when it has no price of its own; rebuilt with the item mapping (hourly). */
export async function worthRoutes(): Promise<(id: number) => WorthRoute | null> {
  if (built && Date.now() - built.at < 60 * 60 * 1000) return built.route;
  const items = (gearData as unknown as { items: GearEntry[] }).items;
  const gearName = new Map(items.map((x) => [x.id, x.n]));
  const byGearName = new Map(items.map((x) => [x.n.trim().toLowerCase(), x]));
  const mapping = await getItemMapping().catch(() => []);
  const nameOf = new Map<number, string>();
  const byName = new Map<string, number[]>();
  const add = (id: number, name: string) => {
    const k = name.trim().toLowerCase();
    const list = byName.get(k) ?? [];
    if (!list.includes(id)) list.push(id);
    byName.set(k, list);
  };
  for (const m of mapping) {
    nameOf.set(m.id, m.gameName ?? m.name);
    add(m.id, m.name);
    if (m.gameName) add(m.id, m.gameName);
  }
  for (const it of items) add(it.id, it.n);
  const data: RouteData = {
    gearName: (id) => gearName.get(id),
    nameOf: (id) => nameOf.get(id),
    idsByName: (n) => byName.get(n.trim().toLowerCase()) ?? [],
    forms: (id) => withItemVariants([id]).slice(1),
    familyBase: (id) => {
      const b = baseItem(id);
      return b && b.id !== id ? b.id : null;
    },
    upgradeBase: (id) => {
      const it = items.find((x) => x.id === id);
      return it ? upgradeOf(it, byGearName)?.id ?? null : null;
    },
  };
  const memo = new Map<number, WorthRoute | null>();
  const route = (id: number) => {
    if (!memo.has(id)) memo.set(id, routeFor(id, data));
    return memo.get(id)!;
  };
  // A mapping that failed to load is retried soon, not kept for an hour.
  built = { at: mapping.length ? Date.now() : Date.now() - 55 * 60 * 1000, route };
  return route;
}
