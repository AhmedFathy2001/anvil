/**
 * RuneLite's Ground Items plugin (group "grounditems"): the name, quantity and value of each item on the
 * ground, drawn over its tile, as GroundItemsPlugin and GroundItemsOverlay do it. Items of one id on one
 * tile are one entry (their quantities summed), kept in the order they first came (the plugin's table
 * keeps insertion order); each later entry on a tile is drawn 15 pixels above the one before.
 *
 * The recording carries the items (`gi`). Recordings that carry the plugin's settings use them; ones
 * from before Reel recorded this group get the plugin's defaults (it is on by default). Newer recordings
 * carry each item's despawn and visible ticks and its ownership: the despawn timers and the ownership
 * filter work from them (older ones draw neither).
 *
 * Adapted from RuneLite's ground items plugin and QuantityFormatter (BSD-2-Clause, see
 * THIRD_PARTY_NOTICES.md). Pure: no drawing here (paint.ts draws).
 */
import { frameGroundItems } from '../planner';
import { parseColour, wildcard, type Argb } from './parse';
import { warmOrigin } from './warmOrigin';

export type PriceDisplayMode = 'BOTH' | 'GE' | 'HA' | 'OFF';
export type ValueMode = 'HA' | 'GE' | 'HIGHEST';
export type OwnershipFilter = 'ALL' | 'TAKEABLE' | 'DROPS';

/** An entry of the highlighted or hidden list (ItemThreshold): a name or wildcard, with an optional "<n" or ">n". */
export interface ItemThreshold {
  name: string;
  pattern: RegExp | null;
  quantity: number;
  lessThan: boolean;
  wildcard: boolean;
}

export interface GroundItemsSettings {
  highlighted: ItemThreshold[];
  hidden: ItemThreshold[];
  showHighlightedOnly: boolean;
  dontHideUntradeables: boolean;
  highlightTiles: boolean;
  priceMode: PriceDisplayMode;
  /** ItemHighlightMode: the overlay is drawn for OVERLAY and BOTH. */
  overlay: boolean;
  valueMode: ValueMode;
  hideUnder: number;
  defaultColour: Argb;
  highlightedColour: Argb;
  hiddenColour: Argb;
  /** Price thresholds, highest first (GroundItemsPlugin.priceChecks): over the price, the colour. */
  tiers: { price: number; colour: Argb }[];
  /** Colours set on single items ("highlight_<id>"). */
  itemColours: ReadonlyMap<number, Argb>;
  ownership: OwnershipFilter;
  outline: boolean;
  /** DespawnTimerMode (PIE is drawn as nothing here). */
  timers: 'OFF' | 'PIE' | 'TICKS' | 'SECONDS';
}

const rgb = (hex: number): Argb => (0xff000000 | hex) >>> 0;

/** GroundItemsConfig's defaults. */
const DEFAULT_HIDDEN = 'Vial, Ashes, Coins, Bones, Bucket, Jug, Seaweed';

/** Text.fromCSV: split on commas, trimmed, empties dropped. */
function fromCsv(s: string): string[] {
  return s
    .split(',')
    .map((x) => x.trim())
    .filter(Boolean)
    .slice(0, 500);
}

/** ItemThreshold.fromName. */
export function itemThreshold(entry: string): ItemThreshold | null {
  if (!entry) return null;
  let lessThan = false;
  let qty = 0;
  const wild = entry.includes('*');
  for (let i = entry.length - 1; i >= 0; i--) {
    const c = entry[i];
    if ((c >= '0' && c <= '9') || /\s/.test(c)) continue;
    if (c === '<' || c === '>') {
      if (c === '<') lessThan = true;
      if (i + 1 < entry.length) {
        const n = Number.parseInt(entry.slice(i + 1).trim(), 10);
        if (Number.isFinite(n) && /^\s*\d+\s*$/.test(entry.slice(i + 1))) qty = n;
        else {
          qty = 0;
          lessThan = false;
        }
        entry = entry.slice(0, i);
      }
    }
    break;
  }
  const name = entry.trim();
  return { name, pattern: wild ? wildcard(name) : null, quantity: qty, lessThan, wildcard: wild };
}

const holds = (t: ItemThreshold, q: number) => (t.lessThan ? q < t.quantity : q > t.quantity);

/** ItemList.matches: 2 an exact name, 1 a wildcard, 0 neither. */
export function listMatch(list: readonly ItemThreshold[], name: string, qty: number): 0 | 1 | 2 {
  const lower = name.toLowerCase();
  for (const t of list) if (!t.wildcard && t.name.toLowerCase() === lower && holds(t, qty)) return 2;
  for (const t of list) if (t.wildcard && t.pattern?.test(name) && holds(t, qty)) return 1;
  return 0;
}

function pick<T extends string>(v: string | undefined, all: readonly T[], d: T): T {
  return (all as readonly string[]).includes(v ?? '') ? (v as T) : d;
}

/**
 * The plugin's settings from a recording's `rl` map: null when it was recorded off; its defaults when
 * the recording doesn't carry the group at all (recorded before Reel sent it).
 */
export function groundItemsSettings(m: ReadonlyMap<string, string>): GroundItemsSettings | null {
  // On by default: off only when the player switched it off (Reel sends the group only while it is on,
  // and older recordings never sent it, so the group's absence says nothing).
  if (m.get('runelite.grounditemsplugin') === 'false') return null;
  const g = (k: string) => m.get(`grounditems.${k}`);
  const colour = (k: string, d: Argb) => {
    const v = g(k);
    return v == null ? d : (parseColour(v) ?? d);
  };
  const num = (k: string, d: number) => {
    const v = Number(g(k));
    return g(k) != null && Number.isInteger(v) ? v : d;
  };
  const tiers: { price: number; colour: Argb }[] = [];
  for (const [k, price, c] of [
    ['insaneValue', 10_000_000, 0xff66b2],
    ['highValue', 1_000_000, 0xff9600],
    ['mediumValue', 100_000, 0x99ff99],
    ['lowValue', 20_000, 0x66b2ff],
  ] as const) {
    const p = num(`${k}Price`, price);
    if (p > 0) tiers.push({ price: p, colour: colour(`${k}Color`, rgb(c)) });
  }
  const itemColours = new Map<number, Argb>();
  for (const [k, v] of m) {
    const id = /^grounditems\.highlight_(\d{1,6})$/.exec(k)?.[1];
    const c = id ? parseColour(v) : null;
    if (id && c != null) itemColours.set(Number(id), c);
  }
  const list = (k: string, d: string) => fromCsv(g(k) ?? d).map(itemThreshold).filter((t): t is ItemThreshold => !!t);
  const mode = pick(g('itemHighlightMode'), ['OVERLAY', 'MENU', 'BOTH', 'NONE'] as const, 'BOTH');
  return {
    highlighted: list('highlightedItems', ''),
    hidden: list('hiddenItems', DEFAULT_HIDDEN),
    showHighlightedOnly: g('showHighlightedOnly') === 'true',
    dontHideUntradeables: g('dontHideUntradeables') !== 'false',
    highlightTiles: g('highlightTiles') === 'true',
    priceMode: pick(g('priceDisplayMode'), ['BOTH', 'GE', 'HA', 'OFF'] as const, 'BOTH'),
    overlay: mode === 'OVERLAY' || mode === 'BOTH',
    valueMode: pick(g('highlightValueCalculation'), ['HA', 'GE', 'HIGHEST'] as const, 'HIGHEST'),
    hideUnder: num('hideUnderValue', 0),
    defaultColour: colour('defaultColor', rgb(0xffffff)),
    highlightedColour: colour('highlightedColor', rgb(0xaa00ff)),
    hiddenColour: colour('hiddenColor', rgb(0x808080)),
    tiers,
    itemColours,
    ownership: pick(g('ownershipFilterMode'), ['ALL', 'TAKEABLE', 'DROPS'] as const, 'ALL'),
    outline: g('textOutline') === 'true',
    timers: pick(g('groundItemTimers'), ['OFF', 'PIE', 'TICKS', 'SECONDS'] as const, 'OFF'),
  };
}

/** QuantityFormatter.quantityToStackSize: 9,999, then 10K, 12.3K, 1.23M, 10.5B. */
export function stackSize(q: number): string {
  if (q < 0) return '-' + stackSize(-q);
  const fmt = (n: number) => n.toLocaleString('en-US', { maximumFractionDigits: 3 });
  if (q < 10_000) return fmt(q);
  const suffixes = ['', 'K', 'M', 'B'];
  let i = suffixes.length - 1;
  while (i > 0 && q / 10 ** (i * 3) < 1) i--;
  let s = fmt(q / 10 ** (i * 3));
  if (s.length > 4) s = s.slice(0, 4);
  return (s.endsWith('.') ? s.slice(0, 3) : s) + suffixes[i];
}

/** What the plugin knows of an item type (ItemComposition, ItemManager). */
export interface GroundItemType {
  /** The id the lists and colours use: an unnoted item's for a note. */
  itemId: number;
  name: string;
  /** High alchemy value of one (the composition's price times 0.6). */
  ha: number;
  /** Grand Exchange price of one, 0 when it has none (untradeable) or none is known. */
  ge: number;
  tradeable: boolean;
}

const COINS = 995;

/** An item entry on the ground as the plugin keeps it. */
export interface GroundEntry {
  id: number;
  qty: number;
  x: number;
  y: number;
  plane: number;
  /** Replay ms (from the first frame, as the playback counts) it despawns at and shows to others from, as the plugin counts them from when it first saw it (newer recordings). */
  despawnMs?: number;
  visibleMs?: number;
  private?: boolean;
  ownership?: number;
}

/** TileItem ownership values. */
const OWNERSHIP_SELF = 1;
const OWNERSHIP_GROUP = 3;

/** GroundItemsPlugin.shouldDisplayItem (the account type isn't recorded: taken as a main, who may take anything). */
export function ownershipShown(mode: OwnershipFilter, ownership: number | undefined): boolean {
  if (ownership == null) return true;
  if (mode === 'DROPS') return ownership === OWNERSHIP_SELF || ownership === OWNERSHIP_GROUP;
  // TAKEABLE: anything but another player's, unless a main (always here).
  return true;
}

/** PUBLIC_TIMER_COLOR, PRIVATE_TIMER_COLOR. */
const TIMER_PUBLIC = 0xffffff00;
const TIMER_PRIVATE = 0xff00ff00;

/**
 * GroundItemsOverlay's despawn timer at replay ms `now`: " - 12.3" (seconds) or " - 20" (ticks) and its
 * colour (green while only its owner sees it, then yellow), or null when there's none to draw.
 */
export function despawnTimer(mode: GroundItemsSettings['timers'], e: GroundEntry, now: number): { text: string; colour: Argb } | null {
  if ((mode !== 'SECONDS' && mode !== 'TICKS') || e.despawnMs == null) return null;
  const left = e.despawnMs - now;
  if (left <= 0) return null;
  const colour = e.private || (e.visibleMs != null && e.visibleMs > now) ? TIMER_PRIVATE : TIMER_PUBLIC;
  const text = mode === 'SECONDS' ? ` - ${(left / 1000).toFixed(1)}` : ` - ${Math.trunc(left / 600)}`;
  return { text, colour };
}

/**
 * The text and colour the overlay draws for an entry, or null when it isn't drawn (hidden, or only
 * highlighted ones shown). GroundItemsPlugin.updateItemColor and GroundItemsOverlay.render.
 */
export function groundItemLabel(cfg: GroundItemsSettings, e: GroundEntry, t: GroundItemType): { text: string; colour: Argb } | null {
  const coins = t.itemId === COINS;
  const haEach = coins ? 1 : t.ha;
  const geEach = coins ? 1 : t.ge;
  const ha = haEach * e.qty;
  const ge = geEach * e.qty;
  const value = cfg.valueMode === 'GE' ? ge : cfg.valueMode === 'HA' ? ha : Math.max(ge, ha);
  const own = cfg.itemColours.get(t.itemId) ?? null;
  const hl = listMatch(cfg.highlighted, t.name, e.qty);
  const hi = listMatch(cfg.hidden, t.name, e.qty);
  // isHiddenOrHighlighted: an exact entry beats a wildcard, highlighted before hidden.
  const which = hl === 2 ? 'HL' : hi === 2 ? 'HI' : hl === 1 ? 'HL' : hi === 1 ? 'HI' : null;
  let highlighted: Argb | null = null;
  if (which === 'HL') highlighted = own ?? cfg.highlightedColour;
  else if (which !== 'HI') highlighted = own ?? cfg.tiers.find((tr) => value > tr.price)?.colour ?? null;
  const canBeHidden = ge > 0 || t.tradeable || !cfg.dontHideUntradeables;
  const hidden = which === 'HI' || (which !== 'HL' && canBeHidden && ge < cfg.hideUnder && ha < cfg.hideUnder);
  if (highlighted == null && (hidden || cfg.showHighlightedOnly)) return null;
  const colour = highlighted ?? (hidden ? cfg.hiddenColour : cfg.defaultColour);
  let text = t.name;
  if (e.qty > 1) text += ` (${stackSize(e.qty)})`;
  if (!coins) {
    if (cfg.priceMode === 'BOTH') {
      if (ge > 0) text += ` (GE: ${stackSize(ge)} gp)`;
      if (ha > 0) text += ` (HA: ${stackSize(ha)} gp)`;
    } else if (cfg.priceMode !== 'OFF') {
      const p = cfg.priceMode === 'GE' ? ge : ha;
      if (p > 0) text += ` (${stackSize(p)} gp)`;
    }
  }
  return { text, colour };
}

/**
 * The plugin's entries at each tick of a replay: the recorded items (`gi`) merged by tile and id, in the
 * order they first came (an entry still there keeps its place; a new one goes last, as ItemSpawned adds it).
 */
export function groundEntriesByTick(frames: readonly (readonly unknown[])[]): GroundEntry[][] {
  const out: GroundEntry[][] = [];
  let order: string[] = [];
  let cur: GroundEntry[] = [];
  let tick: number | null = null;
  // The plugin's timers start when it first sees an item: its ticks left then, counted down in real time.
  let seen = new Map<string, Pick<GroundEntry, 'despawnMs' | 'visibleMs'>>();
  // Replay ms count from the first frame (the playback's clock); the frames carry epoch ms.
  // (From the window's first tick when a lead goes before it: overlays/warmOrigin.)
  const first = (frames.slice(warmOrigin(frames)).find((f) => typeof f[0] === 'number')?.[0]) as number | undefined;
  for (const f of frames) {
    const ui = f[5] as { gi?: unknown; tk?: unknown } | null | undefined;
    const ms = typeof f[0] === 'number' ? f[0] - (first ?? 0) : 0;
    if (ui && typeof ui === 'object' && typeof ui.tk === 'number') tick = ui.tk;
    if (ui && typeof ui === 'object' && 'gi' in ui) {
      const now = new Map<string, GroundEntry>();
      const times = new Map<string, Pick<GroundEntry, 'despawnMs' | 'visibleMs'>>();
      for (const g of frameGroundItems(ui)) {
        const k = `${g.x},${g.y},${g.plane},${g.id}`;
        const e = now.get(k);
        if (e) {
          e.qty += g.qty;
          continue;
        }
        const entry: GroundEntry = { id: g.id, qty: g.qty, x: g.x, y: g.y, plane: g.plane };
        if (g.despawnTick != null && tick != null) {
          const t = seen.get(k) ?? { despawnMs: ms + (g.despawnTick - tick) * 600, visibleMs: ms + ((g.visibleTick ?? 0) - tick) * 600 };
          times.set(k, t);
          Object.assign(entry, t, { private: g.private, ownership: g.ownership });
        }
        now.set(k, entry);
      }
      seen = times;
      order = [...order.filter((k) => now.has(k)), ...[...now.keys()].filter((k) => !order.includes(k))];
      cur = order.map((k) => now.get(k)!);
    }
    out.push(cur);
  }
  return out;
}

/** GroundItemsOverlay: items further than this (local units, 1/128 tile) from the player aren't drawn. */
export const MAX_DISTANCE = 2500;
/** The gap between items on one tile, and the text's lift above the item pile. */
export const STRING_GAP = 15;
export const OFFSET_Z = 20;

/**
 * Grand Exchange prices the recording carries (`gip`: item id -> gp, ItemManager.getItemPrice as the
 * client had it when the item first lay there; newer recordings), by unnoted item id.
 */
export function recordedPrices(frames: readonly (readonly unknown[])[]): Map<number, number> {
  const out = new Map<number, number>();
  for (const f of frames) {
    const gip = (f[5] as { gip?: unknown } | null | undefined)?.gip;
    // Newer recordings: [id, price] pairs flattened, once per id.
    if (Array.isArray(gip)) {
      for (let i = 0; i + 1 < gip.length && out.size < 2000; i += 2) {
        const [id, v] = [gip[i], gip[i + 1]];
        if (typeof id === 'number' && Number.isInteger(id) && id >= 0 && typeof v === 'number' && Number.isInteger(v) && v >= 0) out.set(id, v);
      }
      continue;
    }
    if (!gip || typeof gip !== 'object') continue;
    for (const [k, v] of Object.entries(gip as Record<string, unknown>)) {
      if (out.size >= 2000) return out;
      if (/^\d{1,6}$/.test(k) && typeof v === 'number' && Number.isInteger(v) && v >= 0) out.set(Number(k), v);
    }
  }
  return out;
}

/** Every item id lying on the ground in a replay (at most 400). */
export function groundItemIds(frames: readonly (readonly unknown[])[]): number[] {
  const ids = new Set<number>();
  for (const f of frames) {
    const ui = f[5] as { gi?: unknown } | null | undefined;
    if (ui && typeof ui === 'object' && 'gi' in ui) for (const g of frameGroundItems(ui)) if (ids.size < 400) ids.add(g.id);
  }
  return [...ids];
}
