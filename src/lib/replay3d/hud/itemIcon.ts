/**
 * Inventory icons drawn from the item's own model, pixel for pixel as the client draws them (its item
 * sprite): the obj's inventory model, lit with the obj's ambient/contrast in the client's integer
 * maths, turned by xan2d/yan2d/zan2d, pushed back by zoom2d and offset by xof2d/yof2d, projected into a
 * 36x32 sprite centred at (16, 16) at the client's 512 zoom, faces bucketed by depth and painted in its
 * render-priority order by the client's own triangle filler (iconRaster), then given a 1px black
 * outline and a 0x302020 drop shadow. All in the scene's colour table at the recorded brightness.
 * Stack variants (coins piles), banknotes, bought items and bank placeholders are composed as the
 * client composes them. The stack number is not baked in: drawn per frame by the renderer (see
 * stackText).
 *
 * The sprite composition, projection, face order and lighting follow RuneLite's cache item renderer
 * (ItemSpriteFactory, Model), BSD-2-Clause, Copyright (c) 2018, Adam <Adam@sigterm.info>; licence text
 * in THIRD_PARTY_NOTICES.md. Checked against 56,840 icons dumped from the live client.
 */
import type { ReplayCache } from '../cache';
import type { ObjType } from '../rs/config/objtype/ObjType';
import { ObjStackability } from '../rs/config/objtype/ObjStackability';
import type { Model } from '../rs/model/Model';
import type { ModelData } from '../rs/model/ModelData';
import { buildPalette } from '../rs/util/ColorUtil';
import { IconRaster } from './iconRaster';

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

/** One model an item's icons draw: the obj giving the model and 2D view, and the obj giving its recolours. */
interface IconPart {
  view: ObjType;
  colours: ObjType;
}

/**
 * Every model an item's icons can draw, for any quantity: stack variants, and for banknotes, bought
 * items and bank placeholders both the template drawn and the item drawn with it (see itemSprite).
 */
function iconParts(cache: ReplayCache, id: number): IconPart[] {
  const out = new Map<string, IconPart>();
  const seen = new Set<number>();
  const visit = (objId: number, depth: number) => {
    if (depth > 3 || objId < 0 || seen.has(objId)) return;
    seen.add(objId);
    const o = cache.objTypes.load(objId);
    const add = (view: ObjType, colours: ObjType) => out.set(`${view.id}|${colours.id}`, { view, colours });
    if (o.noteTemplate >= 0 && o.note >= 0) {
      const t = cache.objTypes.load(o.noteTemplate);
      add(t, t);
      visit(o.note, depth + 1);
    } else if (o.notedId >= 0 && o.unnotedId >= 0) {
      add(cache.objTypes.load(o.notedId), o);
      visit(o.unnotedId, depth + 1);
    } else if (o.placeholderTemplate >= 0 && o.placeholder >= 0) {
      const t = cache.objTypes.load(o.placeholderTemplate);
      add(t, t);
      visit(o.placeholder, depth + 1);
    } else add(o, o);
    if (o.countObj) for (const c of o.countObj) if (c > 0) visit(c, depth + 1);
  };
  visit(id, 0);
  return [...out.values()];
}

/** Every model an obj's icons can use, for any quantity (for the planner). */
export function iconModelIds(cache: ReplayCache, id: number): number[] {
  const out = new Set<number>();
  for (const { view } of iconParts(cache, id)) if (view.model !== undefined && view.model >= 0) out.add(view.model);
  return [...out];
}

/**
 * Every texture an obj's icons can paint (their models' faces and the objs' retextures), for the
 * planner to fetch the textures' sprites. Needs the models held (iconModelIds first).
 */
export function iconTextureIds(cache: ReplayCache, id: number): number[] {
  const out = new Set<number>();
  for (const { view, colours } of iconParts(cache, id)) {
    if (colours.retextureTo) for (const t of colours.retextureTo) out.add(t);
    const md = view.model !== undefined && view.model >= 0 ? cache.models.getModel(view.model) : undefined;
    if (md?.faceTextures) for (const t of md.faceTextures) if (t >= 0) out.add(t);
  }
  return [...out];
}

/**
 * The lit inventory model of a spec (the obj's recolours, retextures and resize; ambient+64, contrast+768).
 * `exact` lights it with the client's integer maths (for drawing with rasterModel); the scene's ground
 * items keep the scene's lighting.
 */
export function iconModel(cache: ReplayCache, spec: IconSpec, exact = false): Model | undefined {
  const v = spec.view;
  if (v.model === undefined || v.model < 0) return undefined;
  const md: ModelData | undefined = cache.models.getModel(v.model);
  if (!md) return undefined;
  const o = spec.obj;
  // Banknotes take the template's recolours (genCert); everything else its own.
  const src = spec.noteOf !== undefined ? v : o;
  const height = exact ? resizeForIcon(md, o) : undefined;
  if (!exact && (o.resizeX !== 128 || o.resizeY !== 128 || o.resizeZ !== 128)) md.resize(o.resizeX, o.resizeY, o.resizeZ);
  if (src.recolorFrom) for (let i = 0; i < src.recolorFrom.length; i++) md.recolor(src.recolorFrom[i], src.recolorTo[i]);
  if (src.retextureFrom) for (let i = 0; i < src.retextureFrom.length; i++) md.retexture(src.retextureFrom[i], src.retextureTo[i]);
  const model = md.light(cache.textures, o.ambient + 64, o.contrast + 768, -50, -10, -50);
  if (exact) {
    relightExact(md, model, o.ambient + 64, o.contrast + 768);
    keepIconHeight(model, height);
  }
  return model;
}

/** The client's sine/cosine tables (its own angle step, 0.0030679615, not quite pi/1024). */
const ISIN = new Int32Array(2048);
const ICOS = new Int32Array(2048);
for (let i = 0; i < 2048; i++) {
  ISIN[i] = Math.trunc(65536 * Math.sin(i * 0.0030679615));
  ICOS[i] = Math.trunc(65536 * Math.cos(i * 0.0030679615));
}

/** The client's palette for its rasteriser: black is stored as 1 (0 means "nothing drawn" in a sprite). */
const rasterPalettes = new Map<number, Int32Array>();
function rasterPalette(b: number): Int32Array {
  const k = snapBrightness(b);
  let p = rasterPalettes.get(k);
  if (!p) {
    p = new Int32Array(65536);
    p.set(paletteAt(k));
    for (let i = 0; i < p.length; i++) if (p[i] === 0) p[i] = 1;
    rasterPalettes.set(k, p);
  }
  return p;
}

/**
 * Re-lights a model's face colours the way the client does (integer maths: the light dot product is
 * divided and truncated before the ambient is added). `md` is the data the model was lit from.
 */
export function relightExact(md: ModelData, model: Model, ambient: number, contrast: number): void {
  const lx = -50;
  const ly = -10;
  const lz = -50;
  md.calculateVertexNormals();
  const normals = md.normals!;
  const merged = md.mergedNormals;
  const nrm = (v: number) => merged?.[v] ?? normals[v];
  const mag = Math.trunc(Math.sqrt(lz * lz + lx * lx + ly * ly));
  const intensity = (mag * contrast) >> 8;
  const flatDiv = (intensity >> 1) + intensity;
  const lit = (n: { x: number; y: number; z: number }, div: number) => Math.trunc((ly * n.y + lz * n.z + lx * n.x) / div) + ambient;
  const clamp = (l: number) => (l < 2 ? 2 : l > 126 ? 126 : l);
  const shade = (hsl: number, l: number) => (hsl & 0xff80) + clamp(((hsl & 127) * l) >> 7);
  for (let i = 0; i < md.faceCount; i++) {
    let type = md.faceRenderTypes ? md.faceRenderTypes[i] : 0;
    const alpha = md.faceAlphas ? md.faceAlphas[i] : 0;
    const tex = model.faceTextures ? model.faceTextures[i] : -1;
    if (alpha === -2) type = 3;
    if (alpha === -1) type = 2;
    const a = md.indices1[i];
    const b = md.indices2[i];
    const c = md.indices3[i];
    if (tex === -1) {
      const hsl = md.faceColors[i] & 0xffff;
      if (type === 0) {
        model.faceColors1[i] = shade(hsl, lit(nrm(a), intensity * nrm(a).magnitude));
        model.faceColors2[i] = shade(hsl, lit(nrm(b), intensity * nrm(b).magnitude));
        model.faceColors3[i] = shade(hsl, lit(nrm(c), intensity * nrm(c).magnitude));
      } else if (type === 1 && md.faceNormals) {
        model.faceColors1[i] = shade(hsl, lit(md.faceNormals[i], flatDiv));
      }
    } else if (type === 0) {
      model.faceColors1[i] = clamp(lit(nrm(a), intensity * nrm(a).magnitude));
      model.faceColors2[i] = clamp(lit(nrm(b), intensity * nrm(b).magnitude));
      model.faceColors3[i] = clamp(lit(nrm(c), intensity * nrm(c).magnitude));
    } else if (type === 1 && md.faceNormals) {
      model.faceColors1[i] = clamp(lit(md.faceNormals[i], flatDiv));
    }
  }
}

/**
 * Draws a lit model into `dst` the way the client's 2D item view does: its integer projection about
 * (centerX, centerY) at zoom 512, faces bucketed by depth and painted far to near in the client's
 * render-priority order, filled by the client's own rasteriser (see iconRaster). `zoom` is zoom2d
 * after any scaling.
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
  const pal = rasterPalette(brightness);
  const textures = cache.textures;
  const raster = new IconRaster(dst.pixels, dst.width, dst.height, pal, {
    load: (id) => texturePixels(cache, id, brightness) ?? null,
    getAverageTextureRGB: (id) => textures.getAverageHsl(id),
    vmethod3066: () => false,
    vmethod3057: (id) => !textures.isTransparent(id),
  }, centerX, centerY);

  model.calculateBoundsCylinder();
  const xan = view.xan2d & 2047;
  const sinX = (zoom * ISIN[xan]) >> 16;
  const cosX = (zoom * ICOS[xan]) >> 16;
  const xOff = view.offsetX2d;
  const yOff = Math.trunc(model.height / 2) + sinX + view.offsetY2d;
  const zOff = cosX + view.offsetY2d;

  const n = model.verticesCount;
  const sx = new Int32Array(n);
  const sy = new Int32Array(n);
  const vz = new Int32Array(n);
  const lx = new Int32Array(n);
  const ly = new Int32Array(n);
  const lz = new Int32Array(n);
  const sinP = ISIN[xan];
  const cosP = ICOS[xan];
  const zRel = (sinP * yOff + cosP * zOff) >> 16;
  const yan = view.yan2d & 2047;
  const zan = view.zan2d & 2047;
  const sinY = ISIN[yan];
  const cosY = ICOS[yan];
  const sinZ = ISIN[zan];
  const cosZ = ICOS[zan];
  for (let i = 0; i < n; i++) {
    let x = model.verticesX[i];
    let y = model.verticesY[i];
    let z = model.verticesZ[i];
    if (zan !== 0) {
      const t = (y * sinZ + x * cosZ) >> 16;
      y = (y * cosZ - x * sinZ) >> 16;
      x = t;
    }
    if (yan !== 0) {
      const t = (z * sinY + x * cosY) >> 16;
      z = (z * cosY - x * sinY) >> 16;
      x = t;
    }
    x += xOff;
    y += yOff;
    z += zOff;
    const t = (y * cosP - z * sinP) >> 16;
    z = (y * sinP + z * cosP) >> 16;
    vz[i] = z - zRel;
    const d = z === 0 ? 1 : z;
    sx[i] = ((x * 512) / d) | 0;
    sx[i] += centerX;
    sy[i] = ((t * 512) / d) | 0;
    sy[i] += centerY;
    lx[i] = x;
    ly[i] = t;
    lz[i] = z;
  }

  // Faces bucketed by depth (front-facing only), then painted far to near, in priority order.
  // Depth is the face's mean depth from the model's origin plus its radius; a model whose top reaches
  // towards the eye can go past the diameter, and the client still draws those faces, nearest last.
  const faceDepth = new Int32Array(model.faceCount);
  const shown: number[] = [];
  let lo = Infinity;
  let hi = -Infinity;
  const clipped = new Uint8Array(model.faceCount);
  const clipX = dst.width;
  for (let f = 0; f < model.faceCount; f++) {
    if (model.faceColors3[f] === -2) continue;
    const a = model.indices1[f];
    const b = model.indices2[f];
    const c = model.indices3[f];
    const xa = sx[a];
    const xb = sx[b];
    const xc = sx[c];
    if ((xa - xb) * (sy[c] - sy[b]) - (xc - xb) * (sy[a] - sy[b]) <= 0) continue;
    clipped[f] = xa >= 0 && xb >= 0 && xc >= 0 && xa <= clipX && xb <= clipX && xc <= clipX ? 0 : 1;
    const depth = (((vz[a] + vz[b] + vz[c]) / 3) | 0) + model.radius;
    faceDepth[f] = depth;
    shown.push(f);
    if (depth < lo) lo = depth;
    if (depth > hi) hi = depth;
  }
  if (!shown.length) return;
  const buckets: number[][] = Array.from({ length: hi - lo + 1 }, () => []);
  for (const f of shown) buckets[faceDepth[f] - lo].push(f);

  const alphas = model.faceAlphas;
  const texIds = model.faceTextures;
  const texCoords = model.textureCoords;
  const fc1 = model.faceColors1;
  const fc2 = model.faceColors2;
  const fc3 = model.faceColors3;
  const face = (f: number) => {
    const a = model.indices1[f];
    const b = model.indices2[f];
    const c = model.indices3[f];
    raster.rasterClipEnable = clipped[f] === 1;
    raster.rasterAlpha = alphas ? alphas[f] & 255 : 0;
    const tex = texIds ? texIds[f] : -1;
    if (tex !== -1) {
      let p = a;
      let m = b;
      let q = c;
      if (texCoords && texCoords[f] !== -1) {
        const k = texCoords[f] & 255;
        p = model.textureMappingP[k];
        m = model.textureMappingM[k];
        q = model.textureMappingN[k];
      }
      const c1 = fc1[f] & 0xffff;
      const c2 = fc3[f] === -1 ? c1 : fc2[f] & 0xffff;
      const c3 = fc3[f] === -1 ? c1 : fc3[f] & 0xffff;
      raster.rasterTextureAffine(sy[a], sy[b], sy[c], sx[a], sx[b], sx[c], c1, c2, c3, lx[p], lx[m], lx[q], ly[p], ly[m], ly[q], lz[p], lz[m], lz[q], tex);
    } else if (fc3[f] === -1) {
      raster.rasterFlat(sy[a], sy[b], sy[c], sx[a], sx[b], sx[c], pal[fc1[f] & 0xffff]);
    } else {
      raster.rasterGouraud(sy[a], sy[b], sy[c], sx[a], sx[b], sx[c], fc1[f] & 0xffff, fc2[f] & 0xffff, fc3[f] & 0xffff);
    }
  };

  const pri = model.faceRenderPriorities;
  if (!pri) {
    for (let d = hi; d >= lo; d--) for (const f of buckets[d - lo]) face(f);
    return;
  }
  // The client's priority interleave: faces of priority 10 and 11 are slotted in between the others by
  // their depth against the mean depths of priorities 1-2, 3-4 and 6/8.
  const ordered: number[][] = Array.from({ length: 12 }, () => []);
  const depthOf: number[][] = Array.from({ length: 12 }, () => []);
  const sumDepth = new Array(12).fill(0);
  for (let d = hi; d >= lo; d--)
    for (const f of buckets[d - lo]) {
      const p = pri[f];
      ordered[p].push(f);
      depthOf[p].push(d);
      if (p < 10) sumDepth[p] += d;
    }
  const cnt = (p: number) => ordered[p].length;
  const mean12 = cnt(1) > 0 || cnt(2) > 0 ? ((sumDepth[1] + sumDepth[2]) / (cnt(1) + cnt(2))) | 0 : 0;
  const mean34 = cnt(3) > 0 || cnt(4) > 0 ? ((sumDepth[3] + sumDepth[4]) / (cnt(3) + cnt(4))) | 0 : 0;
  const mean68 = cnt(6) > 0 || cnt(8) > 0 ? ((sumDepth[8] + sumDepth[6]) / (cnt(8) + cnt(6))) | 0 : 0;
  let list = 10;
  let idx = 0;
  if (cnt(10) === 0) list = 11;
  let next = idx < cnt(list) ? depthOf[list][idx] : -1000;
  const step = () => {
    face(ordered[list][idx++]);
    if (idx === cnt(list) && list !== 11) {
      list = 11;
      idx = 0;
    }
    next = idx < cnt(list) ? depthOf[list][idx] : -1000;
  };
  for (let p = 0; p < 10; p++) {
    while (p === 0 && next > mean12) step();
    while (p === 3 && next > mean34) step();
    while (p === 5 && next > mean68) step();
    for (const f of ordered[p]) face(f);
  }
  while (next !== -1000) step();
}

const TEX_SIZE = 128;
const texelCache = new WeakMap<ReplayCache, Map<string, Int32Array | null>>();

/** A texture's 128x128 texels (0 where see-through), in the HSL table's brightness; undefined when its sprite wasn't fetched. */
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
      for (let i = 0; i < argb.length; i++) px[i] = argb[i] >>> 24 ? argb[i] & 0xffffff : 0;
    } catch {
      px = null;
    }
    m.set(key, px);
  }
  return m.get(key) ?? undefined;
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

/** Copies a sprite's drawn pixels over another (same size). */
function blit(src: PixelSprite, dst: PixelSprite): void {
  for (let i = 0; i < src.pixels.length; i++) if (src.pixels[i]) dst.pixels[i] = src.pixels[i];
}

/**
 * The client's item sprite: `border` 0 none, 1 the black outline, 2 also the white selection outline
 * (and zoomed in 4%); `shadowColor` 0 for none; `noted` draws it as the small item on a banknote
 * (zoomed out x1.5). Placeholders, banknotes and bought items are composed from their templates the
 * way the client composes them.
 */
function itemSprite(cache: ReplayCache, id: number, qty: number, border: number, shadowColor: number, noted: boolean, brightness: number, depth = 0): PixelSprite | undefined {
  if (depth > 3) return undefined;
  const obj = countVariant(cache, cache.objTypes.load(id), qty);
  let view = obj;
  let colours = obj;
  let aux: PixelSprite | undefined;
  const bought = obj.notedId >= 0 && obj.unnotedId >= 0;
  if (obj.noteTemplate >= 0 && obj.note >= 0) {
    view = colours = cache.objTypes.load(obj.noteTemplate);
  } else if (bought) {
    view = cache.objTypes.load(obj.notedId);
  } else if (obj.placeholderTemplate >= 0 && obj.placeholder >= 0) {
    view = colours = cache.objTypes.load(obj.placeholderTemplate);
  }
  const model = litIconModel(cache, view, obj, colours);
  if (!model) return undefined;
  if (obj.noteTemplate >= 0 && obj.note >= 0) {
    aux = itemSprite(cache, obj.note, 10, 1, 0, true, brightness, depth + 1);
    if (!aux) return undefined;
  } else if (bought) {
    aux = itemSprite(cache, obj.unnotedId, qty, border, shadowColor, false, brightness, depth + 1);
    if (!aux) return undefined;
  } else if (obj.placeholderTemplate >= 0 && obj.placeholder >= 0) {
    aux = itemSprite(cache, obj.placeholder, qty, 0, 0, false, brightness, depth + 1);
    if (!aux) return undefined;
  }
  const dst: PixelSprite = { width: ICON_W, height: ICON_H, pixels: new Int32Array(ICON_W * ICON_H) };
  if (aux && obj.placeholderTemplate >= 0 && !(obj.noteTemplate >= 0) && !bought) blit(aux, dst);
  let zoom = view.zoom2d;
  if (noted) zoom = Math.trunc(zoom * 1.5);
  else if (border === 2) zoom = Math.trunc(zoom * 1.04);
  rasterModel(cache, model, view, zoom, dst, 16, 16, brightness);
  if (aux && bought) blit(aux, dst);
  if (border >= 1) outline(dst, OUTLINE);
  if (border >= 2) outline(dst, 0xffffff);
  if (shadowColor !== 0) shadow(dst, shadowColor);
  if (aux && obj.noteTemplate >= 0 && obj.note >= 0) blit(aux, dst);
  return dst;
}

/**
 * Resizes an obj's model as the client does, and returns the height its sprite is placed by when it was
 * resized: the client's is the unresized model's height scaled and rounded up (where the resized
 * vertices round towards zero), which puts a resized model up to a pixel lower than its own top.
 */
function resizeForIcon(md: ModelData, o: Pick<ObjType, 'resizeX' | 'resizeY' | 'resizeZ'>): number | undefined {
  if (o.resizeX === 128 && o.resizeY === 128 && o.resizeZ === 128) return undefined;
  let top = 0;
  for (let i = 0; i < md.verticesCount; i++) if (-md.verticesY[i] > top) top = -md.verticesY[i];
  md.resize(o.resizeX, o.resizeY, o.resizeZ);
  return Math.ceil((top * o.resizeY) / 128);
}

/** Bounds a lit model, then gives it the sprite height resizeForIcon worked out (if any). */
function keepIconHeight(model: Model, height: number | undefined): void {
  if (height === undefined) return;
  model.calculateBoundsCylinder();
  model.height = height;
}

/** An obj's inventory model lit and coloured exactly as the client's item sprite has it. */
function litIconModel(cache: ReplayCache, view: ObjType, obj: ObjType, colours: ObjType): Model | undefined {
  if (view.model === undefined || view.model < 0) return undefined;
  const md: ModelData | undefined = cache.models.getModel(view.model);
  if (!md) return undefined;
  const height = resizeForIcon(md, obj);
  if (colours.recolorFrom) for (let i = 0; i < colours.recolorFrom.length; i++) md.recolor(colours.recolorFrom[i], colours.recolorTo[i]);
  if (colours.retextureFrom) for (let i = 0; i < colours.retextureFrom.length; i++) md.retexture(colours.retextureFrom[i], colours.retextureTo[i]);
  const model = md.light(cache.textures, obj.ambient + 64, obj.contrast + 768, -50, -10, -50);
  relightExact(md, model, obj.ambient + 64, obj.contrast + 768);
  keepIconHeight(model, height);
  return model;
}

/**
 * One 36x32 inventory icon (no stack number): the client's item sprite with its black outline and
 * 0x302020 drop shadow. Undefined when the item has no model. `qty` picks the stack variant. Throws
 * MissingGroupError when its configs or models weren't prefetched.
 */
export function renderItemIcon(cache: ReplayCache, id: number, qty = 1, opts: { noShadow?: boolean; brightness?: number; selected?: boolean } = {}): PixelSprite | undefined {
  // The one selected to use: the client's outline 2 (white round the black), no shadow.
  if (opts.selected) return itemSprite(cache, id, qty, 2, 0, false, snapBrightness(opts.brightness ?? PALETTE_BRIGHTNESS));
  return itemSprite(cache, id, qty, 1, opts.noShadow ? 0 : SHADOW, false, snapBrightness(opts.brightness ?? PALETTE_BRIGHTNESS));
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
