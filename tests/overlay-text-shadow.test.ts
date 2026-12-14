// Run: npx tsx --test tests/overlay-text-shadow.test.ts (pure: no database, no cache on disk).
// RuneLite's overlay text has ONE black shadow, 1 px down-right. The game-font image (OverlayWorld.text) already
// carries it, so drawing a black copy under it as well gave a second shadow a pixel further (Chat Fade, XP drops).
import { test } from 'node:test';
import assert from 'node:assert/strict';

// The overlay registry first (its modules reach back to one another).
import '../src/lib/replay3d/overlays/parse.ts';

import { drawRun } from '../src/lib/replay3d/overlays/hubx/chatFade.ts';
import { shadowText } from '../src/lib/replay3d/overlays/hubx/draw.ts';
import { drawText } from '../src/lib/replay3d/overlays/panels.ts';

type Img = { rgb: number; plain: boolean; width: number; height: number };
const world = { text: (_f: number, _t: string, rgb: number, plain?: boolean) => ({ img: { rgb, plain: plain === true, width: 20, height: 14 } as unknown as HTMLCanvasElement, ascent: 10, width: 20 }) };

function ctx() {
  const calls: { img: Img; x: number; y: number; alpha: number }[] = [];
  const c = {
    globalAlpha: 1,
    save() {},
    restore() {},
    drawImage(img: Img, x: number, y: number) {
      calls.push({ img, x, y, alpha: c.globalAlpha });
    },
  };
  return { c: c as unknown as CanvasRenderingContext2D, calls };
}

test('shadowed text: the shadowed image once, no second black copy', () => {
  const { c, calls } = ctx();
  shadowText(c, world, 494, '+120', 50, 30, 0xffffffff >>> 0);
  assert.deepEqual(calls.map((k) => [k.img.rgb, k.img.plain, k.x, k.y]), [[0xffffff, false, 50, 20]]);
});

test('outlined text: four plain black copies around, then the plain colour (no shadow under an outline)', () => {
  const { c, calls } = ctx();
  shadowText(c, world, 494, '+120', 50, 30, 0xff00ff00 >>> 0, true);
  assert.deepEqual(calls.map((k) => [k.img.rgb, k.img.plain, k.x - 50, k.y - 20]), [[0, true, 0, 1], [0, true, 0, -1], [0, true, 1, 0], [0, true, -1, 0], [0x00ff00, true, 0, 0]]);
  const p = ctx();
  drawText(p.c as never, world.text, 494, 'x', 5, 15, 0xffffffff >>> 0, true);
  assert.ok(p.calls.every((k) => k.img.plain), 'an outlined panel line is shadowless too');
});

test('Chat Fade: one image per run, the fade taking text and shadow together', () => {
  const { c, calls } = ctx();
  const w = drawRun(c, { world } as never, 495, 'hello', 10, 40, 0xffff0000 >>> 0, 0.25);
  assert.equal(w, 20);
  assert.equal(calls.length, 1);
  assert.equal(calls[0].img.plain, false, 'the shadow comes with the image');
  assert.equal(calls[0].alpha, 0.25);
});
