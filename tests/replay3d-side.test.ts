import { test } from 'node:test';
import assert from 'node:assert/strict';

import { applyHudPatch, EMPTY_HUD, parseSide, parseUiItems } from '../src/lib/replay3d/hud/state.ts';
import { closedTab, HudAssets, renderHudRegions } from '../src/lib/replay3d/hud/draw.ts';

test('side tabs: sprites, text, items and boxes per interface, as the plugin records them', () => {
  const side = parseSide([
    [218, [[0, 10, 12, 24, 24, 15, 0], [1, 0, 240, 190, 20, 495, 0xff981f, 1, 1, 1, 'Magic'], [3, 0, 0, 5, 5, 0xff0000, 128, 1]]],
    [149, [[2, 16, 8, 6685, 1]]],
    ['junk'],
  ])!;
  assert.deepEqual([...side.keys()], [218, 149]);
  assert.deepEqual(side.get(218)![0], { k: 'sprite', x: 10, y: 12, w: 24, h: 24, sprite: 15, opacity: 0 });
  assert.equal((side.get(218)![1] as { text: string }).text, 'Magic');
  assert.deepEqual(side.get(149)![0], { k: 'item', x: 16, y: 8, id: 6685, qty: 1 });
});

test('side tabs carry over ticks without a change', () => {
  const a = applyHudPatch(EMPTY_HUD, { side: [[320, [[0, 1, 1, 62, 30, 174, 0]]]] } as never);
  const b = applyHudPatch(a, { pray: 0 });
  assert.equal(b.side, a.side);
});

test('side tabs: once recorded, an empty list means the panel was closed', () => {
  assert.equal(EMPTY_HUD.sideSeen, false, 'older recordings: no say, the panel shows');
  const open = applyHudPatch(EMPTY_HUD, { side: [[149, [[2, 16, 8, 6685, 1]]]] } as never);
  const closed = applyHudPatch(open, { side: [] } as never);
  assert.equal(closed.sideSeen, true);
  assert.equal(closed.side.size, 0);
  assert.equal(applyHudPatch(closed, { pray: 0 }).sideSeen, true);
});

test('whole interface: groups by "w" + group, closed ones dropped, canvas and draw order kept', () => {
  const a = applyHudPatch(EMPTY_HUD, { w164: [[3, 0, 0, 10, 10, 0xff0000, 0, 1]], w149: [[2, 600, 300, 995, 7]], wo: [164, 149], cv: [914, 539] } as never);
  assert.deepEqual(a.ui, { canvas: [914, 539], order: [164, 149] });
  assert.deepEqual([...a.side.keys()].sort(), [149, 164]);
  const b = applyHudPatch(a, { w149: [], wo: [164] } as never);
  assert.equal(b.side.has(149), false, 'the inventory closed');
  assert.deepEqual(b.ui!.canvas, [914, 539], 'canvas carries over');
  const huge = applyHudPatch(EMPTY_HUD, { cv: [1e9, 1e9], w1: [[3, 1e9, -1e9, 1e9, 1e9, 0, 0, 1]] } as never);
  assert.deepEqual(huge.ui!.canvas, [3840, 2160], 'untrusted sizes are capped');
  const box = huge.side.get(1)![0] as { x: number; w: number };
  assert.equal(box.x, 4096);
  assert.equal(box.w, 4096);
});

test('whole interface: drawn as recorded, placed and scaled onto the canvas', () => {
  const st = applyHudPatch(EMPTY_HUD, { w164: [[3, 2, 3, 4, 5, 0x00ff00, 0, 1]], wo: [164], cv: [20, 10] } as never);
  const assets = new HudAssets({ store: { holds: () => false } } as never);
  const regions = renderHudRegions({ state: st, xp: [] }, { width: 40, height: 20, scale: 2, tab: 'inventory', assets, place: { x: 0, y: 0 } }, 0);
  // A layer as big as what it holds, placed at its recorded spot scaled (the canvas fits exactly: nothing moves).
  const ui = regions.find((r) => r.surface.width === 4)!;
  assert.ok(ui, 'the box layer');
  assert.deepEqual([ui.x, ui.y], [4, 6]);
  const px = (x: number, y: number) => ui.surface.data[(y * 4 + x) * 4 + 1];
  assert.equal(px(1, 1), 255, 'inside the box');
});

test('a piece the client had not laid out yet (-1, -1) stays where it last drew', () => {
  const bg = [0, 0, 374, 519, 142, 1017, 0];
  let st = applyHudPatch(EMPTY_HUD, { w162: [[3, 5, 5, 0, 0, 0, 0, 0], bg] } as never);
  st = applyHudPatch(st, { w162: [[3, 5, 5, 0, 0, 0, 0, 0], [3, 6, 6, 2, 2, 0, 0, 1], [0, -1, -1, 519, 142, 1017, 0], [0, -1, -1, 9, 9, 77, 0]] } as never);
  const l = st.side.get(162)!;
  assert.deepEqual(l.find((it) => 'sprite' in it && it.sprite === 1017)!.y, 374);
  assert.equal(l.some((it) => 'sprite' in it && it.sprite === 77), false);
});

test('a sprite a layer above cuts to some rows keeps them', () => {
  const items = parseUiItems([[0, 10, 20, 26, 26, 1059, 0, 30, 33], [0, 10, 20, 26, 26, 1070, 0]]);
  assert.deepEqual((items[0] as { rows?: unknown }).rows, [30, 33]);
  assert.equal((items[1] as { rows?: unknown }).rows, undefined);
});

test('only the open side tab is drawn', () => {
  assert.equal(closedTab(218, 3), true);
  assert.equal(closedTab(149, 3), false);
  assert.equal(closedTab(218, 6), false);
  assert.equal(closedTab(162, 3), false);
  assert.equal(closedTab(116, -1), true);
});
