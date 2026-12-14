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

test('markup: <col> colours a run, <img> is its own run, other tags drop, message codes colour what follows', () => {
  assert.deepEqual(GlyphFont.runs('<col=ffafaf>Expired!</col> ok', 0xffff00), [
    { text: 'Expired!', colour: 0xffafaf },
    { text: ' ok', colour: 0xffff00 },
  ]);
  assert.deepEqual(GlyphFont.runs('@mes_hl_red@Worn off.<img=2>', 0), [
    { text: 'Worn off.', colour: 0xe00a19 },
    { text: '', colour: 0xe00a19, img: 2 },
  ]);
});

test("a no-break space (as in player names) takes the space's room, whatever the font's slot 160 holds", () => {
  const metrics = new Uint8Array(257);
  metrics[0x20] = 3;
  metrics[0x41] = 5;
  metrics[0xa0] = 0;
  metrics[0xe9] = 6;
  metrics[256] = 10;
  const f = new GlyphFont(glyphs, metrics);
  assert.equal(f.width('A A'), f.width('A A'));
  assert.equal(f.width('A A'), 13);
  assert.equal(f.width('é'), 6, 'other Latin-1 letters use their own glyphs');
  assert.equal(f.taggedWidth('<col=ffffff>A</col> A'), 13);
});

test('<lt> and <gt> draw the brackets themselves; an unknown message code changes nothing and is never drawn', () => {
  assert.deepEqual(GlyphFont.runs('a<lt>col<gt>b', 0xffffff), [
    { text: 'a', colour: 0xffffff },
    { text: '<', colour: 0xffffff },
    { text: 'col', colour: 0xffffff },
    { text: '>', colour: 0xffffff },
    { text: 'b', colour: 0xffffff },
  ]);
  assert.deepEqual(GlyphFont.runs('x @no_such_code@y', 0x123456), [
    { text: 'x ', colour: 0x123456 },
    { text: 'y', colour: 0x123456 },
  ]);
});
