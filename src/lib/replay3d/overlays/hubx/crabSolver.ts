/**
 * Crab Solver (TheStonedTurtle): in the Chambers of Xeric's crab room, each prism crystal still to be
 * lit gets a disc in the colour of the orb that lights it with that combat style's icon, and the tiles
 * the jewelled crabs go to are marked and labelled (its tiles came from Tile Packs).
 *
 * The crystals are part of the room's map, so the tape only shows each one turning white (a solved
 * crystal, 29762, a dynamic loc). Where each colour stands in the room is the plugin's own puzzle
 * layout, kept here in template tiles and turned into the instance as WorldPoint.toLocalInstance does.
 *
 * Ported from Crab Solver (BSD-2-Clause, see THIRD_PARTY_NOTICES.md): its crab tiles, labels and colours.
 */
import type { InstanceTemplate } from '../../instance';
import type { Argb } from '../parse';
import { drawThenFill, dynamicLocs, fillDisc, groundPoint, groundPoly, meTile, textAt, toInstance } from './cox';
import type { HubxPlugin, TapeFrame } from './types';
import { bool, int, num, reader, rgba } from './util';

const TILE = 128;
/** CrabSolverOverlay.MAX_RENDER_DISTANCE. */
const MAX_DISTANCE = 32;
/** The solved crystal the room swaps in for a lit one. */
const WHITE_CRYSTAL = 29762;

type Style = 'attack' | 'magic' | 'ranged' | null;

/** CrabCrystal: object id, the orb colour that lights it (alpha 122), the combat style that turns a crab that colour. */
export const CRYSTALS: Readonly<Record<number, { colour: Argb; style: Style }>> = {
  29758: { colour: rgba(255, 255, 255, 122), style: null },
  29761: { colour: rgba(0, 0, 255, 122), style: 'magic' },
  29759: { colour: rgba(255, 0, 0, 122), style: 'attack' },
  29760: { colour: rgba(0, 255, 0, 122), style: 'ranged' },
};

/** The crystals of each puzzle layout as the room's map places them: region, x, y, plane (template), object id. */
export const CRYSTAL_TILES: readonly (readonly [number, number, number, number, number])[] = [
  // Region 13395 (layout 1): seen turning white on Ahmed's recordings, colours from the real client.
  [13395, 12, 55, 2, 29759],
  [13395, 12, 51, 2, 29760],
  [13395, 9, 42, 2, 29761],
  [13395, 13, 43, 2, 29758],
];

const YELLOW = 0xffffff00;
const BLACK_C = CRYSTALS[29758].colour;
const CYAN_C = CRYSTALS[29759].colour;
const MAGENTA_C = CRYSTALS[29760].colour;
const YELLOW_C = CRYSTALS[29761].colour;

/** CrabTile: colour, label, region, x, y, plane (template). */
export const CRAB_TILES: readonly (readonly [Argb, string, number, number, number, number])[] = [
  [YELLOW, 'STUN', 13395, 7, 46, 2],
  [YELLOW, 'STUN', 13395, 8, 48, 2],
  [BLACK_C, '4', 13395, 14, 47, 2],
  [CYAN_C, '2', 13395, 10, 46, 2],
  [CYAN_C, 'STUN/MELEE', 13395, 11, 56, 2],
  [MAGENTA_C, '1/4', 13395, 11, 46, 2],
  [YELLOW_C, '3', 13395, 10, 47, 2],
  [YELLOW, 'STUN', 13139, 25, 41, 2],
  [YELLOW, 'STUN', 13139, 24, 39, 2],
  [BLACK_C, '2', 13139, 18, 40, 2],
  [CYAN_C, '1', 13139, 22, 40, 2],
  [MAGENTA_C, '3', 13139, 17, 40, 2],
  [YELLOW_C, '4', 13139, 14, 40, 2],
];

/** WorldPoint.fromRegion. */
export const fromRegion = (region: number, x: number, y: number): [number, number] => [(region >> 8) * 64 + x, (region & 255) * 64 + y];

export interface CrabSolverSettings {
  displayColor: boolean;
  displayStyle: boolean;
  markTiles: boolean;
  borderWidth: number;
  fillOpacity: number;
}

/** Group "crabsolver". */
export function crabSolverSettings(m: ReadonlyMap<string, string>): CrabSolverSettings {
  const g = reader(m, 'crabsolver');
  return {
    displayColor: bool(g('displayColor'), true),
    displayStyle: bool(g('displayStyle'), true),
    markTiles: bool(g('markTiles'), true),
    borderWidth: num(g('borderWidth'), 2, 0, 20),
    fillOpacity: int(g('fillOpacity'), 50, 0, 255),
  };
}

/** A crystal as the plugin holds it: object id and its instance tile (south-west corner) and plane. */
export interface CrystalAt {
  id: number;
  x: number;
  y: number;
  plane: number;
}

export interface CrabTick {
  /** Crystals that spawned as dynamic locs this tick (a recording that caught them coming). */
  spawned: readonly CrystalAt[];
  /** Instance tiles ("x,y,plane") where a crystal has turned white. */
  solved: ReadonlySet<string>;
}

const EMPTY: CrabTick = { spawned: [], solved: new Set() };

/**
 * Per tick, from the dynamic locs (`dl`, the whole list each time it changes): the solved crystals'
 * tiles and any coloured crystal the recording caught spawning.
 */
export function crabTimeline(frames: readonly TapeFrame[]): CrabTick[] {
  const out: CrabTick[] = [];
  let cur = EMPTY;
  for (const f of frames) {
    const u = f[5];
    if (u && typeof u === 'object' && !Array.isArray(u) && 'dl' in u) {
      const locs = dynamicLocs((u as { dl?: unknown }).dl);
      const spawned: CrystalAt[] = [];
      const solved = new Set<string>();
      for (const l of locs) {
        if (l.id === WHITE_CRYSTAL) solved.add(`${l.x},${l.y},${l.plane}`);
        else if (CRYSTALS[l.id]) spawned.push({ id: l.id, x: l.x, y: l.y, plane: l.plane });
      }
      cur = spawned.length || solved.size ? { spawned, solved } : EMPTY;
    }
    out.push(cur);
  }
  return out;
}

/** The crystals the plugin's map holds now: the layout's, where the instance copies its region, less the solved; then any recorded. */
export function crystalsNow(inst: InstanceTemplate | null, t: CrabTick): CrystalAt[] {
  const out: CrystalAt[] = [];
  for (const [region, rx, ry, rz, id] of CRYSTAL_TILES) {
    const [wx, wy] = fromRegion(region, rx, ry);
    for (const [x, y, plane] of toInstance(inst, wx, wy, rz))
      if (!t.solved.has(`${x},${y},${plane}`)) out.push({ id, x, y, plane });
  }
  for (const c of t.spawned) if (!out.some((o) => o.x === c.x && o.y === c.y && o.plane === c.plane)) out.push(c);
  return out;
}

/** RuneLite's small skill icons (SkillIconManager.getSkillImage(skill, true)). */
const ICON_SRC: Record<'attack' | 'magic' | 'ranged', string> = {
  attack: 'data:image/png;base64,iVBORw0KGgoAAAANSUhEUgAAABAAAAAQCAYAAAAf8/9hAAAACXBIWXMAAAsTAAALEwEAmpwYAAAA00lEQVQ4jZ3TvQrCMBSG4TcqQtFNcPMGXJwFcfJn9Upcz9DZIZckuugsuAm6ugluSqEocdCG/hrrgUJ6yPOlOVBF+TLxF/UPFhEAtNZU/sVlvyCDtdY/BxRiQLmuYHFD3TIY+DoDi1Vw4W6aGfwtwOLr+YDx2rm4KMDi83FHq9MtxGlkHxExs0nfiEi8n1tRohHfA2A0DFlv6/CY/3SyDQAQ32M0DAEYT59ODFCLFpNBj/0G4PTpBE4M7yEm7qcXgctkyqyW1cQQcQwuXiq1sezfyQv8Z1UY9uJ9sAAAAABJRU5ErkJggg==',
  magic: 'data:image/png;base64,iVBORw0KGgoAAAANSUhEUgAAABAAAAAQCAYAAAAf8/9hAAAACXBIWXMAAAsTAAALEwEAmpwYAAAA1UlEQVQ4jY2S0Q0CIQyG/yoh7sAaJj65hAPoAJrweIlbXHJu5RoMIfFSHxC8SiH3J02AtF/LDwRdDJDcyoOijV5PcHYE7JyiIwVAnFcOUwGuBTCA1L2CrJxgWdyarAEgYVyIHiH6tOn4YLTuIfrWJIw/QwSgdNRkZyDWni9OmFLUPsjXkF5kAC9ClcOE+3GHXz4xQGwy0dkRIfpv0lAB9tc3ng8jDY0bEECsGXY5DKIYAE7nl0zKAO3eWQG31q2AuIVJxumfpFeYld+Ue/9dqvRaW9DXB3mOQDrfVSpNAAAAAElFTkSuQmCC',
  ranged: 'data:image/png;base64,iVBORw0KGgoAAAANSUhEUgAAABIAAAASCAYAAABWzo5XAAAACXBIWXMAAAsTAAALEwEAmpwYAAABTElEQVQ4ja2UMU7EMBBFnyMhbRp6sldASpUyiIaOS9CnQ2mSlCzNio5+L8EBEFtutRJXADpakJAYCsfOOPZCw0hRZM/3n/H/tuGfwgDif8F4Hj5/iMhIVy+43X6OYENXLyLglLdrVAEDkLmhXZwm0XnHlsLJuB1p+0G6Ohdb0YjOdXXuc20/aAyuI2M/O/d1dj2tn+UAqrJgvVo5jNdMiycAbT8AKPBkQFUWXBy/JzRTGrmJ9eoGS9gHBaqyYLd/PahZKgSQth+8FlW5VHrNNbNEWYLIAMZ1Nusk0szFnEhX5vFhw/nlVbTNVGgiAUPeZORNRlUu2e1flGYDkybxAQ86yhsLON2e8Fy/+fmEAVEoauPdcSQf998OExyNo6c7ID4ChGRG8ibTJ1ttPXSTXzQjvBpRBPZrsoT9MlqcfDIC+/XFPfi+/BHzbs0PYOmdkLWdp6oAAAAASUVORK5CYII=',
};
const icons = new Map<string, HTMLImageElement>();
function icon(style: 'attack' | 'magic' | 'ranged'): HTMLImageElement | null {
  if (typeof Image === 'undefined') return null;
  let im = icons.get(style);
  if (!im) {
    im = new Image();
    im.src = ICON_SRC[style];
    icons.set(style, im);
  }
  return im.complete && im.naturalWidth > 0 ? im : null;
}
// Decoded as the viewer loads (a data URL still decodes after the first frame asks for it).
for (const k of Object.keys(ICON_SRC) as (keyof typeof ICON_SRC)[]) icon(k);

const near = (me: [number, number], tx: number, ty: number) => Math.max(Math.abs(me[0] - tx), Math.abs(me[1] - ty)) <= MAX_DISTANCE;

export const crabSolver: HubxPlugin<CrabSolverSettings, CrabTick> = {
  id: 'crabSolver',
  label: 'Crab Solver',
  hubName: 'crab-solver',
  enableKey: 'crabsolverplugin',
  settings: crabSolverSettings,
  timeline: (frames) => crabTimeline(frames),
  scene(x, s, t) {
    const inst = x.frame.instance;
    const me = meTile(x.frames[x.tick]) ?? null;
    if (!me) return;
    const plane = x.plane;
    const c = x.c;
    const k = x.scale;
    // Each crystal: the orb colour as a disc of 22 at its ground, then the style's icon centred on it.
    for (const cr of crystalsNow(inst, t ?? EMPTY)) {
      const def = CRYSTALS[cr.id];
      if (!def || cr.plane !== plane || !near(me, cr.x, cr.y)) continue;
      const size = x.world.loc(cr.id);
      const at = groundPoint(x, (cr.x + (size?.sizeX ?? 1) / 2) * TILE, (cr.y + (size?.sizeY ?? 1) / 2) * TILE, plane);
      if (!at) continue;
      if (s.displayColor) {
        fillDisc(c, at, 22, def.colour, k);
      }
      const im = s.displayStyle && def.style ? icon(def.style) : null;
      if (im) {
        c.imageSmoothingEnabled = false;
        c.drawImage(im, Math.round(at[0] - Math.trunc(im.naturalWidth / 2) * k), Math.round(at[1] - Math.trunc(im.naturalHeight / 2) * k), im.naturalWidth * k, im.naturalHeight * k);
      }
    }
    if (!s.markTiles) return;
    // The crab tiles: border in the tile's colour, black fill at the set opacity, then the label.
    for (const [colour, text, region, rx, ry, rz] of CRAB_TILES) {
      const [wx, wy] = fromRegion(region, rx, ry);
      for (const [tx, ty, tz] of toInstance(inst, wx, wy, rz)) {
        if (tz !== plane || !near(me, tx, ty)) continue;
        drawThenFill(c, groundPoly(x, tx * TILE, ty * TILE, (tx + 1) * TILE, (ty + 1) * TILE, plane), colour, (s.fillOpacity << 24) >>> 0, s.borderWidth * k);
        const at = groundPoint(x, tx * TILE + 64, ty * TILE + 64, plane);
        if (at && text) textAt(x, text, at[0], at[1], colour, x.look.font);
      }
    }
  },
};
