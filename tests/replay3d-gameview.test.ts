import { test } from 'node:test';
import assert from 'node:assert/strict';

import { cameraDistance, clientCamera, frameCam, gameViews, motionTracks, ownAt, viewBetween, viewCut, viewOnTrack, FOCAL_HEIGHT } from '../src/lib/replay3d/gameView.ts';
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
  // The first tick's camera and the placed client frame (the second tick only held the first's camera).
  assert.equal(views.length, 2);
});

test('a camera cut (teleport, new instance) is not slid across', () => {
  const a = { yaw: 0, pitch: 300, scale: 600, width: 914, height: 539, camX: 0, camY: 0, camZ: -500 };
  const b = { ...a, camX: 128 * 400, camY: 128 * 400 };
  assert.equal(viewBetween(a, b, 0.5).camX, 0);
  assert.equal(viewBetween(a, b, 1).camX, 128 * 400);
  assert.equal(viewBetween(a, { ...a, camX: 128 * 2 }, 0.5).camX, 128);
});

test('a short snap (the client jumping its camera more than 500 units, a raid moving you 8 tiles) is a cut; a turn is not', () => {
  const a = { yaw: 1522, pitch: 295, scale: 432, width: 914, height: 539, camX: 1565754, camY: 1560688, camZ: -1759 };
  assert.ok(viewCut(a, { ...a, camX: 1566792 }), '8 tiles at once');
  assert.ok(!viewCut(a, { ...a, camX: a.camX + 300 }), 'a glide');
  // Turning half round swings the camera across the player: far, but not a cut.
  assert.ok(!viewCut(a, { ...a, yaw: (a.yaw + 1024) % 2048, camX: a.camX + 1800 }));
});

test('a snap just before a moment is not smoothed into it (session 6: the camera overshot by 172 units)', () => {
  const s = (t: number, x: number) => [12180, 2361, 432, x, 1560688, -1759, -1, -1, t, x + 1144, 1560640, 0];
  const mv: number[][] = [];
  for (let t = 7; t < 600; t += 7) mv.push(s(t, t < 560 ? 1565700 + t * 0.1 : 1566792));
  const { views } = motionTracks([frame([12180, 2361, 432, 914, 539, 1565700, 1560688, -1759]), [600, 0, [], [], [], { mv }]], [0, 600]);
  for (const t of [567, 575, 590]) assert.equal(Math.round(viewOnTrack(views, t).camX!), 1566792, `at ${t}`);
  assert.ok(viewOnTrack(views, 550).camX! < 1565800);
});

test('client frames timed a few ms off, and a tick repeating the frame before it, play at an even pace', () => {
  // A steady pan of 0.4 units a ms, sampled every ~7 ms with the recorder's timing wobble; the tick
  // at 600 repeats the last frame's spot, and the next tick's first frame comes 12 ms after it.
  const wobble = [0, 3, -2, 2, -3, 1, -1];
  const mv = (from: number, to: number) => {
    const out: number[][] = [];
    for (let t = from, k = 0; t < to; t += 7, k++) {
      const x = 1280 + 0.4 * (t + wobble[k % wobble.length]);
      out.push([0, 2304, 653, x, 1280, -300, -1, -1, t % 600 || 600, x, 1280, 0]);
    }
    return out;
  };
  const cam = (x: number) => [0, 2304, 653, 914, 539, x, 1280, -300];
  const frames = [frame(cam(1280)), [600, 0, [], [], [], { cam: cam(1280 + 0.4 * 593), mv: mv(5, 600) }], [1200, 0, [], [], [], { cam: cam(1280 + 0.4 * 1197), mv: mv(612, 1200) }]];
  const { views, own } = motionTracks(frames, [0, 600, 1200]);
  const step = (f: (t: number) => number) => {
    let worst = 0;
    for (let t = 100; t < 1100; t += 16) worst = Math.max(worst, Math.abs(f(t + 16) - 2 * f(t) + f(t - 16)));
    return worst;
  };
  // A frame's change of pace at most a fraction of a unit (it was a stop then a catch-up of ~3).
  assert.ok(step((t) => viewOnTrack(views, t).camX!) < 1, `camera ${step((t) => viewOnTrack(views, t).camX!)}`);
  assert.ok(step((t) => ownAt(own, t)!.x) < 1);
  // And it goes on getting there on time.
  assert.ok(Math.abs(viewOnTrack(views, 900).camX! - (1280 + 0.4 * 900)) < 3);
});

test('a start and a stop keep their time; a cut is not smoothed across', () => {
  const s = (t: number, x: number) => [0, 2304, 653, x, 1280, -300, -1, -1, t, x, 1280, 0];
  const mv: number[][] = [];
  for (let t = 6; t < 600; t += 6) mv.push(s(t, t < 300 ? 1280 : t < 400 ? 1280 + (t - 300) : 128 * 400));
  const { views } = motionTracks([frame([0, 2304, 653, 914, 539, 1280, 1280, -300]), [600, 0, [], [], [], { mv }]], [0, 600]);
  assert.ok(Math.abs(viewOnTrack(views, 200).camX! - 1280) < 0.01);
  assert.ok(Math.abs(viewOnTrack(views, 350).camX! - 1330) < 2);
  // The teleport at 400: on one side the walk's end, on the other the new spot exactly.
  assert.ok(viewOnTrack(views, 395).camX! < 1280 + 100);
  assert.ok(Math.abs(viewOnTrack(views, 450).camX! - 128 * 400) < 0.01);
});

test('a stretch that starts on a tick holding an older camera does not step back to it', () => {
  // The first frame carries no `cam` (unchanged since before the stretch); its client frames say
  // where the camera really is, and the next recorded `cam` comes later. No sample is the stale one.
  const mv = (from: number, x: number) => Array.from({ length: 20 }, (_, k) => [0, 2304, 653, x + k * 10, 1280, -300, -1, -1, from + k * 30, x + k * 10, 1280, 0]);
  const frames = [
    [0, 0, [], [], [], { mv: mv(10, 5000) }],
    [600, 0, [], [], [], { mv: mv(10, 5200) }],
    [1200, 0, [], [], [], { cam: [0, 2304, 653, 914, 539, 5590, 1280, -300], mv: mv(10, 5400) }],
  ];
  const { views } = motionTracks(frames, [0, 600, 1200]);
  let last = -Infinity;
  for (let t = -500; t < 1200; t += 16) {
    const x = viewOnTrack(views, t).camX!;
    assert.ok(x >= last - 0.01, `back-step at ${t}: ${last} -> ${x}`);
    last = x;
  }
  // The first frame's client frames came before its tick, in order.
  assert.ok(views[0].t < 0 && views[0].v.camX! < 5050);
});
