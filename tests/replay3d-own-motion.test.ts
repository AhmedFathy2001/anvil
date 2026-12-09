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
  assert.equal(ownAt(own, 250)!.x, 1120);
  assert.equal(ownAt(own, 250)!.orientation, 256);
  // Frames far apart (the client stalled): it stays where last drawn, briefly.
  assert.equal(ownAt(own, 350)!.x, 1160);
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
