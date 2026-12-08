import { test } from 'node:test';
import assert from 'node:assert/strict';

import { layoutInterface, placeWidget, type Widget } from '../src/lib/replay3d/hud/widgets.ts';

const W = (id: number, parent: number, x: number, y: number, width: number, height: number, modes: [number, number, number, number]): Widget =>
  ({ id, parent, x, y, width, height, xMode: modes[0], yMode: modes[1], widthMode: modes[2], heightMode: modes[3], type: 0, hidden: false }) as Widget;

test('positions: from the start, centred, from the end; sizes: absolute, parent minus, share', () => {
  const p = { x: 0, y: 0, w: 914, h: 539 };
  assert.deepEqual(placeWidget(W(1, -1, 0, 0, 211, 207, [2, 0, 0, 0]), p), { x: 703, y: 0, w: 211, h: 207 }, 'minimap box at the top right');
  assert.deepEqual(placeWidget(W(2, -1, 0, 0, 519, 165, [0, 2, 0, 0]), p), { x: 0, y: 374, w: 519, h: 165 }, 'chatbox at the bottom left');
  assert.deepEqual(placeWidget(W(3, -1, 4, 0, 0, 0, [1, 1, 1, 1]), p), { x: 4, y: 0, w: 914, h: 539 });
  assert.deepEqual(placeWidget(W(4, -1, 0, 0, 8192, 16384, [0, 0, 2, 2]), p), { x: 0, y: 0, w: 457, h: 539 });
});

test('children sit inside their parent; a mounted interface sits inside its mount', () => {
  const g = new Map([[1 << 16, W(1 << 16, -1, 0, 0, 211, 207, [2, 0, 0, 0])], [(1 << 16) | 1, W((1 << 16) | 1, 1 << 16, 6, 8, 152, 152, [2, 0, 0, 0])]]);
  const orbs = new Map([[2 << 16, W(2 << 16, -1, 10, 103, 57, 34, [0, 0, 0, 0])]]);
  const r = layoutInterface(g, { x: 0, y: 0, w: 914, h: 539 }, new Map([[1 << 16, orbs]]));
  assert.deepEqual(r.get((1 << 16) | 1), { x: 703 + 211 - 152 - 6, y: 8, w: 152, h: 152 });
  assert.deepEqual(r.get(2 << 16), { x: 713, y: 103, w: 57, h: 34 });
});
