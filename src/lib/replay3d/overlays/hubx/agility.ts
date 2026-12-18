/**
 * Agility (RuneLite's own plugin): the clickboxes of agility course obstacles and shortcuts within 5000 local
 * units of the player, on their plane. A shortcut's is the overlay colour (green) when the player's agility
 * (boosted) is at least the shortcut's level, orange when it isn't; every obstacle turns the mark colour
 * (red) while a mark of grace lies about, portals the portal colour. Traps get their tile drawn too; marks of
 * grace and the Agility Pyramid's stick their tiles. Each clickbox is the model's (overlays/hubx/clickbox),
 * outline then fill at a fifth of the colour's alpha.
 *
 * The plugin keeps the objects as they spawn; here they are the map's locs with those ids (three/locShapes),
 * matched to a shortcut as the plugin does (the one with no place, else the nearest). Shortcuts gated on a
 * quest or varbit (Weiss fence, Varrock castle trellis, Wyrmscraig rocks, Mausoleum bridge, Al Kharid window,
 * Vampyrium pillar, Darkmeyer rocks) aren't drawn, nor Hallowed Sepulchre's NPCs and the objects whose state
 * comes from a varbit (63486 to 63569); the hovered clickbox isn't darkened (the mouse isn't on hand here).
 */
import DATA from './agility.data.json';
import type { Argb } from '../parse';
import { drawClickbox, modelClickbox } from './clickbox';
import { areaPoly, strokePoly } from './ground';
import { levels } from './reminderTape';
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
  };
}

type Shortcut = readonly [level: number, at: readonly [number, number, number] | null];
const SHORTCUTS = new Map<number, Shortcut[]>();
for (const [level, at, ids] of DATA.shortcuts as [number, [number, number, number] | null, number[]][])
  for (const id of ids) {
    const l = SHORTCUTS.get(id) ?? [];
    l.push([level, at]);
    SHORTCUTS.set(id, l);
  }
const OBSTACLES: ReadonlySet<number> = new Set(DATA.obstacles);
const PORTALS: ReadonlySet<number> = new Set(DATA.portals);
const TRAPS: ReadonlySet<number> = new Set(DATA.traps);
const TRAP_REGIONS: ReadonlySet<number> = new Set(DATA.trapRegions);
const SEPULCHRE: ReadonlySet<number> = new Set(DATA.sepulchre);
const SEPULCHRE_SKILL: ReadonlySet<number> = new Set(DATA.sepulchreSkill);
/** Every id the plugin keeps an object of. */
export const AGILITY_IDS: ReadonlySet<number> = new Set([...SHORTCUTS.keys(), ...OBSTACLES, ...PORTALS, ...TRAPS, ...SEPULCHRE, ...SEPULCHRE_SKILL]);

/**
 * The shortcut the plugin pairs an object with (AgilityPlugin.onTileObject): the first with no place of its
 * own, else the one placed nearest the object (distanceTo2D), the earlier on a tie; null for none.
 */
export function shortcutFor(id: number, x: number, y: number): Shortcut | null {
  let best: Shortcut | null = null;
  let bestD = -1;
  for (const s of SHORTCUTS.get(id) ?? []) {
    if (!s[1]) return s;
    const d = Math.max(Math.abs(s[1][0] - x), Math.abs(s[1][1] - y));
    if (best == null || d < bestD) [best, bestD] = [s, d];
  }
  return best;
}

/** Whether the plugin keeps an object with this id at this tile (onTileObject). */
export function kept(id: number, x: number, y: number): boolean {
  if (OBSTACLES.has(id) || PORTALS.has(id) || SEPULCHRE.has(id) || SEPULCHRE_SKILL.has(id)) return true;
  if (TRAPS.has(id) && TRAP_REGIONS.has(((x >> 6) << 8) | (y >> 6))) return true;
  return shortcutFor(id, x, y) != null;
}

/** What the overlay draws for one kept object: its clickbox colour, whether its tile is drawn as a trap's, or null when nothing. */
export function obstacleLook(s: AgilitySettings, id: number, x: number, y: number, agility: number | null, marks: boolean): { colour: Argb; trap: boolean } | null {
  if (SHORTCUTS.has(id) && !s.highlightShortcuts) return null;
  if (TRAPS.has(id) && !s.trapOverlay) return null;
  if (OBSTACLES.has(id) && !s.showClickboxes) return null;
  if (SEPULCHRE.has(id) && !s.sepulchreObstacles) return null;
  if (SEPULCHRE_SKILL.has(id) && !s.sepulchreSkilling) return null;
  // Their look turns on a varbit (the object's impostor) the tape doesn't carry.
  if (id >= 63486 && id <= 63569) return null;
  const sc = shortcutFor(id, x, y);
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

/** ColorUtil.colorWithAlpha(colour, alpha / 5). */
const fifth = (c: Argb) => ((Math.trunc((c >>> 24) / 5) << 24) | (c & 0xffffff)) >>> 0;

function tilePoly(x: HubxScene, tx: number, ty: number, sx: number, sy: number) {
  return areaPoly(x.world, x.cam, x.w, x.h, tx * TILE, ty * TILE, (tx + sx) * TILE, (ty + sy) * TILE, x.plane);
}

export const agility: HubxPlugin<AgilitySettings, number | null> = {
  id: 'agility',
  label: 'Agility',
  hubName: null,
  enableKey: 'agilityplugin',
  // Reel records the group only while the plugin is on: an older tape, or the plugin off, draws nothing.
  drawn: (m) => m.has('agility'),
  settings: agilitySettings,
  timeline: (frames) => agilityTimeline(frames),
  scene(x, s, agilityLevel) {
    const shapes = x.world.locShapes?.(AGILITY_IDS) ?? [];
    const me = x.actors.find((a) => a.key === 'me');
    if (!me) return;
    const items = x.frame.items ?? [];
    // The plugin only follows marks of grace and the stick while it keeps some object.
    const anyKept = shapes.some((o) => kept(o.id, o.tileX, o.tileY));
    const marks = anyKept ? items.filter((e) => e.id === MARK_OF_GRACE) : [];
    const sticks = anyKept ? items.filter((e) => e.id === STICK) : [];
    const k = x.scale;
    for (const o of shapes) {
      if (o.plane !== x.plane || !kept(o.id, o.tileX, o.tileY)) continue;
      const look = obstacleLook(s, o.id, o.tileX, o.tileY, agilityLevel ?? null, marks.length > 0);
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
  },
};

