import { test } from 'node:test';
import assert from 'node:assert/strict';

import { followAreas, nextPlaceChange, placeAt, type BuiltScene, type Replay3DView, type SceneArea } from '../src/lib/replay3d/index.ts';
import type { InstanceTemplate } from '../src/lib/replay3d/instance.ts';

// A raid: room A for ticks 0-9, room B (same area, another instance) for 10-19, then area 1.
const tA = { key: 'A' } as InstanceTemplate;
const tB = { key: 'B' } as InstanceTemplate;
const area = (name: string, inst: (InstanceTemplate | null)[]) => ({ name, instances: inst, bounds: {}, needs: { area: { plane: 0 } } }) as unknown as SceneArea;
const ticks = 30;
const places = {
  areas: [area('raid', Array.from({ length: ticks }, (_, i) => (i < 10 ? tA : i < 20 ? tB : null))), area('bank', Array(ticks).fill(null))],
  byTick: Array.from({ length: ticks }, (_, i) => (i < 20 ? 0 : 1)),
};

test('a place is its area and instance; the next change is found within reach only', () => {
  assert.equal(placeAt(places, 3)!.key, '0:A');
  assert.equal(placeAt(places, 12)!.key, '0:B');
  assert.equal(placeAt(places, 25)!.key, '1:');
  assert.equal(nextPlaceChange(places, 3, 50), 10);
  assert.equal(nextPlaceChange(places, 3, 5), -1);
  assert.equal(nextPlaceChange(places, 12, 50), 20);
  assert.equal(nextPlaceChange(places, 25, 50), -1);
});

const names = (xs: unknown[]) => xs.map((x) => { const b = x as { name: string; inst: string }; return `${b.name}@${b.inst}`; });

/** A view with a fake cache, and builds that take `steps` steps each, logged with the instance in force. */
function rig(steps = 4) {
  const log: string[] = [];
  const cache = { instance: tA as InstanceTemplate | null, setInstance(t: InstanceTemplate | null) { this.instance = t; } };
  const shown: unknown[] = [];
  const warmed: unknown[] = [];
  const disposed: string[] = [];
  const visible: boolean[] = [];
  const view = {
    cache,
    plane: 0,
    map: null,
    renderer: { replaceMap: (m: unknown) => shown.push(m), warmMap: (m: unknown) => (warmed.push(m), true), setMapShown: (v: boolean) => visible.push(v) },
    layerOf: () => 0,
  } as unknown as Replay3DView;
  let tick: (t: number) => void = () => {};
  const playback = { onTick: (cb: (t: number) => void) => ((tick = cb), () => (tick = () => {})) };
  const queue: (() => void)[] = [];
  const build = function* (a: SceneArea): Generator<void, BuiltScene, void> {
    const name = (a as unknown as { name: string }).name;
    for (let i = 0; i < steps; i++) {
      log.push(`${name}@${cache.instance?.key ?? '-'}`);
      yield;
    }
    const geo = { dispose: () => disposed.push(name) };
    return { name, inst: cache.instance?.key ?? '-', chunks: [{ opaque: geo }] } as unknown as BuiltScene;
  };
  return { log, cache, view, shown, warmed, disposed, visible, queue, tick: (t: number) => tick(t), playback, build, run: () => queue.splice(0).forEach((f) => f()) };
}

test('the next room is built ahead in slices with its own instance, then shown at once on the change', () => {
  const r = rig();
  // Every slice takes one step (a 0 ms budget).
  const stop = followAreas(r.view, places, r.playback, 0, () => {}, { ahead: 50, sliceMs: -1, schedule: (f) => r.queue.push(f), build: r.build });
  r.tick(0);
  assert.equal(r.shown.length, 0, 'the first room is the one mounted');
  r.run();
  r.run();
  assert.deepEqual(r.log, ['raid@B', 'raid@B'], 'room B, two slices so far, built with its own instance');
  assert.equal(r.cache.instance?.key, 'A', 'the instance on screen is put back after each slice');
  r.tick(10);
  assert.deepEqual(names(r.shown), ['raid@B'], 'finished on the change and swapped in');
  assert.equal(r.warmed.length, 0, 'not yet on the GPU (it was still being built)');
  assert.equal(r.log.length, 4, 'not built again');
  assert.equal(r.cache.instance?.key, 'B');
  // The bank comes next, built ahead too, then sent to the GPU before it shows.
  while (r.queue.length) r.run();
  assert.deepEqual(names(r.warmed), ['bank@-']);
  r.tick(20);
  assert.deepEqual(names(r.shown), ['raid@B', 'bank@-']);
  assert.equal(r.log.length, 8);
  assert.deepEqual(r.disposed, [], 'what is shown is kept');
  stop();
});

test('a seek past the room built ahead builds where it lands; a failed build ahead is built again when needed', () => {
  const r = rig(2);
  let fail = true;
  const build = function* (a: SceneArea): Generator<void, BuiltScene, void> {
    if (fail) {
      fail = false;
      throw new Error('missing data');
    }
    return yield* r.build(a);
  };
  followAreas(r.view, places, r.playback, 0, () => {}, { ahead: 50, sliceMs: -1, schedule: (f) => r.queue.push(f), build });
  r.tick(0);
  r.run();
  r.tick(10);
  assert.deepEqual(names(r.shown), ['raid@B']);
  r.tick(25);
  assert.deepEqual(names(r.shown), ['raid@B', 'bank@-']);
});

test('a map built ahead and then not shown (a seek elsewhere, or the view closing) lets go of its GPU copy', () => {
  const r = rig(1);
  const stop = followAreas(r.view, places, r.playback, 0, () => {}, { ahead: 50, sliceMs: -1, schedule: (f) => r.queue.push(f), build: r.build });
  r.tick(0);
  while (r.queue.length) r.run();
  assert.deepEqual(names(r.warmed), ['raid@B']);
  // A seek into the bank: room B was never shown.
  r.tick(25);
  assert.deepEqual(r.disposed, ['raid']);
  stop();
  assert.deepEqual(r.disposed, ['raid'], 'nothing else was built ahead');
});

test('ticks past the area cap hide the map and build nothing; back in the same place it shows again as it was', () => {
  const r = rig();
  // Room A, then three ticks with no place (byTick -1), then room A again.
  const capped = { areas: [places.areas[0]], byTick: [0, 0, 0, -1, -1, -1, 0, 0] };
  followAreas(r.view, capped, r.playback, 0, () => {}, { ahead: 50, sliceMs: -1, schedule: (f) => r.queue.push(f), build: r.build });
  r.tick(0);
  assert.equal(r.queue.length, 0, 'nothing to build ahead for the capped ticks');
  r.tick(3);
  assert.deepEqual(r.visible, [false]);
  r.tick(4);
  assert.deepEqual(r.visible, [false], 'hidden once');
  r.tick(6);
  assert.deepEqual(r.visible, [false, true]);
  assert.equal(r.shown.length, 0, 'room A was never built again');
  assert.equal(r.log.length, 0);
});

/** The map the view was mounted with: room A, as the rig's builds make them. */
const mountedA = (r: ReturnType<typeof rig>) => {
  (r.view as { map: unknown }).map = { name: 'raid', inst: 'A', chunks: [{ opaque: { dispose: () => r.disposed.push('raid') } }] };
};

test('keeping places: rooms left and rooms nearby stay built, so seeking back and forth swaps maps and builds nothing', () => {
  const r = rig(1);
  mountedA(r);
  const stop = followAreas(r.view, places, r.playback, 0, () => {}, { ahead: 50, sliceMs: -1, schedule: (f) => r.queue.push(f), build: r.build, keep: 2 });
  r.tick(0);
  while (r.queue.length) r.run();
  // Room B (coming up) then the bank (the next nearest), both built in the background.
  assert.deepEqual(r.log, ['raid@B', 'bank@-']);
  r.tick(25);
  r.tick(12);
  r.tick(3);
  r.tick(25);
  assert.deepEqual(names(r.shown), ['bank@-', 'raid@B', 'raid@A', 'bank@-'], 'each seek swapped in a kept map');
  assert.equal(r.log.length, 2, 'nothing built again');
  assert.deepEqual(r.disposed, []);
  stop();
  assert.equal(r.disposed.length, 2, 'the two kept maps are let go of with the view (the one shown is the view\'s)');
});

test('keeping places: past the cap, the place farthest in time from the playback is let go of', () => {
  const r = rig(1);
  mountedA(r);
  followAreas(r.view, places, r.playback, 0, () => {}, { ahead: 50, sliceMs: -1, schedule: (f) => r.queue.push(f), build: r.build, keep: 1 });
  r.tick(0);
  while (r.queue.length) r.run();
  // Only room B fits: the bank is not built while it is farther than B.
  assert.deepEqual(r.log, ['raid@B']);
  r.tick(25);
  // Room A left behind, B kept: one too many, and A (0-9) is farther from 25 than B (10-19).
  assert.deepEqual(r.disposed, ['raid']);
});

test('a kept map is keyed by place and instance, and serves a view whose replay locs it holds apart', async () => {
  const { builtKey, slotsCover, slotsInside } = await import('../src/lib/replay3d/index.ts');
  const bounds = { baseX: 100, baseY: 200, sizeX: 50, sizeY: 50 };
  assert.equal(builtKey(bounds, tA), builtKey({ ...bounds }, tA));
  assert.notEqual(builtKey(bounds, tA), builtKey(bounds, tB));
  assert.deepEqual([...slotsInside(bounds, new Set(['0,110,210,2', '0,900,900,2']))], ['0,110,210,2']);
  const kept = new Set(['0,110,210,2', '1,120,220,3']);
  assert.ok(slotsCover(kept, new Set(['0,110,210,2'])));
  assert.ok(slotsCover(kept, new Set()));
  assert.ok(!slotsCover(kept, new Set(['0,111,210,2'])));
});

test('the kept maps budget follows the device: less on small memory, a phone at most 128 MB', async () => {
  const { keptBudgetFor, KEPT_BUDGET_LOW, KEPT_BUDGET_MID, KEPT_BUDGET_MAX, KEPT_BUDGET_PHONE } = await import('../src/lib/replay3d/keptBudget.ts');
  const MB = 1 << 20;
  assert.equal(KEPT_BUDGET_LOW, 96 * MB);
  assert.equal(KEPT_BUDGET_PHONE, 128 * MB);
  assert.equal(keptBudgetFor({}), KEPT_BUDGET_MAX);
  assert.equal(keptBudgetFor({ deviceMemory: 8 }), 384 * MB);
  assert.equal(keptBudgetFor({ deviceMemory: 16, screenShort: 1080 }), KEPT_BUDGET_MAX);
  assert.equal(keptBudgetFor({ deviceMemory: 4 }), KEPT_BUDGET_LOW);
  assert.equal(keptBudgetFor({ deviceMemory: 2 }), KEPT_BUDGET_LOW);
  assert.equal(keptBudgetFor({ deviceMemory: 6 }), KEPT_BUDGET_MID);
  // A phone: by its pointer or its screen, never above the phone cap (and lower if its memory says so).
  assert.equal(keptBudgetFor({ deviceMemory: 8, coarsePointer: true }), KEPT_BUDGET_PHONE);
  assert.equal(keptBudgetFor({ screenShort: 390 }), KEPT_BUDGET_PHONE);
  assert.equal(keptBudgetFor({ deviceMemory: 4, coarsePointer: true }), KEPT_BUDGET_LOW);
  assert.equal(keptBudgetFor({ deviceMemory: Number.NaN }), KEPT_BUDGET_MAX);
});
