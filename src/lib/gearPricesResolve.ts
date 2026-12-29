// A clan gear price (lib/gearPrices) resolved to every id it covers: the item's family as the ban
// picker knows it (lib/bannedGear: recolours, kits, imbued and plain), and a cape's max cape version,
// which the item data keeps apart ("Infernal cape" and "Infernal max cape"). Server-side only: it
// reads the item data files.

import { banFamily, gearItemName, pluginItemId, searchGear } from '@/lib/bannedGear';
import { SUGGESTED_GEAR_PRICES, type GearPrice, type GearPriceInput } from '@/lib/gearPrices';

/** The cape a max cape was made with. The plain Max cape and the trimmed ones are made with none of value. */
const MAX_CAPES: readonly [string, string][] = [
  ['Infernal cape', 'Infernal max cape'],
  ['Fire cape', 'Fire max cape'],
  ["Dizana's quiver", "Dizana's max cape"],
  ["Ava's assembler", 'Assembler max cape'],
  ["Ava's accumulator", 'Accumulator max cape'],
  ['Imbued Saradomin cape', 'Imbued Saradomin max cape'],
  ['Imbued Guthix cape', 'Imbued Guthix max cape'],
  ['Imbued Zamorak cape', 'Imbued Zamorak max cape'],
  ['Mythical cape', 'Mythical max cape'],
];

let idOf: ((name: string) => number | null) | null = null;
function gearId(name: string): number | null {
  if (!idOf) {
    const memo = new Map<string, number | null>();
    idOf = (n) => {
      const key = n.toLowerCase();
      if (!memo.has(key)) memo.set(key, searchGear(n, 10).find((x) => x.name.trim().toLowerCase() === key)?.id ?? null);
      return memo.get(key)!;
    };
  }
  return idOf(name);
}

/** Every plugin id a price on `id` covers, its own first; null when `id` isn't gear. */
export function resolveGearPrice(p: GearPriceInput): GearPrice | null {
  const name = gearItemName(p.id);
  if (!name) return null;
  const own = pluginItemId(p.id);
  const family = banFamily(p.id).items;
  const names = new Set(family.map((i) => i.name.toLowerCase()));
  const max = MAX_CAPES.filter(([cape]) => names.has(cape.toLowerCase())).flatMap(([, m]) => {
    const id = gearId(m);
    return id == null ? [] : [pluginItemId(id)];
  });
  return { id: p.id, name, gp: p.gp, ids: [...new Set([own, ...family.map((i) => i.base), ...max])] };
}

/** The suggested starter list, resolved. */
export function suggestedGearPrices(): GearPrice[] {
  return SUGGESTED_GEAR_PRICES.flatMap((s) => {
    const id = gearId(s.name);
    const p = id == null ? null : resolveGearPrice({ id, gp: s.gp });
    return p ? [p] : [];
  });
}
