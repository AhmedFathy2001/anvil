import { test } from 'node:test';
import assert from 'node:assert/strict';

import { clientFrames, motionTracks, pointerAt, viewOnTrack } from '../src/lib/replay3d/gameView.ts';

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

test('compact tapes (mv version 2) read as the same client frames, with their own frame times', () => {
  const s1 = [8400, 2400, 600, 1000, 2000, -300, 100, 200, 0, 3000, 4000, 1024, 808, 2];
  // Version, then: mask (all but 8), 300 ms after the tick, 16.7 ms long, the fields; then only yaw and mouseX changed.
  const all = 0x3eff;
  const mv = [2, all, 3000, 167, 8400, 2400, 600, 1000, 2000, -300, 100, 200, 3000, 4000, 1024, 808, 2, 1 | (1 << 6), 3200, 200, 40, 5];
  const got = clientFrames(mv);
  assert.deepEqual(got[0], { s: [...s1.slice(0, 8), 300, ...s1.slice(9)], frameMs: 16.7 });
  assert.deepEqual(got[1].s, [8440, 2400, 600, 1000, 2000, -300, 105, 200, 320, 3000, 4000, 1024, 808, 2]);
  assert.equal(got[1].frameMs, 20);
  // Older tapes read as they were.
  assert.deepEqual(clientFrames([[1, 2, 3, 4, 5, 6, 7, 8, 9]]), [{ s: [1, 2, 3, 4, 5, 6, 7, 8, 9] }]);
  // A cut-short record stops the read, never a shifted field.
  assert.equal(clientFrames([2, all, 10, 10, 1, 2]).length, 0);
});

test('compact tapes: each frame goes on screen when the tape says the frame before it was drawn, not a guessed 50 ms', () => {
  // A still camera for 290 ms, then one 10 ms frame turns it (an older tape would ease over 50 ms).
  const mv = [2, 1 | 2 | 4, 3000, 100, 8400, 2400, 600];
  const m = motionTracks([frames[0], [1600, 0, [], [], [], { cam: [8400, 2400, 600, 900, 500, 0, 0, 0], mv }]], times);
  const v = m.views.find((x) => x.t === 300)!;
  assert.equal(v.from, 290);
  assert.equal(v.exact, true);
  assert.equal(viewOnTrack(m.views, 285).yaw, 1000, 'held up to the frame before');
  assert.equal(viewOnTrack(m.views, 295).yaw, 1025, 'halfway over its own 10 ms');
});
