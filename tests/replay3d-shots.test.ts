// Run: npx tsx --test tests/replay3d-shots.test.ts (pure: no database, no cache, no WebGL).
import { test } from 'node:test';
import assert from 'node:assert/strict';

import { buildTimeline, CYCLE_MS, TICK_MS } from '../src/lib/replay3d/actors.ts';
import { attachShots, buildShots, projectileAt, SHOT_DELAY_CYCLES, shotEuler, timeShots } from '../src/lib/replay3d/effects.ts';
import type { ReplayActor } from '../src/lib/replay3d/planner.ts';

const A = (key: string, x: number, y: number, anim = -1): ReplayActor => [key, -1, x * 128 + 64, y * 128 + 64, 0, anim, 808, -1, -1, 0];
type F = [number, number, ReplayActor[], unknown[], unknown[]];
const DELAY = SHOT_DELAY_CYCLES * CYCLE_MS;

/** Where a model's nose (its front, the client's -z) points after the shot's turn, in scene axes (x east, y up, z south). */
function nose(turn: { x: number; y: number }): [number, number, number] {
  // Model front in scene axes is +z (the client's -z, flipped). Pitch about x, then heading about y.
  const y1 = -Math.sin(turn.x);
  const z1 = Math.cos(turn.x);
  return [z1 * Math.sin(turn.y), y1, z1 * Math.cos(turn.y)];
}

test('shots leave as the attack releases, not as it starts', () => {
  // The archer starts its attack at tick 1; the arrow is seen spawning the same tick.
  const frames: F[] = [
    [0, 0, [A('a', 10, 10), A('t', 15, 10)], [], []],
    [600, 0, [A('a', 10, 10, 426), A('t', 15, 10)], [], [[28, 'a', 't', 10, 10, 15, 10, 15]]],
    [1200, 0, [A('a', 10, 10, 426), A('t', 15, 10)], [], []],
  ];
  const tl = buildTimeline(frames, () => 1200);
  const shots = buildShots(frames as unknown as unknown[][], tl.times);
  timeShots(shots, tl);
  assert.equal(shots[0].spawn, 600);
  assert.equal(shots[0].start, 600 + DELAY);
  assert.equal(shots[0].end, 600 + DELAY + 15 * CYCLE_MS, 'the flight keeps its length');
  // Again: nothing moves.
  timeShots(shots, tl);
  assert.equal(shots[0].start, 600 + DELAY);
});

test('a shot seen a tick after its attack started leaves that much sooner', () => {
  const frames: F[] = [
    [0, 0, [A('a', 10, 10, 7521), A('t', 15, 10)], [], []],
    [600, 0, [A('a', 10, 10, 7521), A('t', 15, 10)], [], [[1099, 'a', 't', 10, 10, 15, 10, 23]]],
  ];
  const tl = buildTimeline(frames, () => 2400);
  const shots = buildShots(frames as unknown as unknown[][], tl.times);
  timeShots(shots, tl);
  assert.equal(shots[0].start, DELAY, 'the attack began at 0');
  // An animation older than two ticks isn't the attack: count from the spawn.
  const late: F[] = [
    [0, 0, [A('a', 10, 10, 7521)], [], []],
    [600, 0, [A('a', 10, 10, 7521)], [], []],
    [1200, 0, [A('a', 10, 10, 7521)], [], []],
    [1800, 0, [A('a', 10, 10, 7521)], [], [[1099, 'a', null, 10, 10, 15, 10, 23]]],
  ];
  const tl2 = buildTimeline(late, () => 99999);
  const s2 = buildShots(late as unknown as unknown[][], tl2.times);
  timeShots(s2, tl2);
  assert.equal(s2[0].start, 1800 + DELAY);
});

test('a shot without a source leaves the default delay after it spawned; with one, from where the source stood', () => {
  const frames: F[] = [
    [0, 0, [A('a', 10, 10, 426)], [], [[1, null, null, 40, 40, 41, 41, 10], [2, 'a', null, 10, 10, 12, 10, 10]]],
    [600, 0, [A('a', 13, 10, 426)], [], []],
  ];
  const tl = buildTimeline(frames, () => 1200);
  const shots = buildShots(frames as unknown as unknown[][], tl.times);
  attachShots(shots, tl);
  timeShots(shots, tl);
  assert.equal(shots[0].start, DELAY);
  assert.equal(shots[0].launchX, undefined);
  assert.equal(shots[1].launchX, 10 * 128 + 64, 'the start stays where the archer was, though it walks on');
  assert.equal(shots[1].launchY, 10 * 128 + 64);
});

test('still graphics keep their time', () => {
  const tl = buildTimeline([[0, 0, [], [], []]], () => 600);
  const still = { id: 1, fromKey: null, toKey: null, fromX: 0, fromY: 0, toX: 0, toY: 0, start: 100, end: 200, cycles: 5, still: true };
  timeShots([still], tl);
  assert.equal(still.start, 100);
  assert.equal(TICK_MS, 600);
});

test('projectiles follow a target that moves: they land where it is at the end', () => {
  const end = projectileAt(0, 0, 1280, 640, 0, 0, 30, 30);
  assert.equal(Math.round(end.x), 1280);
  assert.equal(Math.round(end.y), 640);
  // Partway, the path bends toward the new spot.
  const mid = projectileAt(0, 0, 1280, 640, 0, 0, 30, 15);
  assert.ok(mid.y > 0 && mid.y < 640);
});

test('projectiles leave at the slope angle and arc under 3/4 of a tile over five tiles', () => {
  // Slope 16 is 16/256 of a turn: 22.5°, 128 client angle units.
  assert.equal(Math.round(projectileAt(0, 0, 640, 0, 0, 0, 25, 0).pitch), 128);
  let top = -Infinity;
  for (let c = 0; c <= 25; c++) {
    const p = projectileAt(0, 0, 640, 0, 0, 0, 25, c);
    const straight = 172 + ((124 - 172) * c) / 25;
    top = Math.max(top, p.h - straight);
  }
  assert.ok(top > 0 && top < 96, `arc height ${top}`);
});

test('the model lies along its flight: nose up while it climbs, down as it falls, toward the target', () => {
  const rising = shotEuler(projectileAt(0, 0, 1280, 0, 0, 0, 40, 2));
  const [ex, ey, ez] = nose(rising);
  assert.ok(ex > 0.8, 'heading east');
  assert.ok(ey > 0.2, 'nose up');
  assert.ok(Math.abs(ez) < 1e-6);
  const falling = nose(shotEuler(projectileAt(0, 0, 1280, 0, 0, 0, 40, 38)));
  assert.ok(falling[1] < -0.2, 'nose down');
  // North (+y in the world) is -z in the scene.
  const north = nose(shotEuler(projectileAt(0, 0, 0, 1280, 0, 0, 40, 20)));
  assert.ok(north[2] < -0.9);
});

test("a recorded shot at a tile lands on it, and one dropped from overhead isn't thrown by whoever stands by", () => {
  // Olm's falling crystal: from beside the player to the player's tile, 1000 units up, no target (a tile).
  // A player's own bolt, recorded the same way but from where they stand, still leaves from them.
  const frames = [
    [0, 0, [A('me', 10, 10), A('p', 20, 20, 426), A('t', 24, 20)], [], [], null, 100],
    [600, 0, [A('me', 11, 10), A('p', 20, 20, 426), A('t', 24, 20)], [], [[1352, null, null, 10, 9, 10, 10, 60, 130, 190, 10, 1000, 0, 64], [27, null, null, 20, 20, 24, 20, 30, 130, 160, 16, 172, 124, 64]], null, 130],
    [1200, 0, [A('me', 12, 10), A('p', 20, 20), A('t', 24, 20)], [], [], null, 160],
  ];
  const tl = buildTimeline(frames as never, () => 1200);
  const shots = buildShots(frames as unknown as unknown[][], tl.times);
  attachShots(shots, tl);
  assert.equal(shots[0].toKey, null, 'lands on its tile, not on the player walking off it');
  assert.equal(shots[0].fromKey, null, 'falls from the ceiling, not from the player beside it');
  assert.equal(shots[1].fromKey, 'p');
  assert.equal(shots[1].toKey, null, 'its recorded target was a tile');
});
