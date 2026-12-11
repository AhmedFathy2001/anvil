import assert from 'node:assert/strict';
import { test } from 'node:test';

import { CYCLE_MS, type SeqTiming } from '../src/lib/replay3d/actors';
import { parseLocAnims, recordedLocAnimAt, recordedLocAnims, recordedLocCycles, recordedLocSeqs } from '../src/lib/replay3d/locAnims';
import { replayNeedsAll, type DynamicLoc } from '../src/lib/replay3d/planner';
import { locFrameAt } from '../src/lib/replay3d/three/dynamicLocs';
import { assembleWindow, type LooseReplay } from '../src/lib/replaySessionRules';

const frame = (ms: number, ui: Record<string, unknown> | null = null) => [ms, 0, [], [], [], ui, 0];
const head: DynamicLoc = { id: 29881, x: 10729, y: 5548, plane: 0, type: 10, rotation: 1 };
const times = (n: number) => Array.from({ length: n }, (_, i) => i * 600);

test('loc anims: parses 5-tuples, drops broken ones', () => {
  assert.deepEqual(parseLocAnims([10729, 5548, 0, 7345, 3, 1, 2, 9, 5, 0, 1, 2, 0, -1, 0, 1, 2, 0, 'x', 0]), [
    { x: 10729, y: 5548, plane: 0, seq: 7345, frame: 3 },
    { x: 1, y: 2, plane: 0, seq: -1, frame: 0 },
  ]);
  assert.deepEqual(parseLocAnims(null), []);
  assert.deepEqual(parseLocAnims([1, 2, 0, -5, 0]), []);
});

test('loc anims: an older recording has none, so playback infers as before', () => {
  const frames = [frame(0, { dl: [29881, 10729, 5548, 0, 74] }), frame(600, { snd: [] }), frame(1200)];
  assert.equal(recordedLocAnims(frames, times(3)).size, 0);
  assert.deepEqual(recordedLocSeqs(frames), []);
  assert.equal(recordedLocAnimAt(new Map(), head, 1200), null);
});

test('loc anims: each entry drives its spot until the next; before the first, none', () => {
  const frames = [frame(0), frame(600), frame(1200, { la: [10729, 5548, 0, 7345, 2] }), frame(1800), frame(2400, { la: [10729, 5548, 0, -1, 0, 1, 1, 0, 7336, 0] })];
  const m = recordedLocAnims(frames, times(5));
  assert.equal(recordedLocAnimAt(m, head, 600), null);
  assert.deepEqual(recordedLocAnimAt(m, head, 1200), { at: 1200, seq: 7345, frame: 2 });
  assert.deepEqual(recordedLocAnimAt(m, head, 2000), { at: 1200, seq: 7345, frame: 2 });
  // Stopped: its plain model.
  assert.deepEqual(recordedLocAnimAt(m, head, 2400), { at: 2400, seq: -1, frame: 0 });
  // Another plane, another spot.
  assert.equal(recordedLocAnimAt(m, { ...head, plane: 1 }, 2400), null);
  assert.deepEqual(recordedLocSeqs(frames).sort(), [7336, 7345]);
});

test('loc anims: an entry given before the loc came is not its own', () => {
  const m = recordedLocAnims([frame(0, { la: [10729, 5548, 0, 7335, 0] }), frame(600), frame(1200)], times(3));
  assert.equal(recordedLocAnimAt(m, { ...head, since: 600 }, 1200), null);
  assert.ok(recordedLocAnimAt(m, { ...head, since: 0 }, 1200));
  assert.ok(recordedLocAnimAt(m, head, 1200));
});

test('loc anims: plays from the recorded frame, then on and round as the loc animation loops', () => {
  // Four frames of 2, 3, 4, 5 cycles; loops back over its last two.
  const tm: SeqTiming = { lengths: [2, 3, 4, 5], frameStep: 2, maxLoops: 99, looping: true };
  const e = { at: 1200, seq: 1, frame: 2 };
  assert.equal(locFrameAt(tm, recordedLocCycles(e, tm, 1200)), 2);
  assert.equal(locFrameAt(tm, recordedLocCycles(e, tm, 1200 + 3 * CYCLE_MS)), 2);
  assert.equal(locFrameAt(tm, recordedLocCycles(e, tm, 1200 + 4 * CYCLE_MS)), 3);
  // Past its end (cycle 14): back to frame 2.
  assert.equal(locFrameAt(tm, recordedLocCycles(e, tm, 1200 + 9 * CYCLE_MS)), 2);
  // A frame past the end is held to the last.
  assert.equal(locFrameAt(tm, recordedLocCycles({ ...e, frame: 40 }, tm, 1200)), 3);
  // One that plays once rests after.
  const once: SeqTiming = { lengths: [2, 2], frameStep: -1, maxLoops: 1, looping: false };
  assert.equal(locFrameAt(once, recordedLocCycles({ ...e, frame: 1 }, once, 1200 + 5 * CYCLE_MS)), -1);
});

test('loc anims: their animations are fetched with the scene', () => {
  const me = ['me', -1, 3162 << 7, 3496 << 7, 0, -1, 808, -1, -1, -1, null, null, 0, null, null, null];
  const needs = replayNeedsAll([[0, 0, [me], [], [], { dl: [26185, 3162, 3496, 0, 10], la: [3162, 3496, 0, 7345, 0] }, 0]] as never, undefined);
  assert.ok(needs.seqIds.includes(7345));
});

test('loc anims: a cut drops the ones before it, keeps its first tick own and later ones', () => {
  const a: LooseReplay = {
    v: 1,
    frames: [frame(1000, { dl: [1, 2, 3, 0, 10], la: [2, 3, 0, 7345, 0] }), frame(1600, { la: [2, 3, 0, 7336, 0] }), frame(2200), frame(2800, { la: [2, 3, 0, -1, 0] })],
    looks: {},
  };
  const r = assembleWindow([a], 2000, 3000)!;
  assert.deepEqual(r.frames[0][5], { dl: [1, 2, 3, 0, 10] });
  assert.deepEqual((r.frames[1][5] as { la: unknown }).la, [2, 3, 0, -1, 0]);
  const own = assembleWindow([a], 1600, 3000)!;
  assert.deepEqual((own.frames[0][5] as { la: unknown }).la, [2, 3, 0, 7336, 0]);
});
