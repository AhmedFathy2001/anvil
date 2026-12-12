import assert from 'node:assert/strict';
import { test } from 'node:test';

import { actionStartFromClient, clientPhases, cyclesToFrame, poseFromClient, type PhaseSample } from '../src/lib/replay3d/clientPhases';

const tm = { lengths: [5, 5, 5, 5], frameStep: -1, maxLoops: 99, looping: true };
const npc = (key: string) => [key, 1, 1000, 2000, 0, -1, 808, -1, -1, -1, null, null, -1, null, null, null];
const s = (t: number, animFrame: number, pose = 808, poseFrame = 0): PhaseSample => ({ t, pose, poseFrame, animFrame });

test('client samples are keyed by the actor they index on the tick before, our own skipped', () => {
  const frames = [
    [1000, 0, [npc('me'), npc('n1')], [], [], {}, 0],
    [1600, 0, [npc('me'), npc('n1')], [], [], { af: [[300, [0, 1, 1, 0, 808, 2, 3], [1, 1000, 2000, 0, 808, 4, 1]]] }, 30],
  ];
  const out = clientPhases(frames, [0, 600]);
  assert.deepEqual([...out.keys()], ['n1']);
  assert.deepEqual(out.get('n1'), [{ t: 300, pose: 808, poseFrame: 4, animFrame: 1 }]);
});

test('cycles to a frame count the start frame one cycle longer, as the client shows it', () => {
  assert.equal(cyclesToFrame(tm, 0), 0);
  assert.equal(cyclesToFrame(tm, 1), 6);
  assert.equal(cyclesToFrame(tm, 2), 11);
});

test('a pose steps on from an old sample instead of holding its frame', () => {
  const list = [s(0, -1, 808, 0)];
  const at = poseFromClient(list, 808, 20 * 12, tm);
  assert.equal(at?.frame, 2);
  assert.equal(poseFromClient(list, 809, 240, tm), null);
});

test('an action held back past its tick starts when the client samples move past frame 0', () => {
  // Recorded at frame 0 on the tick (t=0), but the client only reaches frame 1 at about 300 ms.
  const list = [s(100, 0), s(200, 0), s(290, 0), s(310, 1), s(390, 1), s(480, 2)];
  const start = actionStartFromClient(list, -600, 600, tm);
  assert.ok(start !== null);
  // Frame 1 first showed between 290 and 310: 6 cycles (120 ms) after the start.
  assert.ok(start! > 160 && start! < 200, `start ${start}`);
});

test('no samples past frame 0: nothing said', () => {
  assert.equal(actionStartFromClient([s(100, 0), s(200, 0)], 0, 600, tm), null);
  assert.equal(actionStartFromClient(undefined, 0, 600, tm), null);
});
