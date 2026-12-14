import { test } from 'node:test';
import assert from 'node:assert/strict';

import { applyHudPatch, EMPTY_HUD } from '../src/lib/replay3d/hud/state.ts';
import { HudAssets, renderHudRegions } from '../src/lib/replay3d/hud/draw.ts';
import { pluginSprite, pluginSpriteRefs, prefetchPluginSprites, type ImageDecoder } from '../src/lib/replay3d/hud/pluginSprites.ts';
import { scrubPrivate, sanitizeLive } from '../src/lib/replay3d/privacy.ts';

/**
 * Plugins' own interface sprites (`wsi`): Nexus Map draws the Portal Nexus world map as sprite parts with ids
 * below -1 (SpriteManager overrides, not in the game cache). Beta live stream 8, 2026-12-14 22:05: the Portal
 * Nexus (w17) showed -18200 (478 x 272, the index map), -18000..-18010 (regions) and -18100.. (crests), and the
 * site drew the frame with an empty map. Reel now names each by its pixels' hash; the site fetches and draws it.
 */

const H = (c: string) => c.repeat(64).slice(0, 64);
const MAP = H('a');
const CREST = H('b');
const frame = (ui: Record<string, unknown>) => [0, 0, [], [], [], ui, 0];

test('wsi: each plugin sprite id and the image it names, the latest naming winning; anything else ignored', () => {
  const refs = pluginSpriteRefs([
    frame({ wsi: { '-18200': { $img: MAP }, '-18100': { $img: CREST }, '5': { $img: MAP }, '-1': { $img: MAP }, '-18300': 'iVBOR', x: { $img: MAP } } }),
    frame({ inv: [] }),
    frame({ wsi: { '-18100': { $img: H('c') } } }),
  ]);
  assert.deepEqual([...refs], [[-18200, MAP], [-18100, H('c')]]);
  assert.equal(pluginSpriteRefs([frame({ ibi: { k: { $img: MAP } } })]).size, 0);
});

/** A fake image store: hash -> [w, h, rgb] of a solid image, or a status. */
function store(images: Record<string, [number, number, number] | number>) {
  const asked: string[] = [];
  const fetchImpl = (async (url: string) => {
    const hash = String(url).split('/').pop()!;
    asked.push(hash);
    const v = images[hash];
    if (v === undefined || typeof v === 'number') return new Response(null, { status: typeof v === 'number' ? v : 404 });
    return new Response(new Uint8Array(JSON.stringify(v).split('').map((c) => c.charCodeAt(0))), { status: 200 });
  }) as typeof fetch;
  const decode: ImageDecoder = async (bytes) => {
    const [w, h, rgb] = JSON.parse(String.fromCharCode(...new Uint8Array(bytes))) as [number, number, number];
    const rgba = new Uint8ClampedArray(w * h * 4);
    for (let i = 0; i < rgba.length; i += 4) rgba.set([(rgb >> 16) & 255, (rgb >> 8) & 255, rgb & 255, 255], i);
    return { width: w, height: h, rgba };
  };
  return { asked, fetchImpl, decode };
}

test('the Portal Nexus map is drawn from the plugin sprite the recording names (not left empty)', async () => {
  const cache = { store: { holds: () => false } } as never;
  // The interface as recorded: the map (-18200) scaled into its 8 x 4 box and a cache sprite the test cache lacks.
  const ui = { w17: [[0, 2, 2, 8, 4, -18200, 0, 0], [0, 0, 0, 2, 2, 1217, 0, 0]], wo: [17], cv: [20, 10], wsi: { '-18200': { $img: MAP } } };
  const s = store({ [MAP]: [4, 2, 0x3366cc] });
  const frames = [frame(ui)];
  assert.equal(await prefetchPluginSprites(cache, frames, { fetchImpl: s.fetchImpl, decode: s.decode }), 1);
  assert.equal(pluginSprite(cache, -18200)?.width, 4);
  const st = applyHudPatch(EMPTY_HUD, ui as never);
  const assets = new HudAssets(cache);
  const regions = renderHudRegions({ state: st, xp: [] }, { width: 20, height: 10, scale: 1, tab: 'inventory', assets, place: { x: 0, y: 0 } }, 0);
  const blue = regions.flatMap((r) => {
    const out: [number, number][] = [];
    for (let i = 0; i < r.surface.data.length; i += 4)
      if (r.surface.data[i] === 0x33 && r.surface.data[i + 1] === 0x66 && r.surface.data[i + 2] === 0xcc) out.push([r.x + ((i / 4) % r.surface.width), r.y + Math.floor(i / 4 / r.surface.width)]);
    return out;
  });
  assert.equal(blue.length, 8 * 4, 'the whole box, scaled from 4 x 2');
  assert.deepEqual(blue[0], [2, 2]);
  // Fetched once: a second prefetch asks for nothing.
  await prefetchPluginSprites(cache, frames, { fetchImpl: s.fetchImpl, decode: s.decode });
  assert.deepEqual(s.asked, [MAP]);
});

test('an image not served yet (a live stream uploads it after the batch) is asked again and then drawn; a bad one is not', async () => {
  const cache = { store: { holds: () => false } } as never;
  const images: Record<string, [number, number, number] | number> = { [MAP]: 404, [CREST]: [900, 2, 0] };
  const s = store(images);
  const frames = [frame({ wsi: { '-18200': { $img: MAP }, '-18100': { $img: CREST } } })];
  assert.equal(await prefetchPluginSprites(cache, frames, { fetchImpl: s.fetchImpl, decode: s.decode }), 0);
  assert.equal(new HudAssets(cache).frames(-18200), null);
  images[MAP] = [2, 2, 0xffffff];
  assert.equal(await prefetchPluginSprites(cache, frames, { fetchImpl: s.fetchImpl, decode: s.decode }), 1, 'the map now; the crest, too wide to be a sprite, never');
  assert.equal(new HudAssets(cache).frames(-18200)?.[0].width, 2);
  assert.deepEqual(s.asked, [MAP, CREST, MAP]);
});

test('Bank Tags tabs (-201..-205) still come from our own copies; wsi reaches live viewers and survives the scrub', () => {
  const cache = { store: { holds: () => false } } as never;
  assert.equal(new HudAssets(cache).frames(-201)?.[0].width, 39);
  const f = [frame({ wsi: { '-18200': { $img: MAP } } })];
  sanitizeLive(f as unknown[], new Set());
  scrubPrivate(f as unknown[][]);
  assert.deepEqual((f[0][5] as Record<string, unknown>).wsi, { '-18200': { $img: MAP } });
});
