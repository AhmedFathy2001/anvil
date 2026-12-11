// Run: npx tsx --test tests/replay3d-tween.test.ts (pure: no database, no cache, no WebGL).
import { test } from 'node:test';
import assert from 'node:assert/strict';

import { actorStateAt, buildTimeline, seqFrameAt, seqFramePos, type SeqTiming } from '../src/lib/replay3d/actors.ts';
import type { ReplayActor } from '../src/lib/replay3d/planner.ts';
import { tweenKey, tweenTransforms } from '../src/lib/replay3d/tween.ts';
import { Model } from '../src/lib/replay3d/rs/model/Model.ts';
import { SeqFrame } from '../src/lib/replay3d/rs/model/seq/SeqFrame.ts';
import type { SeqBase } from '../src/lib/replay3d/rs/model/seq/SeqBase.ts';
import { SeqTransformType } from '../src/lib/replay3d/rs/model/seq/SeqTransformType.ts';

const seq = (lengths: number[], frameStep = -1, maxLoops = 99, looping = false): SeqTiming => ({ lengths, frameStep, maxLoops, looping });

test('frame position: the client counter through each frame, and the frame after it', () => {
  const s = seq([3, 2, 5]);
  // The first frame: counter 0 on the cycle the play starts, then 1, 2, 3; moves on past 3.
  assert.deepEqual(pick(seqFramePos(s, 0, false)), [0, 1, 0, 3]);
  assert.deepEqual(pick(seqFramePos(s, 1, false)), [0, 1, 1, 3]);
  assert.deepEqual(pick(seqFramePos(s, 2.5, false)), [0, 1, 2, 3], 'whole cycles: the client steps every 20 ms');
  assert.deepEqual(pick(seqFramePos(s, 3, false)), [0, 1, 3, 3]);
  assert.deepEqual(pick(seqFramePos(s, 4, false)), [1, 2, 1, 2]);
  assert.deepEqual(pick(seqFramePos(s, 10, false)), [2, -1, 5, 5], 'the last frame of an action without a frame step: nothing to tween toward');
  assert.equal(seqFramePos(s, 11, false).frame, -1);
  assert.deepEqual(pick(seqFramePos(s, 10, true)), [2, 0, 5, 5], 'a pose goes round to its first frame');
  assert.deepEqual(pick(seqFramePos(s, 11, true)), [0, 1, 0, 3]);
  // Loops back over its last two frames: the last goes on to frame 1, until the last loop allowed.
  assert.deepEqual(pick(seqFramePos(seq([3, 2, 5], 2), 10, false)), [2, 1, 5, 5]);
  const capped = seq([3, 2, 5], 2, 2, true);
  assert.equal(seqFramePos(capped, 10, false).next, 1);
  assert.equal(seqFramePos(capped, 18, false).frame, 2);
  assert.equal(seqFramePos(capped, 18, false).next, -1, 'the loop after it would be one too many');
  // seqFrameAt is the same frames.
  for (let c = 0; c < 40; c += 0.5) {
    assert.equal(seqFrameAt(s, c, false), seqFramePos(s, c, false).frame);
    assert.equal(seqFrameAt(s, c, true), seqFramePos(s, c, true).frame);
  }
});

const pick = (p: ReturnType<typeof seqFramePos>) => [p.frame, p.next, p.interval, p.length];

test('actor state carries the tween of its action and of its pose', () => {
  const at = (anim: number, frame: number): ReplayActor => ['p1', -1, 0, 0, 0, anim, 808, -1, 20, 30, undefined, 0, frame] as unknown as ReplayActor;
  const frames = [
    [0, 0, [at(100, 0)]],
    [600, 0, [at(100, 0)]],
  ] as unknown as Parameters<typeof buildTimeline>[0];
  const timing = (id: number) => (id === 100 ? seq([4, 4, 4]) : id === 808 ? seq([10, 10]) : undefined);
  const tl = buildTimeline(frames, (id) => (timing(id) ? 13 * 20 : undefined), () => undefined, { timing });
  const s = actorStateAt(tl, tl.tracks.get('p1')!, 2 * 20 + 5, timing)!;
  assert.equal(s.seq, 100);
  assert.equal(s.frame, 0);
  assert.deepEqual(s.tween, { next: 1, interval: 2, length: 4 });
  assert.equal(s.poseTween?.next, 1);
  assert.equal(tweenKey(s.tween), '~2/4>1');
  assert.equal(tweenKey({ next: 1, interval: 0, length: 4 }), '', 'a counter of 0 is the keyframe itself');
  assert.equal(tweenKey(undefined), '');
});

/** A one-vertex model under label 0, groups: 0 origin, 1 translate, 2 rotate, 3 alpha. */
function oneVertex(): Model {
  const m = Object.create(Model.prototype) as Model;
  Object.assign(m, {
    verticesCount: 1,
    verticesX: new Int32Array([100]),
    verticesY: new Int32Array([0]),
    verticesZ: new Int32Array([0]),
    vertexLabels: [[0]],
    faceCount: 0,
  });
  return m;
}
const base = { types: [SeqTransformType.ORIGIN, SeqTransformType.TRANSLATE, SeqTransformType.ROTATE], labels: [[0], [0], [0]], masks: [0xffff, 0xffff, 0xffff] } as unknown as SeqBase;
const frame = (groups: number[], x: number[], y: number[], z: number[]) =>
  new SeqFrame(1, base, groups.length, groups, x, y, z, new Array(groups.length).fill(-1), false);

test('tween: translations part way, a group one frame leaves out moves from its default', () => {
  const a = frame([1], [0], [0], [0]);
  const b = frame([1], [40], [-20], [8]);
  const m = oneVertex();
  tweenTransforms(m, a, b, 1, 4, false);
  assert.deepEqual([m.verticesX[0], m.verticesY[0], m.verticesZ[0]], [110, -5, 2]);
  // Only the next frame moves it: from 0 (the default) a quarter of the way.
  const none = frame([], [], [], []);
  const m2 = oneVertex();
  tweenTransforms(m2, none, b, 1, 4, false);
  assert.deepEqual([m2.verticesX[0], m2.verticesY[0]], [110, -5]);
  // Counter 0, or another skeleton: the keyframe as it is.
  const m3 = oneVertex();
  tweenTransforms(m3, a, b, 0, 4, false);
  assert.equal(m3.verticesX[0], 100);
});

test('tween: rotations go the short way round', () => {
  // 250 to 6 (0-255 units): through 0, not back across 128.
  const a = frame([2], [0], [250], [0]);
  const b = frame([2], [0], [6], [0]);
  const m = oneVertex();
  tweenTransforms(m, a, b, 1, 2, false);
  // Halfway is 0: the vertex is unturned.
  assert.equal(m.verticesX[0], 100);
  assert.equal(m.verticesZ[0], 0);
  const m2 = oneVertex();
  tweenTransforms(m2, a, a, 1, 2, false);
  assert.notEqual(m2.verticesZ[0], 0, 'at 250 it is turned');
});
