/**
 * ToB Utilities (NCG-RS): "Hide floor" at Bloat. When the map loads, the plugin paints every tile of
 * Bloat's room (template 3288-3303, 4440-4455, plane 0, less the 6x6 under the central chamber) one
 * flat colour, lavender (178, 150, 203) by default, and takes away the floor's grates (ground objects
 * 32941-32948). Off by default.
 *
 * That changes the scene's own tiles, which the overlay layer can't do (it draws over the players):
 * this module gives the settings and the tiles and colour for the scene builder to use. Nothing of
 * the plugin's is drawn as an overlay yet (its metronome, Dawnbringer and Lightbearer panels need
 * plugin-held state; see the report).
 */
import { rotateTile, type InstanceTemplate } from '../../instance';
import type { Argb } from '../parse';
import type { HubxPlugin } from './types';
import { bool, colourOr, reader, rgba } from './util';

const GROUP = 'tobutilities';

export interface TobUtilitiesSettings {
  hideBloatFloor: boolean;
  bloatFloorColour: Argb;
}

export function tobUtilitiesSettings(m: ReadonlyMap<string, string>): TobUtilitiesSettings {
  const g = reader(m, GROUP);
  return {
    hideBloatFloor: bool(g('hideBloatFloor'), false),
    bloatFloorColour: colourOr(g('bloatFloorColor'), rgba(178, 150, 203)),
  };
}

/** The floor's grates the plugin takes away. */
export const BLOAT_FLOOR_OBJECTS: ReadonlySet<number> = new Set([32941, 32942, 32943, 32944, 32945, 32946, 32947, 32948]);

/** Whether a template tile (WorldPoint.fromLocalInstance) is Bloat's floor as the plugin paints it. */
export function isBloatFloor(x: number, y: number, plane: number): boolean {
  if (plane !== 0) return false;
  const outer = x >= 3288 && x <= 3303 && y >= 4440 && y <= 4455;
  const inner = x >= 3293 && x <= 3298 && y >= 4445 && y <= 4450;
  return outer && !inner;
}

/**
 * The instance tile's template tile: its chunk's source, turned back by the chunk's rotation
 * (WorldPoint.fromLocalInstance); null outside the instance or in an empty chunk.
 */
export function templateTile(inst: InstanceTemplate, x: number, y: number, plane: number): [number, number, number] | null {
  const sx = x - inst.baseX;
  const sy = y - inst.baseY;
  if (sx < 0 || sy < 0 || sx >= 104 || sy >= 104 || plane < 0 || plane > 3) return null;
  const c = inst.chunks[plane]?.[(sx >> 3) * 13 + (sy >> 3)] ?? -1;
  if (c < 0) return null;
  const rot = (c >> 1) & 3;
  const cx = (c >> 14) & 0x3ff;
  const cy = (c >> 3) & 0x7ff;
  const cz = (c >> 24) & 3;
  // The tile within its chunk, turned back the rest of the way round.
  const [ix, iy] = rotateTile(sx & 7, sy & 7, (4 - rot) & 3);
  return [cx * 8 + ix, cy * 8 + iy, cz];
}

/**
 * JagexColor.rgbToHSL(rgb, 1.0) as the plugin's getSafeHsl takes it (a light of 0 raised to 1, and
 * a grey 0x707070 if it still comes out 0): the HSL the floor's four corners are painted.
 */
export function floorHsl(colour: Argb): number {
  const hsl = rgbToHsl(colour & 0xffffff);
  if (hsl > 0) return hsl;
  const safe = (((hsl >> 10) & 0x3f) << 10) | (((hsl >> 7) & 7) << 7) | Math.max(1, hsl & 0x7f);
  return safe > 0 ? safe : rgbToHsl(0x707070);
}

/** java.awt.Color.RGBtoHSB (single precision, as Java computes it). */
function rgbToHsb(r: number, g: number, b: number): [number, number, number] {
  const f = Math.fround;
  const cmax = Math.max(r, g, b);
  const cmin = Math.min(r, g, b);
  const brightness = f(cmax / 255);
  const saturation = cmax !== 0 ? f((cmax - cmin) / cmax) : 0;
  if (saturation === 0) return [0, 0, brightness];
  const rc = f((cmax - r) / (cmax - cmin));
  const gc = f((cmax - g) / (cmax - cmin));
  const bc = f((cmax - b) / (cmax - cmin));
  let hue = r === cmax ? f(bc - gc) : g === cmax ? f(2 + rc - bc) : f(4 + gc - rc);
  hue = f(hue / 6);
  if (hue < 0) hue = f(hue + 1);
  return [hue, saturation, brightness];
}

/** JagexColor.rgbToHSL(rgb, 1.0): a signed short, as the client keeps it. */
export function rgbToHsl(rgb: number): number {
  if (rgb === 1) return 0;
  const r = ((rgb >> 16) & 255) / 256;
  const g = ((rgb >> 8) & 255) / 256;
  const b = (rgb & 255) / 256;
  const [hue, sat, val] = rgbToHsb(Math.trunc(r * 256), Math.trunc(g * 256), Math.trunc(b * 256));
  const lum = val - Math.fround(Math.fround(val * sat) / 2);
  const s = (val - lum) / Math.min(lum, 1 - lum);
  const packed = ((Math.trunc(Math.ceil(hue * 64) % 63) & 63) << 10) | ((Math.trunc(Math.ceil(s * 7)) & 7) << 7) | (Math.trunc(Math.ceil(lum * 127)) & 127);
  return (packed << 16) >> 16;
}

export const tobUtilities: HubxPlugin<TobUtilitiesSettings, undefined> = {
  id: 'tobUtilities',
  label: 'ToB Utilities',
  hubName: 'tob-utilities',
  enableKey: 'tobutilitiesplugin',
  settings: tobUtilitiesSettings,
};
