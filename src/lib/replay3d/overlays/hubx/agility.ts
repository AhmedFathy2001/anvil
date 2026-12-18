/**
 * Agility (RuneLite's own plugin): the clickboxes of agility course obstacles and shortcuts within 5000 local
 * units of the player, on their plane. A shortcut's is the overlay colour (green) when the player's agility
 * (boosted) is at least the shortcut's level, orange when it isn't; every obstacle turns the mark colour
 * (red) while a mark of grace lies about, portals the portal colour. Traps get their tile drawn too; marks of
 * grace and the Agility Pyramid's stick their tiles. Each clickbox is the model's (overlays/hubx/clickbox),
 * outline then fill at a fifth of the colour's alpha.
 *
 * The plugin keeps the objects as they spawn; here they are the map's locs with those ids (three/locShapes),
 * matched to a shortcut as the plugin does (the one with no place, else the nearest) among those whose gate is
 * open (AgilityShortcut.matches): Varrock castle's trellis and the Darkmeyer wall rocks want their quest done,
 * the Wyrmscraig rocks, the Vampyrium pillar and the Mausoleum bridge their varbits (newer Reel sends those as
 * `agq`), the Weiss fence its multiloc showing the shortcut and the Al Kharid window's second id one place. The
 * plugin asks when the object spawns, so the gates are read as they stood at the last map load (`gsn`). Older
 * tapes (no `agq`) leave the quest and varbit gated ones out, as before. The objects 63486 to 63569 (Port Roberts'
 * stepping stones) are skipped while their multiloc shows 63485, and Hallowed Sepulchre's arrows and swords (its
 * "projectiles", NPCs) get their tiles drawn. The hovered clickbox isn't darkened (the mouse isn't on hand here).
 */
import DATA from './agility.data.json';
import type { Argb } from '../parse';
import { drawClickbox, modelClickbox } from './clickbox';
import { areaPoly, strokePoly } from './ground';
import { gameStateCounts, gameStateSteps, type GameStateCounts } from './gameStates';
import { levels, uiOf } from './reminderTape';
import type { HubxPlugin, HubxScene, TapeFrame } from './types';
import { bool, colourOr } from './util';

const GREEN = 0xff00ff00;
const RED = 0xffff0000;
const MAGENTA = 0xffff00ff;
/** AgilityOverlay.SHORTCUT_HIGH_LEVEL_COLOR (Color.ORANGE). */
const ORANGE = 0xffffc800;
/** AgilityOverlay.MAX_DISTANCE (local units). */
const MAX_DISTANCE = 5000;
const AGILITY = 16;
const MARK_OF_GRACE = 11849;
const STICK = 4179;
const TILE = 128;
/** OverlayUtil.renderPolygon's fill and stroke. */
const POLY_FILL = 0x32000000;
const POLY_STROKE = 2;

export interface AgilitySettings {
  showClickboxes: boolean;
  overlayColour: Argb;
  highlightMarks: boolean;
  markColour: Argb;
  highlightPortals: boolean;
  portalsColour: Argb;
  highlightShortcuts: boolean;
  trapOverlay: boolean;
  trapColour: Argb;
  highlightStick: boolean;
  stickColour: Argb;
  sepulchreObstacles: boolean;
  sepulchreSkilling: boolean;
  /** "Highlight projectiles": the Sepulchre's arrows and swords, their tiles. */
  sepulchreNpcs: boolean;
  sepulchreColour: Argb;
}

/** Group "agility". */
export function agilitySettings(m: ReadonlyMap<string, string>): AgilitySettings {
  const g = (k: string) => m.get(`agility.${k}`);
  return {
    showClickboxes: bool(g('showClickboxes'), true),
    overlayColour: colourOr(g('overlayColor'), GREEN),
    highlightMarks: bool(g('highlightMarks'), true),
    markColour: colourOr(g('markHighlight'), RED),
    highlightPortals: bool(g('highlightPortals'), true),
    portalsColour: colourOr(g('portalsHighlight'), MAGENTA),
    highlightShortcuts: bool(g('highlightShortcuts'), true),
    trapOverlay: bool(g('trapOverlay'), true),
    trapColour: colourOr(g('trapHighlight'), RED),
    highlightStick: bool(g('highlightStick'), true),
    stickColour: colourOr(g('stickHighlightColor'), RED),
    sepulchreObstacles: bool(g('highlightSepulchreObstacles'), true),
    sepulchreSkilling: bool(g('highlightSepulchreSkilling'), true),
    sepulchreNpcs: bool(g('highlightSepulchreNpcs'), true),
    sepulchreColour: colourOr(g('sepulchreHighlightColor'), GREEN),
  };
}

/** A shortcut's matches(): what it is gated on. */
export type AgilityGate = 'weiss' | 'garden' | 'wyrmscraig' | 'mausoleum' | 'window' | 'vampyrium' | 'sins';
type Shortcut = readonly [level: number, at: readonly [number, number, number] | null, gate: AgilityGate | null];
const SHORTCUTS = new Map<number, Shortcut[]>();
for (const [level, at, ids, gate] of DATA.shortcuts as [number, [number, number, number] | null, number[], AgilityGate?][])
  for (const id of ids) {
    const l = SHORTCUTS.get(id) ?? [];
    l.push([level, at, gate ?? null]);
    SHORTCUTS.set(id, l);
  }
/** The Sepulchre's arrows and swords (AgilityPlugin.SEPULCHRE_NPCS). */
const SEPULCHRE_NPCS: ReadonlySet<number> = new Set([9672, 9673, 9674, 9669, 9670, 9671]);
/** Port Roberts' stepping stones (63486 to 63569): skipped while their multiloc shows this. */
const STONE_DANGEROUS = 63485;
/** The Weiss fence (a multiloc) and what it shows once mended. */
const WEISS_FENCE = 46815;
const WEISS_FENCE_OPEN = 46817;

/**
 * `agq` as newer Reel sends it while the plugin is on: [Garden of Tranquillity finished, Sins of the Father finished,
 * varbit 15720, varbit 15445, varbit 4441, varbit 5023]; null when the tape has none.
 */
export type AgilityGates = readonly number[];

/** What a gate reads: the shortcut gates, and the multilocs' variants now (null: not known). */
export interface GateFacts {
  gates: AgilityGates | null;
  variant?: (id: number) => number | null;
}

/** AgilityShortcut.matches for a gated shortcut, of the object with this id at this tile. Not known: closed (as older tapes drew). */
export function gateOpen(gate: AgilityGate, id: number, x: number, y: number, plane: number, f: GateFacts): boolean {
  const g = f.gates;
  switch (gate) {
    case 'weiss':
      return f.variant?.(WEISS_FENCE) === WEISS_FENCE_OPEN;
    case 'window':
      return id !== 33348 || (x === 3295 && y === 3158 && plane === 0);
    case 'garden':
      return g?.[0] === 1;
    case 'sins':
      return g?.[1] === 1;
    case 'wyrmscraig':
      return g?.[2] === 1;
    case 'vampyrium':
      return g?.[3] === 1;
    case 'mausoleum':
      return g?.[4] === 2 && g?.[5] === 2;
  }
}

const NO_FACTS: GateFacts = { gates: null };
const OBSTACLES: ReadonlySet<number> = new Set(DATA.obstacles);
const PORTALS: ReadonlySet<number> = new Set(DATA.portals);
const TRAPS: ReadonlySet<number> = new Set(DATA.traps);
const TRAP_REGIONS: ReadonlySet<number> = new Set(DATA.trapRegions);
const SEPULCHRE: ReadonlySet<number> = new Set(DATA.sepulchre);
const SEPULCHRE_SKILL: ReadonlySet<number> = new Set(DATA.sepulchreSkill);
/** Every id the plugin keeps an object of. */
export const AGILITY_IDS: ReadonlySet<number> = new Set([...SHORTCUTS.keys(), ...OBSTACLES, ...PORTALS, ...TRAPS, ...SEPULCHRE, ...SEPULCHRE_SKILL]);

/**
 * The shortcut the plugin pairs an object with (AgilityPlugin.onTileObject): of those whose gate is open, the first
 * with no place of its own, else the one placed nearest the object (distanceTo2D), the earlier on a tie; null for none.
 */
export function shortcutFor(id: number, x: number, y: number, f: GateFacts = NO_FACTS, plane = 0): Shortcut | null {
  let best: Shortcut | null = null;
  let bestD = -1;
  for (const s of SHORTCUTS.get(id) ?? []) {
    if (s[2] && !gateOpen(s[2], id, x, y, plane, f)) continue;
    if (!s[1]) return s;
    const d = Math.max(Math.abs(s[1][0] - x), Math.abs(s[1][1] - y));
    if (best == null || d < bestD) [best, bestD] = [s, d];
  }
  return best;
}

/** Whether the plugin keeps an object with this id at this tile (onTileObject). */
export function kept(id: number, x: number, y: number, f: GateFacts = NO_FACTS, plane = 0): boolean {
  if (OBSTACLES.has(id) || PORTALS.has(id) || SEPULCHRE.has(id) || SEPULCHRE_SKILL.has(id)) return true;
  if (TRAPS.has(id) && TRAP_REGIONS.has(((x >> 6) << 8) | (y >> 6))) return true;
  return shortcutFor(id, x, y, f, plane) != null;
}

/** What the overlay draws for one kept object: its clickbox colour, whether its tile is drawn as a trap's, or null when nothing. */
export function obstacleLook(s: AgilitySettings, id: number, x: number, y: number, agility: number | null, marks: boolean, f: GateFacts = NO_FACTS, plane = 0): { colour: Argb; trap: boolean } | null {
  if (SHORTCUTS.has(id) && !s.highlightShortcuts) return null;
  if (TRAPS.has(id) && !s.trapOverlay) return null;
  if (OBSTACLES.has(id) && !s.showClickboxes) return null;
  if (SEPULCHRE.has(id) && !s.sepulchreObstacles) return null;
  if (SEPULCHRE_SKILL.has(id) && !s.sepulchreSkilling) return null;
  // Skipped while their multiloc shows the dangerous stone; not known (the var not recorded): left out, as before.
  if (id >= 63486 && id <= 63569) {
    const v = f.variant?.(id);
    if (v == null || v === STONE_DANGEROUS) return null;
  }
  const sc = shortcutFor(id, x, y, f, plane);
  let colour = sc && agility != null && sc[0] > agility ? ORANGE : s.overlayColour;
  if (s.highlightMarks && marks) colour = s.markColour;
  if (PORTALS.has(id)) {
    if (!s.highlightPortals) return null;
    colour = s.portalsColour;
  }
  return { colour, trap: TRAPS.has(id) };
}

/** The player's boosted Agility each tick (null before the tape has it). */
export function agilityTimeline(frames: readonly TapeFrame[]): (number | null)[] {
  return levels(frames).map((l) => (l && l.boosted.length > AGILITY ? l.boosted[AGILITY] : null));
}

/** A frame's `agq`, or null. */
function gatesOf(ui: Record<string, unknown> | undefined): AgilityGates | null {
  const v = ui?.agq;
  return Array.isArray(v) && v.length >= 6 && v.every((n) => Number.isSafeInteger(n)) ? (v as number[]) : null;
}

/**
 * The shortcut gates as the plugin's objects were matched with them each tick: the values at the last map load
 * (the tape's game state counts stepping off LOGGED_IN, `gsn`), or the first known; null while none are known.
 */
export function agilityGatesTimeline(frames: readonly TapeFrame[]): (AgilityGates | null)[] {
  let cur: AgilityGates | null = null;
  let held: AgilityGates | null = null;
  let counts: GameStateCounts | null = null;
  return frames.map((f) => {
    const ui = uiOf(f);
    cur = gatesOf(ui) ?? cur;
    const now = gameStateCounts(ui);
    const loaded = now != null && gameStateSteps(counts, now).left;
    if (now) counts = now;
    if (held == null || loaded) held = cur;
    return held;
  });
}

/** What the drawing reads each tick: the boosted level and the gates. */
export interface AgilityTick {
  level: number | null;
  gates: AgilityGates | null;
}

export function agilityTicks(frames: readonly TapeFrame[]): AgilityTick[] {
  const lv = agilityTimeline(frames);
  const gates = agilityGatesTimeline(frames);
  return lv.map((level, i) => ({ level, gates: gates[i] }));
}

/** ColorUtil.colorWithAlpha(colour, alpha / 5). */
const fifth = (c: Argb) => ((Math.trunc((c >>> 24) / 5) << 24) | (c & 0xffffff)) >>> 0;

function tilePoly(x: HubxScene, tx: number, ty: number, sx: number, sy: number) {
  return areaPoly(x.world, x.cam, x.w, x.h, tx * TILE, ty * TILE, (tx + sx) * TILE, (ty + sy) * TILE, x.plane);
}

export const agility: HubxPlugin<AgilitySettings, AgilityTick> = {
  id: 'agility',
  label: 'Agility',
  hubName: null,
  enableKey: 'agilityplugin',
  // Reel records the group only while the plugin is on: an older tape, or the plugin off, draws nothing.
  drawn: (m) => m.has('agility'),
  settings: agilitySettings,
  timeline: (frames) => agilityTicks(frames),
  scene(x, s, t) {
    const shapes = x.world.locShapes?.(AGILITY_IDS) ?? [];
    const me = x.actors.find((a) => a.key === 'me');
    if (!me) return;
    const items = x.frame.items ?? [];
    const facts: GateFacts = { gates: t?.gates ?? null, variant: x.world.variant };
    const k = x.scale;
    // The plugin only follows marks of grace and the stick while it keeps some object.
    const anyKept = shapes.some((o) => kept(o.id, o.tileX, o.tileY, facts, o.plane));
    const marks = anyKept ? items.filter((e) => e.id === MARK_OF_GRACE) : [];
    const sticks = anyKept ? items.filter((e) => e.id === STICK) : [];
    for (const o of shapes) {
      if (o.plane !== x.plane || !kept(o.id, o.tileX, o.tileY, facts, o.plane)) continue;
      const look = obstacleLook(s, o.id, o.tileX, o.tileY, t?.level ?? null, marks.length > 0, facts, o.plane);
      if (!look || Math.hypot(o.x - me.x, o.y - me.y) >= MAX_DISTANCE) continue;
      if (look.trap) {
        const size = x.world.loc(o.id);
        const poly = tilePoly(x, o.tileX, o.tileY, Math.max(1, size?.sizeX ?? 1), Math.max(1, size?.sizeY ?? 1));
        if (poly) strokePoly(x.c, poly, s.trapColour, POLY_FILL, POLY_STROKE * k);
      }
      const m = modelClickbox(x.cam, x.w, x.h, k, o.verts, o.faces, o.box);
      if (m) drawClickbox(x.c, m, look.colour, fifth(look.colour), k);
    }
    // Marks of grace and the stick: their tiles, at most 5000 units off, on this plane.
    const near = (e: { x: number; y: number; plane: number }) => e.plane === x.plane && Math.hypot(e.x * TILE + 64 - me.x, e.y * TILE + 64 - me.y) < MAX_DISTANCE;
    if (s.highlightMarks)
      for (const e of marks) {
        if (!near(e)) continue;
        const poly = tilePoly(x, e.x, e.y, 1, 1);
        if (poly) strokePoly(x.c, poly, s.markColour, POLY_FILL, POLY_STROKE * k);
      }
    if (s.highlightStick)
      for (const e of sticks) {
        if (!near(e)) continue;
        const poly = tilePoly(x, e.x, e.y, 1, 1);
        if (poly) strokePoly(x.c, poly, s.stickColour, POLY_FILL, POLY_STROKE * k);
      }
    // Hallowed Sepulchre's arrows and swords: their tiles, every one in view, after the rest (renderPolygon of getCanvasTilePoly).
    if (s.sepulchreNpcs)
      for (const a of x.actors) {
        if (!SEPULCHRE_NPCS.has(a.npcId)) continue;
        const size = Math.max(1, x.world.npc(a.npcId)?.size ?? 1);
        const half = (size * TILE) / 2;
        const poly = areaPoly(x.world, x.cam, x.w, x.h, a.x - half, a.y - half, a.x + half, a.y + half, a.plane);
        if (poly) strokePoly(x.c, poly, s.sepulchreColour, POLY_FILL, POLY_STROKE * k);
      }
  },
};

