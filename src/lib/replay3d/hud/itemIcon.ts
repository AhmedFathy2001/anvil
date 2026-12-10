/**
 * Inventory icons drawn from the item's own model, the way the client draws them (its
 * ItemComposition sprite): the obj's inventory model, lit with the obj's ambient/contrast, turned by
 * xan2d/yan2d/zan2d, pushed back by zoom2d and offset by xof2d/yof2d, projected into a 36x32 sprite
 * centred at (16, 16) at the client's 512 zoom, then given a 1px black outline and a 0x302020 drop
 * shadow. Faces are painted in render-priority order, textured faces with their texture (lit by the
 * face's light level), all in the same colour table as the scene (the client draws item sprites with
 * its one current palette, not a brighter one of their own).
 * Stack variants (coins piles) and banknotes are resolved as the client does. The stack number is not
 * baked in: drawn per frame by the renderer (see stackText).
 *
 * Written for this viewer against the vendored decoders; no client code is copied.
 */
import type { ReplayCache } from '../cache';
import { COSINE, SINE } from '../rs/MathConstants';
import type { ObjType } from '../rs/config/objtype/ObjType';
import { ObjStackability } from '../rs/config/objtype/ObjStackability';
import type { Model } from '../rs/model/Model';
import type { ModelData } from '../rs/model/ModelData';
import { buildPalette } from '../rs/util/ColorUtil';

export const ICON_W = 36;
export const ICON_H = 32;
const OUTLINE = 0x000001;
const SHADOW = 0x302020;
/**
 * Icons' palette brightness: the scene's (rs/util/ColorUtil builds its table at 0.8). The client has
 * one HSL table, set by the brightness option, and paints item sprites with it like everything else.
 * Checked against a real client's inventory (28 items): 0.8 matched its mean colour within ~2/255 per
 * channel; the 0.6 used before drew every icon ~22/255 too bright and washed out (pale, low contrast).
 * Texture texels use the same brightness. Newer recordings carry the player's own brightness (HudState
 * brightness: 0.6 brightest to 0.9 darkest), and their icons are drawn in it.
 */
export const PALETTE_BRIGHTNESS = 0.8;
/** How many palettes have been built (at most BRIGHTNESS_STEPS.length). */
export const paletteCount = () => palettes.size;
/** The client's brightness steps. */
export const BRIGHTNESS_STEPS = [0.6, 0.7, 0.8, 0.9] as const;
/** A recorded brightness as the client's step nearest it (0.8 when it isn't a number): recordings are untrusted, so only four palettes ever exist. */
export function snapBrightness(b: unknown): number {
  if (typeof b !== 'number' || !Number.isFinite(b)) return PALETTE_BRIGHTNESS;
  return BRIGHTNESS_STEPS.reduce((best, s) => (Math.abs(s - b) < Math.abs(best - b) ? s : best), PALETTE_BRIGHTNESS);
}
const palettes = new Map<number, Int32Array>();
/** The client's HSL table at a brightness (snapped to its steps). */
export function paletteAt(b: number): Int32Array {
  const k = snapBrightness(b);
  let p = palettes.get(k);
  if (!p) palettes.set(k, (p = buildPalette(k, 0, 512)));
  return p;
}

/** An opaque-or-empty RGB sprite: 0 is transparent, anything else a colour (the client's convention). */
export interface PixelSprite {
  width: number;
  height: number;
  pixels: Int32Array;
}

/** What draws an obj's icon, after stack variants and banknotes are resolved. */
export interface IconSpec {
  obj: ObjType;
  /** The obj whose model and 2D view are used (the note template's for banknotes). */
  view: ObjType;
  /** For banknotes: the item drawn small on the note. */
  noteOf?: number;
  stackable: boolean;
}

/** The stack variant the client shows for `qty` (coins: 1, 2, 3, 4, 5, 25, 100, 250, 1000, 10000). */
export function countVariant(cache: ReplayCache, obj: ObjType, qty: number): ObjType {
  return obj.getCountObj(cache.objTypes, qty);
}

/** A bank placeholder's item (the client draws the item it stands for, faded), else null. */
export function placeholderOf(cache: ReplayCache, id: number): number | null {
  const o = cache.objTypes.load(id);
  return o.placeholderTemplate >= 0 && o.placeholder >= 0 && o.placeholder !== id ? o.placeholder : null;
}

export function iconSpec(cache: ReplayCache, id: number, qty: number): IconSpec {
  const link = placeholderOf(cache, id);
  if (link !== null) return iconSpec(cache, link, 1);
  const base = cache.objTypes.load(id);
  const obj = countVariant(cache, base, qty);
  if (obj.noteTemplate >= 0 && obj.note >= 0) {
    return { obj, view: cache.objTypes.load(obj.noteTemplate), noteOf: obj.note, stackable: true };
  }
  return { obj, view: obj, stackable: obj.stackability === ObjStackability.ALWAYS };
}

/** Every obj an item's icons can draw from, for any quantity: stack variants, and note templates with what they note. */
function iconObjs(cache: ReplayCache, id: number): ObjType[] {
  const out = new Map<number, ObjType>();
  const visit = (objId: number, depth: number) => {
    if (depth > 2 || objId < 0 || out.has(objId)) return;
    const o = cache.objTypes.load(objId);
    // A placeholder draws the item it stands for.
    if (o.placeholderTemplate >= 0 && o.placeholder >= 0 && o.placeholder !== objId) return visit(o.placeholder, depth + 1);
    out.set(objId, o);
    if (o.noteTemplate >= 0 && o.note >= 0) {
      const t = cache.objTypes.load(o.noteTemplate);
      out.set(t.id, t);
      visit(o.note, depth + 1);
    }
    if (o.countObj) for (const c of o.countObj) if (c > 0) visit(c, depth + 1);
  };
  visit(id, 0);
  return [...out.values()];
}

/** Every model an obj's icons can use, for any quantity (for the planner). */
export function iconModelIds(cache: ReplayCache, id: number): number[] {
  const out = new Set<number>();
  for (const o of iconObjs(cache, id)) if (!(o.noteTemplate >= 0 && o.note >= 0) && o.model !== undefined && o.model >= 0) out.add(o.model);
  return [...out];
}

/**
 * Every texture an obj's icons can paint (their models' faces and the objs' retextures), for the
 * planner to fetch the textures' sprites. Needs the models held (iconModelIds first).
 */
export function iconTextureIds(cache: ReplayCache, id: number): number[] {
  const out = new Set<number>();
  for (const o of iconObjs(cache, id)) {
    if (o.retextureTo) for (const t of o.retextureTo) out.add(t);
    if (o.noteTemplate >= 0 && o.note >= 0) continue;
    const md = o.model !== undefined && o.model >= 0 ? cache.models.getModel(o.model) : undefined;
    if (md?.faceTextures) for (const t of md.faceTextures) if (t >= 0) out.add(t);
  }
  return [...out];
}

/** The lit inventory model of a spec (the obj's recolours, retextures and resize; ambient+64, contrast+768). */
export function iconModel(cache: ReplayCache, spec: IconSpec): Model | undefined {
  const v = spec.view;
  if (v.model === undefined || v.model < 0) return undefined;
  const md: ModelData | undefined = cache.models.getModel(v.model);
  if (!md) return undefined;
  const o = spec.obj;
  // Banknotes take the template's recolours (genCert); everything else its own.
  const src = spec.noteOf !== undefined ? v : o;
  if (o.resizeX !== 128 || o.resizeY !== 128 || o.resizeZ !== 128) md.resize(o.resizeX, o.resizeY, o.resizeZ);
  if (src.recolorFrom) for (let i = 0; i < src.recolorFrom.length; i++) md.recolor(src.recolorFrom[i], src.recolorTo[i]);
  if (src.retextureFrom) for (let i = 0; i < src.retextureFrom.length; i++) md.retexture(src.retextureFrom[i], src.retextureTo[i]);
  return md.light(cache.textures, o.ambient + 64, o.contrast + 768, -50, -10, -50);
}

/**
 * Draws a lit model into `dst` the way the client's 2D item view does (painter's order, Gouraud
 * lightness, see-through faces blended). `zoom` is zoom2d after any scaling.
 */
export function rasterModel(
  cache: ReplayCache,
  model: Model,
  view: Pick<ObjType, 'xan2d' | 'yan2d' | 'zan2d' | 'offsetX2d' | 'offsetY2d'>,
  zoom: number,
  dst: PixelSprite,
  centerX = 16,
  centerY = 16,
  brightness = PALETTE_BRIGHTNESS,
): void {
  brightness = snapBrightness(brightness);
  const pal = paletteAt(brightness);
  model.calculateBoundsCylinder();
  const sinX = (SINE[view.xan2d & 2047] * zoom) >> 16;
  const cosX = (COSINE[view.xan2d & 2047] * zoom) >> 16;
  const offX = view.offsetX2d;
  const offY = model.height / 2 + sinX + view.offsetY2d;
  const offZ = cosX + view.offsetY2d;
  const n = model.verticesCount;
  const sx = new Float64Array(n);
  const sy = new Float64Array(n);
  const sz = new Float64Array(n);
  const sinY = SINE[view.yan2d & 2047];
  const cosY = COSINE[view.yan2d & 2047];
  const sinZ = SINE[view.zan2d & 2047];
  const cosZ = COSINE[view.zan2d & 2047];
  const sinP = SINE[view.xan2d & 2047];
  const cosP = COSINE[view.xan2d & 2047];
  for (let i = 0; i < n; i++) {
    let x = model.verticesX[i];
    let y = model.verticesY[i];
    let z = model.verticesZ[i];
    if (view.zan2d !== 0) {
      const t = (y * sinZ + x * cosZ) >> 16;
      y = (y * cosZ - x * sinZ) >> 16;
      x = t;
    }
    if (view.yan2d !== 0) {
      const t = (z * sinY + x * cosY) >> 16;
      z = (z * cosY - x * sinY) >> 16;
      x = t;
    }
    x += offX;
    y += offY;
    z += offZ;
    const t = (y * cosP - z * sinP) >> 16;
    z = (y * sinP + z * cosP) >> 16;
    y = t;
    sz[i] = z;
    if (z < 50) z = 50;
    sx[i] = centerX + (x * 512) / z;
    sy[i] = centerY + (y * 512) / z;
  }

  // Painter's order.
  const faces: number[] = [];
  const depth = new Float64Array(model.faceCount);
  for (let f = 0; f < model.faceCount; f++) {
    if (model.faceColors3[f] === -2) continue;
    const a = model.indices1[f];
    const b = model.indices2[f];
    const c = model.indices3[f];
    // Back faces: the client culls by winding in screen space.
    const cross = (sx[b] - sx[a]) * (sy[c] - sy[a]) - (sy[b] - sy[a]) * (sx[c] - sx[a]);
    if (cross >= 0) continue;
    depth[f] = sz[a] + sz[b] + sz[c];
    faces.push(f);
  }
  // Faces with a render priority are painted in priority order (a decal's higher priority puts it over
  // the face it sits on, however their depths compare), far to near within one priority.
  const pri = model.faceRenderPriorities;
  faces.sort((p, q) => (pri ? pri[p] - pri[q] : 0) || depth[q] - depth[p]);

  const textures = cache.textures;
  const uvs = model.uvs;
  for (const f of faces) {
    const ca = model.faceColors1[f];
    let cb = model.faceColors2[f];
    let cc = model.faceColors3[f];
    if (cc === -1) cb = cc = ca;
    const alpha = model.faceAlphas ? 255 - (model.faceAlphas[f] & 0xff) : 255;
    if (alpha <= 0) continue;
    const a = model.indices1[f];
    const b = model.indices2[f];
    const c = model.indices3[f];
    const tex = model.faceTextures?.[f] ?? -1;
    let shade: Shade;
    // Textured faces carry only a light level (2..126); the texture gives the colour, scaled by light / 128
    // as a plain colour's lightness is. Without its sprite, the texture's average colour stands in.
    const texels = tex !== -1 && uvs ? texturePixels(cache, tex, brightness) : undefined;
    if (texels) {
      const t = f * 6;
      shade = { kind: 'tex', texels, u: [uvs![t], uvs![t + 2], uvs![t + 4]], v: [uvs![t + 1], uvs![t + 3], uvs![t + 5]], z: [sz[a], sz[b], sz[c]] };
    } else {
      const hue = tex !== -1 ? textures.getAverageHsl(tex) & 0xff80 : ca & 0xff80;
      shade = { kind: 'hsl', hue };
    }
    fillTriangle(dst, sx[a], sy[a], ca & 0x7f, sx[b], sy[b], cb & 0x7f, sx[c], sy[c], cc & 0x7f, shade, alpha, pal);
  }
}

type Shade =
  | { kind: 'hsl'; hue: number }
  | { kind: 'tex'; texels: Int32Array; u: number[]; v: number[]; z: number[] };

const TEX_SIZE = 128;
const texelCache = new WeakMap<ReplayCache, Map<string, Int32Array | null>>();

/** A texture's 128x128 texels (0 where see-through), in the HSL table's brightness; null when its sprite wasn't fetched. */
function texturePixels(cache: ReplayCache, id: number, b = PALETTE_BRIGHTNESS): Int32Array | undefined {
  const brightness = snapBrightness(b);
  let m = texelCache.get(cache);
  if (!m) texelCache.set(cache, (m = new Map()));
  const key = `${id}|${brightness}`;
  if (!m.has(key)) {
    let px: Int32Array | null = null;
    try {
      const argb = cache.textures.getPixelsRgb(id, TEX_SIZE, false, brightness);
      px = new Int32Array(argb.length);
      for (let i = 0; i < argb.length; i++) px[i] = argb[i] >>> 24 ? argb[i] & 0xffffff || 1 : 0;
    } catch {
      px = null;
    }
    m.set(key, px);
  }
  return m.get(key) ?? undefined;
}

/**
 * A Gouraud triangle in lightness (hue/saturation fixed per face), or a perspective-correct textured
 * one lit by the same lightness, sampled at pixel centres.
 */
function fillTriangle(
  dst: PixelSprite,
  x0: number,
  y0: number,
  l0: number,
  x1: number,
  y1: number,
  l1: number,
  x2: number,
  y2: number,
  l2: number,
  shade: Shade,
  alpha: number,
  pal: Int32Array = paletteAt(PALETTE_BRIGHTNESS),
): void {
  const minX = Math.max(0, Math.floor(Math.min(x0, x1, x2)));
  const maxX = Math.min(dst.width - 1, Math.ceil(Math.max(x0, x1, x2)));
  const minY = Math.max(0, Math.floor(Math.min(y0, y1, y2)));
  const maxY = Math.min(dst.height - 1, Math.ceil(Math.max(y0, y1, y2)));
  if (minX > maxX || minY > maxY) return;
  const area = (x1 - x0) * (y2 - y0) - (y1 - y0) * (x2 - x0);
  if (area === 0) return;
  const px = dst.pixels;
  for (let y = minY; y <= maxY; y++) {
    const cy = y;
    for (let x = minX; x <= maxX; x++) {
      const cx = x;
      const w0 = ((x1 - cx) * (y2 - cy) - (y1 - cy) * (x2 - cx)) / area;
      const w1 = ((x2 - cx) * (y0 - cy) - (y2 - cy) * (x0 - cx)) / area;
      const w2 = 1 - w0 - w1;
      if (w0 < -1e-9 || w1 < -1e-9 || w2 < -1e-9) continue;
      const l = Math.max(0, Math.min(127, Math.round(w0 * l0 + w1 * l1 + w2 * l2)));
      let rgb: number;
      if (shade.kind === 'tex') {
        // Perspective-correct: interpolate u/z, v/z and 1/z.
        const iz0 = 1 / shade.z[0];
        const iz1 = 1 / shade.z[1];
        const iz2 = 1 / shade.z[2];
        const iz = w0 * iz0 + w1 * iz1 + w2 * iz2;
        const u = (w0 * shade.u[0] * iz0 + w1 * shade.u[1] * iz1 + w2 * shade.u[2] * iz2) / iz;
        const v = (w0 * shade.v[0] * iz0 + w1 * shade.v[1] * iz1 + w2 * shade.v[2] * iz2) / iz;
        const tu = Math.floor(u * TEX_SIZE) & (TEX_SIZE - 1);
        const tv = Math.floor(v * TEX_SIZE) & (TEX_SIZE - 1);
        const t = shade.texels[tv * TEX_SIZE + tu];
        if (t === 0) continue;
        const r = Math.min(255, (((t >> 16) & 0xff) * l) >> 7);
        const g = Math.min(255, (((t >> 8) & 0xff) * l) >> 7);
        const bl = Math.min(255, ((t & 0xff) * l) >> 7);
        rgb = (r << 16) | (g << 8) | bl || 1;
      } else rgb = pal[shade.hue | l] || 1;
      if (alpha < 255) {
        // Over what's drawn, or over the icon's black (0) background where nothing is: the client blends
        // with the buffer either way, so glass over nothing comes out dark, not in its full colour.
        const under = px[y * dst.width + x];
        const k = alpha / 255;
        const r = ((rgb >> 16) & 0xff) * k + ((under >> 16) & 0xff) * (1 - k);
        const g = ((rgb >> 8) & 0xff) * k + ((under >> 8) & 0xff) * (1 - k);
        const bl = (rgb & 0xff) * k + (under & 0xff) * (1 - k);
        rgb = ((r << 16) | (g << 8) | bl) || 1;
      }
      px[y * dst.width + x] = rgb;
    }
  }
}

/** The client's outline: every empty pixel touching a drawn one (4-neighbourhood) takes `color`. */
export function outline(s: PixelSprite, color = OUTLINE): void {
  const { width: w, height: h, pixels: p } = s;
  const src = p.slice();
  for (let y = 0; y < h; y++)
    for (let x = 0; x < w; x++) {
      const i = y * w + x;
      if (src[i] !== 0) continue;
      if ((x > 0 && src[i - 1]) || (x < w - 1 && src[i + 1]) || (y > 0 && src[i - w]) || (y < h - 1 && src[i + w])) p[i] = color;
    }
}

/** The client's drop shadow: an empty pixel whose up-left neighbour is drawn takes `color`. */
export function shadow(s: PixelSprite, color = SHADOW): void {
  const { width: w, height: h, pixels: p } = s;
  for (let y = h - 1; y > 0; y--)
    for (let x = w - 1; x > 0; x--) {
      const i = y * w + x;
      if (p[i] === 0 && p[i - w - 1] !== 0) p[i] = color;
    }
}

/**
 * One 36x32 inventory icon (no stack number). Undefined when the item has no model. `qty` picks the
 * stack variant. Throws MissingGroupError when its configs or models weren't prefetched.
 */
export function renderItemIcon(cache: ReplayCache, id: number, qty = 1, opts: { inner?: boolean; noShadow?: boolean; brightness?: number } = {}): PixelSprite | undefined {
  const spec = iconSpec(cache, id, qty);
  const model = iconModel(cache, spec);
  if (!model) return undefined;
  const dst: PixelSprite = { width: ICON_W, height: ICON_H, pixels: new Int32Array(ICON_W * ICON_H) };
  // Banknotes: the paper first, then the item over it, smaller (zoom x1.5, no outline).
  const zoom = opts.inner ? Math.trunc(spec.view.zoom2d * 1.5) : Math.trunc(spec.view.zoom2d * 1.04);
  rasterModel(cache, model, spec.view, zoom, dst, 16, 16, opts.brightness);
  if (!opts.inner) {
    outline(dst);
    if (!opts.noShadow) shadow(dst);
  }
  if (spec.noteOf !== undefined && !opts.inner) {
    const inner = renderItemIcon(cache, spec.noteOf, 10, { inner: true, brightness: opts.brightness });
    if (inner) for (let i = 0; i < inner.pixels.length; i++) if (inner.pixels[i]) dst.pixels[i] = inner.pixels[i];
  }
  return dst;
}

/** Whether the client prints a stack number on this item's slot. */
export function showsStack(cache: ReplayCache, id: number, qty: number): boolean {
  return iconSpec(cache, id, qty).stackable || qty > 1;
}

/** The client's stack number: below 100,000 as is (yellow), then thousands "K" (white), then millions "M" (green). */
export function stackText(qty: number): { text: string; color: number } {
  if (qty < 100_000) return { text: String(qty), color: 0xffff00 };
  if (qty < 10_000_000) return { text: `${Math.floor(qty / 1000)}K`, color: 0xffffff };
  return { text: `${Math.floor(qty / 1_000_000)}M`, color: 0x00ff80 };
}
