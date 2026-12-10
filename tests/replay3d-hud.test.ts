// Run: npx tsx --test tests/replay3d-hud.test.ts (pure: no database, no cache on disk).
import { test } from 'node:test';
import assert from 'node:assert/strict';

import { hudFrame, hudTabAt, hudTabRects, orbColor, PANEL_H, PANEL_W, shownTab } from '../src/lib/replay3d/hud/draw.ts';
import { GlyphFont } from '../src/lib/replay3d/hud/font.ts';
import { outline, shadow, stackText, type PixelSprite } from '../src/lib/replay3d/hud/itemIcon.ts';
import { hudNeeds, hudObjIds, hudSpriteIds, PRAYERS } from '../src/lib/replay3d/hud/plan.ts';
import { decodeSprites, type SpriteFrame } from '../src/lib/replay3d/hud/sprites.ts';
import {
  applyHudPatch,
  EMPTY_HUD,
  hudStateAt,
  hudTimeline,
  parseItems,
  prayerOn,
  recentXp,
} from '../src/lib/replay3d/hud/state.ts';
import { Surface } from '../src/lib/replay3d/hud/surface.ts';

const frame = (ui?: Record<string, unknown>): unknown[] => (ui ? [0, 0, [], [], [], ui] : [0, 0, [], [], []]);

const FRAMES = [
  frame({ inv: [995, 100, -1, 0, 385, 1], eq: [1153, 1, -1, 0, -1, 0, 1323, 1], pray: (1 << 14) | (1 << 26), orbs: [72, 99, 43, 70, 86, 100] }),
  frame(),
  frame({ xp: [2, 120, 3, 40], orbs: [80, 99, 43, 70, 86, 100] }),
  frame({ inv: [995, 250, -1, 0, -1, 0] }),
  frame({ pray: 0, xp: [6, 0] }),
];

test('hud state: the first frame sets everything, later frames patch only their keys', () => {
  const s0 = hudStateAt(FRAMES, 0);
  assert.equal(s0.known, true);
  assert.equal(s0.inv.length, 28);
  assert.equal(s0.eq.length, 14);
  assert.deepEqual(s0.inv.slice(0, 3), [{ id: 995, qty: 100 }, { id: -1, qty: 0 }, { id: 385, qty: 1 }]);
  assert.deepEqual(s0.eq[3], { id: 1323, qty: 1 });
  assert.equal(s0.eq[13].id, -1);
  assert.ok(prayerOn(s0.pray, 14) && prayerOn(s0.pray, 26) && !prayerOn(s0.pray, 0));
  assert.deepEqual(s0.orbs, { hp: 72, maxHp: 99, prayer: 43, maxPrayer: 70, run: 86, spec: 100 });

  const s2 = hudStateAt(FRAMES, 2);
  assert.equal(s2.orbs?.hp, 80);
  assert.equal(s2.pray, s0.pray);
  const tl = hudTimeline(FRAMES);
  assert.equal(tl[2].inv, tl[0].inv, 'an untouched inventory is the same array');
  assert.equal(tl[1], tl[0], 'a tick without ui is the same state');

  const s3 = hudStateAt(FRAMES, 3);
  assert.deepEqual(s3.inv[0], { id: 995, qty: 250 });
  assert.equal(s3.inv[2].id, -1);
  assert.equal(s3.orbs?.hp, 80, 'orbs carry over');

  assert.equal(hudStateAt(FRAMES, 4).pray, 0);
  assert.equal(hudStateAt(FRAMES, 99).pray, 0, 'past the end clamps to the last tick');
});

test('hud state: xp is that tick only, never carried over', () => {
  assert.deepEqual(hudStateAt(FRAMES, 2).xp, [
    { skill: 2, amount: 120 },
    { skill: 3, amount: 40 },
  ]);
  assert.deepEqual(hudStateAt(FRAMES, 3).xp, []);
  assert.deepEqual(hudStateAt(FRAMES, 4).xp, [], 'zero gains are dropped');
  const tl = hudTimeline(FRAMES);
  assert.equal(tl.length, FRAMES.length);
  assert.deepEqual(
    recentXp(tl, 3, 4).map((d) => [d.tick, d.skill]),
    [
      [2, 2],
      [2, 3],
    ],
  );
  assert.deepEqual(recentXp(tl, 6, 4), [], 'drops leave the window');
});

test('hud state: no ui means not known; patches tolerate junk', () => {
  const s = hudStateAt([frame(), frame()], 1);
  assert.equal(s.known, false);
  assert.equal(s, EMPTY_HUD);
  const junk = applyHudPatch(EMPTY_HUD, { inv: 'x' as unknown as number[], orbs: [1, 2] });
  assert.equal(junk.inv.every((it) => it.id === -1), true);
  assert.equal(junk.orbs, null);
  assert.deepEqual(parseItems([1, 2, 3], 2), [
    { id: 1, qty: 2 },
    { id: 3, qty: 0 },
  ]);
});

test('hud plan: items held anywhere in the replay, every sprite once', () => {
  assert.deepEqual(hudObjIds(FRAMES).sort((a, b) => a - b), [385, 995, 1153, 1323]);
  const sprites = hudSpriteIds();
  assert.equal(new Set(sprites).size, sprites.length);
  for (const id of [494, 495, 1071, 1031, 115, 1421]) assert.ok(sprites.includes(id), `sprite ${id}`);
  assert.deepEqual(hudNeeds(FRAMES).objIds.length, 4);
  assert.equal(PRAYERS.length, 29);
  assert.equal(new Set(PRAYERS.map((p) => p[0])).size, 29, 'one prayer per bit');
});

test('stack numbers: the client thresholds and colours', () => {
  assert.deepEqual(stackText(1), { text: '1', color: 0xffff00 });
  assert.deepEqual(stackText(99_999), { text: '99999', color: 0xffff00 });
  assert.deepEqual(stackText(100_000), { text: '100K', color: 0xffffff });
  assert.deepEqual(stackText(9_999_999), { text: '9999K', color: 0xffffff });
  assert.deepEqual(stackText(10_000_000), { text: '10M', color: 0x00ff80 });
  assert.deepEqual(stackText(2_147_483_647), { text: '2147M', color: 0x00ff80 });
});

test('item icons: outline rings drawn pixels, shadow falls down-right', () => {
  const s: PixelSprite = { width: 4, height: 4, pixels: new Int32Array(16) };
  s.pixels[1 * 4 + 1] = 0xff0000;
  outline(s);
  assert.equal(s.pixels[0 * 4 + 1], 1);
  assert.equal(s.pixels[1 * 4 + 0], 1);
  assert.equal(s.pixels[1 * 4 + 2], 1);
  assert.equal(s.pixels[2 * 4 + 1], 1);
  assert.equal(s.pixels[0], 0, 'diagonals stay empty');
  shadow(s);
  assert.equal(s.pixels[3 * 4 + 2], 0x302020);
});

/** A one-frame, two-colour sprite group in the cache's format. */
function spriteGroup(flags: number, alphas = [255, 128, 0, 64]): Uint8Array {
  const w = 2;
  const h = 2;
  const idx = flags & 1 ? [1, 0, 2, 1] /* column-major of [[1,2],[0,1]] */ : [1, 2, 0, 1];
  const px = [flags, ...idx, ...(flags & 2 ? alphas : [])];
  const palette = [0xff, 0, 0, 0, 0, 0xff];
  const tail = [0, 4, 0, 4, 2, 0, 1, 0, 1, 0, w, 0, h, 0, 1];
  return new Uint8Array([...px, ...palette, ...tail]);
}

test('sprites: palette, offsets, column-major and alpha planes', () => {
  const [f] = decodeSprites(spriteGroup(0));
  assert.deepEqual([f.canvasWidth, f.canvasHeight, f.offsetX, f.offsetY, f.width, f.height], [4, 4, 1, 1, 2, 2]);
  assert.deepEqual([...f.rgba.slice(0, 8)], [255, 0, 0, 255, 0, 0, 255, 255]);
  assert.equal(f.rgba[2 * 4 + 3], 0, 'index 0 is transparent');
  const [c] = decodeSprites(spriteGroup(1));
  assert.deepEqual([...c.rgba], [...f.rgba]);
  const [a] = decodeSprites(spriteGroup(2));
  assert.equal(a.rgba[3], 255);
  assert.equal(a.rgba[7], 128);
  assert.equal(a.rgba[15], 64);
  const [z] = decodeSprites(spriteGroup(2, [0, 0, 0, 0]));
  assert.deepEqual([...z.rgba], [...f.rgba], 'an all-zero alpha plane is ignored');
});

test('glyph font: advances from glyph bearing + width, text lands on the baseline', () => {
  const glyph = (w: number, h: number, oy: number): SpriteFrame => ({
    canvasWidth: 8,
    canvasHeight: 12,
    offsetX: 1,
    offsetY: oy,
    width: w,
    height: h,
    rgba: new Uint8ClampedArray(w * h * 4).fill(255),
  });
  const glyphs = Array.from({ length: 256 }, () => glyph(0, 0, 0));
  glyphs[0x41] = glyph(5, 8, 1); // A
  glyphs[0x69] = glyph(1, 6, 3); // i
  const f = new GlyphFont(glyphs);
  assert.equal(f.ascent, 9);
  assert.equal(f.width('AiA'), 6 + 2 + 6);
  assert.equal(f.width(' '), 3);
  const s = new Surface(20, 12);
  f.draw(s, 'A', 0, 9, 0x00ff00, -1);
  assert.equal(s.data[(1 * 20 + 1) * 4 + 1], 255, 'top-left of A at (1, 1)');
  assert.equal(s.data[(0 * 20 + 1) * 4 + 3], 0);
});

test('layout: tab stones hit-test, the panel and orbs sit at the right edge', () => {
  const layout = { width: 1920, height: 1080, scale: 1 };
  const rects = hudTabRects(layout);
  assert.deepEqual(
    rects.map((r) => r.tab),
    ['combat', 'stats', 'inventory', 'equipment', 'prayer', 'spellbook'],
  );
  for (const r of rects) assert.equal(hudTabAt(layout, r.x + r.w / 2, r.y + r.h / 2), r.tab);
  assert.equal(hudTabAt(layout, 1920 - PANEL_W + 2, 1080 - PANEL_H + 5), 'combat');
  assert.equal(hudTabAt(layout, 10, 10), null);
  const big = hudTabRects({ width: 3840, height: 2160, scale: 2 });
  assert.equal(big[0].w, rects[0].w * 2);
});

test('orbs: text colour runs green to red; frames pick the tick for a time', () => {
  assert.equal(orbColor(99, 99), 0x00ff00);
  assert.equal(orbColor(0, 99), 0xff0000);
  assert.equal(orbColor(50, 100), 0xffff00);
  const tl = hudTimeline(FRAMES);
  const f = hudFrame(tl, 2.7);
  assert.equal(f.state, tl[2]);
  assert.equal(f.xp.length, 2);
  assert.equal(hudFrame(tl, -5).state, tl[0]);
});

test('side tab: between ticks the tab drawn is the one the client drew, before the recorded tab moves', () => {
  const box = { k: 'box', x: 0, y: 0, w: 4, h: 4, colour: 0, opacity: 0, filled: true };
  const at = (order: number[], side: [number, unknown[]][], openTab = 3) =>
    ({ ...EMPTY_HUD, openTab, ui: { canvas: [100, 100], order }, side: new Map(side) }) as never;
  // At the tick: the inventory (3) open and drawn.
  assert.equal(shownTab(at([161, 149], [[149, [box]], [541, []]])), 3);
  // A frame after a click on the prayer stone: the prayer book drawn, the inventory gone, varc 171 still 3.
  assert.equal(shownTab(at([161, 541], [[149, []], [541, [box]]])), 5);
  // Both drawn (the open one among them): the recorded one stands.
  assert.equal(shownTab(at([161, 149, 541], [[149, [box]], [541, [box]]])), 3);
  // None drawn (the panel closed): the recorded one.
  assert.equal(shownTab(at([161], [[149, []]])), 3);
});
