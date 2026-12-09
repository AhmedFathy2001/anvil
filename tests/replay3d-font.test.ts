import { test } from 'node:test';
import assert from 'node:assert/strict';

import { GlyphFont } from '../src/lib/replay3d/hud/font.ts';
import type { SpriteFrame } from '../src/lib/replay3d/hud/sprites.ts';

const glyph = (w: number, offsetX = 0): SpriteFrame => ({ canvasWidth: 8, canvasHeight: 12, offsetX, offsetY: 2, width: w, height: 8, rgba: new Uint8ClampedArray(w * 8 * 4).fill(255) });
const glyphs = Array.from({ length: 256 }, () => glyph(2, 1));

test("fonts space glyphs by the cache's metrics when given, else by glyph width", () => {
  const metrics = new Uint8Array(257);
  metrics['1'.charCodeAt(0)] = 4;
  metrics[256] = 10;
  const f = new GlyphFont(glyphs, metrics);
  assert.equal(f.width('11'), 8);
  assert.equal(f.ascent, 10);
  assert.equal(new GlyphFont(glyphs).width('11'), 6, 'estimated: bearing + width');
});

test('markup: <col> colours a run, other tags drop, message codes colour what follows', () => {
  assert.deepEqual(GlyphFont.runs('<col=ffafaf>Expired!</col> ok', 0xffff00), [
    { text: 'Expired!', colour: 0xffafaf },
    { text: ' ok', colour: 0xffff00 },
  ]);
  assert.deepEqual(GlyphFont.runs('@mes_hl_red@Worn off.<img=2>', 0), [{ text: 'Worn off.', colour: 0xef1020 }]);
});
