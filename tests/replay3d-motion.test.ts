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
  assert.equal(viewOnTrack(m.views, 150).yaw, 1025, 'halfway between the tick and the sample');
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

test('recorded points: on the game view relative to its centre, on the interface relative to their part', async () => {
  const { mapRecordedPoint } = await import('../src/lib/replay3d/hud/modern.ts');
  // No layouts: everything is game view. A 914x539 window shown 1000x539 at the same scale.
  assert.deepEqual(mapRecordedPoint(null, null, { w: 914, h: 539 }, { w: 1000, h: 539 }, 1, 457, 269.5), [500, 269.5]);
  assert.deepEqual(mapRecordedPoint(null, null, { w: 914, h: 539 }, { w: 1000, h: 539 }, 1, 900, 10), [943, 10]);
  const part = (x: number, y: number) => ({ rects: new Map([[(164 << 16) | 96, { x, y, w: 204, h: 275 }]]), widgets: new Map(), order: [] });
  assert.deepEqual(mapRecordedPoint(part(700, 200), part(786, 200), { w: 914, h: 539 }, { w: 1000, h: 539 }, 1, 710, 210), [796, 210], 'a click in the side panel stays on the same slot');
});
