/**
 * A clan's own gear prices for its gear budgets: "an Infernal cape counts 10m". The plugin reports
 * every item a fight was done in, but an item that is earned, not bought, has no market price, so it
 * counted nothing. A price here is what the item counts for instead, over any market price.
 *
 * A list is the clan's, and an event can carry one of its own that is laid over it. Lists are never
 * edited in place: each save is a new version (db gear_price_lists), and a tile uses the version that
 * stood when it opened, as it does the market's (lib/frozenPrices), so a save mid-event can't change
 * a tile already being played.
 *
 * One entry covers every form of the item (`ids`, resolved when it is saved: lib/gearPricesResolve):
 * recolours, imbued and locked copies, and a cape's max cape version.
 *
 * Only the gear's VALUE reads this. The "untradeable gear only" rule still goes by the game.
 *
 * Pure: no database, no item data.
 */
import type { ItemWorth } from '@/lib/gearWorth';

export interface GearPrice {
  /** The item picked. */
  id: number;
  name: string;
  /** What it counts for, gp. 0 = free. */
  gp: number;
  /** Every id it covers, as the plugin reports them (lib/bannedGear pluginItemId); the item's own first. */
  ids: number[];
}

/** A price as an admin sends it: the server resolves its name and forms. */
export interface GearPriceInput {
  id: number;
  gp: number;
}

export const MAX_GEAR_PRICES = 200;
export const MAX_GEAR_PRICE_GP = 10_000_000_000;

/** A price as it is typed, exact ("10m", "1.25m", "1234567"): shown in the editor, so saving again changes nothing. */
export function gearPriceInput(gp: number): string {
  for (const [unit, s] of [[1_000_000_000, 'b'], [1_000_000, 'm'], [1_000, 'k']] as const) {
    if (gp >= unit && gp % (unit / 1000) === 0) return `${gp / unit}${s}`;
  }
  return String(gp);
}

/** What came from the editor, checked; an error says which row. */
export function parseGearPriceInput(raw: unknown): { ok: true; prices: GearPriceInput[] } | { ok: false; error: string } {
  if (!Array.isArray(raw)) return { ok: false, error: 'Send the list of prices.' };
  if (raw.length > MAX_GEAR_PRICES) return { ok: false, error: `Up to ${MAX_GEAR_PRICES} items can have their own price.` };
  const out = new Map<number, GearPriceInput>();
  for (const row of raw) {
    const r = (row ?? {}) as Record<string, unknown>;
    if (!Number.isInteger(r.id) || (r.id as number) <= 0) return { ok: false, error: 'One of the items isn’t known.' };
    if (typeof r.gp !== 'number' || !Number.isFinite(r.gp) || r.gp < 0 || r.gp > MAX_GEAR_PRICE_GP) return { ok: false, error: 'Each price must be from 0 to 10b.' };
    out.set(r.id as number, { id: r.id as number, gp: Math.floor(r.gp) });
  }
  return { ok: true, prices: [...out.values()] };
}

/** A stored list, cleaned: anything unreadable is left out. */
export function storedGearPrices(raw: unknown): GearPrice[] {
  if (!Array.isArray(raw)) return [];
  return raw.flatMap((row) => {
    const r = (row ?? {}) as Partial<GearPrice>;
    if (!Number.isInteger(r.id) || typeof r.gp !== 'number' || !(r.gp >= 0) || !Array.isArray(r.ids)) return [];
    return [{ id: r.id!, name: String(r.name ?? `Item ${r.id}`), gp: r.gp, ids: r.ids.filter((n) => Number.isInteger(n)) }];
  });
}

/** One saved version of a list; `eventId` null is the clan's own. */
export interface GearPriceVersion {
  eventId: number | null;
  /** When it was saved, ms. */
  at: number;
  prices: GearPrice[];
}

/** The version in force at `ms` (null: the newest), of the clan's list or one event's. */
export function versionAt(versions: readonly GearPriceVersion[], eventId: number | null, ms: number | null): GearPrice[] {
  let best: GearPriceVersion | null = null;
  for (const v of versions) if (v.eventId === eventId && (ms == null || v.at <= ms) && (!best || v.at >= best.at)) best = v;
  return best?.prices ?? [];
}

/**
 * What each plugin id counts for: the clan's list, then the event's over it. In one list an item
 * priced itself beats the price it would take from another item's forms.
 */
export function gearPriceMap(clan: readonly GearPrice[], event: readonly GearPrice[] = []): Map<number, number> {
  const out = new Map<number, number>();
  for (const list of [clan, event]) {
    const own = new Map<number, number>();
    for (const p of list) for (const id of p.ids) if (!own.has(id)) own.set(id, p.gp);
    for (const p of list) if (p.ids.length) own.set(p.ids[0], p.gp);
    for (const [id, gp] of own) out.set(id, gp);
  }
  return out;
}

/** The list players see for an event: the clan's prices with the event's own over them, dearest first. */
export function mergedGearPrices(clan: readonly GearPrice[], event: readonly GearPrice[]): GearPrice[] {
  const map = gearPriceMap(clan, event);
  const out = new Map<number, GearPrice>();
  for (const p of [...clan, ...event]) {
    const key = p.ids[0] ?? p.id;
    out.set(key, { ...p, gp: map.get(key) ?? p.gp });
  }
  return [...out.values()].sort((a, b) => b.gp - a.gp || a.name.localeCompare(b.name));
}

/** An item's worth with the clan's prices first. */
export function withGearPrices(worth: (id: number) => ItemWorth, prices: ReadonlyMap<number, number>, base: (id: number) => number): (id: number) => ItemWorth {
  if (!prices.size) return worth;
  return (id) => {
    const gp = prices.get(id) ?? prices.get(base(id));
    return gp != null ? { gp, how: 'custom' } : worth(id);
  };
}

/** Does this tile add up gear value anywhere: a contest on it, a score that weighs it, or a cap? */
export function usesGearValue(t: { compete?: string | null; scoring?: { gear?: number; team?: number } | null; gear?: { maxGp?: number | null; maxTeamGp?: number | null } | null }): boolean {
  if (t.compete === 'cheapest' || t.compete === 'teamgear') return true;
  if (t.compete === 'score' && !!(t.scoring?.gear || t.scoring?.team)) return true;
  return !!(t.gear?.maxGp || t.gear?.maxTeamGp);
}

/**
 * A starting point for the common earned items, by wiki name: filled into the editor for the admin to
 * change, never applied by itself.
 */
export const SUGGESTED_GEAR_PRICES: readonly { name: string; gp: number }[] = [
  { name: "Dizana's quiver", gp: 15_000_000 },
  { name: 'Infernal cape', gp: 10_000_000 },
  { name: 'Emberlight', gp: 2_000_000 },
  { name: 'Arclight', gp: 1_000_000 },
  { name: 'Imbued Saradomin cape', gp: 1_000_000 },
  { name: 'Imbued Guthix cape', gp: 1_000_000 },
  { name: 'Imbued Zamorak cape', gp: 1_000_000 },
  { name: "Ava's assembler", gp: 1_000_000 },
  { name: 'Barrows gloves', gp: 1_000_000 },
  { name: 'Fire cape', gp: 1_000_000 },
  { name: 'Slayer helmet', gp: 1_000_000 },
  { name: 'Salve amulet', gp: 500_000 },
  { name: 'Dragon defender', gp: 500_000 },
  { name: 'Fighter torso', gp: 500_000 },
  { name: 'Elite void top', gp: 500_000 },
  { name: 'Elite void robe', gp: 500_000 },
  { name: 'Void knight top', gp: 250_000 },
  { name: 'Void knight robe', gp: 250_000 },
];
