import { test } from 'node:test';
import assert from 'node:assert/strict';

import { applyHudPatch, EMPTY_HUD, parseSide, parseUiItems } from '../src/lib/replay3d/hud/state.ts';
import { closedTab, equipmentTab, HudAssets, renderHudRegions } from '../src/lib/replay3d/hud/draw.ts';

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

for (const minimapAfter of [false, true])
test(`an interface model is drawn in its place: what the client draws after it goes over it${minimapAfter ? ' (under the minimap)' : ''}`, () => {
  // A box, a model, then a box over the model (the raids reward's items over its chest); drawn before the
  // minimap, the interface is its own layers under it.
  const w539 = [[3, 0, 0, 4, 4, 0xff0000, 0, 1], [5, 2, 2, 4, 4, 1, 7, -1, 0, 0, 0, 500], [3, 6, 6, 4, 4, 0x00ff00, 0, 1]];
  const st = applyHudPatch(EMPTY_HUD, (minimapAfter ? { w539, w160: [[0, 12, 12, 4, 4, 1178, 0]], wo: [539, 160], cv: [20, 20] } : { w539, wo: [539], cv: [20, 20] }) as never);
  const assets = new HudAssets({ store: { holds: () => false } } as never);
  const pad = 64;
  const sprite = { width: 4 + 2 * pad, height: 4 + 2 * pad, pixels: new Int32Array((4 + 2 * pad) ** 2).fill(0x0000ff) };
  (assets as unknown as { widgetModels: unknown }).widgetModels = { sprite: () => sprite };
  const regions = renderHudRegions({ state: st, xp: [] }, { width: 20, height: 20, scale: 1, tab: 'inventory', assets, place: { x: 0, y: 0 } }, 0);
  const model = regions.findIndex((r) => r.surface.width === sprite.width);
  assert.ok(model > 0, 'the model is drawn, after the layer under it');
  const green = (r: (typeof regions)[number]) => r.surface.data.some((v, i) => i % 4 === 1 && v === 255);
  const red = (r: (typeof regions)[number]) => r.surface.data.some((v, i) => i % 4 === 0 && v === 255);
  assert.ok(regions.slice(0, model).some(red), 'the first box under the model');
  assert.ok(!regions.slice(0, model).some(green), 'the second box not under it');
  assert.ok(regions.slice(model + 1).some(green), 'the second box over it');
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

/**
 * The equipment tab (interface 387) as the client drew it, recorded on beta session 2 (resizable
 * modern, panel at 698, 239), with Dizana's quiver worn (its ammo slot, 816, 245, holds 3072 arrows).
 */
const RECORDED_387 = [[0, 705, 449, 9, 9, 913, 0], [0, 736, 449, 9, 9, 914, 0], [0, 705, 480, 9, 9, 915, 0], [0, 736, 480, 9, 9, 916, 0], [0, 705, 458, 9, 22, 917, 0], [0, 714, 449, 22, 9, 918, 0], [0, 736, 458, 9, 22, 919, 0], [0, 714, 480, 22, 9, 920, 0], [0, 750, 449, 9, 9, 913, 0], [0, 781, 449, 9, 9, 914, 0], [0, 750, 480, 9, 9, 915, 0], [0, 781, 480, 9, 9, 916, 0], [0, 750, 458, 9, 22, 917, 0], [0, 759, 449, 22, 9, 918, 0], [0, 781, 458, 9, 22, 919, 0], [0, 759, 480, 22, 9, 920, 0], [0, 795, 449, 9, 9, 913, 0], [0, 826, 449, 9, 9, 914, 0], [0, 795, 480, 9, 9, 915, 0], [0, 826, 480, 9, 9, 916, 0], [0, 795, 458, 9, 22, 917, 0], [0, 804, 449, 22, 9, 918, 0], [0, 826, 458, 9, 22, 919, 0], [0, 804, 480, 22, 9, 920, 0], [0, 840, 449, 9, 9, 913, 0], [0, 871, 449, 9, 9, 914, 0], [0, 840, 480, 9, 9, 915, 0], [0, 871, 480, 9, 9, 916, 0], [0, 840, 458, 9, 22, 917, 0], [0, 849, 449, 22, 9, 918, 0], [0, 871, 458, 9, 22, 919, 0], [0, 849, 480, 22, 9, 920, 0], [0, 775, 280, 36, 124, 172, 0], [0, 719, 359, 36, 45, 172, 0], [0, 831, 359, 36, 45, 172, 0], [0, 754, 322, 78, 36, 173, 0], [0, 769, 283, 48, 36, 173, 0], [0, 775, 245, 36, 36, 170, 0], [2, 777, 247, 28254, 1], [0, 734, 284, 36, 36, 170, 0], [2, 736, 286, 28957, 1], [0, 775, 284, 36, 36, 170, 0], [2, 777, 286, 29801, 1], [0, 719, 323, 36, 36, 170, 0], [2, 721, 325, 29607, 1], [0, 775, 323, 36, 36, 170, 0], [2, 777, 325, 27238, 1], [0, 831, 323, 36, 36, 170, 0], [2, 833, 325, 22322, 1], [0, 775, 363, 36, 36, 170, 0], [2, 777, 365, 27241, 1], [0, 719, 403, 36, 36, 170, 0], [2, 721, 405, 31106, 1], [0, 775, 403, 36, 36, 170, 0], [2, 777, 405, 31097, 1], [0, 831, 403, 36, 36, 170, 0], [2, 833, 405, 28307, 1], [0, 816, 284, 36, 36, 170, 0], [2, 818, 286, 22947, 1], [0, 816, 245, 36, 36, 170, 0], [2, 818, 247, 33595, 3072], [0, 708, 451, 32, 32, 675, 0], [0, 754, 453, 32, 32, 1090, 0], [0, 797, 452, 34, 34, 912, 0], [0, 843, 452, 32, 32, 1343, 0]];

test('equipment tab: drawn without a recording, it is the recorded tab piece for piece (bar the quiver slot, which needs the quiver\'s ammo)', () => {
  const [ox, oy] = [698, 239];
  const recorded = parseUiItems(RECORDED_387).map((it) => ({ ...it, x: it.x - ox, y: it.y - oy }));
  const quiver = (it: { x: number; y: number }) => it.x >= 118 && it.x < 154 && it.y >= 6 && it.y < 42;
  const eq = Array.from({ length: 14 }, () => ({ id: -1, qty: 0 }));
  for (const it of recorded) if (it.k === 'item' && !quiver(it)) {
    const slot = ({ '79,8': 0, '38,47': 1, '79,47': 2, '23,86': 3, '79,86': 4, '135,86': 5, '79,126': 7, '23,166': 9, '79,166': 10, '135,166': 12, '120,47': 13 } as Record<string, number>)[`${it.x},${it.y}`];
    assert.ok(slot !== undefined, `item at ${it.x},${it.y}`);
    eq[slot] = { id: it.id, qty: it.qty };
  }
  const key = (it: object) => JSON.stringify(it);
  const ours = equipmentTab(eq).map(key).sort();
  const theirs = recorded.filter((it) => !quiver(it)).map(key).sort();
  assert.deepEqual(ours, theirs);
  // An empty slot shows its outline in the box.
  const bare = equipmentTab(Array.from({ length: 14 }, () => ({ id: -1, qty: 0 })));
  assert.ok(bare.some((it) => it.k === 'sprite' && it.sprite === 156 && it.x === 79 && it.y === 8));
});
