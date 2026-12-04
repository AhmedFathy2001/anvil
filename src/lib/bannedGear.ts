// Banned gear on a tile (lib/gearRules `banned`): which items a pick bans, and the id the plugin
// reports each one under.
//
// THE PLUGIN'S IDS: the plugin reports worn and held gear through RuneLite's item variations
// (ItemVariationMapping), so every form RuneLite groups (imbued and plain, recolours, charged and
// degraded) arrives as the group's first id: a Slayer helmet (i) or a Hydra slayer helmet is sent
// as the plain Slayer helmet. data/runeliteItemVariations.json is RuneLite's own list; a form that
// shares a plugin id can't be banned apart from the others.
//
// A FAMILY is what picking one item bans: the item's cosmetic kits (lib/itemFamilies: same slot,
// same bonuses, a colour or kit word in front or a tag behind), its imbued or fortified upgrade and
// what that was made from, and every item the plugin reports under the same id, chained. Only gear
// (data/gearItems.json, the wiki's equipment list) is offered: unequippable items never show in it.
//
// Server-side only: it reads both data files.

import gearData from '@/data/gearItems.json';
import variationData from '@/data/runeliteItemVariations.json';
import { fuzzySearch } from '@/lib/fuzzySearch';
import { MAX_BANNED_ITEMS } from '@/lib/gearRules';
import { itemFamilies, upgradeOf, type GearEntry } from '@/lib/itemFamilies';

export interface BannedItem {
  id: number;
  name: string;
  /** The id the plugin reports it under; items that share one are banned together. */
  base: number;
}

export interface BannedFamily {
  /** The family's plain name (its shortest member's). */
  name: string;
  /** Every item the pick bans, plainest first. */
  items: BannedItem[];
}

let baseOf: Map<number, number> | null = null;

/** The id the plugin reports `id` under (RuneLite's ItemVariationMapping.map). */
export function pluginItemId(id: number): number {
  if (!baseOf) {
    baseOf = new Map();
    for (const g of (variationData as { groups: number[][] }).groups) for (const x of g.slice(1)) baseOf.set(x, g[0]);
  }
  return baseOf.get(id) ?? id;
}

let gear: GearEntry[] | null = null;
let byId: Map<number, GearEntry> | null = null;
/** Each gear id's family, as one shared array per family. */
let familyOf: Map<number, number[]> | null = null;

function load() {
  if (familyOf) return;
  gear = (gearData as unknown as { items: GearEntry[] }).items;
  byId = new Map(gear.map((x) => [x.id, x]));
  const byName = new Map(gear.map((x) => [x.n.trim().toLowerCase(), x]));
  const parent = new Map<number, number>();
  const find = (id: number): number => {
    let r = id;
    while (parent.has(r) && parent.get(r) !== r) r = parent.get(r)!;
    if (r !== id) parent.set(id, r);
    return r;
  };
  const join = (a: number, b: number) => {
    const ra = find(a);
    const rb = find(b);
    if (ra !== rb) parent.set(ra, rb);
  };
  for (const g of itemFamilies(gear)) for (const id of g.slice(1)) join(id, g[0]);
  for (const it of gear) {
    const plain = upgradeOf(it, byName);
    if (plain) join(it.id, plain.id);
  }
  const firstByBase = new Map<number, number>();
  for (const it of gear) {
    const b = pluginItemId(it.id);
    const seen = firstByBase.get(b);
    if (seen == null) firstByBase.set(b, it.id);
    else join(it.id, seen);
  }
  const groups = new Map<number, number[]>();
  for (const it of gear) {
    const r = find(it.id);
    groups.set(r, [...(groups.get(r) ?? []), it.id]);
  }
  familyOf = new Map();
  for (const g of groups.values()) {
    g.sort((a, b) => byId!.get(a)!.n.length - byId!.get(b)!.n.length || byId!.get(a)!.n.localeCompare(byId!.get(b)!.n) || a - b);
    for (const id of g) familyOf.set(id, g);
  }
}

/** A gear item's name, or undefined for an id that isn't gear. */
export function gearItemName(id: number): string | undefined {
  load();
  return byId!.get(id)?.n;
}

const item = (id: number): BannedItem => ({ id, name: byId!.get(id)?.n ?? `Item ${id}`, base: pluginItemId(id) });

/** What picking `id` bans: its whole family (itself alone when it has none), capped. */
export function banFamily(id: number): BannedFamily {
  load();
  const ids = (familyOf!.get(id) ?? [id]).slice(0, MAX_BANNED_ITEMS);
  const items = ids.map(item);
  return { name: items[0].name, items };
}

/** A tile's banned ids sorted into the families they came from (for the editor), each family whole. */
export function bannedFamilies(ids: readonly number[]): BannedFamily[] {
  load();
  const out: BannedFamily[] = [];
  const done = new Set<number[]>();
  for (const id of ids) {
    const g = familyOf!.get(id);
    if (g && done.has(g)) continue;
    if (g) done.add(g);
    out.push(banFamily(id));
  }
  return out;
}

/** Gear by name for the ban picker: up to `limit` items, closest first. */
export function searchGear(query: string, limit = 10): { id: number; name: string }[] {
  load();
  return fuzzySearch(gear!, query, (x) => x.n, { limit, tieBreak: 'alpha' }).map((x) => ({ id: x.id, name: x.n }));
}
