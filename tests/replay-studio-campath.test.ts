// Run: npx tsx --test tests/replay-studio-campath.test.ts (pure: the cinematic camera's spring, recorded paths).
import { test } from 'node:test';
import assert from 'node:assert/strict';

import { anglesOf, CineRig, deleteKey, forwardOf, MAX_PATH_KEYS, mergeRecording, moveKey, omegaOf, parsePath, pathAt, pathPose, springStep, thinPath, type CamKey } from '../src/lib/studio/campath.ts';

const still = { move: { f: 0, r: 0, u: 0 }, dyaw: 0, dpitch: 0, dolly: 0, fast: false };

test('spring: settles on its target without overshooting, at any frame rate', () => {
  for (const dt of [1 / 240, 1 / 60, 1 / 15, 0.5]) {
    let x = 0;
    let v = 0;
    let max = 0;
    for (let i = 0; i < 5 / dt; i++) {
      [x, v] = springStep(x, v, 1, 8, dt);
      max = Math.max(max, x);
    }
    assert.ok(Math.abs(x - 1) < 1e-3, `dt ${dt} settles: ${x}`);
    assert.ok(max <= 1 + 1e-9, `dt ${dt} overshoots: ${max}`);
  }
  assert.ok(omegaOf(0) > omegaOf(1), 'more smoothing follows looser');
});

test('rig: the camera chases the hands smoothly, and more smoothing lags more', () => {
  const lag = (smoothing: number) => {
    const rig = new CineRig({ x: 0, y: 0, z: 0, yaw: 0, pitch: 0, fov: 45 });
    rig.smoothing = smoothing;
    let prev = rig.cam.x;
    let maxStep = 0;
    for (let i = 0; i < 30; i++) {
      const c = rig.step({ ...still, move: { f: 0, r: 1, u: 0 } }, 1 / 60);
      maxStep = Math.max(maxStep, c.x - prev);
      prev = c.x;
    }
    return { gap: rig.aim.x - rig.cam.x, maxStep };
  };
  const tight = lag(0);
  const floaty = lag(1);
  assert.ok(floaty.gap > tight.gap);
  assert.ok(tight.maxStep < 0.2);
  // Turning a full circle and back: the camera never spins the long way round.
  const rig = new CineRig({ x: 0, y: 0, z: 0, yaw: 3.1, pitch: 0, fov: 45 });
  rig.step({ ...still, dyaw: 0.1 }, 1 / 60);
  for (let i = 0; i < 300; i++) rig.step(still, 1 / 60);
  assert.ok(Math.abs(rig.cam.yaw - rig.aim.yaw) < 1e-3);
});

test('angles and look directions agree', () => {
  for (const [yaw, pitch] of [[0, 0], [1, 0.3], [-2.5, -0.7]]) {
    const a = anglesOf(forwardOf(yaw, pitch));
    assert.ok(Math.abs(a.yaw - yaw) < 1e-9 && Math.abs(a.pitch - pitch) < 1e-9);
  }
});

const sample = (t: number): CamKey => ({ t, x: t / 100, y: 5 + Math.sin(t / 300), z: 0, yaw: (t / 1000) * 4, pitch: -0.3, fov: 45 });

test('recording: samples thin to one key per 200 ms, ends kept, yaw unwrapped', () => {
  const samples: CamKey[] = [];
  for (let t = 0; t <= 3010; t += 16.6) samples.push({ ...sample(t), yaw: ((((t / 1000) * 4 + Math.PI) % (2 * Math.PI)) + 2 * Math.PI) % (2 * Math.PI) - Math.PI });
  const keys = thinPath(samples);
  assert.ok(keys.length >= 15 && keys.length <= 17, `${keys.length} keys`);
  assert.equal(keys[0].t, 0);
  assert.equal(keys[keys.length - 1].t, samples[samples.length - 1].t);
  for (let i = 1; i < keys.length; i++) {
    assert.ok(keys[i].t - keys[i - 1].t >= 100);
    assert.ok(Math.abs(keys[i].yaw - keys[i - 1].yaw) < Math.PI, 'no wrap jump');
  }
});

test('playback: the curve passes through every key and moves smoothly between them', () => {
  const keys = thinPath(Array.from({ length: 40 }, (_, i) => sample(i * 75)));
  for (const k of keys) {
    const p = pathAt(keys, k.t)!;
    assert.ok(Math.abs(p.x - k.x) < 1e-9 && Math.abs(p.y - k.y) < 1e-9 && Math.abs(p.yaw - k.yaw) < 1e-9);
  }
  let prev = pathAt(keys, 0)!;
  for (let t = 5; t <= keys[keys.length - 1].t; t += 5) {
    const p = pathAt(keys, t)!;
    assert.ok(Math.hypot(p.x - prev.x, p.y - prev.y) < 0.2, `jumps at ${t}`);
    prev = p;
  }
  // Held before the first key and after the last; the same answer every time.
  assert.deepEqual(pathAt(keys, -100), pathAt(keys, 0));
  assert.deepEqual(pathPose(keys, 1234.5), pathPose(keys, 1234.5));
  assert.equal(pathPose([], 0), null);
});

test('editing keys: moves stay between neighbours, a path keeps two keys', () => {
  const keys = thinPath([sample(0), sample(400), sample(800)]);
  assert.equal(moveKey(keys, 1, 5000)[1].t, 760);
  assert.equal(moveKey(keys, 1, 500)[1].t, 500);
  assert.equal(deleteKey(keys, 1)?.length, 2);
  assert.equal(deleteKey(deleteKey(keys, 1)!, 0), null);
});

test('saved paths validate: junk keys dropped, order fixed, capped, under two keys is none', () => {
  const p = parsePath([sample(400), { t: 'x' }, sample(0), { ...sample(200), x: Infinity }, sample(0)], 10_000);
  assert.deepEqual(p?.map((k) => k.t), [0, 400]);
  assert.equal(parsePath([sample(0)], 10_000), null);
  assert.equal(parsePath('nope', 10_000), null);
  const big = parsePath(Array.from({ length: MAX_PATH_KEYS + 50 }, (_, i) => sample(i * 10)), 1e9);
  assert.equal(big?.length, MAX_PATH_KEYS);
});

test('re-recording a stretch replaces only the keys inside it', () => {
  const old = thinPath(Array.from({ length: 30 }, (_, i) => sample(i * 200)));
  const fresh = Array.from({ length: 20 }, (_, i) => ({ ...sample(2000 + i * 50), x: 99 }));
  const merged = mergeRecording(old, fresh);
  assert.ok(merged.some((k) => k.t < 2000 && k.x !== 99));
  assert.ok(merged.some((k) => k.t > 3000 && k.x !== 99));
  assert.ok(merged.filter((k) => k.t >= 2000 && k.t <= 2950).every((k) => k.x === 99));
  for (let i = 1; i < merged.length; i++) assert.ok(merged[i].t > merged[i - 1].t);
  assert.ok(mergeRecording(undefined, fresh).length >= 4);
});
