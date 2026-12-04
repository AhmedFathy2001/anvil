// Banned items on a tile (lib/gearRules `banned`): which items a pick bans, and the id the plugin
// reports each one under. Any item can be banned: gear, potions, food, teleport tabs.
//
// THE PLUGIN'S IDS: the plugin reports gear and supplies through RuneLite's item variations
// (ItemVariationMapping), so every form RuneLite groups (imbued and plain, recolours, charged and
// degraded, a potion's doses) arrives as the group's first id: a Slayer helmet (i) or a Hydra slayer
// helmet is sent as the plain Slayer helmet, a Stamina potion(2) as the Stamina potion(4).
// data/runeliteItemVariations.json is RuneLite's own list; a form that shares a plugin id can't be
// banned apart from the others. Bites and sips arrive unmapped; judging maps both sides.
//
// A FAMILY is what picking one item bans. For gear (data/gearItems.json, the wiki's equipment list):
// the item's cosmetic kits (lib/itemFamilies: same slot, same bonuses, a colour or kit word in front
// or a tag behind), its imbued or fortified upgrade and what that was made from, and every item the
// plugin reports under the same id, chained. For anything else: every item the plugin reports under
// the same id (a potion's doses), or the item alone.
//
// Search covers every item (lib/osrsItems getItemMapping, passed in by the route); names of items
// that aren't gear come from that list too. Server-side only: it reads both data files.

import gearData from '@/data/gearItems.json';
import variationData from '@/data/runeliteItemVariations.json';
import { fuzzySearch } from '@/lib/fuzzySearch';
import { MAX_BANNED_ITEMS, doseless } from '@/lib/gearRules';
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
let variationOf: Map<number, number[]> | null = null;

function loadVariations() {
  if (baseOf) return;
  baseOf = new Map();
  variationOf = new Map();
  for (const g of (variationData as { groups: number[][] }).groups) {
    for (const x of g.slice(1)) baseOf.set(x, g[0]);
    for (const x of g) variationOf.set(x, g);
  }
}

/** The id the plugin reports `id` under (RuneLite's ItemVariationMapping.map). */
export function pluginItemId(id: number): number {
  loadVariations();
  return baseOf!.get(id) ?? id;
}

/** Every id the plugin reports under the same id as `id` (a potion's doses), `id` alone if none. */
function variationsOf(id: number): number[] {
  loadVariations();
  return variationOf!.get(id) ?? [id];
}

/** Names for items that aren't gear (the route's full item list); gear is named from its own file. */
export type ItemNames = (id: number) => string | undefined;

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

/**
 * An item's name: gear from its own file, anything else from `names`; an id no list knows takes a
 * named form's name (the doses of a Stamina potion that share one name keep only one id in the
 * full list), failing that "Item 123".
 */
function nameOf(id: number, names?: ItemNames): string {
  const own = byId!.get(id)?.n ?? names?.(id);
  if (own) return own;
  for (const x of variationsOf(id)) {
    const n = byId!.get(x)?.n ?? names?.(x);
    if (n) return n;
  }
  return `Item ${id}`;
}

const item = (id: number, names?: ItemNames): BannedItem => ({ id, name: nameOf(id, names), base: pluginItemId(id) });

/** The dose or charge count an item's name ends in ("Stamina potion(3)" is 3), else 0. */
const dose = (name: string) => Number(/(?<=\S)\((\d+)\)$/.exec(name)?.[1] ?? 0);

/** A family's plain name: its first item's, without a dose when every item is a dose of one name. */
function familyName(items: BannedItem[]): string {
  const stems = new Set(items.map((i) => doseless(i.name)));
  return stems.size === 1 ? [...stems][0] : items[0].name;
}

/** The ids picking `id` bans: a gear family, else the forms the plugin reports as one. */
function familyIds(id: number): number[] {
  return familyOf!.get(id) ?? variationsOf(id);
}

/** What picking `id` bans: its whole family (itself alone when it has none), capped. */
export function banFamily(id: number, names?: ItemNames): BannedFamily {
  load();
  let items = familyIds(id).slice(0, MAX_BANNED_ITEMS).map((x) => item(x, names));
  // Gear keeps its family's order (plainest first); other forms go by name, doses (4) to (1), then id.
  if (!familyOf!.has(id)) items = items.sort((a, b) => doseless(a.name).localeCompare(doseless(b.name)) || dose(b.name) - dose(a.name) || a.id - b.id);
  return { name: familyName(items), items };
}

/** A tile's banned ids sorted into the families they came from (for the editor), each family whole. */
export function bannedFamilies(ids: readonly number[], names?: ItemNames): BannedFamily[] {
  load();
  const out: BannedFamily[] = [];
  const done = new Set<number[]>();
  for (const id of ids) {
    const g = familyIds(id);
    if (done.has(g)) continue;
    done.add(g);
    out.push(banFamily(id, names));
  }
  return out;
}

/** Gear by name for the ban picker: up to `limit` items, closest first. */
export function searchGear(query: string, limit = 10): { id: number; name: string }[] {
  load();
  return fuzzySearch(gear!, query, (x) => x.n, { limit, tieBreak: 'alpha' }).map((x) => ({ id: x.id, name: x.n }));
}

/**
 * Any item by name for the ban picker, over `all` (the full item list; gear alone when it's down):
 * up to `limit`, closest first, one per plugin id (Stamina potion(4) stands for its doses). A name
 * the gear file knows answers with the gear file's id, so a pick finds its gear family.
 */
export function searchItems(all: readonly { id: number; name: string }[], query: string, limit = 10, alternates: string[] = []): { id: number; name: string }[] {
  load();
  if (!all.length) return searchGear(query, limit);
  const gearByName = new Map(gear!.map((x) => [x.n.trim().toLowerCase(), x.id]));
  const out: { id: number; name: string }[] = [];
  const seen = new Set<number>();
  for (const hit of fuzzySearch(all, query, (x) => x.name, { limit: limit * 4, tieBreak: 'alpha', alternates })) {
    const id = gearByName.get(hit.name.trim().toLowerCase()) ?? hit.id;
    const key = familyOf!.get(id) ? familyOf!.get(id)![0] : pluginItemId(id);
    if (seen.has(key)) continue;
    seen.add(key);
    out.push({ id, name: hit.name });
    if (out.length >= limit) break;
  }
  return out;
}
