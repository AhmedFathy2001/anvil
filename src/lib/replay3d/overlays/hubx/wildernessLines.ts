/**
 * Wilderness Lines (Nightfirecat, hub "wilderness-multi-lines"): 1 px lines on the ground round the
 * Wilderness's multicombat areas (red), the dragon spear's reach into them (orange, off by default), and
 * the level 20 (green, off) and 30 (cyan) lines, drawn only in the Wilderness unless told otherwise.
 *
 * The plugin's areas are fixed tile rectangles: it outlines their union, clipped to the loaded scene (the
 * 102 tiles in from its base), in one-tile pieces from tile corner to tile corner, each piece drawn when
 * both ends are on screen and one is inside the canvas. Underground multicombat areas are left out, as
 * the plugin leaves them out. Pure apart from `scene`.
 */
import type { Argb } from '../parse';
import { carried } from './reminderTape';
import { css } from '../parse';
import { project } from './ground';
import type { HubxPlugin, TapeFrame } from './types';
import { bool, colourOr, reader } from './util';

/** [x, y, width, height] in tiles, as java.awt.Rectangle. */
type Rect = readonly [number, number, number, number];

const WILDERNESS: Rect = [2941, 3522, 528, 471];
const MULTI: readonly Rect[] = [
  [3008, 3600, 64, 112],
  [3072, 3654, 1, 2],
  [2946, 3816, 14, 16],
  [2984, 3912, 24, 16],
  [3008, 3856, 40, 48],
  [3021, 3855, 2, 1],
  [3048, 3864, 7, 8],
  [3048, 3896, 24, 8],
  [3072, 3880, 64, 24],
  [3112, 3872, 24, 8],
  [3136, 3840, 256, 64],
  [3200, 3904, 192, 64],
  [3152, 3752, 176, 88],
  [3192, 3525, 136, 227],
  [3328, 3525, 17, 8],
  [3191, 3689, 1, 1],
  [3136, 3525, 56, 59],
  [3152, 3584, 40, 36],
  [3146, 3598, 6, 22],
  [3147, 3596, 5, 2],
  [3149, 3595, 3, 1],
  [3150, 3594, 2, 1],
  [3151, 3593, 1, 1],
  [3152, 3620, 10, 6],
  [3187, 3620, 5, 28],
  [3179, 3636, 8, 4],
  [3176, 3640, 11, 8],
  [3174, 3647, 2, 1],
  // Underground (outside the WILDERNESS rectangle, so never drawn): kept as the plugin lists them.
  [3264, 10048, 192, 320],
  [3218, 10330, 31, 24],
  [3008, 10112, 64, 28],
  [3008, 10140, 51, 12],
  [3008, 10152, 39, 24],
];
const SPEAR_RANGE = 5;
/** [x1, x2, y]: the level lines, each along a row of tile corners. */
type Row = readonly [number, number, number];
const TWENTY: readonly Row[] = [
  [2946, 3384, 3680],
  [3202, 3205, 10080],
  [3216, 3224, 10080],
  [3228, 3230, 10080],
  [3234, 3245, 10080],
  [3335, 3344, 10080],
  [3349, 3367, 10080],
  [3381, 3385, 10080],
  [3394, 3397, 10080],
  [3410, 3416, 10080],
  [3436, 3449, 10080],
];
const THIRTY: readonly Row[] = [
  [2946, 3375, 3760],
  [3164, 3185, 10160],
  [3194, 3221, 10160],
  [3235, 3255, 10160],
  [3333, 3349, 10160],
  [3356, 3368, 10160],
  [3421, 3428, 10160],
];

export interface WildernessLinesSettings {
  onlyInWilderness: boolean;
  multi: Argb;
  spear: Argb | null;
  twenty: Argb | null;
  thirty: Argb | null;
}

/** Group "wildernesslines", the plugin's defaults for any key not stored. */
export function wildernessLinesSettings(m: ReadonlyMap<string, string>): WildernessLinesSettings {
  const g = reader(m, 'wildernesslines');
  return {
    onlyInWilderness: bool(g('onlyShowInWilderness'), true),
    multi: colourOr(g('multiLinesColor'), 0xffff0000),
    spear: bool(g('showSpearLines'), false) ? colourOr(g('spearLinesColor'), 0xffffc800) : null,
    twenty: bool(g('show20Line'), false) ? colourOr(g('twentyLineColor'), 0xff00ff00) : null,
    thirty: bool(g('show30Line'), true) ? colourOr(g('thirtyLineColor'), 0xff00ffff) : null,
  };
}

const inRect = (r: Rect, x: number, y: number, grow = 0, growY = grow) => x >= r[0] - grow && x < r[0] + r[2] + grow && y >= r[1] - growY && y < r[1] + r[3] + growY;
const inMulti = (x: number, y: number) => inRect(WILDERNESS, x, y) && MULTI.some((r) => inRect(r, x, y));
/** Rectangle.grow(SPEAR_RANGE - i, i) of each area, i from 0 to SPEAR_RANGE: the spear's diamond-cornered reach. */
const inSpear = (x: number, y: number) => {
  if (!inRect(WILDERNESS, x, y)) return false;
  for (const r of MULTI) for (let i = 0; i <= SPEAR_RANGE; i++) if (inRect(r, x, y, SPEAR_RANGE - i, i)) return true;
  return false;
};

/** A one-tile piece of line, tile corners [x1, y1, x2, y2] (world tiles). */
export type Piece = readonly [number, number, number, number];

/**
 * The outline of an area (cells `inside`) within the scene's clip square [lo, hi] (tile corners), in
 * one-tile pieces: every cell edge with the area on one side only.
 */
export function areaOutline(test: (x: number, y: number) => boolean, lo: [number, number], hi: [number, number]): Piece[] {
  // Each cell tested once: the square and a cell round it.
  const W = hi[0] - lo[0] + 2;
  const cells = new Uint8Array(W * (hi[1] - lo[1] + 2));
  for (let y = lo[1] - 1; y <= hi[1]; y++) for (let x = lo[0] - 1; x <= hi[0]; x++) cells[(y - lo[1] + 1) * W + (x - lo[0] + 1)] = test(x, y) ? 1 : 0;
  const inside = (x: number, y: number) => cells[(y - lo[1] + 1) * W + (x - lo[0] + 1)] === 1;
  const out: Piece[] = [];
  for (let x = lo[0]; x <= hi[0]; x++)
    for (let y = lo[1]; y < hi[1]; y++) if (inside(x - 1, y) !== inside(x, y)) out.push([x, y, x, y + 1]);
  for (let y = lo[1]; y <= hi[1]; y++)
    for (let x = lo[0]; x < hi[0]; x++) if (inside(x, y - 1) !== inside(x, y)) out.push([x, y, x + 1, y]);
  return out;
}

/** A level line's pieces within the clip square. */
export function rowPieces(rows: readonly Row[], lo: [number, number], hi: [number, number]): Piece[] {
  const out: Piece[] = [];
  for (const [x1, x2, y] of rows) {
    if (y < lo[1] || y > hi[1]) continue;
    for (let x = Math.max(x1, lo[0]); x < Math.min(x2, hi[0]); x++) out.push([x, y, x + 1, y]);
  }
  return out;
}

export interface WildernessPaths {
  multi: Piece[];
  spear: Piece[];
  twenty: Piece[];
  thirty: Piece[];
}

/** The plugin's four paths for a scene based at (baseX, baseY): clipped to Rectangle(base + 1, 102 by 102). */
export function wildernessPaths(baseX: number, baseY: number): WildernessPaths {
  const lo: [number, number] = [baseX + 1, baseY + 1];
  const hi: [number, number] = [baseX + 103, baseY + 103];
  return { multi: areaOutline(inMulti, lo, hi), spear: areaOutline(inSpear, lo, hi), twenty: rowPieces(TWENTY, lo, hi), thirty: rowPieces(THIRTY, lo, hi) };
}

/** Varbit INSIDE_WILDERNESS. */
const INSIDE_WILDERNESS = 5963;

/** A recorded var's value (`vb`: [id, value]...) each tick; undefined where the tape doesn't carry it. */
export function varAt(frames: readonly TapeFrame[], id: number): (number | undefined)[] {
  return carried<number | undefined>(
    frames,
    (ui) => {
      const v = ui.vb;
      if (!Array.isArray(v)) return undefined;
      for (let k = 0; k + 1 < v.length; k += 2) if (v[k] === id && Number.isInteger(v[k + 1])) return v[k + 1] as number;
      return undefined;
    },
    undefined,
  );
}

/** The recording player's tile each tick (from its actor row), carried; null before the first. */
export function meTiles(frames: readonly TapeFrame[]): ([number, number] | null)[] {
  let cur: [number, number] | null = null;
  return frames.map((f) => {
    const a = f?.[2];
    if (Array.isArray(a))
      for (const r of a) if (Array.isArray(r) && r[0] === 'me' && typeof r[2] === 'number' && typeof r[3] === 'number') cur = [Math.floor(r[2] / 128), Math.floor(r[3] / 128)];
    return cur;
  });
}

/**
 * In the Wilderness each tick: varbit 5963 (newer recordings), else the player's tile in the Wilderness's
 * rectangle or its underground counterpart (6400 tiles north).
 */
export function inWilderness(frames: readonly TapeFrame[]): boolean[] {
  const vb = varAt(frames, INSIDE_WILDERNESS);
  const at = meTiles(frames);
  return frames.map((_, i) => {
    if (vb[i] !== undefined) return vb[i] === 1;
    const p = at[i];
    return !!p && (inRect(WILDERNESS, p[0], p[1]) || inRect(WILDERNESS, p[0], p[1] - 6400));
  });
}

/** The scene's base (`sc`) each tick, carried; null before the first. */
export function sceneBases(frames: readonly TapeFrame[]): ([number, number] | null)[] {
  return carried<[number, number] | null>(frames, (ui) => (Array.isArray(ui.sc) && Number.isInteger(ui.sc[0]) && Number.isInteger(ui.sc[1]) ? [ui.sc[0] as number, ui.sc[1] as number] : undefined), null);
}

export interface WildernessLinesTick {
  wild: boolean;
  base: [number, number] | null;
}

/**
 * Each tick: in the Wilderness, and the scene's base (`sc`; live viewers aren't sent it, so then where the
 * client would load a scene round the player: six chunks south-west of the player's chunk).
 */
export function wildernessLinesTimeline(frames: readonly TapeFrame[]): WildernessLinesTick[] {
  const wild = inWilderness(frames);
  const base = sceneBases(frames);
  const at = meTiles(frames);
  return frames.map((_, i) => {
    const p = at[i];
    return { wild: wild[i], base: base[i] ?? (p ? [((p[0] >> 3) - 6) << 3, ((p[1] >> 3) - 6) << 3] : null) };
  });
}

/** The last scene's paths (a scene loads rarely). */
let memo: { key: string; paths: WildernessPaths } | null = null;
function pathsFor(base: [number, number]): WildernessPaths {
  const key = `${base[0]},${base[1]}`;
  if (memo?.key !== key) memo = { key, paths: wildernessPaths(base[0], base[1]) };
  return memo.paths;
}

export const wildernessLines: HubxPlugin<WildernessLinesSettings, WildernessLinesTick> = {
  id: 'wildernessLines',
  label: 'Wilderness Lines',
  hubName: 'wilderness-multi-lines',
  enableKey: 'wildernesslinesplugin',
  settings: wildernessLinesSettings,
  timeline: (frames) => wildernessLinesTimeline(frames),
  scene(x, s, t) {
    if (!t?.base || (s.onlyInWilderness && !t.wild)) return;
    const paths = pathsFor(t.base);
    const { c, cam, w, h, world, plane } = x;
    const corner = (tx: number, ty: number) => (world.inBounds(tx * 128, ty * 128) ? project(cam, world.worldToScene(tx * 128, ty * 128, plane), w, h) : null);
    const inside = (p: [number, number]) => p[0] > 0 && p[0] < w && p[1] > 0 && p[1] < h;
    const draw = (pieces: readonly Piece[], colour: Argb | null) => {
      if (colour == null || !pieces.length) return;
      c.beginPath();
      for (const [x1, y1, x2, y2] of pieces) {
        const a = corner(x1, y1);
        const b = corner(x2, y2);
        if (!a || !b || !(inside(a) || inside(b))) continue;
        c.moveTo(a[0], a[1]);
        c.lineTo(b[0], b[1]);
      }
      c.strokeStyle = css(colour);
      c.lineWidth = x.scale;
      c.stroke();
    };
    c.save();
    // The plugin's order: spear, multi, 20, 30.
    draw(paths.spear, s.spear);
    draw(paths.multi, s.multi);
    draw(paths.twenty, s.twenty);
    draw(paths.thirty, s.thirty);
    c.restore();
  },
};
