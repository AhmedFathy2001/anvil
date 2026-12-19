/**
 * What RuneLite's core plugins drew over the game, as the player had them set: the plugin records their
 * settings (frame ui key `rl`: "group.key" -> the raw stored value, only for plugins switched on, each
 * marked by a bare "group" key; ground and object markers only for the regions loaded; `sb` where the
 * status bars hang from) and, each tick,
 * the tile walked to and the tile under the mouse (ui key `tl`: [x<<16|y or -1, same]). Here those are
 * read back into what to draw. The data comes from an uploaded file others watch: every count, length
 * and number is checked and capped. Pure.
 */

import { groundItemsSettings, type GroundItemsSettings } from './groundItems';
import type { RegenMeter } from './regen';
import { ITEM_STAT_DEFAULTS, type ItemStatSettings } from './itemStats';
import { CHARGE_TYPES, STORED_KEYS } from './itemCharges';
import { imageSrc } from '../imageRefs';

/** ARGB, as java.awt.Color.getRGB() (unsigned here). */
import { parseHubSettings, type HubSettings } from './hub';
import { HUBX_PLUGINS } from './hubx/registry';
import { installedOn } from './hubx/types';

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
  /** The hub's Item Charges Improved is on: its charges (the tape's `ich`, overlays/chargesImproved) at each item's bottom left. */
  improved?: boolean;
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
  /** RuneLite's own settings (group "runelite"): fonts, info boxes, tooltips, overlays the player moved. Defaults when not recorded. */
  look: RuneLiteLook;
  /** Mouse Tooltips (group "mousehighlight"). */
  mouse: MouseTooltips | null;
  /** Item Stats (group "itemstat"): consumables' stat changes under the mouse tooltip (itemStats.ts). */
  itemStats?: ItemStatSettings | null;
  /** Regeneration Meter. */
  regen: RegenMeter | null;
  /** Interact Highlight (group "interacthighlight"). */
  interact: InteractHighlight | null;
  /** Player Indicators (group "playerindicators"). */
  players: PlayerIndicators | null;
  /** Plugin Hub plugins (hub.ts): Target True Tile, Better NPC Highlight, CoX Vanguards, Tile Packs. */
  hub: HubSettings;
  /** Ground Items (group "grounditems"; its defaults when the recording doesn't carry the group). */
  items: GroundItemsSettings | null;
  /** The hub plugins redrawn from their behaviour (hubx/registry): each one's settings, by id, while it is on. */
  hubx: Readonly<Record<string, unknown>>;
}

/** Player Indicators' HighlightSetting: off, on, or only in the Wilderness or a PvP area. */
export type HighlightSetting = 'DISABLED' | 'ENABLED' | 'PVP';
/** Player Indicators' PlayerNameLocation. */
export type PlayerNameLocation = 'DISABLED' | 'ABOVE_HEAD' | 'MODEL_CENTER' | 'MODEL_RIGHT';

/** Player Indicators (PlayerIndicatorsConfig): who is highlighted in which colour, and how. */
export interface PlayerIndicators {
  own: [HighlightSetting, Argb];
  party: [HighlightSetting, Argb];
  friends: [HighlightSetting, Argb];
  friendsChat: [HighlightSetting, Argb];
  team: [HighlightSetting, Argb];
  clan: [HighlightSetting, Argb];
  others: [HighlightSetting, Argb];
  tiles: boolean;
  names: PlayerNameLocation;
  minimapNames: boolean;
  friendsChatRanks: boolean;
  clanRanks: boolean;
}

/** RuneLite's FontType as the game font standing in for it: RuneScape Small, RuneScape (plain) and RuneScape Bold. */
export const FONT_TYPES = { SMALL: 494, REGULAR: 495, BOLD: 496 } as const;
export type OverlaySnap = 'TOP_LEFT' | 'TOP_CENTER' | 'TOP_RIGHT' | 'BOTTOM_LEFT' | 'BOTTOM_RIGHT' | 'ABOVE_CHATBOX_RIGHT' | 'CANVAS_TOP_RIGHT';
const SNAPS: readonly OverlaySnap[] = ['TOP_LEFT', 'TOP_CENTER', 'TOP_RIGHT', 'BOTTOM_LEFT', 'BOTTOM_RIGHT', 'ABOVE_CHATBOX_RIGHT', 'CANVAS_TOP_RIGHT'];

/** Where the player put an overlay (OverlayManager's "<name>_preferred..." keys). */
export interface OverlayPlace {
  position: OverlaySnap | null;
  location: [number, number] | null;
  size: [number, number] | null;
  /** What `location` is measured from (newer clients' `_originX`/`_originY`): the canvas's LEFT/CENTER/RIGHT, TOP/CENTER/BOTTOM. */
  originX?: string;
  originY?: string;
}

export interface RuneLiteLook {
  /** The dynamic overlays' font (scene text: markers' labels, names), as a game font id. */
  font: number;
  tooltipFont: number;
  infoBoxFont: number;
  /** Panels' font (interfaceFontType): what a snapped overlay writes with unless it sets its own. */
  interfaceFont: number;
  /** Tooltips above the cursor rather than under it. */
  tooltipAbove: boolean;
  infoBoxVertical: boolean;
  infoBoxSize: number;
  infoBoxOutline: boolean;
  /** Panels' background (overlayBackgroundColor). */
  background: Argb;
  /** Overlays the player moved, by overlay name. */
  places: ReadonlyMap<string, OverlayPlace>;
}

export interface MouseTooltips {
  ui: boolean;
  chatbox: boolean;
  spellbook: boolean;
}

export interface InteractHighlight {
  npcHover: boolean;
  npcInteract: boolean;
  hover: Argb;
  attackHover: Argb;
  interact: Argb;
  attack: Argb;
  border: number;
  feather: number;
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
  /**
   * Chunks (8 tiles) the client loads past its usual 104-tile scene on each side ("Extended map loading"),
   * so a long draw distance has ground to draw out to the horizon.
   */
  expandedChunks: number;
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
  look: { font: 494, tooltipFont: 494, infoBoxFont: 495, interfaceFont: 495, tooltipAbove: false, infoBoxVertical: false, infoBoxSize: 35, infoBoxOutline: false, background: 0x9c463d32, places: new Map() },
  mouse: null,
  regen: null,
  interact: null,
  players: null,
  hub: { ttt: null, bnh: null, vanguards: null, packs: null },
  items: null,
  hubx: {},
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
    expandedChunks: Math.trunc(num(g('expandedMapLoadingChunks'), 3, 0, 5)),
  };
}

/** The GPU plugin's settings from one `rl` value alone (null: the plugin off, or none recorded). */
export function gpuSettingsOf(v: unknown): GpuSettings | null {
  return gpuSettings(settingsMap(v));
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

/** The POTION charge type's ordinal (CHARGE_TYPES). */
const POTION_CHARGES = CHARGE_TYPES.findIndex(([key]) => key === 'showPotionDoseCount');

/**
 * Item Charges (core), and the hub's Item Charges Improved (tictac7x-charges), whose potion doses show
 * the same way: on, it adds the doses; its other counts come from the charges newer tapes carry (`ich`, chargesImproved.ts).
 */
function itemCharges(m: Map<string, string>): ItemCharges | null {
  const core = m.has('itemCharge');
  const improved = m.get('tictac7x-charges') === 'on';
  if (!core && !improved) return null;
  const g = (k: string) => (core ? m.get(`itemCharge.${k}`) : undefined);
  const stored = new Map<string, number>();
  for (const k of STORED_KEYS) {
    const v = g(k);
    if (v != null && /^-?\d{1,9}$/.test(v.trim())) stored.set(k, Number(v.trim()));
  }
  return {
    shown: CHARGE_TYPES.map(([key, on], i) => (improved && i === POTION_CHARGES) || (core && bool(g(key), on))),
    veryLow: Math.trunc(num(g('veryLowWarning'), 1, -1e9, 1e9)),
    low: Math.trunc(num(g('lowWarning'), 2, -1e9, 1e9)),
    veryLowColour: colourOr(g('veryLowWarningColor'), (OPAQUE | 0xff0000) >>> 0),
    lowColour: colourOr(g('lowWarningColor'), YELLOW),
    stored,
    ...(improved ? { improved: true } : {}),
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

function regenMeter(m: Map<string, string>): PluginSettings['regen'] {
  if (!m.has('regenmeter')) return null;
  const g = (k: string) => m.get(`regenmeter.${k}`);
  return {
    hitpoints: bool(g('showHitpoints'), true),
    special: bool(g('showSpecial'), true),
    always: bool(g('showWhenNoChange'), false),
  };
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
    look: runeLiteLook(m),
    mouse: mouseTooltips(m),
    itemStats: itemStatSettings(m),
    regen: regenMeter(m),
    interact: interactHighlight(m),
    players: playerIndicators(m),
    hub: parseHubSettings(m),
    items: groundItemsSettings(m),
    hubx: hubxSettings(m),
  };
}

/** Each redrawn hub plugin's settings while it is installed and on (hubx/types installedOn). */
function hubxSettings(m: Map<string, string>): Record<string, unknown> {
  const out: Record<string, unknown> = {};
  // No RuneLite settings at all (an old recording): nothing known to be on.
  if (![...m.keys()].some((k) => k.startsWith('runelite.'))) return out;
  for (const p of HUBX_PLUGINS) if (installedOn(m, p) && (p.drawn?.(m) ?? true)) out[p.id] = p.settings(m);
  return out;
}

const HIGHLIGHTS: readonly HighlightSetting[] = ['DISABLED', 'ENABLED', 'PVP'];
const NAME_PLACES: readonly PlayerNameLocation[] = ['DISABLED', 'ABOVE_HEAD', 'MODEL_CENTER', 'MODEL_RIGHT'];

/** Player Indicators: its settings, RuneLite's defaults for any not stored. */
function playerIndicators(m: Map<string, string>): PlayerIndicators | null {
  if (!m.has('playerindicators')) return null;
  const g = (k: string) => m.get(`playerindicators.${k}`);
  const hs = (k: string, d: HighlightSetting): HighlightSetting => (HIGHLIGHTS as readonly string[]).includes(g(k) ?? '') ? (g(k) as HighlightSetting) : d;
  const place = g('playerNamePosition');
  return {
    own: [hs('highlightSelf', 'DISABLED'), colourOr(g('ownNameColor'), argb(255, 0, 184, 212))],
    party: [hs('highlightPartyMembers', 'ENABLED'), colourOr(g('partyMemberNameColor'), argb(255, 234, 123, 91))],
    friends: [hs('highlightFriends', 'ENABLED'), colourOr(g('friendNameColor'), argb(255, 0, 200, 83))],
    friendsChat: [hs('highlightFriendsChat', 'ENABLED'), colourOr(g('clanMemberColor'), argb(255, 170, 0, 255))],
    team: [hs('highlightTeamMembers', 'ENABLED'), colourOr(g('teamMemberColor'), argb(255, 19, 110, 247))],
    clan: [hs('highlightClanMembers', 'ENABLED'), colourOr(g('clanChatMemberColor'), argb(255, 36, 15, 171))],
    others: [hs('highlightOthers', 'DISABLED'), colourOr(g('nonClanMemberColor'), argb(255, 255, 0, 0))],
    tiles: bool(g('drawPlayerTiles'), false),
    names: (NAME_PLACES as readonly string[]).includes(place ?? '') ? (place as PlayerNameLocation) : 'ABOVE_HEAD',
    minimapNames: bool(g('drawMinimapNames'), false),
    friendsChatRanks: bool(g('clanMenuIcons'), true),
    clanRanks: bool(g('clanchatMenuIcons'), true),
  };
}

const MAX_PLACES = 200;

/** A stored "x:y" (Point) or "WxH" (Dimension). */
function pair(v: string | undefined, sep: string): [number, number] | null {
  const p = v?.split(sep);
  if (!p || p.length !== 2 || !p.every((x) => /^-?\d{1,5}$/.test(x.trim()))) return null;
  return [Number(p[0]), Number(p[1])];
}

function fontType(v: string | undefined, d: keyof typeof FONT_TYPES): number {
  return FONT_TYPES[(v && v in FONT_TYPES ? v : d) as keyof typeof FONT_TYPES];
}

/** RuneLite's own settings (RuneLiteConfig and OverlayManager's places), its defaults for any not stored. */
export function runeLiteLook(m: Map<string, string>): RuneLiteLook {
  const g = (k: string) => m.get(`runelite.${k}`);
  const places = new Map<string, OverlayPlace>();
  for (const [k, v] of m) {
    const hit = /^runelite\.([\w$-]{1,60})_(?:preferred(Location|Position|Size)|origin([XY]))$/.exec(k);
    if (!hit) continue;
    if (!places.has(hit[1]) && places.size >= MAX_PLACES) continue;
    const p = places.get(hit[1]) ?? { position: null, location: null, size: null };
    if (hit[3] === 'X') p.originX = v.slice(0, 40);
    else if (hit[3] === 'Y') p.originY = v.slice(0, 40);
    else if (hit[2] === 'Location') p.location = pair(v, ':');
    else if (hit[2] === 'Size') p.size = pair(v, 'x');
    else p.position = (SNAPS as readonly string[]).includes(v) ? (v as OverlaySnap) : null;
    places.set(hit[1], p);
  }
  return {
    font: fontType(g('fontType'), 'SMALL'),
    tooltipFont: fontType(g('tooltipFontType'), 'SMALL'),
    infoBoxFont: fontType(g('infoboxFontType'), 'REGULAR'),
    interfaceFont: fontType(g('interfaceFontType'), 'REGULAR'),
    tooltipAbove: g('tooltipPosition') === 'ABOVE_CURSOR',
    infoBoxVertical: bool(g('infoBoxVertical'), false),
    infoBoxSize: Math.trunc(num(g('infoBoxSize'), 35, 2, 200)),
    infoBoxOutline: bool(g('infoBoxTextOutline'), false),
    background: colourOr(g('overlayBackgroundColor'), argb(156, 70, 61, 50)),
    places,
  };
}

function mouseTooltips(m: Map<string, string>): MouseTooltips | null {
  if (!m.has('mousehighlight')) return null;
  const g = (k: string) => m.get(`mousehighlight.${k}`);
  return { ui: bool(g('uiTooltip'), true), chatbox: bool(g('chatboxTooltip'), true), spellbook: !bool(g('disableSpellbooktooltip'), false) };
}

/** Item Stats: the keys the replay follows (RuneLite's defaults for any not stored). */
function itemStatSettings(m: Map<string, string>): ItemStatSettings | null {
  if (!m.has('itemstat')) return null;
  const g = (k: string) => m.get(`itemstat.${k}`);
  const d = ITEM_STAT_DEFAULTS;
  const c = d.colours;
  return {
    consumable: bool(g('consumableStats'), d.consumable),
    relative: bool(g('relative'), d.relative),
    absolute: bool(g('absolute'), d.absolute),
    theoretical: bool(g('theoretical'), d.theoretical),
    colours: [colourOr(g('colorWorse'), c[0]), colourOr(g('colorNoChange'), c[1]), colourOr(g('colorBetterCapped'), c[2]), colourOr(g('colorBetterSomecapped'), c[3]), colourOr(g('colorBetterUncapped'), c[4])],
    equipment: bool(g('equipmentStats'), true),
    weight: bool(g('showWeight'), true),
    alwaysBase: bool(g('alwaysShowBaseStats'), false),
  };
}

function interactHighlight(m: Map<string, string>): InteractHighlight | null {
  if (!m.has('interacthighlight')) return null;
  const g = (k: string) => m.get(`interacthighlight.${k}`);
  return {
    npcHover: bool(g('npcShowHover'), true),
    npcInteract: bool(g('npcShowInteract'), true),
    hover: colourOr(g('npcHoverHighlightColor'), 0x90ffff00),
    attackHover: colourOr(g('npcAttackHoverHighlightColor'), 0x90ffff00),
    interact: colourOr(g('npcInteractHighlightColor'), 0x90ff0000),
    attack: colourOr(g('npcAttackHighlightColor'), 0x90ff0000),
    border: Math.trunc(num(g('borderWidth'), 4, 0, 50)),
    feather: Math.trunc(num(g('outlineFeather'), 4, 0, 4)),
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

/** One info box as shown (`ib`): its name (plugin and class), text, text colour and image (a key into `ibi`). */
export interface InfoBoxShown {
  name: string;
  text: string;
  colour: Argb;
  image: string;
}

const MAX_BOXES = 30;
const WHITE = 0xffffffff;

/** A Color.toString() ("java.awt.Color[r=1,g=2,b=3]"; "null": white, InfoBoxComponent's default). */
export function awtColour(v: unknown): Argb {
  const m = typeof v === 'string' ? /^java\.awt\.Color\[r=(\d{1,3}),g=(\d{1,3}),b=(\d{1,3})\]$/.exec(v) : null;
  return m ? argb(255, Math.min(255, +m[1]), Math.min(255, +m[2]), Math.min(255, +m[3])) : WHITE;
}

/**
 * An info box image's key: older tapes named it by a Java hash code (a signed int), v2 tapes (Reel) by
 * the sha256 of its pixels (lower-case hex, the `ibi` reference's own hash).
 */
export function isInfoBoxImageKey(k: unknown): k is string {
  return typeof k === 'string' && (/^-?\d{1,11}$/.test(k) || /^[0-9a-f]{64}$/.test(k));
}

/** A tick's `ib`: the info boxes shown, at most 30. */
export function parseInfoBoxes(v: unknown): InfoBoxShown[] {
  if (!Array.isArray(v)) return [];
  const out: InfoBoxShown[] = [];
  for (const b of v) {
    if (out.length >= MAX_BOXES) break;
    if (!Array.isArray(b) || b.length < 4) continue;
    // [name, text, colour, image]; the first recordings also carried a tooltip before the image.
    const image = b[b.length - 1];
    if (!isInfoBoxImageKey(image)) continue;
    out.push({ name: text(b[0], 80) ?? '', text: typeof b[1] === 'string' ? b[1].slice(0, 40) : '', colour: awtColour(b[2]), image });
  }
  return out;
}

/**
 * The TOP_LEFT game interfaces RuneLite lays out with its own overlays (WidgetOverlay; whole interfaces whose part it moves is TOP_LEFT).
 * 28 is the Theatre of Blood hud: its names column and party stats are TOP_LEFT (TOB_PARTY_INTERFACE,
 * TOB_PARTY_STATS), its boss bar TOP_CENTER, so only its top-left cluster counts (TOP_LEFT_CLUSTER).
 */
export const TOP_LEFT_WIDGETS: ReadonlySet<number> = new Set([28, 513, 406, 407, 235, 308, 637, 668, 413, 437, 687, 773, 481, 746, 836, 834, 382]);
/** TOP_LEFT interfaces that also draw elsewhere: only the parts gathered round their top-left one count. */
export const TOP_LEFT_CLUSTER: ReadonlySet<number> = new Set([28]);
/** How far apart (canvas pixels) two parts of one cluster may be. */
const CLUSTER_GAP = 8;
/** The TOP_CENTER ones: the boss health bar (HEALTH_OVERLAY_BAR, 303). */
export const TOP_CENTER_WIDGETS: ReadonlySet<number> = new Set([303]);

/** A rectangle on the recorded canvas. */
export interface CanvasRect {
  x: number;
  y: number;
  w: number;
  h: number;
}

/** What an interface's recorded parts cover (sprites, text, boxes, models): their union, or null when none. */
export function partsBounds(v: unknown, cluster = false): CanvasRect | null {
  if (!Array.isArray(v)) return null;
  const rects: CanvasRect[] = [];
  for (const p of v.slice(0, 2000)) {
    if (!Array.isArray(p) || ![0, 1, 3, 5].includes(p[0] as number)) continue;
    const [, x, y, w, h] = p as number[];
    if (![x, y, w, h].every((n) => Number.isInteger(n) && Math.abs(n) < 8192) || w <= 0 || h <= 0) continue;
    // A part a layer cuts (hud/state parseSide: a sprite's clip after its flags, a text's after the
    // string; rows [top, bottom) then columns [left, right)) covers only what is left of it.
    const at = p[0] === 0 && p.length >= 12 && p.length % 2 === 0 ? 8 : p[0] === 0 && p.length === 9 ? 7 : p[0] === 1 && p.length >= 13 ? 11 : -1;
    let r = { x, y, w, h };
    if (at > 0) {
      const c = (p as unknown[]).slice(at, at + 4) as number[];
      if (!c.every((n) => Number.isInteger(n))) continue;
      const [top, bottom] = c;
      const [left, right] = c.length === 4 ? [c[2], c[3]] : [x, x + w];
      const x0 = Math.max(x, left);
      const y0 = Math.max(y, top);
      r = { x: x0, y: y0, w: Math.min(x + w, right) - x0, h: Math.min(y + h, bottom) - y0 };
      if (r.w <= 0 || r.h <= 0) continue;
    }
    rects.push(r);
  }
  if (!rects.length) return null;
  let left = rects;
  let x0 = Infinity;
  let y0 = Infinity;
  let x1 = -Infinity;
  let y1 = -Infinity;
  const take = (r: CanvasRect) => {
    x0 = Math.min(x0, r.x);
    y0 = Math.min(y0, r.y);
    x1 = Math.max(x1, r.x + r.w);
    y1 = Math.max(y1, r.y + r.h);
  };
  if (!cluster) {
    rects.forEach(take);
  } else {
    // From the part nearest the top-left, every part within CLUSTER_GAP of what is gathered so far.
    const first = rects.reduce((a, b) => (b.x + b.y < a.x + a.y ? b : a));
    take(first);
    left = rects.filter((r) => r !== first);
    for (let grew = true; grew; ) {
      grew = false;
      left = left.filter((r) => {
        const near = r.x <= x1 + CLUSTER_GAP && r.x + r.w >= x0 - CLUSTER_GAP && r.y <= y1 + CLUSTER_GAP && r.y + r.h >= y0 - CLUSTER_GAP;
        if (near) {
          take(r);
          grew = true;
        }
        return !near;
      });
    }
  }
  return x1 > x0 ? { x: x0, y: y0, w: x1 - x0, h: y1 - y0 } : null;
}

/** What the plugins showed on one tick. */
export interface PluginTick {
  settings: PluginSettings;
  /** The tile being walked to, and the tile under the mouse (world tiles), when known. */
  destination: [number, number] | null;
  hovered: [number, number] | null;
  /** The info boxes shown (newer recordings). */
  boxes: InfoBoxShown[];
  /** Where the game's interfaces RuneLite stacks its overlays under are, by interface (TOP_LEFT unless `position` says). */
  widgets: ReadonlyMap<number, CanvasRect & { position?: OverlaySnap }>;
}

/**
 * Each tick's plugin settings and tiles (a value holds until the tick it changes on), or null when the
 * replay carries none (recorded before plugin overlays were).
 */
export function pluginTimeline(frames: readonly (readonly unknown[])[]): PluginTick[] | null {
  // Asked for by several readers of the same frames (the overlays, the interface, the scene's look), each
  // time a live stream's replay grows: worked out once per frames array (and again if it was added to).
  const last = frames[frames.length - 1];
  const memo = timelines.get(frames);
  if (memo && memo.n === frames.length && memo.last === last) return memo.tl;
  const tl = buildPluginTimeline(frames);
  timelines.set(frames, { n: frames.length, last, tl });
  return tl;
}

const timelines = new WeakMap<object, { n: number; last: unknown; tl: PluginTick[] | null }>();

function buildPluginTimeline(frames: readonly (readonly unknown[])[]): PluginTick[] | null {
  let any = false;
  let cur: PluginTick = { settings: NO_PLUGINS, destination: null, hovered: null, boxes: [], widgets: new Map() };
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
      if ('ib' in u) cur = { ...cur, boxes: parseInfoBoxes(u.ib) };
      let widgets: Map<number, CanvasRect & { position?: OverlaySnap }> | null = null;
      for (const g of [...TOP_LEFT_WIDGETS, ...TOP_CENTER_WIDGETS]) {
        if (!(`w${g}` in u)) continue;
        widgets ??= new Map(cur.widgets);
        const b = partsBounds(u[`w${g}`], TOP_LEFT_CLUSTER.has(g));
        if (b) widgets.set(g, TOP_CENTER_WIDGETS.has(g) ? { ...b, position: 'TOP_CENTER' } : b);
        else widgets.delete(g);
      }
      if (widgets) cur = { ...cur, widgets };
    }
    out.push(cur);
  }
  return any ? out : null;
}

const MAX_IMAGES = 400;

/**
 * The info boxes' images a replay carries (`ibi`: key -> PNG in base64, or a reference to one stored once,
 * replay3d/imageRefs), each kept from the first time it comes, as an image source (data URI or URL).
 */
export function infoBoxImages(frames: readonly (readonly unknown[])[]): Map<string, string> {
  const out = new Map<string, string>();
  for (const f of frames) {
    const ui = f[5];
    const ibi = ui && typeof ui === 'object' && !Array.isArray(ui) ? (ui as Record<string, unknown>).ibi : undefined;
    if (!ibi || typeof ibi !== 'object' || Array.isArray(ibi)) continue;
    for (const [k, v] of Object.entries(ibi as Record<string, unknown>)) {
      if (out.size >= MAX_IMAGES) return out;
      if (out.has(k) || !isInfoBoxImageKey(k)) continue;
      const src = imageSrc(v);
      if (src) out.set(k, src);
    }
  }
  return out;
}

/** The style an NPC is drawn in, its colour, or null when the plugin doesn't highlight it. */
export function npcHighlight(n: NpcIndicators, npcId: number, name: string | null): { colour: Argb; styles: ReadonlySet<NpcStyle> } | null {
  if (!name || name === 'null' || !matchesName(n.patterns, name)) return null;
  const own = n.byId.get(npcId);
  return { colour: own?.colour ?? n.colour, styles: own?.style ? new Set([own.style]) : n.styles };
}
