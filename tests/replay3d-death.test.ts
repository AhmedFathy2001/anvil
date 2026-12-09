// Run: npx tsx --test tests/replay3d-death.test.ts (pure: no database, no cache, no WebGL).
// Deaths as recorded: the player death seq (836) plays once and holds its last frame (it lasts
// 20000 cycles), the actor is gone a few ticks later (respawned), and its overheads sit on the
// model as posed, so they sink with the body.
import { test } from 'node:test';
import assert from 'node:assert/strict';

import { actorStateAt, buildTimeline, fillGaps, seqFrameAt, type SeqTiming } from '../src/lib/replay3d/actors.ts';
import type { ReplayActor } from '../src/lib/replay3d/planner.ts';
import { modelTop } from '../src/lib/replay3d/three/actorMesh.ts';

/** Seq 836 (the player death) as the cache has it: ten frames, the last held for 20000 cycles. */
const DEATH: SeqTiming = { lengths: [8, 4, 4, 4, 14, 4, 3, 3, 3, 20000], frameStep: -1, maxLoops: 99, looping: false };
const IDLE: SeqTiming = { lengths: [10, 10], frameStep: -1, maxLoops: 99, looping: false };
const timing = (id: number) => (id === 836 ? DEATH : id === 808 ? IDLE : undefined);

const actor = (anim: number, animFrame: number, heads: [number, number]): unknown[] =>
  ['p1', -1, 6400, 6400, 0, anim, 808, -1, 0, 30, undefined, null, animFrame, null, heads, null];

test('death: one play of 836 from the recorded frames 0, 4, 9, 9, holding its last frame', () => {
  // Ticks 30 cycles apart, as in a recording (replay 14's p832).
  const recorded: [number, number][] = [
    [-1, -1],
    [836, 0],
    [836, 4],
    [836, 9],
    [836, 9],
  ];
  const frames = recorded.map(([anim, f], i) => [i * 600, 0, [actor(anim, f, [28, 4])], [], [], null, 1000 + i * 30]);
  const tl = buildTimeline(frames as never, () => undefined, () => undefined, { timing });
  const track = tl.tracks.get('p1')!;
  // The same play all along: the start is placed by the first recorded frame and never moves.
  assert.equal(track.samples[2]!.animStart, track.samples[1]!.animStart);
  assert.equal(track.samples[4]!.animStart, track.samples[1]!.animStart);
  const at = (ms: number) => actorStateAt(tl, track, ms, timing)!;
  assert.equal(at(600).seq, 836);
  assert.equal(at(1200).frame, 4);
  assert.equal(at(1800).frame, 9);
  // Held on the last frame (lying on the ground), never back to standing and never past the frames.
  for (const ms of [2400, 2700, 2999]) {
    const s = at(ms);
    assert.equal(s.seq, 836);
    assert.equal(s.frame, 9);
  }
  // The recorded overheads stay up while it lies there (the game draws them too).
  assert.equal(at(2400).skull, 28);
  assert.equal(at(2400).prayer, 4);
  assert.equal(at(2400).hpRatio, 0);
});

test('death: the last frame holds for its whole length, then the seq ends', () => {
  const total = DEATH.lengths.reduce((a, b) => a + b, 0);
  assert.equal(seqFrameAt(DEATH, 60, false), 9);
  assert.equal(seqFrameAt(DEATH, 5000, false), 9);
  assert.equal(seqFrameAt(DEATH, total, false), 9);
  assert.equal(seqFrameAt(DEATH, total + 1, false), -1);
});

test('fillGaps keeps the overhead icons and text through a gap', () => {
  const a = (x: number) => ['p1', -1, x, 0, 0, -1, 808, -1, 20, 30, undefined, 5, 3, null, [25, 4], 'hi'] as unknown as ReplayActor;
  const ticks: (ReplayActor | undefined)[] = [a(0), undefined, a(256)];
  assert.deepEqual(fillGaps(ticks), [1]);
  const f = ticks[1] as unknown as unknown[];
  assert.equal(f[2], 128);
  assert.deepEqual(f[14], [25, 4]);
  assert.equal(f[15], 'hi');
  // Not the true tile or the action frame: those were the last tick's.
  assert.equal(f[11], null);
  assert.equal(f[12], null);
});

test('modelTop: the highest point above the feet of the model as posed, never below 0', () => {
  // Standing: up to 200 units (y grows downward); lying: up to 40.
  assert.equal(modelTop(Int32Array.from([0, -100, -200])), 200 / 128);
  assert.equal(modelTop(Int32Array.from([10, -40, -20])), 40 / 128);
  assert.equal(modelTop(Int32Array.from([5, 10])), 0);
  // Only the first `count` vertices.
  assert.equal(modelTop(Int32Array.from([-10, -500]), 1), 10 / 128);
});
