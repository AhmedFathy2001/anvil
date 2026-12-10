/**
 * What RuneLite's core plugins drew over the game, as the player had them set: the plugin records their
 * settings (frame ui key `rl`: "group.key" -> the raw stored value, only for plugins switched on, each
 * marked by a bare "group" key; ground and object markers only for the regions loaded; `sb` where the
 * status bars hang from) and, each tick,
 * the tile walked to and the tile under the mouse (ui key `tl`: [x<<16|y or -1, same]). Here those are
 * read back into what to draw. The data comes from an uploaded file others watch: every count, length
 * and number is checked and capped. Pure.
 */

import { CHARGE_TYPES, STORED_KEYS } from './itemCharges';

/** ARGB, as java.awt.Color.getRGB() (unsigned here). */
export type Argb = number;

export interface GroundMark {
  x: number;
  y: number;
  plane: number;
  colour: Argb;
  label: string | null;
}

export interface GroundMarkers {
  marks: GroundMark[];
  border: number;
  /** The fill's alpha (the fill is black). */
  fillAlpha: number;
}

export const NPC_STYLES = ['hull', 'tile', 'truetile', 'swtile', 'swtruetile', 'outline'] as const;
export type NpcStyle = (typeof NPC_STYLES)[number];

export interface NpcIndicators {
  patterns: RegExp[];
  colour: Argb;
  fill: Argb;
  /** Stroke width (a float, as BasicStroke takes it; the outline takes it as a whole number). */
  border: number;
  /** The outline's feather, 0-4. */
  feather: number;
  names: boolean;
  /** Names beside the minimap dots (the minimap is drawn by the HUD). */
  minimapNames: boolean;
  styles: ReadonlySet<NpcStyle>;
  ignoreDead: boolean;
  ignorePets: boolean;
  /** Per NPC id: its own colour or style (set from the NPC's tag menu). */
  byId: ReadonlyMap<number, { colour?: Argb; style?: NpcStyle }>;
}

export interface TileStyle {
  colour: Argb;
  fill: Argb;
  border: number;
}

export interface TileIndicators {
  destination: TileStyle | null;
  hovered: TileStyle | null;
  current: TileStyle | null;
}

export interface ObjectMark {
  id: number;
  name: string;
  x: number;
  y: number;
  plane: number;
  border: Argb | null;
  fill: Argb | null;
  /** hull 1, outline 2, clickbox 4, tile 8; 0: the plugin's own setting. */
  flags: number;
}

export interface ObjectMarkers {
  marks: ObjectMark[];
  colour: Argb;
  border: number;
  flags: number;
}

export const CURSOR_STYLES = ['RS3_GOLD', 'RS3_SILVER', 'DRAGON_DAGGER', 'DRAGON_DAGGER_POISON', 'TROUT', 'DRAGON_SCIMITAR', 'EQUIPPED_WEAPON', 'CUSTOM_IMAGE'] as const;
export type CursorStyle = (typeof CURSOR_STYLES)[number];

/** Inventory Tags: each tagged item's colour, and how a tag is drawn. */
export interface InventoryTags {
  colours: ReadonlyMap<number, Argb>;
  outline: boolean;
  underline: boolean;
  fill: boolean;
  /** The fill's alpha (0-255). */
  fillAlpha: number;
}

/** Item Charges: which charge types show, the warning levels and colours, and the charges stored per account. */
export interface ItemCharges {
  /** By charge type ordinal (itemCharges.ts CHARGE_TYPES). */
  shown: readonly boolean[];
  veryLow: number;
  low: number;
  veryLowColour: Argb;
  lowColour: Argb;
  /** Stored key -> charges (absent: unknown). */
  stored: ReadonlyMap<string, number>;
}

export const POUCH_MODES = ['INVENTORY', 'MOUSE_HOVER', 'BOTH'] as const;
export type PouchMode = (typeof POUCH_MODES)[number];

export interface RunePouch {
  colour: Argb;
  mode: PouchMode;
}

export const BAR_MODES = ['DISABLED', 'HITPOINTS', 'PRAYER', 'RUN_ENERGY', 'SPECIAL_ATTACK', 'WARMTH'] as const;
export type BarMode = (typeof BAR_MODES)[number];

/** The widgets the status bars hang from: resized box (161:73), resized bottom (164:70), fixed (548:80), fixed bank (15:3). */
export const BAR_ANCHORS = [10551369, 10747974, 35913808, 983043] as const;
/** The resized-bottom anchor, whose bars sit beside each other to its left. */
export const BAR_ANCHOR_BOTTOM = 10747974;

export interface StatusBars {
  left: BarMode;
  right: BarMode;
  counter: boolean;
  icons: boolean;
  restore: boolean;
  /** Hide this many ticks after the last combat (0: always shown). */
  hideAfter: number;
  width: number;
  /** The anchor widget on the recorded canvas: its top-left, width and id; null when it wasn't showing. */
  anchor: { x: number; y: number; w: number; widget: number } | null;
}

export interface PluginSettings {
  ground: GroundMarkers | null;
  npcs: NpcIndicators | null;
  tiles: TileIndicators | null;
  objects: ObjectMarkers | null;
  /** The cursor the player picked (null: the plugin is off, the game's own cursor). */
  cursor: CursorStyle | null;
  tags: InventoryTags | null;
  charges: ItemCharges | null;
  pouch: RunePouch | null;
  bars: StatusBars | null;
  /** RuneLite's GPU plugin, while it was on (newer recordings). */
  gpu: GpuSettings | null;
  /** The hub plugin Radius Markers (group "radiusmarkers"). */
  radius: RadiusMarkers | null;
  /** NPC Aggression Timer (group "npcUnaggroArea"). */
  aggro: AggroArea | null;
  /** Opponent Information (group "opponentinfo"). */
  opponent: OpponentInfo | null;
  /** The hub plugin Monster HP Percentage (group "MonsterHP"). */
  monsterHp: MonsterHp | null;
}

export const ATTACK_TYPES = ['MELEE', 'HALBERD', 'MAGIC', 'RANGED'] as const;

/** One radius marker as the plugin stores it (RadiusMarker), its derived radii worked out (ColourRadiusMarker). */
export interface RadiusMarker {
  name: string;
  visible: boolean;
  plane: number;
  spawnX: number;
  spawnY: number;
  npcId: number;
  attackType: (typeof ATTACK_TYPES)[number];
  spawn: { colour: Argb; visible: boolean };
  wander: { radius: number; colour: Argb; visible: boolean };
  max: { radius: number; colour: Argb; visible: boolean };
  /** max + attack radius. */
  aggression: { radius: number; colour: Argb; visible: boolean };
  /** max + 11. */
  retreat: { radius: number; colour: Argb; visible: boolean };
  attack: { radius: number; colour: Argb; visible: boolean };
  hunt: { radius: number; colour: Argb; visible: boolean };
  interaction: { radius: number; colour: Argb; visible: boolean };
}

export interface RadiusMarkers {
  markers: RadiusMarker[];
  border: number;
  include: { wander: boolean; max: boolean; aggression: boolean; retreat: boolean; attack: boolean; hunt: boolean; interaction: boolean };
}

export interface AggroArea {
  alwaysActive: boolean;
  patterns: RegExp[];
  lines: boolean;
  aggroColour: Argb;
  unaggroColour: Argb | null;
  hideOutOfCombat: boolean;
  /** The safe-area centres (world tiles), when the account's stored ones were recorded. */
  centres: { x: number; y: number; plane: number }[];
}

export const HP_STYLES = ['HITPOINTS', 'PERCENTAGE', 'BOTH'] as const;

export interface OpponentInfo {
  style: (typeof HP_STYLES)[number];
  overlay: boolean;
}

export interface MonsterHp {
  show: boolean;
  /** Lower-cased names/ids listed, each with its rule (":n" numeric, ":p" percentage, a number: threshold). */
  names: { pattern: RegExp; display: 'DEFAULT' | 'NUMERIC' | 'PERCENTAGE'; threshold: number | null }[];
  ids: { id: number; display: 'DEFAULT' | 'NUMERIC' | 'PERCENTAGE'; threshold: number | null }[];
  showAll: boolean;
  blacklist: RegExp[];
  hideFull: boolean;
  normalColour: Argb;
  useLow: boolean;
  lowThreshold: number;
  lowColour: Argb;
  aboveBar: boolean;
  height: number;
  hideDeath: boolean;
  stack: boolean;
  decimals: number;
  /** A system font by name (null: the RuneScape fonts). */
  font: string | null;
  fontStyle: 'DEFAULT' | 'BOLD' | 'ITALICS' | 'BOLD_ITALICS';
  fontSize: number;
  numeric: boolean;
  background: 'OFF' | 'SHADOW' | 'OUTLINE';
  shadow: number;
  outline: number;
  outlineColour: Argb;
  gradient: boolean;
  gradientA: Argb;
  gradientB: Argb;
  percent: boolean;
}

/** The GPU plugin's settings that change what the scene shows: draw distance and fog depth (tiles), and the rest as set. */
export interface GpuSettings {
  drawDistance: number;
  /** 0: no fog (a hard edge). */
  fogDepth: number;
  antiAliasing: string;
  anisotropic: number;
  uiScaling: string;
  smoothBanding: boolean;
  brightTextures: boolean;
  colourBlind: string;
}

export const NO_PLUGINS: PluginSettings = {
  ground: null,
  npcs: null,
  tiles: null,
  objects: null,
  cursor: null,
  tags: null,
  charges: null,
  pouch: null,
  bars: null,
  gpu: null,
  radius: null,
  aggro: null,
  opponent: null,
  monsterHp: null,
};

const word = (v: string | undefined, d: string) => (v && /^[A-Z0-9_]{1,24}$/.test(v) ? v : d);

/** The GPU plugin's settings (its defaults for any not stored). */
function gpuSettings(m: Map<string, string>): GpuSettings | null {
  if (!m.has('gpu')) return null;
  const g = (k: string) => m.get(`gpu.${k}`);
  return {
    drawDistance: Math.trunc(num(g('drawDistance'), 50, 1, 184)),
    fogDepth: Math.trunc(num(g('fogDepth'), 0, 0, 100)),
    antiAliasing: word(g('antiAliasingMode'), 'MSAA_2'),
    anisotropic: Math.trunc(num(g('anisotropicFilteringLevel'), 1, 0, 16)),
    uiScaling: word(g('uiScalingMode'), 'HYBRID'),
    smoothBanding: bool(g('smoothBanding'), true),
    brightTextures: bool(g('brightTextures'), false),
    colourBlind: word(g('colorBlindMode'), 'NONE'),
  };
}

/** Enough for every plugin's settings plus a few thousand item tags. */
const MAX_KEYS = 3000;
const MAX_TAGS = 2000;
const MAX_KEY = 80;
const MAX_VALUE = 200_000;
const MAX_MARKS = 4000;
const MAX_LABEL = 40;
const MAX_PATTERNS = 200;
const MAX_PATTERN = 120;
const MAX_IDS = 500;

const OPAQUE = 0xff000000;
const YELLOW = (OPAQUE | 0xffff00) >>> 0;
const CYAN = (OPAQUE | 0x00ffff) >>> 0;
const GRAY = (OPAQUE | 0x808080) >>> 0;
const argb = (a: number, r: number, g: number, b: number): Argb => ((a << 24) | (r << 16) | (g << 8) | b) >>> 0;

/** A stored colour: Color.getRGB() as a number or string, "#RRGGBB", "#AARRGGBB", or gson's {value}. */
export function parseColour(v: unknown): Argb | null {
  if (typeof v === 'number') return Number.isInteger(v) && Math.abs(v) <= 0xffffffff ? v >>> 0 : null;
  if (v && typeof v === 'object' && 'value' in v) return parseColour((v as { value: unknown }).value);
  if (typeof v !== 'string') return null;
  const s = v.trim();
  if (/^-?\d{1,10}$/.test(s)) return parseColour(Number(s));
  const m = /^#?([0-9a-f]{6}|[0-9a-f]{8})$/i.exec(s);
  if (!m) return null;
  const n = parseInt(m[1], 16);
  return m[1].length === 6 ? (OPAQUE | n) >>> 0 : n >>> 0;
}

/** As CSS, `alpha` replacing the colour's own when given (0-255). */
export function css(c: Argb, alpha?: number): string {
  const a = alpha ?? (c >>> 24);
  return `rgba(${(c >> 16) & 0xff},${(c >> 8) & 0xff},${c & 0xff},${Math.max(0, Math.min(255, a)) / 255})`;
}

const bool = (v: string | undefined, d: boolean) => (v === 'true' ? true : v === 'false' ? false : d);
const num = (v: string | undefined, d: number, lo: number, hi: number) => {
  const n = v == null ? NaN : Number(v);
  return Number.isFinite(n) ? Math.max(lo, Math.min(hi, n)) : d;
};
const colourOr = (v: string | undefined, d: Argb) => (v == null ? d : (parseColour(v) ?? d));
const int = (v: unknown, lo: number, hi: number): number | null => (typeof v === 'number' && Number.isInteger(v) && v >= lo && v <= hi ? v : null);
const text = (v: unknown, max: number): string | null => {
  if (typeof v !== 'string') return null;
  const s = v.replace(/[\u0000-\u001f\u007f]/g, ' ').trim().slice(0, max);
  return s || null;
};

/** The raw `rl` map: only string keys and values, capped. */
export function settingsMap(v: unknown): Map<string, string> {
  const out = new Map<string, string>();
  if (!v || typeof v !== 'object' || Array.isArray(v)) return out;
  for (const [k, val] of Object.entries(v as Record<string, unknown>)) {
    if (out.size >= MAX_KEYS) break;
    if (k.length > MAX_KEY || typeof val !== 'string' || val.length > MAX_VALUE) continue;
    out.set(k, val);
  }
  return out;
}

/** A RuneLite wildcard pattern ("*" any run, case ignored, whole name) as a RegExp; null when unusable. */
export function wildcard(p: string): RegExp | null {
  const s = p.trim();
  if (!s || s.length > MAX_PATTERN) return null;
  const body = s
    .split(/\*+/)
    .map((part) => part.replace(/[.*+?^${}()|[\]\\]/g, '\\$&'))
    .join('.*');
  return new RegExp(`^${body}$`, 'i');
}

/**
 * Whether a name matches any pattern. The name is matched as the client has it, tags and all
 * (NPC.getName() keeps <col=...>, with non-breaking spaces made plain), as RuneLite's WildcardMatcher
 * sees it: a pattern added from the NPC's menu carries the tags too.
 */
export function matchesName(patterns: readonly RegExp[], name: string): boolean {
  const n = name.replace(/\u00a0/g, ' ');
  return patterns.some((p) => p.test(n));
}

/** Region-stored points (ground and object markers): the JSON list under one key, each with its world tile. */
function regionPoints(raw: string, max: number): { o: Record<string, unknown>; x: number; y: number; plane: number }[] {
  let list: unknown;
  try {
    list = JSON.parse(raw);
  } catch {
    return [];
  }
  if (!Array.isArray(list)) return [];
  const out: { o: Record<string, unknown>; x: number; y: number; plane: number }[] = [];
  for (const p of list) {
    if (out.length >= max) break;
    if (!p || typeof p !== 'object') continue;
    const o = p as Record<string, unknown>;
    const region = int(o.regionId, 0, 0xffff);
    const rx = int(o.regionX, 0, 63);
    const ry = int(o.regionY, 0, 63);
    const z = int(o.z, 0, 3);
    if (region == null || rx == null || ry == null || z == null) continue;
    out.push({ o, x: ((region >> 8) << 6) + rx, y: ((region & 0xff) << 6) + ry, plane: z });
  }
  return out;
}

function groundMarkers(m: Map<string, string>): GroundMarkers | null {
  if (!m.has('groundMarker')) return null;
  const g = (k: string) => m.get(`groundMarker.${k}`);
  const colour = colourOr(g('markerColor'), YELLOW);
  const marks: GroundMark[] = [];
  for (const [k, v] of m) {
    if (!k.startsWith('groundMarker.region_')) continue;
    for (const p of regionPoints(v, MAX_MARKS - marks.length)) marks.push({ x: p.x, y: p.y, plane: p.plane, colour: parseColour(p.o.color) ?? colour, label: text(p.o.label, MAX_LABEL) });
  }
  return { marks, border: num(g('borderWidth'), 2, 0, 10), fillAlpha: num(g('fillOpacity'), 50, 0, 255) };
}

function npcIndicators(m: Map<string, string>): NpcIndicators | null {
  if (!m.has('npcindicators')) return null;
  const g = (k: string) => m.get(`npcindicators.${k}`);
  const patterns: RegExp[] = [];
  for (const p of (g('npcToHighlight') ?? '').slice(0, MAX_PATTERNS * MAX_PATTERN).split(',')) {
    if (patterns.length >= MAX_PATTERNS) break;
    const r = wildcard(p);
    if (r) patterns.push(r);
  }
  const styles = new Set<NpcStyle>();
  const on: [string, NpcStyle, boolean][] = [
    ['highlightHull', 'hull', true],
    ['highlightTile', 'tile', false],
    ['highlightTrueTile', 'truetile', false],
    ['highlightSouthWestTile', 'swtile', false],
    ['highlightSouthWestTrueTile', 'swtruetile', false],
    ['highlightOutline', 'outline', false],
  ];
  for (const [k, s, d] of on) if (bool(g(k), d)) styles.add(s);
  const byId = new Map<number, { colour?: Argb; style?: NpcStyle }>();
  for (const [k, v] of m) {
    const hit = /^npcindicators\.(highlightcolor|tagstyle)_(\d{1,6})$/.exec(k);
    if (!hit) continue;
    const id = Number(hit[2]);
    const e = byId.get(id) ?? {};
    if (!byId.has(id) && byId.size >= MAX_IDS) continue;
    if (hit[1] === 'highlightcolor') {
      const c = parseColour(v);
      if (c != null) e.colour = c;
    } else if ((NPC_STYLES as readonly string[]).includes(v)) e.style = v as NpcStyle;
    byId.set(id, e);
  }
  return {
    patterns,
    colour: colourOr(g('npcColor'), CYAN),
    fill: colourOr(g('fillColor'), argb(20, 0, 255, 255)),
    border: num(g('borderWidth'), 2, 0, 50),
    feather: Math.trunc(num(g('outlineFeather'), 0, 0, 4)),
    names: bool(g('drawNames'), false),
    minimapNames: bool(g('drawMinimapNames'), false),
    styles,
    ignoreDead: bool(g('ignoreDeadNpcs'), true),
    ignorePets: bool(g('ignorePets'), true),
    byId,
  };
}

function tileIndicators(m: Map<string, string>): TileIndicators | null {
  if (!m.has('tileindicators')) return null;
  const g = (k: string) => m.get(`tileindicators.${k}`);
  const style = (on: string, d: boolean, colour: string, dc: Argb, fill: string, width: string): TileStyle | null =>
    bool(g(on), d) ? { colour: colourOr(g(colour), dc), fill: colourOr(g(fill), argb(50, 0, 0, 0)), border: num(g(width), 2, 0, 10) } : null;
  return {
    destination: style('highlightDestinationTile', true, 'highlightDestinationColor', GRAY, 'destinationTileFillColor', 'destinationTileBorderWidth'),
    hovered: style('highlightHoveredTile', false, 'highlightHoveredColor', 0, 'hoveredTileFillColor', 'hoveredTileBorderWidth'),
    current: style('highlightCurrentTile', false, 'highlightCurrentColor', CYAN, 'currentTileFillColor', 'currentTileBorderWidth'),
  };
}

function objectMarkers(m: Map<string, string>): ObjectMarkers | null {
  if (!m.has('objectindicators')) return null;
  const g = (k: string) => m.get(`objectindicators.${k}`);
  const marks: ObjectMark[] = [];
  for (const [k, v] of m) {
    if (!k.startsWith('objectindicators.region_')) continue;
    for (const p of regionPoints(v, MAX_MARKS - marks.length)) {
      const id = int(p.o.id, 0, 1 << 20);
      if (id == null) continue;
      const flags = (p.o.hull === true ? 1 : 0) | (p.o.outline === true ? 2 : 0) | (p.o.clickbox === true ? 4 : 0) | (p.o.tile === true ? 8 : 0);
      marks.push({ id, name: text(p.o.name, MAX_LABEL) ?? '', x: p.x, y: p.y, plane: p.plane, border: parseColour(p.o.borderColor) ?? parseColour(p.o.color), fill: parseColour(p.o.fillColor), flags });
    }
  }
  const flags = (bool(g('highlightHull'), true) ? 1 : 0) | (bool(g('highlightOutline'), false) ? 2 : 0) | (bool(g('highlightClickbox'), false) ? 4 : 0) | (bool(g('highlightTile'), false) ? 8 : 0);
  return { marks, colour: colourOr(g('markerColor'), YELLOW), border: num(g('borderWidth'), 2, 0, 10), flags };
}

function cursorStyle(m: Map<string, string>): CursorStyle | null {
  if (!m.has('customcursor')) return null;
  const v = m.get('customcursor.cursorStyle') ?? 'RS3_GOLD';
  return (CURSOR_STYLES as readonly string[]).includes(v) ? (v as CursorStyle) : 'RS3_GOLD';
}

function inventoryTags(m: Map<string, string>): InventoryTags | null {
  if (!m.has('inventorytags')) return null;
  const g = (k: string) => m.get(`inventorytags.${k}`);
  const colours = new Map<number, Argb>();
  for (const [k, v] of m) {
    const hit = /^inventorytags\.tag_(\d{1,6})$/.exec(k);
    if (!hit || colours.size >= MAX_TAGS || v.length > 200) continue;
    let tag: unknown;
    try {
      tag = JSON.parse(v);
    } catch {
      continue;
    }
    const c = tag && typeof tag === 'object' && !Array.isArray(tag) ? parseColour((tag as { color?: unknown }).color) : null;
    if (c != null) colours.set(Number(hit[1]), c);
  }
  return { colours, outline: bool(g('showTagOutline'), true), underline: bool(g('showTagUnderline'), false), fill: bool(g('showTagFill'), false), fillAlpha: Math.round(num(g('fillOpacity'), 50, 0, 255)) };
}

function itemCharges(m: Map<string, string>): ItemCharges | null {
  if (!m.has('itemCharge')) return null;
  const g = (k: string) => m.get(`itemCharge.${k}`);
  const stored = new Map<string, number>();
  for (const k of STORED_KEYS) {
    const v = g(k);
    if (v != null && /^-?\d{1,9}$/.test(v.trim())) stored.set(k, Number(v.trim()));
  }
  return {
    shown: CHARGE_TYPES.map(([key, on]) => bool(g(key), on)),
    veryLow: Math.trunc(num(g('veryLowWarning'), 1, -1e9, 1e9)),
    low: Math.trunc(num(g('lowWarning'), 2, -1e9, 1e9)),
    veryLowColour: colourOr(g('veryLowWarningColor'), (OPAQUE | 0xff0000) >>> 0),
    lowColour: colourOr(g('lowWarningColor'), YELLOW),
    stored,
  };
}

function runePouch(m: Map<string, string>): RunePouch | null {
  if (!m.has('runepouch')) return null;
  const mode = m.get('runepouch.runePouchOverlayMode');
  return { colour: colourOr(m.get('runepouch.fontcolor'), YELLOW), mode: (POUCH_MODES as readonly string[]).includes(mode ?? '') ? (mode as PouchMode) : 'BOTH' };
}

/** `sb`: "x,y,w,widgetId", the anchor widget's place on the recorded canvas. */
export function barAnchor(v: string | undefined): StatusBars['anchor'] {
  const p = v?.split(',');
  if (!p || p.length !== 4 || !p.every((s) => /^-?\d{1,8}$/.test(s.trim()))) return null;
  const [x, y, w, widget] = p.map(Number);
  if (!(BAR_ANCHORS as readonly number[]).includes(widget) || Math.abs(x) > 8192 || Math.abs(y) > 8192 || w < 0 || w > 8192) return null;
  return { x, y, w, widget };
}

function statusBars(m: Map<string, string>): StatusBars | null {
  if (!m.has('statusbars')) return null;
  const g = (k: string) => m.get(`statusbars.${k}`);
  const mode = (v: string | undefined, d: BarMode): BarMode => ((BAR_MODES as readonly string[]).includes(v ?? '') ? (v as BarMode) : d);
  return {
    left: mode(g('leftBarMode'), 'HITPOINTS'),
    right: mode(g('rightBarMode'), 'PRAYER'),
    counter: bool(g('enableCounter'), false),
    icons: bool(g('enableSkillIcon'), true),
    restore: bool(g('enableRestorationBars'), true),
    hideAfter: Math.trunc(num(g('hideAfterCombatDelay'), 0, 0, 100_000)),
    width: Math.trunc(num(g('barWidth'), 20, 3, 40)),
    anchor: barAnchor(m.get('sb')),
  };
}

/** One recorded `rl` value as what to draw. */
export function parsePluginSettings(v: unknown): PluginSettings {
  const m = settingsMap(v);
  if (!m.size) return NO_PLUGINS;
  return {
    ground: groundMarkers(m),
    npcs: npcIndicators(m),
    tiles: tileIndicators(m),
    objects: objectMarkers(m),
    cursor: cursorStyle(m),
    tags: inventoryTags(m),
    charges: itemCharges(m),
    pouch: runePouch(m),
    bars: statusBars(m),
    gpu: gpuSettings(m),
    radius: radiusMarkers(m),
    aggro: aggroArea(m),
    opponent: opponentInfo(m),
    monsterHp: monsterHp(m),
  };
}

const MAX_RADIUS_MARKERS = 500;

/** Radius Markers: the markers list (gson JSON under "markers"), dropping the ones the plugin drops (RadiusMarker.isInvalid). */
function radiusMarkers(m: Map<string, string>): RadiusMarkers | null {
  if (!m.has('radiusmarkers')) return null;
  const g = (k: string) => m.get(`radiusmarkers.${k}`);
  let list: unknown = [];
  try {
    list = JSON.parse(g('markers') ?? '[]');
  } catch {
    list = [];
  }
  const markers: RadiusMarker[] = [];
  for (const raw of Array.isArray(list) ? list : []) {
    if (markers.length >= MAX_RADIUS_MARKERS) break;
    if (!raw || typeof raw !== 'object') continue;
    const o = raw as Record<string, unknown>;
    const c = (k: string) => parseColour(o[k]);
    const r = (k: string) => int(o[k], -1000, 1000) ?? 0;
    const v = (k: string) => o[k] === true;
    const colours = ['spawnColour', 'wanderColour', 'maxColour', 'aggressionColour', 'retreatInteractionColour', 'attackColour', 'huntColour', 'interactionColour'].map(c);
    const id = typeof o.id === 'number' ? o.id : 0;
    const attackType = (ATTACK_TYPES as readonly string[]).includes(o.attackType as string) ? (o.attackType as RadiusMarker['attackType']) : null;
    if (!(id > 0) || typeof o.name !== 'string' || colours.some((x) => x == null) || !attackType) continue;
    const [spawn, wander, max, aggression, retreat, attack, hunt, interaction] = colours as Argb[];
    const maxR = r('maxRadius');
    markers.push({
      name: text(o.name, MAX_LABEL) ?? '',
      visible: v('visible'),
      plane: int(o.z, 0, 3) ?? 0,
      spawnX: int(o.spawnX, 0, 0x7fff) ?? 0,
      spawnY: int(o.spawnY, 0, 0x7fff) ?? 0,
      npcId: int(o.npcId, -1, 1 << 20) ?? -1,
      attackType,
      spawn: { colour: spawn, visible: v('spawnVisible') },
      wander: { radius: r('wanderRadius'), colour: wander, visible: v('wanderVisible') },
      max: { radius: maxR, colour: max, visible: v('maxVisible') },
      aggression: { radius: maxR + r('attackRadius'), colour: aggression, visible: v('aggressionVisible') },
      retreat: { radius: maxR + 11, colour: retreat, visible: v('retreatInteractionVisible') },
      attack: { radius: r('attackRadius'), colour: attack, visible: v('attackVisible') },
      hunt: { radius: r('huntRadius'), colour: hunt, visible: v('huntVisible') },
      interaction: { radius: r('interactionRadius'), colour: interaction, visible: v('interactionVisible') },
    });
  }
  return {
    markers,
    border: Math.trunc(num(g('borderWidth'), 3, 0, 50)),
    include: {
      wander: bool(g('includeWanderRange'), true),
      max: bool(g('includeMaxRange'), true),
      aggression: bool(g('includeAggressionRange'), true),
      retreat: bool(g('includeRetreatInteractionRange'), false),
      attack: bool(g('includeAttackRange'), true),
      hunt: bool(g('includeHuntRange'), false),
      interaction: bool(g('includeInteractionRange'), false),
    },
  };
}

/** A stored "x:y:plane" world point (WorldPoint's config form). */
function worldPoint(v: string | undefined): { x: number; y: number; plane: number } | null {
  const p = /^(\d{1,5}):(\d{1,5}):([0-3])$/.exec(v?.trim() ?? '');
  return p ? { x: Number(p[1]), y: Number(p[2]), plane: Number(p[3]) } : null;
}

/** NPC Aggression Timer: its settings, and the safe-area centres when the account's (RS profile) ones were recorded. */
function aggroArea(m: Map<string, string>): AggroArea | null {
  if (!m.has('npcUnaggroArea')) return null;
  const g = (k: string) => m.get(`npcUnaggroArea.${k}`);
  const patterns: RegExp[] = [];
  for (const p of (g('npcUnaggroNames') ?? '').slice(0, MAX_PATTERNS * MAX_PATTERN).split(',')) {
    if (patterns.length >= MAX_PATTERNS) break;
    const r = wildcard(p);
    if (r) patterns.push(r);
  }
  const centres: AggroArea['centres'] = [];
  for (const k of ['center1', 'center2']) {
    const c = worldPoint(g(k));
    if (c) centres.push(c);
  }
  const unaggro = g('npcUnaggroAreaColor');
  return {
    alwaysActive: bool(g('npcUnaggroAlwaysActive'), false),
    patterns,
    lines: bool(g('npcUnaggroShowAreaLines'), false),
    aggroColour: colourOr(g('npcAggroAreaColor'), 0x64ffff00),
    unaggroColour: unaggro === '' ? null : colourOr(unaggro, YELLOW),
    hideOutOfCombat: bool(g('hideIfOutOfCombat'), false),
    centres,
  };
}

function opponentInfo(m: Map<string, string>): OpponentInfo | null {
  if (!m.has('opponentinfo')) return null;
  const style = m.get('opponentinfo.hitpointsDisplayStyle') ?? '';
  return {
    style: (HP_STYLES as readonly string[]).includes(style) ? (style as OpponentInfo['style']) : 'HITPOINTS',
    overlay: bool(m.get('opponentinfo.showOpponentHealthOverlay'), true),
  };
}

type HpDisplay = MonsterHp['names'][number]['display'];

/** One Monster HP list entry ("name:n:10"): its name or id and rule (MonsterHPPlugin.getNpcRule). */
function hpRule(raw: string): { name: string; display: HpDisplay; threshold: number | null } {
  const parts = raw.split(':');
  let display: HpDisplay = 'DEFAULT';
  let threshold: number | null = null;
  for (let i = 1; i < parts.length; i++) {
    const p = parts[i];
    if (p.toLowerCase() === 'n') display = 'NUMERIC';
    else if (p.toLowerCase() === 'p') display = 'PERCENTAGE';
    else if (/^[+-]?\d{1,9}$/.test(p)) threshold = Number(p);
  }
  return { name: parts[0] ?? '', display, threshold };
}

/** Text.fromCSV of a lower-cased list. */
const csv = (v: string | undefined) =>
  (v ?? '')
    .toLowerCase()
    .slice(0, MAX_PATTERNS * MAX_PATTERN)
    .split(',')
    .map((x) => x.trim())
    .filter(Boolean)
    .slice(0, MAX_PATTERNS);

function monsterHp(m: Map<string, string>): MonsterHp | null {
  if (!m.has('MonsterHP')) return null;
  const g = (k: string) => m.get(`MonsterHP.${k}`);
  const names: MonsterHp['names'] = [];
  for (const raw of csv(g('npcToShowHp'))) {
    const r = hpRule(raw);
    const pattern = wildcard(r.name || raw);
    if (pattern) names.push({ pattern, display: r.display, threshold: r.threshold });
  }
  const ids: MonsterHp['ids'] = [];
  for (const raw of csv(g('npcIdToShowHp'))) {
    const r = hpRule(raw);
    if (/^\d{1,7}$/.test(r.name)) ids.push({ id: Number(r.name), display: r.display, threshold: r.threshold });
  }
  const blacklist = csv(g('npcShowAllBlacklist'))
    .map((p) => wildcard(p))
    .filter((r): r is RegExp => r != null);
  const pick = <T extends string>(v: string | undefined, all: readonly T[], d: T): T => ((all as readonly string[]).includes(v ?? '') ? (v as T) : d);
  const custom = bool(g('customFont'), true);
  const fontName = (g('fontName') ?? 'roboto').trim();
  return {
    show: bool(g('showOverlay'), true),
    names,
    ids,
    showAll: bool(g('npcShowAll'), false),
    blacklist,
    hideFull: bool(g('npcHideFull'), false),
    normalColour: colourOr(g('normalHPColor'), (OPAQUE | 0x00ff00) >>> 0),
    useLow: bool(g('useLowHP'), true),
    lowThreshold: Math.trunc(num(g('lowHPThreshold'), 25, -1e6, 1e6)),
    lowColour: colourOr(g('lowHPColor'), (OPAQUE | 0xff0000) >>> 0),
    aboveBar: bool(g('aboveHPBar'), true),
    height: Math.trunc(num(g('HPHeight'), 50, -2000, 2000)),
    hideDeath: bool(g('hideDeath'), false),
    stack: bool(g('stackHp'), false),
    decimals: Math.trunc(num(g('decimalHp'), 0, 0, 2)),
    font: custom && fontName && /^[\w .-]{1,40}$/.test(fontName) ? fontName : null,
    fontStyle: pick(g('fontStyle'), ['DEFAULT', 'BOLD', 'ITALICS', 'BOLD_ITALICS'] as const, 'DEFAULT'),
    fontSize: Math.trunc(num(g('fontSize'), 15, 1, 72)),
    numeric: bool(g('numericHealth'), false),
    background: pick(g('fontBackground'), ['OFF', 'SHADOW', 'OUTLINE'] as const, 'SHADOW'),
    shadow: Math.trunc(num(g('fontShadowSize'), 1, 0, 20)),
    outline: Math.trunc(num(g('fontOutlineSize'), 4, 0, 20)),
    outlineColour: colourOr(g('fontOutlineColor'), OPAQUE),
    gradient: bool(g('gradientHP'), true),
    gradientA: colourOr(g('gradientHPColorA'), (OPAQUE | 0x00ff00) >>> 0),
    gradientB: colourOr(g('gradientHPColorB'), (OPAQUE | 0xff0000) >>> 0),
    percent: bool(g('appendPercentSymbol'), false),
  };
}

/** A packed world tile (x<<16|y), or null for none (-1) or nonsense. */
export function unpackTile(v: unknown): [number, number] | null {
  if (typeof v !== 'number' || !Number.isInteger(v) || v < 0 || v > 0x7fffffff) return null;
  const x = v >>> 16;
  const y = v & 0xffff;
  return x > 0 && y > 0 ? [x, y] : null;
}

/** What the plugins showed on one tick. */
export interface PluginTick {
  settings: PluginSettings;
  /** The tile being walked to, and the tile under the mouse (world tiles), when known. */
  destination: [number, number] | null;
  hovered: [number, number] | null;
}

/**
 * Each tick's plugin settings and tiles (a value holds until the tick it changes on), or null when the
 * replay carries none (recorded before plugin overlays were).
 */
export function pluginTimeline(frames: readonly (readonly unknown[])[]): PluginTick[] | null {
  let any = false;
  let cur: PluginTick = { settings: NO_PLUGINS, destination: null, hovered: null };
  const out: PluginTick[] = [];
  for (const f of frames) {
    const ui = f[5];
    if (ui && typeof ui === 'object' && !Array.isArray(ui)) {
      const u = ui as Record<string, unknown>;
      if ('rl' in u) {
        any = true;
        cur = { ...cur, settings: parsePluginSettings(u.rl) };
      }
      if ('tl' in u && Array.isArray(u.tl)) cur = { ...cur, destination: unpackTile(u.tl[0]), hovered: unpackTile(u.tl[1]) };
    }
    out.push(cur);
  }
  return any ? out : null;
}

/** The style an NPC is drawn in, its colour, or null when the plugin doesn't highlight it. */
export function npcHighlight(n: NpcIndicators, npcId: number, name: string | null): { colour: Argb; styles: ReadonlySet<NpcStyle> } | null {
  if (!name || name === 'null' || !matchesName(n.patterns, name)) return null;
  const own = n.byId.get(npcId);
  return { colour: own?.colour ?? n.colour, styles: own?.style ? new Set([own.style]) : n.styles };
}
