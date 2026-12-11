import assert from 'node:assert/strict';
import { test } from 'node:test';

import { motionTracks, ownAt } from '../src/lib/replay3d/gameView';

const me = (x: number, y: number, ori = 0) => ['me', -1, x, y, ori, -1, 808, -1, -1, -1, null, null, 0, null, null, null];
const mv = (dt: number, x: number, y: number, ori = 0) => [0, 0, 0, 0, 0, 0, -1, -1, dt, x, y, ori];

test('the player between ticks: where the client drew them on each frame', () => {
  const frames = [
    [1000, 0, [me(1000, 2000)], [], [], { mv: [] }, 100],
    [1600, 0, [me(1240, 2000)], [], [], { mv: [mv(200, 1080, 2000), mv(300, 1160, 2000, 512)] }, 130],
  ];
  const { own } = motionTracks(frames, [0, 600]);
  assert.deepEqual(own.map((o) => [o.t, o.x]), [[0, 1000], [200, 1080], [300, 1160], [600, 1240]]);
  // Frames far apart: it stays where last drawn until the frame before the next (50 ms at most), then moves over it.
  assert.equal(ownAt(own, 240)!.x, 1080);
  assert.equal(ownAt(own, 275)!.x, 1120);
  assert.equal(ownAt(own, 275)!.orientation, 256);
  assert.equal(ownAt(own, 700), null);
});

test('older clips (no per-frame spots) leave the player to the tick track', () => {
  const frames = [[1000, 0, [me(1000, 2000)], [], [], { mv: [[0, 0, 0, 0, 0, 0, -1, -1, 200]] }, 100]];
  assert.equal(motionTracks(frames, [0]).own.length, 0);
});

test('a jump between frames (teleport) is not slid across', () => {
  const own = [{ t: 0, x: 0, y: 0, orientation: 0 }, { t: 20, x: 5000, y: 0, orientation: 0 }];
  assert.equal(ownAt(own, 10)!.x, 0);
});

test('own samples carry the pose drawn, and tick anchors keep the one before', () => {
  const frames = [
    [0, 0, [['me', -1, 1000, 1000, 0]], [], [], { mv: [[0, 0, 512, 0, 0, 0, -1, -1, 10, 1000, 1000, 0, 808, 3], [0, 0, 512, 0, 0, 0, -1, -1, 30, 1000, 1010, 0, 824, 5]] }, 0],
    [600, 0, [['me', -1, 1000, 1100, 0]], [], [], { mv: [[0, 0, 512, 0, 0, 0, -1, -1, 20, 1000, 1110, 0, 824, 9]] }, 30],
  ];
  const { own } = motionTracks(frames, [0, 600]);
  assert.ok(own.every((o) => o.pose !== undefined));
  // Frame 0's samples sit at its own time; frame 1's at 20 ms past tick 0.
  assert.equal(ownAt(own, 25)?.pose, 824);
  assert.equal(ownAt(own, 25)?.poseFrame, 9);
  assert.equal(own[own.length - 1].pose, 824);
});

test('a short teleport (a raid room, under 4 tiles) is a cut for everyone, not a slide', () => {
  // Our own frames: 3 tiles in one frame.
  const own = [{ t: 0, x: 0, y: 0, orientation: 0, from: 0 }, { t: 7, x: 0, y: 0, orientation: 0, from: 0 }, { t: 14, x: 384, y: 0, orientation: 0, from: 7 }];
  assert.equal(ownAt(own, 13)!.x, 0);
  assert.equal(ownAt(own, 14)!.x, 384);
  // Someone else's samples (every ~50 ms, with a gap): 3 tiles between two is a jump at the second.
  const other = [{ t: 0, x: 0, y: 0, orientation: 0 }, { t: 120, x: 384, y: 0, orientation: 0 }];
  assert.equal(ownAt(other, 119)!.x, 0);
  assert.equal(ownAt(other, 120)!.x, 384);
});

test('others: a sample after a longer gap than usual still moves on smoothly (no stand then a step)', () => {
  const other = [{ t: 0, x: 0, y: 0, orientation: 0 }, { t: 122, x: 48, y: 0, orientation: 0 }];
  assert.equal(ownAt(other, 61)!.x, 24);
});
