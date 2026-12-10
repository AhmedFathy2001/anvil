// Run: npx tsx --test tests/replay3d-item-icons.test.ts (pure: no database, no cache on disk).
import { test } from 'node:test';
import assert from 'node:assert/strict';

import type { ReplayCache } from '../src/lib/replay3d/cache.ts';
import { iconModelIds, iconTextureIds, rasterModel, type PixelSprite } from '../src/lib/replay3d/hud/itemIcon.ts';
import { IconRaster } from '../src/lib/replay3d/hud/iconRaster.ts';
import type { Model } from '../src/lib/replay3d/rs/model/Model.ts';
import { buildPalette, HSL_RGB_MAP } from '../src/lib/replay3d/rs/util/ColorUtil.ts';

const VIEW = { xan2d: 0, yan2d: 0, zan2d: 0, offsetX2d: 0, offsetY2d: 0 };
const ZOOM = 512;
// The client paints item sprites with its one palette, the scene's.
const ICON_PALETTE = HSL_RGB_MAP;

interface Face {
  /** Depth of all three corners (0 = the zoom distance, larger is farther). */
  z: number;
  hsl: number;
  priority?: number;
  texture?: number;
}

/**
 * A model of camera-facing triangles around the icon's centre, each covering pixel (16, 16). With no
 * rotation and zoom 512 a vertex lands at (16 + x, 16 + y) at depth 0.
 */
function model(faces: Face[]): Model {
  const xs: number[] = [];
  const ys: number[] = [];
  const zs: number[] = [];
  for (const f of faces) {
    // Wound so the screen-space cross product is negative (front-facing).
    xs.push(-10, 0, 10);
    ys.push(-10, 10, -10);
    zs.push(f.z, f.z, f.z);
  }
  const n = faces.length;
  const textured = faces.some((f) => f.texture !== undefined);
  return {
    verticesCount: n * 3,
    verticesX: Int32Array.from(xs),
    verticesY: Int32Array.from(ys),
    verticesZ: Int32Array.from(zs),
    faceCount: n,
    indices1: Int32Array.from(faces.map((_, i) => i * 3)),
    indices2: Int32Array.from(faces.map((_, i) => i * 3 + 1)),
    indices3: Int32Array.from(faces.map((_, i) => i * 3 + 2)),
    faceColors1: Int32Array.from(faces.map((f) => f.hsl)),
    faceColors2: Int32Array.from(faces.map(() => 0)),
    faceColors3: Int32Array.from(faces.map(() => -1)),
    faceRenderPriorities: faces.some((f) => f.priority !== undefined) ? Int8Array.from(faces.map((f) => f.priority ?? 0)) : undefined,
    faceAlphas: undefined,
    faceTextures: textured ? Int16Array.from(faces.map((f) => f.texture ?? -1)) : undefined,
    uvs: textured ? new Float32Array(n * 6).fill(0.5) : undefined,
    height: 0,
    radius: 0,
    calculateBoundsCylinder() {},
  } as unknown as Model;
}

function textureCache(textures: Record<number, Int32Array | null>, averageHsl = 0): ReplayCache {
  return {
    textures: {
      getAverageHsl: () => averageHsl,
      isTransparent: () => false,
      getPixelsRgb: (id: number) => {
        const t = textures[id];
        if (!t) throw new Error(`texture ${id} sprite not fetched`);
        return t;
      },
    },
  } as unknown as ReplayCache;
}

const sprite = (): PixelSprite => ({ width: 36, height: 32, pixels: new Int32Array(36 * 32) });
const centre = (s: PixelSprite) => s.pixels[16 * 36 + 16];

test('item icons: the scene palette (0.8), not a brighter one', () => {
  const hsl = (8 << 10) | (4 << 7) | 50;
  const s = sprite();
  rasterModel(textureCache({}), model([{ z: 0, hsl }]), VIEW, ZOOM, s);
  assert.equal(centre(s), HSL_RGB_MAP[hsl]);
  // The 0.6 table washed icons out: every channel brighter than the game's.
  const bright = buildPalette(0.6, 0, 512)[hsl];
  for (const shift of [16, 8, 0]) assert.ok(((centre(s) >> shift) & 0xff) < ((bright >> shift) & 0xff));
});

test('item icons: a higher render priority paints over a nearer face', () => {
  const near = (2 << 10) | (7 << 7) | 60;
  const far = (40 << 10) | (7 << 7) | 60;
  const s = sprite();
  rasterModel(textureCache({}), model([{ z: 100, hsl: far, priority: 5 }, { z: 0, hsl: near, priority: 0 }]), VIEW, ZOOM, s);
  assert.equal(centre(s), ICON_PALETTE[far], 'the decal (priority 5) shows over the base it sits on');

  // Same priority: depth decides, near over far.
  const t = sprite();
  rasterModel(textureCache({}), model([{ z: 0, hsl: near }, { z: 100, hsl: far }]), VIEW, ZOOM, t);
  assert.equal(centre(t), ICON_PALETTE[near]);
});

test('item icons: textured faces draw the texture, lit by the face light level', () => {
  const solid = new Int32Array(128 * 128).fill(0xff804020 | 0);
  const s = sprite();
  // Light 64 of 128: half the texel.
  rasterModel(textureCache({ 7: solid }), model([{ z: 0, hsl: 64, texture: 7 }]), VIEW, ZOOM, s);
  assert.equal(centre(s), 0x402010);

  // See-through texels leave the pixel empty.
  const clear = new Int32Array(128 * 128);
  const c = sprite();
  rasterModel(textureCache({ 7: clear }), model([{ z: 0, hsl: 64, texture: 7 }]), VIEW, ZOOM, c);
  assert.equal(centre(c), 0);
});

test("item icons: a texture whose sprite wasn't fetched falls back to its average colour", () => {
  const avg = (21 << 10) | (5 << 7) | 90;
  const s = sprite();
  rasterModel(textureCache({}, avg), model([{ z: 0, hsl: 70, texture: 3 }]), VIEW, ZOOM, s);
  // The client scales the average colour's own lightness by the face's light (90 * 70 / 128 = 49).
  assert.equal(centre(s), ICON_PALETTE[(avg & 0xff80) | ((90 * 70) >> 7)]);
});

test('item icons: models and textures to fetch cover stack variants, notes and retextures', () => {
  const objs: Record<number, object> = {
    995: { id: 995, model: 100, noteTemplate: -1, note: -1, countObj: [996, 0, 0, 0, 0, 0, 0, 0, 0, 0] },
    996: { id: 996, model: 101, noteTemplate: -1, note: -1, retextureTo: [44] },
    386: { id: 386, model: 102, noteTemplate: 799, note: 385 },
    385: { id: 385, model: 103, noteTemplate: -1, note: -1 },
    799: { id: 799, model: 104, noteTemplate: -1, note: -1 },
  };
  const models: Record<number, object> = {
    100: { faceTextures: Int16Array.from([-1, 12]) },
    101: {},
    103: { faceTextures: Int16Array.from([13, 13]) },
    104: {},
  };
  const cache = {
    objTypes: { load: (id: number) => objs[id] },
    models: { getModel: (id: number) => models[id] },
  } as unknown as ReplayCache;
  assert.deepEqual(iconModelIds(cache, 995).sort(), [100, 101]);
  assert.deepEqual(iconModelIds(cache, 386).sort(), [103, 104], 'a banknote: the paper and the item on it');
  assert.deepEqual(iconTextureIds(cache, 995).sort((a, b) => a - b), [12, 44]);
  assert.deepEqual(iconTextureIds(cache, 386), [13]);
});

test("item icons: the client's fill covers top/left edges, not bottom/right, and steps Gouraud colour in whole palette indices", () => {
  const pal = new Int32Array(65536).map((_, i) => i || 1);
  const tex = { load: () => null, getAverageTextureRGB: () => 0, vmethod3066: () => false, vmethod3057: () => true };
  const px = new Int32Array(36 * 32);
  // Screen corners (2, 2), (12, 2), (2, 12): the ys first, then the xs.
  new IconRaster(px, 36, 32, pal, tex, 16, 16).rasterFlat(2, 2, 12, 2, 12, 2, 0x123456);
  for (let y = 0; y < 32; y++)
    for (let x = 0; x < 36; x++) {
      const inside = y >= 2 && y < 12 && x >= 2 && x < 2 + (12 - y);
      assert.equal(px[y * 36 + x] !== 0, inside, `pixel ${x},${y}`);
    }
  const g = new Int32Array(36 * 32);
  new IconRaster(g, 36, 32, pal, tex, 16, 16).rasterGouraud(0, 0, 10, 0, 10, 0, 100, 110, 100);
  assert.deepEqual([...g.slice(0, 10)], [101, 102, 103, 104, 105, 106, 107, 108, 109, 110]);
});
