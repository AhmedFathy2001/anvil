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
