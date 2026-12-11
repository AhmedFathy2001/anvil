import { test } from 'node:test';
import assert from 'node:assert/strict';

import { motionTracks, pointerAt, viewOnTrack } from '../src/lib/replay3d/gameView.ts';

// Two ticks 600 ms apart (wall clock and timeline); between them the client turned the camera and moved the mouse.
const frames = [
  [1000, 0, [], [], [], { cam: [8000, 2400, 600, 900, 500, 0, 0, 0] }],
  [1600, 0, [], [], [], { cam: [8800, 2400, 600, 900, 500, 0, 0, 0], mv: [[8400, 2400, 600, 0, 0, 0, 100, 200, 300]], click: [[1, 110, 210, 450]] }],
];
const times = [0, 600];

test('in-between camera samples land inside their tick on the timeline, in 2048 units', () => {
  const m = motionTracks(frames, times);
  assert.deepEqual(m.views.map((s) => s.t), [0, 300, 600]);
  assert.equal(m.views[1].v.yaw, 1050);
  // Nothing recorded between: the tick's view until the client frame before the sample (50 ms at most), then over that frame.
  assert.equal(viewOnTrack(m.views, 150).yaw, 1000, 'held while nothing changed');
  assert.equal(viewOnTrack(m.views, 275).yaw, 1025, 'halfway over the last frame');
  assert.equal(m.views[1].v.width, 900, 'the window size comes from the tick before');
});

test('the mouse holds between samples; a click shows its cross for 400 ms from when it happened', () => {
  const m = motionTracks(frames, times);
  assert.equal(pointerAt(m.pointer, m.clicks, 100), null, 'nothing before the first sample or click');
  const p = pointerAt(m.pointer, m.clicks, 500)!;
  assert.deepEqual([p.x, p.y], [100, 200]);
  assert.deepEqual(p.crosses, [{ x: 110, y: 210, red: true, age: 50 }]);
  assert.equal(pointerAt(m.pointer, m.clicks, 900)!.crosses.length, 0);
});

test('older recordings: clicks without a time sit on their tick; no pointer', () => {
  const m = motionTracks([frames[0], [1600, 0, [], [], [], { click: [[0, 5, 6]] }]], times);
  assert.deepEqual(m.clicks, [{ t: 600, x: 5, y: 6, red: false }]);
  assert.equal(m.pointer.length, 0);
});

test('spam clicks: one cross, restarted at the newest click (the client keeps one)', () => {
  const clicks = [
    { t: 100, x: 10, y: 10, red: false },
    { t: 150, x: 40, y: 40, red: true },
    { t: 180, x: 70, y: 70, red: false },
  ];
  assert.deepEqual(pointerAt([], clicks, 160)!.crosses, [{ x: 40, y: 40, red: true, age: 10 }]);
  assert.deepEqual(pointerAt([], clicks, 300)!.crosses, [{ x: 70, y: 70, red: false, age: 120 }]);
  assert.equal(pointerAt([], clicks, 600), null);
});
