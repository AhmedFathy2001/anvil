import { test } from 'node:test';
import assert from 'node:assert/strict';

import { cameraDistance, clientCamera, frameCam, gameViews, motionTracks, viewBetween, FOCAL_HEIGHT } from '../src/lib/replay3d/gameView.ts';
import { clientSize, viewportIn } from '../src/lib/replay3d/clientFrame.ts';

const frame = (cam: number[] | null) => [0, 0, [], [], [], cam ? { cam } : null];

test('fine-precision clients (yaw 0-16383) come back in 2048 units; older ones stay', () => {
  const fine = gameViews([frame([15647, 2505, 616, 914, 539]), frame(null)]);
  assert.equal(fine[0].yaw, 15647 / 8);
  assert.equal(fine[0].pitch, 2505 / 8);
  assert.equal(fine[1], fine[0], 'a frame without a cam keeps the last view');
  const old = gameViews([frame([1024, 300, 512, 765, 503])]);
  assert.equal(old[0].yaw, 1024);
  assert.equal(old[0].pitch, 300);
});

test('views between ticks turn the short way round', () => {
  const a = { yaw: 2000, pitch: 200, scale: 500, width: 900, height: 500 };
  const b = { yaw: 40, pitch: 300, scale: 700, width: 900, height: 500 };
  const m = viewBetween(a, b, 0.5);
  assert.equal(m.yaw, 2044);
  assert.equal(m.pitch, 250);
  assert.equal(m.scale, 600);
});

test('client camera: yaw 0 looks north, 512 west; pitch looks down; distance by pitch', () => {
  const v = { yaw: 0, pitch: 256, scale: 512, width: 512, height: 334 };
  const c = clientCamera(v, { x: 0, y: 0, h: 0 });
  assert.ok(c.forward.y > 0.7 && Math.abs(c.forward.x) < 1e-9, 'north');
  assert.ok(c.forward.h > 0.7, 'down (h is down +)');
  assert.ok(c.y < 0 && c.h < -FOCAL_HEIGHT, 'behind (south of) and above the player');
  assert.ok(Math.abs(Math.hypot(c.x, c.y, c.h + FOCAL_HEIGHT) - cameraDistance(256)) < 1e-6);
  const w = clientCamera({ ...v, yaw: 512 }, { x: 0, y: 0, h: 0 });
  assert.ok(w.forward.x < -0.7, 'west');
  const rec = clientCamera({ ...v, camX: 10, camY: 20, camZ: -30 }, { x: 0, y: 0, h: 0 });
  assert.deepEqual([rec.x, rec.y, rec.h], [10, 20, -30], 'a recorded spot wins');
});

test('a recording that starts before the camera is placed: the first real view, the whole canvas its game view', () => {
  // Logging in: no camera on the first frame, then a zero-zoom, zero-spot one, then the real one.
  const frames = [
    [0, 0, [], [], [], { cv: [914, 539, 200, 2287, 80, 243] }],
    frame([0, 0, 0, 0, 0, 0, 0, 0]),
    frame([0, 0, 653, 914, 539, 0, 0, 0]),
    frame([0, 2304, 653, 914, 539, 429760, 1166649, -332]),
  ];
  const v = gameViews(frames);
  assert.deepEqual([v[0].width, v[0].height, v[0].scale], [914, 539, 653], 'not the fixed client’s 512 x 334 before the first view');
  assert.equal(frameCam(frames[2])!.camX, undefined, 'a spot at the world’s corner is no spot');
  assert.deepEqual(viewportIn(clientSize(frames), v[0]), { x: 0, y: 0, w: 914, h: 539 });
});

test('client frames before the camera is placed are left out of the camera track', () => {
  const frames = [frame([0, 2304, 653, 914, 539, 1280, 1280, -300]), [600, 0, [], [], [], { mv: [[0, 0, 0, 0, 0, 0, 10, 10, 100], [0, 2304, 653, 1280, 1280, -300, 10, 10, 200]] }]];
  const { views } = motionTracks(frames, [0, 600]);
  assert.ok(views.every((s) => s.v.scale > 0));
  assert.equal(views.length, 3);
});

test('a camera cut (teleport, new instance) is not slid across', () => {
  const a = { yaw: 0, pitch: 300, scale: 600, width: 914, height: 539, camX: 0, camY: 0, camZ: -500 };
  const b = { ...a, camX: 128 * 400, camY: 128 * 400 };
  assert.equal(viewBetween(a, b, 0.5).camX, 0);
  assert.equal(viewBetween(a, b, 1).camX, 128 * 400);
  assert.equal(viewBetween(a, { ...a, camX: 128 * 2 }, 0.5).camX, 128);
});
