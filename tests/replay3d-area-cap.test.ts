// Run: npx tsx --test tests/replay3d-area-cap.test.ts. A replay can only make the viewer build and fetch
// so many maps: distinct instance layouts and places are capped, past the cap a tick gets no map (never
// another place's), and the places' maps are fetched a few at a time, nearest the start first.
import { test } from 'node:test';
import assert from 'node:assert/strict';

import { INSTANCE_CHUNKS, MAX_INSTANCE_TEMPLATES, TOO_MANY_INSTANCES, instanceOverlaps, instancesByTick, packChunk } from '../src/lib/replay3d/instance.ts';
import { SCENE_AREAS_MAX, areasByNearness, inTurns, sceneAreas, type ReplayActor } from '../src/lib/replay3d/planner.ts';

const N = INSTANCE_CHUNKS * INSTANCE_CHUNKS;
const A = (x: number, y: number, plane = 1): ReplayActor => ['me', -1, x << 7, y << 7, plane, -1, 808, -1, -1, -1];

/** An `it` as the plugin sends it, every chunk from template chunk (x0 + cx, y0 + cy). */
function rawInstance(baseX: number, baseY: number, x0: number, y0: number): unknown {
  const out: number[][] = [];
  for (let p = 0; p < 4; p++) {
    const a = new Array<number>(N).fill(-1);
    for (let cx = 0; cx < INSTANCE_CHUNKS; cx++) for (let cy = 0; cy < INSTANCE_CHUNKS; cy++) a[cx * INSTANCE_CHUNKS + cy] = packChunk({ plane: p, chunkX: x0 + cx, chunkY: y0 + cy, rotation: 0 });
    out.push(a);
  }
  return [baseX, baseY, out];
}

/** `count` distinct layouts in turn (two ticks each), then the first again. */
function manyLayouts(count: number): unknown[] {
  const frames: unknown[] = [];
  for (let k = 0; k < count; k++) {
    const bx = 6400 + (k % 40) * 104;
    const by = 9000 + Math.floor(k / 40) * 104;
    frames.push([k * 1200, 1, [A(bx + 52, by + 52)], [], [], { it: rawInstance(bx, by, 400 + k, 600) }]);
    frames.push([k * 1200 + 600, 1, [A(bx + 53, by + 52)], [], []]);
  }
  frames.push([count * 1200, 1, [A(6400 + 52, 9000 + 52)], [], [], { it: rawInstance(6400, 9000, 400, 600) }]);
  return frames;
}

test('area cap: distinct instance layouts past the cap are none of them (no map, no stand-in)', () => {
  const count = MAX_INSTANCE_TEMPLATES + 6;
  const by = instancesByTick(manyLayouts(count) as never);
  const keys = new Set(by.filter((t) => t && t !== TOO_MANY_INSTANCES).map((t) => t!.key));
  assert.equal(keys.size, MAX_INSTANCE_TEMPLATES, 'no more layouts held than the cap');
  assert.equal(by[2 * MAX_INSTANCE_TEMPLATES], TOO_MANY_INSTANCES, 'the first layout past the cap');
  assert.equal(by[2 * count - 1], TOO_MANY_INSTANCES);
  assert.equal(by[2 * count], by[0], 'a layout met before the cap is still itself');
  // The stand-in is nowhere: no map is built from it and it overlaps no place.
  assert.equal(instanceOverlaps(TOO_MANY_INSTANCES, { baseX: 0, baseY: 0, sizeX: 1 << 15, sizeY: 1 << 15 }), false);
  assert.ok(TOO_MANY_INSTANCES.chunks.every((p) => p.every((c) => c === -1)));
});

test('area cap: a raid of up to the cap is one place per layout, past it ticks have no map and are counted', () => {
  const ok = sceneAreas(manyLayouts(SCENE_AREAS_MAX) as never, {});
  assert.equal(ok.areas.length, SCENE_AREAS_MAX);
  assert.equal(ok.capped, 0);
  assert.ok(ok.byTick.every((a) => a >= 0));

  const count = SCENE_AREAS_MAX + 6;
  const { areas, byTick, capped } = sceneAreas(manyLayouts(count) as never, {});
  assert.equal(areas.length, SCENE_AREAS_MAX, 'never more maps than the cap');
  assert.equal(capped, 2 * (count - SCENE_AREAS_MAX));
  for (let k = 0; k < count; k++) {
    const want = k < SCENE_AREAS_MAX ? k : -1;
    assert.deepEqual([byTick[2 * k], byTick[2 * k + 1]], [want, want], `layout ${k}`);
  }
  assert.equal(byTick[2 * count], 0, 'back to the first layout: its own map again');
  // No place holds a layout past the cap.
  for (const a of areas) assert.ok(a.instances.every((t) => t !== TOO_MANY_INSTANCES));
});

test('area cap: open-world places past the cap get no map either', () => {
  const frames: unknown[] = [];
  const count = SCENE_AREAS_MAX + 3;
  for (let k = 0; k < count; k++) frames.push([k * 600, 0, [A(3000 + (k % 30) * 200, 3000 + Math.floor(k / 30) * 200, 0)], [], []]);
  frames.push([count * 600, 0, [A(3000, 3000, 0)], [], []]);
  const { areas, byTick, capped } = sceneAreas(frames as never, {});
  assert.equal(areas.length, SCENE_AREAS_MAX);
  assert.equal(capped, 3);
  assert.deepEqual(byTick.slice(SCENE_AREAS_MAX, count), [-1, -1, -1]);
  assert.equal(byTick[count], 0, 'a place met before the cap is used again');
});

test('area cap: places are fetched nearest the shown tick first, before or after', () => {
  //             tick: 0  1  2  3  4  5  6  7  8
  const byTick = [0, 0, 1, 1, 2, -1, 3, 3, 0];
  assert.deepEqual(areasByNearness(byTick, 4, 4), [2, 1, 3, 0]);
  assert.deepEqual(areasByNearness(byTick, 4, 0), [0, 1, 2, 3]);
  assert.deepEqual(areasByNearness(byTick, 5, 0), [0, 1, 2, 3, 4], 'a place never met comes last');
});

test('area cap: maps are fetched a few at a time, in order, and stop when the page leaves', async () => {
  let running = 0;
  let most = 0;
  const started: number[] = [];
  const items = Array.from({ length: 9 }, (_, i) => i);
  await inTurns(items, 2, async (i) => {
    started.push(i);
    running++;
    most = Math.max(most, running);
    await new Promise((r) => setTimeout(r, 2 + (i % 3)));
    running--;
  });
  assert.equal(most, 2, 'never more than the limit at once');
  assert.deepEqual(started, items, 'started nearest first');

  const ac = new AbortController();
  const ran: number[] = [];
  await inTurns(items, 2, async (i) => {
    ran.push(i);
    if (i === 2) ac.abort();
    await new Promise((r) => setTimeout(r, 1));
  }, ac.signal);
  assert.ok(ran.length <= 4, `stopped soon after the abort (${ran.length} started)`);

  await assert.rejects(inTurns([1, 2, 3], 2, async (i) => { if (i === 2) throw new Error('boom'); }), /boom/);
});
