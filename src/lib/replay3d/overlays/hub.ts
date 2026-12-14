/**
 * Plugin Hub plugins' overlays: their settings as the recorder sent them (the raw `rl` map, one group
 * each), and what they keep from tick to tick (a target, a vanguard's last health). Drawn by hubPaint.ts.
 *
 * A hub plugin draws only while it is installed (`runelite.externalPlugins` names it) and not switched
 * off (`runelite.<class>plugin` not "false"; unset is on, as RuneLite has it). The recorder sends a hub
 * group whenever it has keys, so both are checked here.
 *
 * Ported from (each BSD-2-Clause, see THIRD_PARTY_NOTICES.md): Target True Tile (Notloc), Better NPC
 * Highlight (riktenx, SamuelDev), CoX Vanguards (dey0), Tile Packs (TrevorMDev).
 */
import { parseColour, wildcard, type Argb } from './parse';

const OPAQUE = 0xff000000;
const CYAN = (OPAQUE | 0x00ffff) >>> 0;
const MAX_LIST = 300;

const bool = (v: string | undefined, d: boolean) => (v === 'true' ? true : v === 'false' ? false : d);
const num = (v: string | undefined, d: number, lo: number, hi: number) => {
  const n = v == null ? NaN : Number(v);
  return Number.isFinite(n) ? Math.max(lo, Math.min(hi, n)) : d;
};
const colourOr = (v: string | undefined, d: Argb) => (v == null ? d : (parseColour(v) ?? d));

/** Installed (the hub's internal name) and not switched off (its class name, lower case, + "plugin"). */
export function hubOn(m: ReadonlyMap<string, string>, group: string, hubName: string, enableKey: string): boolean {
  if (!m.has(group)) return false;
  if (m.get(`runelite.${enableKey}`) === 'false') return false;
  return (m.get('runelite.externalPlugins') ?? '').split(',').some((s) => s.trim() === hubName);
}

/** Target True Tile (group "targettruetile"). */
export interface TargetTrueTile {
  timeoutMs: number;
  multiple: boolean;
  /** NPC Indicators' names (npcindicators.npcToHighlight) are drawn always ("Inherit tagged NPCs"). */
  tagged: RegExp[];
  colour: Argb;
  fill: Argb;
  border: number;
  style: 'OUTLINE' | 'CORNERS';
  /** CORNERS: each corner's lines, this share of the side (0-1). */
  cornerShare: number;
  showCorner: boolean;
  /** The south-west corner mark on NPCs bigger than one tile only. */
  cornerLargeOnly: boolean;
  cornerColour: Argb;
  /** The corner mark's legs, 1/128 tile per tile of size. */
  cornerLength: number;
}

export function targetTrueTile(m: ReadonlyMap<string, string>): TargetTrueTile | null {
  if (!hubOn(m, 'targettruetile', 'target-true-tile', 'targettruetileplugin')) return null;
  const g = (k: string) => m.get(`targettruetile.${k}`);
  const tagged: RegExp[] = [];
  if (bool(g('inherittagged'), true))
    for (const p of (m.get('npcindicators.npcToHighlight') ?? '').split(',').slice(0, MAX_LIST)) {
      const r = wildcard(p);
      if (r) tagged.push(r);
    }
  return {
    timeoutMs: num(g('targettimeout'), 15, 0, 3600) * 1000,
    multiple: bool(g('multipletargets'), false),
    tagged,
    colour: colourOr(g('tilecolor'), 0xffffff00),
    fill: colourOr(g('tilefillcolor'), 0x32000000),
    border: num(g('bordersize'), 2, 0, 20),
    style: g('borderstyle') === 'CORNERS' ? 'CORNERS' : 'OUTLINE',
    cornerShare: num(g('borderlength'), 25, 0, 100) / 100,
    showCorner: bool(g('showcorner'), true),
    cornerLargeOnly: bool(g('largeonly'), true),
    cornerColour: colourOr(g('cornercolor'), 0x44ffffff),
    cornerLength: num(g('cornersize'), 32, 0, 128),
  };
}

/** Better NPC Highlight's styles, in the order it draws them. */
export const BNH_STYLES = ['tile', 'trueTile', 'swTile', 'swTrueTile', 'hull', 'outline'] as const;
export type BnhStyle = (typeof BNH_STYLES)[number];

export interface BnhList {
  /** Lower-cased names (wildcards), each with its preset or hex suffix ("" none). */
  names: { re: RegExp; preset: string }[];
  ids: Map<number, string>;
  colour: Argb;
  fill: Argb;
  width: number;
  lines: 'REG' | 'DASH' | 'CORNER';
}

/** Better NPC Highlight (group "BetterNpcHighlight"). */
export interface BetterNpcHighlight {
  styles: Partial<Record<BnhStyle, BnhList>>;
  presets: Argb[];
  presetFills: Argb[];
  ignoreDead: boolean;
  pets: boolean;
  outlineFeather: number;
}

/** ConfigReaderService.parseList: commas split unless escaped, trimmed, lower case. */
export function bnhList(v: string | undefined): string[] {
  if (!v) return [];
  const out: string[] = [];
  let cur = '';
  let esc = false;
  for (const ch of v.slice(0, 50_000)) {
    if (esc) {
      cur += ch;
      esc = false;
    } else if (ch === '\\') esc = true;
    else if (ch === ',') {
      out.push(cur);
      cur = '';
    } else cur += ch;
  }
  out.push(esc ? `${cur}\\` : cur);
  return out
    .map((s) => s.trim().toLowerCase())
    .filter(Boolean)
    .slice(0, MAX_LIST);
}

const isNumeric = (s: string) => /^\d+$/.test(s);

export function betterNpcHighlight(m: ReadonlyMap<string, string>): BetterNpcHighlight | null {
  if (!hubOn(m, 'BetterNpcHighlight', 'better-npc-highlight', 'betternpchighlightplugin')) return null;
  const g = (k: string) => m.get(`BetterNpcHighlight.${k}`);
  const globalLine = colourOr(g('globalTileColor'), CYAN);
  const globalFill = colourOr(g('globalFillColor'), 0x1400ffff);
  const styles: Partial<Record<BnhStyle, BnhList>> = {};
  for (const s of BNH_STYLES) {
    if (!bool(g(`${s}Highlight`), s === 'tile')) continue;
    const useGlobal = bool(g(`${s}UseGlobalColor`), false);
    const names: BnhList['names'] = [];
    for (const e of bnhList(g(`${s}Names`))) {
      const [n, preset = ''] = e.split(':');
      const re = wildcard(n);
      if (re) names.push({ re, preset });
    }
    const ids = new Map<number, string>();
    for (const e of bnhList(g(`${s}Ids`))) {
      const [n, preset = ''] = e.split(':');
      if (isNumeric(n.trim()) && !ids.has(Number(n.trim()))) ids.set(Number(n.trim()), e.includes(':') ? preset : '');
    }
    if (!names.length && !ids.size) continue;
    const lines = g(`${s}Lines`);
    styles[s] = {
      names,
      ids,
      colour: useGlobal ? globalLine : colourOr(g(`${s}Color`), CYAN),
      fill: s === 'outline' ? 0 : useGlobal ? globalFill : colourOr(g(`${s}FillColor`), 0x1400ffff),
      width: num(g(`${s}Width`), 2, 0, 50),
      lines: lines === 'DASH' || lines === 'CORNER' ? lines : 'REG',
    };
  }
  if (!Object.keys(styles).length) return null;
  const presets: Argb[] = [];
  const presetFills: Argb[] = [];
  for (let i = 1; i <= 5; i++) {
    presets.push(colourOr(g(`presetColor${i}`), CYAN));
    presetFills.push(colourOr(g(`presetFillColor${i}`), 0x1400ffff));
  }
  return { styles, presets, presetFills, ignoreDead: bool(g('ignoreDeadNpcs'), true), pets: bool(g('highlightPets'), false), outlineFeather: num(g('outlineFeather'), 2, 0, 4) };
}

/** ColorManager.parseHexColor: "#RRGGBB" or "#AARRGGBB", else null. */
function hexSuffix(s: string): { rgb: number; alpha: number | null } | null {
  const m = /^#([0-9a-f]{6}|[0-9a-f]{8})$/i.exec(s);
  if (!m) return null;
  const n = parseInt(m[1], 16) >>> 0;
  return m[1].length === 8 ? { rgb: n & 0xffffff, alpha: n >>> 24 } : { rgb: n, alpha: null };
}

/** The colours a style draws an NPC in, or null when that style doesn't highlight it (ConfigTransformManager.resolveHighlightColor). */
export function bnhColours(b: BetterNpcHighlight, l: BnhList, npcId: number, name: string | null): { line: Argb; fill: Argb } | null {
  let preset: string | null = l.ids.has(npcId) ? l.ids.get(npcId)! : null;
  if (preset == null && name && name !== 'null') {
    const n = name.toLowerCase().replace(/ /g, ' ');
    const hit = l.names.find((e) => e.re.test(n));
    if (hit) preset = hit.preset;
  }
  if (preset == null) return null;
  const hex = hexSuffix(preset);
  if (hex) return { line: (OPAQUE | hex.rgb) >>> 0, fill: (((hex.alpha ?? l.fill >>> 24) << 24) | hex.rgb) >>> 0 };
  const p = /^[1-5]$/.test(preset) ? Number(preset) - 1 : -1;
  return p >= 0 ? { line: b.presets[p], fill: b.presetFills[p] } : { line: l.colour, fill: l.fill };
}

/** CoX Vanguards (group "vanguards"; dey0's plugin, internal name cox-additions). */
export interface Vanguards {
  hull: boolean;
  hp: boolean;
  melee: Argb;
  range: Argb;
  mage: Argb;
  fontSize: number;
  heightOffset: number;
}

export function vanguards(m: ReadonlyMap<string, string>): Vanguards | null {
  // Its group may be missing (recordings before hub groups were sent, or Reel's switch check reading
  // "vanguardsplugin"): installed and not switched off is enough, its defaults standing in.
  if (m.get('runelite.coxvanguardsplugin') === 'false' || !(m.get('runelite.externalPlugins') ?? '').split(',').some((s) => s.trim() === 'cox-additions')) return null;
  const g = (k: string) => m.get(`vanguards.${k}`);
  return {
    hull: bool(g('highlight'), true),
    hp: bool(g('showHps'), true),
    melee: colourOr(g('meleeColor'), (OPAQUE | 0xff0000) >>> 0),
    range: colourOr(g('rangeColor'), (OPAQUE | 0x00ff00) >>> 0),
    mage: colourOr(g('mageColor'), CYAN),
    fontSize: num(g('fontSize'), 16, 6, 48),
    heightOffset: num(g('heightOffset'), 0, -200, 200),
  };
}

/** Tile Packs (groups "tilepacks", settings, and "tilePacks", the packs). */
export interface TilePacks {
  /** The packs switched on, in order. */
  enabled: number[];
  /** Packs the player made or edited (stored whole): id -> tiles. */
  own: Map<number, PackTile[]>;
  border: number;
  fillAlpha: number;
  override: Argb | null;
  /** Override opacity (0-255) applied to every border, when on. */
  opacity: number | null;
  labels: boolean;
}

/** A pack's tile: world x, y, plane, colour, label. */
export type PackTile = [number, number, number, Argb, string?];

/** A pack's tile list (its JSON as stored): region-relative points, each made a world tile. */
export function packTiles(raw: unknown, fallback: Argb): PackTile[] {
  let list: unknown = raw;
  if (typeof raw === 'string') {
    try {
      list = JSON.parse(raw);
    } catch {
      return [];
    }
  }
  if (!Array.isArray(list)) return [];
  const out: PackTile[] = [];
  for (const p of list.slice(0, 5000)) {
    if (!p || typeof p !== 'object') continue;
    const o = p as Record<string, unknown>;
    const r = o.regionId;
    const x = o.regionX;
    const y = o.regionY;
    const z = o.z;
    if (![r, x, y, z].every((n) => Number.isInteger(n)) || (z as number) < 0 || (z as number) > 3) continue;
    const t: PackTile = [((r as number) >> 8) * 64 + (x as number), ((r as number) & 255) * 64 + (y as number), z as number, parseColour(o.color) ?? fallback];
    if (typeof o.label === 'string' && o.label) t.push(o.label.slice(0, 40));
    out.push(t);
  }
  return out;
}

export function tilePacks(m: ReadonlyMap<string, string>): TilePacks | null {
  if (!hubOn(m, 'tilepacks', 'tile-packs', 'tilepacksplugin') || m.get('tilepacks.hidePlugin') === 'true') return null;
  let enabled: number[] = [];
  try {
    const v = JSON.parse(m.get('tilePacks.packs') ?? '[]');
    if (Array.isArray(v)) enabled = v.filter((n): n is number => Number.isInteger(n)).slice(0, 200);
  } catch {
    /* none */
  }
  const own = new Map<number, PackTile[]>();
  for (const [k, v] of m) {
    const hit = /^tilePacks\.pack_(\d{1,9})$/.exec(k);
    if (!hit || own.size >= 200) continue;
    try {
      const p = JSON.parse(v) as Record<string, unknown>;
      // A record that only says whether a built-in pack is shown is not a pack of its own.
      if (p.packTiles == null) continue;
      own.set(Number(hit[1]), packTiles(p.packTiles, parseColour(p.defaultColor) ?? 0xffffff00));
    } catch {
      /* skip */
    }
  }
  if (!enabled.length) return null;
  const g = (k: string) => m.get(`tilepacks.${k}`);
  return {
    enabled,
    own,
    border: num(g('borderWidth'), 2, 0, 10),
    fillAlpha: num(g('fillOpacity'), 50, 0, 255),
    override: bool(g('overrideColorActive'), false) ? colourOr(g('overrideColor'), 0xffffff00) : null,
    opacity: g('overrideOpacityMode') && g('overrideOpacityMode') !== 'OFF' ? Math.round((num(g('overrideOpacity'), 100, 0, 100) * 255) / 100) : null,
    labels: bool(g('showLabels'), true),
  };
}

/** Every hub plugin the replay draws, from one tick's `rl` map. */
export interface HubSettings {
  ttt: TargetTrueTile | null;
  bnh: BetterNpcHighlight | null;
  vanguards: Vanguards | null;
  packs: TilePacks | null;
}

export const NO_HUB: HubSettings = { ttt: null, bnh: null, vanguards: null, packs: null };

export function parseHubSettings(m: ReadonlyMap<string, string>): HubSettings {
  if (!m.has('runelite.externalPlugins')) return NO_HUB;
  return { ttt: targetTrueTile(m), bnh: betterNpcHighlight(m), vanguards: vanguards(m), packs: tilePacks(m) };
}

/** RuneLite hitsplat types that are the player's own (HitsplatID *_ME). */
const MY_HITS = new Set([12, 16, 18, 20, 22, 24, 43]);

/** What the hub plugins keep between ticks, on one tick. */
export interface HubTick {
  /** Target True Tile's remembered targets (actor keys), newest last. */
  targets: readonly string[];
  /** CoX Vanguards: each vanguard's role and last health (0-30), by actor key. */
  vanguards: ReadonlyMap<string, { role: 'melee' | 'range' | 'mage'; hp: number }>;
  /** The streamer hid this tick (Be right back). */
  brb: boolean;
}

const VANGUARD_ROLES: Record<number, 'melee' | 'range' | 'mage'> = { 7527: 'melee', 7528: 'range', 7529: 'mage' };

/**
 * A live stream's pause tick (the streamer logged out or is hopping worlds, Anvil Reel's `pz`, always with
 * `brb` 1): 'out' or 'hop'; null on every other tick. A tick's own flag, as `brb` is.
 */
export function pauseAt(frame: readonly unknown[] | undefined): 'out' | 'hop' | null {
  const u = frame?.[5];
  if (!u || typeof u !== 'object' || Array.isArray(u)) return null;
  const r = u as Record<string, unknown>;
  if (r.brb !== 1) return null;
  return r.pz === 1 ? 'out' : r.pz === 2 ? 'hop' : null;
}

/** A tick's own `brb` flag (not carried over: a hidden tick says so itself). */
export function brbAt(frame: readonly unknown[] | undefined): boolean {
  const u = frame?.[5];
  return !!u && typeof u === 'object' && !Array.isArray(u) && (u as Record<string, unknown>).brb === 1;
}

/**
 * Per tick: Target True Tile's memory (whom the player interacted with, kept for its timeout, forgotten
 * when gone; older recordings without the interaction: whom the player's own hitsplats landed on), and
 * each vanguard's role and health as the plugin remembers them.
 */
export function hubTimeline(frames: readonly (readonly unknown[])[], timeoutMs: (i: number) => number, multiple: (i: number) => boolean): HubTick[] {
  const out: HubTick[] = [];
  const mem = new Map<string, number>();
  const vg = new Map<string, { role: 'melee' | 'range' | 'mage'; hp: number }>();
  const hasInteracting = frames.some((f) => Array.isArray(f[2]) && (f[2] as unknown[]).some((a) => Array.isArray(a) && a.length > 16));
  let target: string | null = null;
  for (let i = 0; i < frames.length; i++) {
    const f = frames[i];
    const ms = typeof f[0] === 'number' ? f[0] : 0;
    const acts = Array.isArray(f[2]) ? (f[2] as unknown[]).filter((a): a is unknown[] => Array.isArray(a) && typeof a[0] === 'string') : [];
    const here = new Set(acts.map((a) => a[0] as string));
    if (hasInteracting) {
      const me = acts.find((a) => a[0] === 'me');
      const t = me?.[16];
      // InteractingChanged: a new NPC target, or none (then the last is only remembered).
      target = typeof t === 'string' && t.startsWith('n') ? t : null;
    } else {
      const hits = Array.isArray(f[3]) ? (f[3] as unknown[]) : [];
      const mine = hits.filter((h): h is unknown[] => Array.isArray(h) && typeof h[0] === 'string' && (h[0] as string).startsWith('n') && MY_HITS.has(h[2] as number));
      if (mine.length) target = mine[mine.length - 1][0] as string;
      else if (target && !here.has(target)) target = null;
    }
    if (target && here.has(target)) {
      if (!multiple(i)) for (const k of [...mem.keys()]) if (k !== target) mem.delete(k);
      mem.delete(target);
      mem.set(target, ms);
    } else target = null;
    const limit = timeoutMs(i);
    for (const [k, at] of mem) if (ms - at >= limit || !here.has(k)) mem.delete(k);
    // Vanguards: the role each was last seen in, its health while a bar shows (the plugin keeps the last).
    for (const a of acts) {
      const id = a[1] as number;
      if (id < 7525 || id > 7529) continue;
      const key = a[0] as string;
      const role = VANGUARD_ROLES[id] ?? vg.get(key)?.role;
      if (!role) continue;
      const ratio = typeof a[8] === 'number' ? a[8] : -1;
      const scale = typeof a[9] === 'number' ? a[9] : -1;
      const hp = ratio >= 0 && scale > 0 ? Math.round((ratio * 30) / scale) : (vg.get(key)?.hp ?? 30);
      vg.set(key, { role, hp });
    }
    for (const k of [...vg.keys()]) if (!here.has(k)) vg.delete(k);
    out.push({ targets: [...mem.keys()], vanguards: new Map(vg), brb: brbAt(f) });
  }
  return out;
}

let packData: Promise<Record<string, { name: string; tiles: PackTile[] }>> | null = null;

/** Tile Packs' own packs (its tilePacks.jsonc, made world tiles), loaded once when a replay shows any. */
export function builtInPacks(): Promise<Record<string, { name: string; tiles: PackTile[] }>> {
  packData ??= import('./tilePacksData.json').then((m) => (m.default ?? m) as unknown as Record<string, { name: string; tiles: PackTile[] }>);
  return packData;
}

/** The tiles of the packs switched on: the player's own version of a pack wins over the built-in one. */
export function packTilesOn(p: TilePacks, builtIn: Record<string, { tiles: PackTile[] }> | null): PackTile[] {
  const out: PackTile[] = [];
  for (const id of p.enabled) {
    const t = p.own.get(id) ?? builtIn?.[String(id)]?.tiles;
    if (t) for (const x of t) if (out.length < 20_000) out.push(x);
  }
  return out;
}
