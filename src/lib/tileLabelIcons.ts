import clog from '@/data/clog.json';
import gear from '@/data/gearItems.json';
import { activityImageUrl, deriveTileIcon, itemIconUrl, type IconableTile } from '@/lib/tileIcons';

/**
 * Pictures for tiles that track nothing (staff tick them by hand), read off their label: "Abyssal
 * whip" is the item, "50 Vorkath kills" the boss. Server only: the item names are too big to ship.
 */
let byName: Map<string, number> | null = null;
function itemNamed(name: string): number | null {
  if (!byName) {
    byName = new Map();
    for (const i of gear.items as { id: number; n: string }[]) byName.set(i.n.toLowerCase(), i.id);
    for (const list of Object.values(clog.activities as Record<string, { id: number; name: string }[]>)) {
      for (const i of list) byName.set(i.name.toLowerCase(), i.id);
    }
  }
  return byName.get(name) ?? null;
}

export function labelIcon(label: string): string | null {
  // "Start: Abyssal whip", "Any Dragon pickaxe": the thing itself is what's left.
  const name = (label.split(':').pop() ?? label).trim().toLowerCase().replace(/^(any|an?|the) /, '');
  if (!name) return null;
  const item = itemNamed(name);
  return item != null ? itemIconUrl(item) : activityImageUrl(name);
}

/** By tile id, only for the tiles whose own tracking gives no picture. */
export function labelIcons(tiles: (IconableTile & { id: number; label: string })[]): Record<number, string> {
  const out: Record<number, string> = {};
  for (const t of tiles) {
    if (deriveTileIcon(t)) continue;
    const icon = labelIcon(t.label);
    if (icon) out[t.id] = icon;
  }
  return out;
}
