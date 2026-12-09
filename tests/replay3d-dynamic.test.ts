import assert from 'node:assert/strict';
import { test } from 'node:test';

import { buildTileGfx } from '../src/lib/replay3d/effects';
import { parseDynamicLocs, parseGroundItems, replayNeedsAll } from '../src/lib/replay3d/planner';

test('objects that came after the map loaded: parsed from the flat list, bad entries dropped', () => {
  // config 10 = type 10, rotation 0; 0x4a = type 10, rotation 1.
  const l = parseDynamicLocs([26185, 3162, 3496, 0, 10, 1, 2, 3, 9, 0, 1530, 3200, 3200, 1, 0x4a, 7]);
  assert.deepEqual(l, [
    { id: 26185, x: 3162, y: 3496, plane: 0, type: 10, rotation: 0 },
    { id: 1530, x: 3200, y: 3200, plane: 1, type: 10, rotation: 1 },
  ]);
  assert.deepEqual(parseDynamicLocs('x'), []);
  assert.equal(parseDynamicLocs(new Array(5 * 600).fill(1)).length, 500);
});

test('ground items parsed; their ids and the locs reach the replay needs', () => {
  assert.deepEqual(parseGroundItems([995, 1000, 3163, 3496, 0, 526, 1.5, 1, 1, 0]), [{ id: 995, qty: 1000, x: 3163, y: 3496, plane: 0 }]);
  const me = ['me', -1, 3162 << 7, 3496 << 7, 0, -1, 808, -1, -1, -1, null, null, 0, null, null, null];
  const needs = replayNeedsAll([[0, 0, [me], [], [], { dl: [26185, 3162, 3496, 0, 10], gi: [995, 5, 3163, 3496, 0], gfx: [[369, 0, 0, 0, 0]] }, 0]] as never, undefined);
  assert.deepEqual(needs.locIds, [26185]);
  assert.deepEqual(needs.objIds, [995]);
  assert.ok(needs.spotAnimIds.includes(369));
});

test('tile graphics: still shots from when they start, as long as their animation', () => {
  const frames = [
    [0, 0, [], [], [], null, 0],
    [600, 0, [], [], [], { gfx: [[369, 1000, 2000, 0, 15], 'bad', [-1, 0, 0, 0, 0]] }, 30],
  ];
  const s = buildTileGfx(frames as unknown[][], [0, 600], () => 30);
  assert.equal(s.length, 1);
  assert.deepEqual([s[0].id, s[0].fromX, s[0].toY, s[0].start, s[0].end, s[0].still], [369, 1000, 2000, 900, 1500, true]);
});
