import { test } from 'node:test';
import assert from 'node:assert/strict';

import { ALL_LEVELS, drawLevel, roofsHiddenByTick, UNDER_ROOF } from '../src/lib/replay3d/roofs.ts';

/** A 20 x 20 scene with a roofed house over x 8-11, y 8-11 on level 0. */
function scene() {
  const flags = Array.from({ length: 4 }, () => Array.from({ length: 20 }, () => new Uint8Array(20)));
  for (let x = 8; x <= 11; x++) for (let y = 8; y <= 11; y++) flags[0][x][y] = UNDER_ROOF;
  return { sizeX: 20, sizeY: 20, tileRenderFlags: flags };
}

test('"Hide roofs" on: only up to the player\'s level, anywhere', () => {
  assert.equal(drawLevel(scene(), 0, [2, 2], [2, 0], 380, true), 0);
  assert.equal(drawLevel(scene(), 1, [2, 2], [2, 0], 380, true), 1);
});

test('off: every level outside, the player\'s own level under a roof', () => {
  assert.equal(drawLevel(scene(), 0, [2, 2], [2, 0], 380, false), ALL_LEVELS);
  assert.equal(drawLevel(scene(), 0, [9, 9], [9, 2], 380, false), 0);
});

test('off, camera low: a roof between the camera and the player hides the levels above', () => {
  // Player just north of the house, camera south of it looking over it.
  assert.equal(drawLevel(scene(), 0, [9, 13], [9, 4], 300, false), 0);
  // Looking steeply down (pitch 310 and up) only the player's own tile counts.
  assert.equal(drawLevel(scene(), 0, [9, 13], [9, 4], 320, false), ALL_LEVELS);
  // A line that misses the house.
  assert.equal(drawLevel(scene(), 0, [2, 13], [2, 4], 300, false), ALL_LEVELS);
  // A diagonal line through a corner of it.
  assert.equal(drawLevel(scene(), 0, [14, 14], [5, 5], 300, false), 0);
});

test('off, camera low and outside the scene: the player\'s level', () => {
  assert.equal(drawLevel(scene(), 0, [2, 2], [-3, 2], 300, false), 0);
});

test('the setting comes from the interface patch\'s rf, held between ticks; without it the fallback', () => {
  const f = (rf: number[] | null) => [0, 0, [], [], [], rf ? { rf } : null];
  assert.deepEqual(roofsHiddenByTick([f(null), f([0, 0]), f(null), f([1, 0]), f([0, 1])]), [true, false, false, true, true]);
  assert.deepEqual(roofsHiddenByTick([f(null)], false), [false]);
});

test('culling looks at the floor under the player, not the plane\'s mean (a raid room in a void)', async () => {
  const { focusGround } = await import('../src/lib/replay3d/three/culling.ts');
  const n = 8;
  const grid = (v: number) => Array.from({ length: n }, () => new Int32Array(n).fill(v));
  // Plane 3: a room's floor at -2400 (one tile of it here) in a void at 0.
  const tileHeights = [grid(0), grid(-800), grid(-1600), grid(0)];
  tileHeights[3][4][4] = -2400;
  const flags = [grid(0), grid(0), grid(0), grid(0)];
  const scene = { sizeX: n, sizeY: n, levels: 4, tileHeights, tileRenderFlags: flags };
  const map = { scene, groundY: 0 } as never;
  assert.equal(focusGround(map, { plane: 3, tile: [4, 4], hidden: true }), 2400 / 128);
  assert.equal(focusGround(map, null), 0, 'no player: the map\'s middle');
  assert.equal(focusGround(map, { plane: 1, tile: [-1, -1], hidden: true }), 0, 'player off the map');
  // On a bridge the player stands on the level above.
  flags[1][2][2] = 2;
  assert.equal(focusGround(map, { plane: 1, tile: [2, 2], hidden: true }), 1600 / 128);
});
