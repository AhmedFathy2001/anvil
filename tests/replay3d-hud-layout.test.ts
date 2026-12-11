// Run: npx tsx --test tests/replay3d-hud-layout.test.ts (pure: no database, no cache on disk).
import { test } from 'node:test';
import assert from 'node:assert/strict';

import { GlyphFont, glyphCode } from '../src/lib/replay3d/hud/font.ts';
import { drawEngineParts, MAX_ENGINE_PLACES, minimapKey } from '../src/lib/replay3d/hud/modern.ts';
import { enlargeFactor, uiScalingStep, exactClips, flipFrame, guessMirrored, inScrollArea, inScrollColumns, itemInScrollArea, lineHeight, MISSING_QTY, scrollArea, scrollColumns, tiles } from '../src/lib/replay3d/hud/draw.ts';
import { applyHudPatch, EMPTY_HUD, parseUiItems, steadyRebuilds, type SideItem } from '../src/lib/replay3d/hud/state.ts';
import { shrunk } from '../src/lib/replay3d/hud/cursor.ts';
import { Surface } from '../src/lib/replay3d/hud/surface.ts';
import type { SpriteFrame } from '../src/lib/replay3d/hud/sprites.ts';

/** A font whose every glyph advances 6 pixels (ascent 12). */
function font(): GlyphFont {
  const blank = { width: 0, height: 0, offsetX: 0, offsetY: 0, canvasWidth: 6, canvasHeight: 14, rgba: new Uint8ClampedArray(0) } as unknown as SpriteFrame;
  const metrics = new Uint8Array(257).fill(6);
  metrics[256] = 12;
  return new GlyphFont(Array.from({ length: 256 }, () => blank), metrics);
}

test('text wraps to its component width at spaces, carrying an open colour onto the next line', () => {
  const f = font();
  // 6 px a character: 10 characters to a 60 px line.
  assert.deepEqual(f.wrapTagged('aaaa bbbb cccc', 60), ['aaaa bbbb', 'cccc']);
  assert.deepEqual(f.wrapTagged('<col=ff0000>aaaa bbbb cccc</col> dd', 60), ['<col=ff0000>aaaa bbbb', '<col=ff0000>cccc</col> dd']);
  assert.deepEqual(f.wrapTagged('Game<br> ', 56), ['Game', ' '], '<br> still breaks');
  assert.deepEqual(f.wrapTagged('averyveryverylongword x', 60), ['averyveryverylongword', 'x'], 'a long word stays whole');
  assert.deepEqual(f.wrapTagged('short', 0), ['short'], 'no width: no wrapping');
});

test('lines of a component sized for them sit that far apart; others the ascent plus 3', () => {
  assert.equal(lineHeight(12, 42, 3), 14, 'a wrapped chat message');
  assert.equal(lineHeight(12, 14, 1), 15);
  assert.equal(lineHeight(10, 22, 2), 11);
  assert.equal(lineHeight(12, 123, 8), 15, 'not a whole number of lines');
});

test('characters past Latin-1 draw as the font holds them (Windows-1252)', () => {
  assert.equal(glyphCode(0x2014), 0x97, 'em dash');
  assert.equal(glyphCode(0x2019), 0x92);
  assert.equal(glyphCode(65), 65);
  assert.equal(glyphCode(0x4e00), 0x3f, 'anything else: a question mark');
});

const chatbox = parseUiItems([
  [0, 0, 374, 519, 142, 1017, 0],
  [1, 10, 494, 502, 16, 495, 0, 0, 2, 0, 'dead person: Press Enter to Chat...'],
  [1, 10, 478, 486, 14, 495, 0, 0, 0, 0, 'last line'],
  [1, 10, 240, 486, 14, 495, 0, 0, 0, 0, 'scrolled out'],
  [0, 496, 380, 16, 16, 773, 0],
  [0, 496, 478, 16, 16, 788, 0],
  [1, 5, 516, 56, 22, 494, 0, 1, 1, 1, 'All'],
]);

test('the chatbox scroll layer: beside its scrollbar, from the up arrow to the bottom of the down arrow', () => {
  const s = scrollArea(chatbox)!;
  assert.deepEqual(s, { top: 380, bottom: 494, right: 496 });
  const text = chatbox.filter((it) => it.k === 'text') as (SideItem & { w: number })[];
  assert.deepEqual(
    text.map((it) => inScrollArea(it, s)),
    [false, true, true, false],
    'messages are cut to it; the input line (under the scrollbar) and the filter buttons (below) are not',
  );
  assert.equal(scrollArea(chatbox.filter((it) => !(it.k === 'sprite' && it.sprite === 788))), null, 'no scrollbar, no layer');
});

test('bank items: cut to the layer beside the scrollbar; the tab row above it is not', () => {
  const s = { top: 79, bottom: 329, right: 554 };
  assert.equal(itemInScrollArea({ x: 175, y: 41 }, s), false, 'tab row');
  assert.equal(itemInScrollArea({ x: 145, y: 79 }, s), true);
  assert.equal(itemInScrollArea({ x: 481, y: 511 }, s), true, 'scrolled below the bottom: hidden by the clip');
  assert.equal(itemInScrollArea({ x: 560, y: 100 }, s), false, 'right of the scrollbar');
  assert.ok(MISSING_QTY === 2147483647);
});

test('text and items carry a recorded clip when the recording has one', () => {
  const [t, i, plain, old] = parseUiItems([
    [1, 10, 240, 486, 14, 495, 0, 0, 0, 0, 'x', 380, 494, 5, 496],
    [2, 145, 511, 4151, 1, 2, 79, 329, 10, 540],
    [2, 145, 79, 4151, 1],
    [1, 10, 240, 486, 14, 495, 0, 0, 0, 0, 'x', 380, 494],
  ]);
  assert.deepEqual(t, { ...t, rows: [380, 494], cols: [5, 496] });
  assert.deepEqual(i, { ...i, rows: [79, 329], cols: [10, 540], qmode: 2 });
  assert.equal((plain as { rows?: unknown }).rows, undefined);
  assert.equal((plain as { qmode?: unknown }).qmode, undefined, 'older recordings: no quantity mode');
  assert.deepEqual((old as { rows?: unknown }).rows, [380, 494], 'rows alone');
});

test('sprites: older rows-only clips, newer flags (tiled, mirrored) and full clips', () => {
  const [old, plain, flagged, clipped] = parseUiItems([
    [0, 1, 2, 30, 40, 1059, 0, 10, 20],
    [0, 1, 2, 30, 40, 828, 0],
    [0, 1, 2, 30, 40, 828, 0, 1 | 2],
    [0, 1, 2, 30, 40, 828, 0, 0, 5, 25, 3, 9],
  ]);
  assert.deepEqual(old, { ...old, rows: [10, 20] });
  assert.equal((old as { tiled?: unknown }).tiled, undefined);
  assert.equal((plain as { tiled?: unknown }).tiled, undefined);
  assert.deepEqual(flagged, { ...flagged, tiled: true, flip: 1 });
  assert.deepEqual(clipped, { ...clipped, tiled: false, rows: [5, 25], cols: [3, 9] });
  assert.equal(exactClips([plain]), false);
  assert.equal(exactClips([clipped]), true);
});

test('text too short for two lines is never wrapped (the client draws a long title on one line)', () => {
  const f = font();
  assert.deepEqual(f.componentLines('The AFK Spot (13)', 84, 20), ['The AFK Spot (13)']);
  assert.deepEqual(f.componentLines('The AFK Spot (13)', 84, 28), ['The AFK Spot', '(13)']);
  assert.deepEqual(f.componentLines('a<br>b', 84, 14), ['a', 'b'], 'line breaks still break');
  // Centred in a 20-high box: (20 - 12 - 0) / 2 + 12.
  assert.equal(f.firstBaseline(100, 20, 1, 1, 12), 116);
  assert.equal(f.firstBaseline(100, 20, 0, 1, 12), 112);
  assert.equal(f.firstBaseline(100, 20, 2, 1, 12), 120);
});

test('a list scrolled below its scrollbar: rows in its columns are cut, buttons under it are not', () => {
  const row = (y: number, text: string): SideItem => ({ k: 'text', x: 725, y, w: 133, h: 15, font: 494, colour: 0, xAlign: 0, yAlign: 1, shadow: false, text });
  const bar = (y: number, sprite: number): SideItem => ({ k: 'sprite', x: 859, y, w: 16, h: 16, sprite, opacity: 0 });
  const button: SideItem = { k: 'text', x: 711, y: 468, w: 80, h: 32, font: 495, colour: 0, xAlign: 1, yAlign: 1, shadow: true, text: 'Leave' };
  const items = [row(307, 'a'), row(322, 'b'), row(472, 'Tartaros'), bar(307, 773), bar(442, 788), button];
  const s = scrollColumns(scrollArea(items), items)!;
  assert.equal(inScrollColumns(items[2], s), true, 'scrolled out of view');
  assert.equal(inScrollColumns(button, s), false);
  assert.equal(inScrollColumns(items[0], s), false, 'in view');
});

test('a tab of three pieces has its right end mirrored; a tiled edge does not', () => {
  const p = (x: number, sprite: number): SideItem => ({ k: 'sprite', x, y: 244, w: 20, h: 26, sprite, opacity: 0 });
  const tab = [p(700, 6325), p(720, 6326), p(740, 6325)];
  assert.deepEqual([...guessMirrored(tab)], [tab[2]]);
  assert.equal(guessMirrored([p(700, 5), p(720, 5), p(740, 5)]).size, 0);
  const s = { canvasWidth: 4, canvasHeight: 1, offsetX: 0, offsetY: 0, width: 3, height: 1, rgba: new Uint8ClampedArray([1, 0, 0, 255, 2, 0, 0, 255, 3, 0, 0, 255]) };
  const f = flipFrame(s, true, false);
  assert.equal(f.offsetX, 1);
  assert.deepEqual([...f.rgba].filter((_, i) => i % 4 === 0), [3, 2, 1]);
});

test('an interface half rebuilt for one tick keeps the tick before; pieces gone for one tick come back', () => {
  const box = (y: number): SideItem => ({ k: 'box', x: 0, y, w: 10, h: 10, colour: 0, opacity: 0, filled: true });
  const full = Array.from({ length: 10 }, (_, i) => box(i * 10));
  const at = (items: SideItem[]) => ({ ...EMPTY_HUD, side: new Map([[701, items]]) });
  const [, half] = steadyRebuilds([at(full), at(full.slice(0, 3)), at(full)]);
  assert.equal(half.side.get(701), full);
  const [, gap] = steadyRebuilds([at(full), at([...full.slice(0, 4), ...full.slice(5)]), at(full)]);
  assert.deepEqual(gap.side.get(701), full, 'put back in its place');
  const [, closed] = steadyRebuilds([at(full), at(full.slice(0, 3)), at(full.slice(0, 3))]);
  assert.equal(closed.side.get(701)!.length, 3, 'a change that stays is kept');
});

test('the cursor shrinks by the stretch the game was shown at', () => {
  const sf = new Surface(32, 32);
  sf.fillRect(0, 0, 32, 32, 0xffffff);
  const small = shrunk(sf, 0.5);
  assert.equal(small.width, 16);
  assert.equal(small.data[3], 255);
  assert.equal(applyHudPatch(EMPTY_HUD, { cv: [914, 539, 400, 2285] } as never).ui?.shownWidth, 2285);
});

test('a row clip stops drawing outside it', () => {
  const sf = new Surface(4, 4);
  sf.clipTop = 1;
  sf.clipBottom = 3;
  sf.fillRect(0, 0, 4, 4, 0xffffff);
  const alpha = (y: number) => sf.data[(y * 4) * 4 + 3];
  assert.deepEqual([0, 1, 2, 3].map(alpha), [0, 255, 255, 0]);
});

test('tiled or stretched: a component at least twice the sprite tiles it', () => {
  assert.equal(tiles({ canvasWidth: 88, canvasHeight: 60 }, 482, 366), true, 'a window background');
  assert.equal(tiles({ canvasWidth: 88, canvasHeight: 60 }, 114, 30), false);
  assert.equal(tiles({ canvasWidth: 26, canvasHeight: 26 }, 26, 26), false);
});

test('interface pixels are enlarged by a whole number before the smoothed last step', () => {
  assert.equal(enlargeFactor(2.17), 3);
  assert.equal(enlargeFactor(2), 1, 'whole numbers: straight');
  assert.equal(enlargeFactor(0.8), 1);
  assert.equal(enlargeFactor(1.5), 2);
});

test("the interface is scaled up as the player's client scaled it (GPU plugin UI scaling)", () => {
  assert.deepEqual(uiScalingStep(2.5, 'LINEAR'), { k: 1, smooth: true }, 'bilinear straight from the game pixels');
  assert.deepEqual(uiScalingStep(1, 'LINEAR'), { k: 1, smooth: false });
  assert.deepEqual(uiScalingStep(2.5, 'NEAREST'), { k: 1, smooth: false });
  assert.deepEqual(uiScalingStep(0.8, 'NEAREST'), { k: 1, smooth: true }, 'below 1x rows of text would drop');
  assert.deepEqual(uiScalingStep(2.5, 'HYBRID'), { k: 3, smooth: true });
  assert.deepEqual(uiScalingStep(2.5, undefined), { k: 3, smooth: true }, 'no GPU plugin: hybrid');
  assert.deepEqual(uiScalingStep(2, undefined), { k: 1, smooth: false });
});

test('the minimap is drawn again only when what it shows changes', () => {
  const a = { sprite: () => undefined, frames: () => null } as unknown as Parameters<typeof minimapKey>[0];
  const map = { baseX: 3200, baseY: 3200, width: 416, height: 416 } as unknown as NonNullable<Parameters<typeof minimapKey>[2]['map']>;
  const r = { x: 0, y: 0, w: 150, h: 150 };
  const at = (x: number, y: number, yaw = 0, dots: { x: number; y: number; kind: number }[] = []) => minimapKey(a, r, { map, me: { x, y }, yaw, dots });
  const here = at(3220 * 128 + 5, 3220 * 128 + 5);
  assert.equal(at(3220 * 128 + 20, 3220 * 128 + 20), here, 'within one map pixel (32 units): the same picture');
  assert.notEqual(at(3220 * 128 + 40, 3220 * 128 + 5), here, 'a map pixel further: drawn again');
  assert.notEqual(at(3220 * 128 + 5, 3220 * 128 + 5, 100), here, 'turned: drawn again');
  const dot = { x: 3222 * 128, y: 3221 * 128, kind: 1 };
  assert.notEqual(at(3220 * 128 + 5, 3220 * 128 + 5, 0, [dot]), here, 'an npc in reach');
  assert.equal(at(3220 * 128 + 5, 3220 * 128 + 5, 0, [{ ...dot, x: 3400 * 128 }]), here, 'one out of reach is not drawn');
});

test('the remembered minimaps stay bounded however many places a recording gives', () => {
  const a = { sprite: () => undefined, frames: () => null } as unknown as Parameters<typeof drawEngineParts>[0];
  const world = { map: null, me: null, yaw: 0, dots: [] };
  const first = drawEngineParts(a, { x: 0, y: 0, w: 4, h: 4 }, null, world)[0].surface;
  for (let i = 1; i <= MAX_ENGINE_PLACES * 4; i++) drawEngineParts(a, { x: i, y: 0, w: 4, h: 4 }, null, world);
  assert.notEqual(drawEngineParts(a, { x: 0, y: 0, w: 4, h: 4 }, null, world)[0].surface, first, 'the oldest place was let go');
  const again = drawEngineParts(a, { x: 0, y: 0, w: 4, h: 4 }, null, world)[0].surface;
  assert.equal(drawEngineParts(a, { x: 0, y: 0, w: 4, h: 4 }, null, world)[0].surface, again, 'unchanged: the same surface');
});
