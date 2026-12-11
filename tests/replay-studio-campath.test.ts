// Run: npx tsx --test tests/replay-studio-campath.test.ts (pure: the cinematic camera's spring, recorded paths).
import { test } from 'node:test';
import assert from 'node:assert/strict';

import { actorAim, addKey, anglesOf, CineRig, deleteKey, easeWarp, FLY_SPEED, forwardOf, MAX_PATH_KEYS, mergeRecording, moveKey, nextFlySpeed, omegaOf, parsePath, parsePathStyle, pathAt, pathPose, RAW_STYLE, segmentPathPose, shapedAt, springStep, subjectAim, thinPath, type CamKey, type PathStyle } from '../src/lib/studio/campath.ts';
import { parseSegment } from '../src/lib/studio/sequence.ts';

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

test('editing keys: moves stay between neighbours, deleting the last key is the path gone', () => {
  const keys = thinPath([sample(0), sample(400), sample(800)]);
  assert.equal(moveKey(keys, 1, 5000)[1].t, 760);
  assert.equal(moveKey(keys, 1, 500)[1].t, 500);
  assert.equal(deleteKey(keys, 1)?.length, 2);
  assert.equal(deleteKey(deleteKey(keys, 1)!, 0)?.length, 1);
  assert.equal(deleteKey([keys[0]], 0), null);
});

test('saved paths validate: junk keys dropped, order fixed, capped, no keys is none', () => {
  const p = parsePath([sample(400), { t: 'x' }, sample(0), { ...sample(200), x: Infinity }, sample(0)], 10_000);
  assert.deepEqual(p?.map((k) => k.t), [0, 400]);
  assert.equal(parsePath([sample(0)], 10_000)?.length, 1, 'one keyframe is a held camera');
  assert.equal(parsePath([], 10_000), null);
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

// ── Shaping: smoothing, ease, even speed, the subject lock ──────────────────────────────────────

/** A seeded wobble (deterministic noise). */
function rng(seed: number) {
  let x = seed >>> 0;
  return () => {
    x = (x * 1664525 + 1013904223) >>> 0;
    return x / 2 ** 32 - 0.5;
  };
}

/** A steady pan and dolly flown by a shaky hand: 60 fps samples with tremble on position and look. */
function shakyFlight(ms = 4000, wobble = 0.15, seed = 7): { clean: (t: number) => CamKey; samples: CamKey[] } {
  const clean = (t: number): CamKey => ({ t, x: t / 400, y: 6, z: -t / 800, yaw: t / 4000, pitch: -0.3, fov: 45 });
  const n = rng(seed);
  const samples: CamKey[] = [];
  for (let t = 0; t <= ms; t += 1000 / 60) {
    const c = clean(Math.round(t * 10) / 10);
    samples.push({ ...c, x: c.x + n() * wobble, y: c.y + n() * wobble, z: c.z + n() * wobble, yaw: c.yaw + n() * wobble * 0.3, pitch: c.pitch + n() * wobble * 0.3 });
  }
  return { clean, samples };
}

/** Mean error from the clean move, and mean frame-to-frame acceleration (jerkiness), over the middle of a path. */
function quality(keys: CamKey[], style: PathStyle, clean: (t: number) => CamKey, from: number, to: number) {
  let err = 0;
  let acc = 0;
  let n = 0;
  const step = 1000 / 30;
  for (let t = from; t <= to; t += step) {
    const a = shapedAt(keys, t - step, style)!;
    const b = shapedAt(keys, t, style)!;
    const c = shapedAt(keys, t + step, style)!;
    const want = clean(t);
    err += Math.hypot(b.x - want.x, b.y - want.y, b.z - want.z);
    acc += Math.hypot(a.x - 2 * b.x + c.x, a.y - 2 * b.y + c.y, a.z - 2 * b.z + c.z) + Math.abs(a.yaw - 2 * b.yaw + c.yaw) + Math.abs(a.pitch - 2 * b.pitch + c.pitch);
    n++;
  }
  return { err: err / n, jerk: acc / n };
}

test('smoothing: irons out hand wobble, more with the slider up, and keeps the move itself', () => {
  const { clean, samples } = shakyFlight();
  const keys = thinPath(samples);
  const raw = quality(keys, RAW_STYLE, clean, 800, 3200);
  const half = quality(keys, { ...RAW_STYLE, smooth: 0.5 }, clean, 800, 3200);
  const full = quality(keys, { ...RAW_STYLE, smooth: 1 }, clean, 800, 3200);
  assert.ok(half.jerk < raw.jerk * 0.5, `half smoothing calms it: ${raw.jerk} -> ${half.jerk}`);
  assert.ok(full.jerk < half.jerk, `full smoothing calms it more: ${half.jerk} -> ${full.jerk}`);
  // A steady move stays where it was flown (a local line fit, not an average that drifts or shrinks it).
  assert.ok(full.err < 0.06, `stays on the move: ${full.err}`);
  // The ends stay put too: no pull towards the middle.
  const end = shapedAt(keys, 4000, { ...RAW_STYLE, smooth: 1 })!;
  assert.ok(Math.hypot(end.x - clean(4000).x, end.z - clean(4000).z) < 0.15, 'the end is not dragged back');
});

test('recording thins with an anti-alias fit: a tremble faster than the keys is not frozen into them', () => {
  const { clean, samples } = shakyFlight(3000, 0.3, 3);
  const keys = thinPath(samples);
  const mean = keys.reduce((a, k) => a + Math.abs(k.x - clean(k.t).x), 0) / keys.length;
  const picked = keys.reduce((a, k) => a + Math.abs((samples.find((s) => s.t === k.t)?.x ?? k.x) - clean(k.t).x), 0) / keys.length;
  assert.ok(mean < picked * 0.6, `fitted keys sit nearer the real move than single samples: ${mean} vs ${picked}`);
});

test('ease: the warp is monotonic, starts and ends at rest, and is linear in the middle', () => {
  for (const a of [0.1, 0.25, 0.35]) {
    let prev = 0;
    for (let i = 1; i <= 1000; i++) {
      const v = easeWarp(i / 1000, a);
      assert.ok(v >= prev - 1e-12, 'monotonic');
      prev = v;
    }
    assert.equal(easeWarp(0, a), 0);
    assert.ok(Math.abs(easeWarp(1, a) - 1) < 1e-12);
    const h = 1e-4;
    assert.ok(easeWarp(h, a) / h < 0.01, 'at rest at the start');
    assert.ok((1 - easeWarp(1 - h, a)) / h < 0.01, 'at rest at the end');
    const mid = (easeWarp(0.5 + h, a) - easeWarp(0.5 - h, a)) / (2 * h);
    assert.ok(Math.abs(mid - 1 / (1 - a)) < 1e-6, 'steady in the middle');
  }
  // On a path: the camera barely moves in its first frames with ease on, and moves straight off without.
  const keys = thinPath(Array.from({ length: 41 }, (_, i) => ({ t: i * 100, x: i / 4, y: 5, z: 0, yaw: 0, pitch: 0, fov: 45 })));
  const eased = shapedAt(keys, 33, { ...RAW_STYLE, ease: true })!.x - shapedAt(keys, 0, { ...RAW_STYLE, ease: true })!.x;
  const plain = shapedAt(keys, 33, RAW_STYLE)!.x - shapedAt(keys, 0, RAW_STYLE)!.x;
  assert.ok(eased < plain * 0.1, `eases in: ${eased} vs ${plain}`);
  assert.deepEqual(shapedAt(keys, 4000, { ...RAW_STYLE, ease: true }), shapedAt(keys, 4000, RAW_STYLE), 'ends on the same pose');
});

test('even speed: a move flown fast then slow plays at one pace between its ends', () => {
  // Fast for the first second (8 tiles), slow for the next three (2 tiles).
  const keys = thinPath(Array.from({ length: 81 }, (_, i) => {
    const t = i * 50;
    return { t, x: t <= 1000 ? (t / 1000) * 8 : 8 + ((t - 1000) / 3000) * 2, y: 5, z: 0, yaw: 0, pitch: 0, fov: 45 };
  }));
  const speeds: number[] = [];
  for (let t = 200; t < 3800; t += 100) speeds.push(Math.abs(shapedAt(keys, t + 50, { ...RAW_STYLE, even: true })!.x - shapedAt(keys, t, { ...RAW_STYLE, even: true })!.x));
  const lo = Math.min(...speeds);
  const hi = Math.max(...speeds);
  assert.ok(hi / lo < 1.15, `one pace: ${lo}..${hi}`);
  assert.ok(Math.abs(shapedAt(keys, 4000, { ...RAW_STYLE, even: true })!.x - 10) < 1e-6, 'still ends where it ended');
});

test('keyframes: a smooth curve through each one, retimed by moving them, the same data as a recording', () => {
  let keys: CamKey[] = [];
  keys = addKey(keys, { t: 0, x: 0, y: 5, z: 0, yaw: 3.0, pitch: -0.2, fov: 45 });
  keys = addKey(keys, { t: 2000, x: 10, y: 5, z: 0, yaw: -3.0, pitch: -0.2, fov: 45 });
  keys = addKey(keys, { t: 1000, x: 5, y: 8, z: 4, yaw: 3.1, pitch: -0.4, fov: 45 });
  assert.deepEqual(keys.map((k) => k.t), [0, 1000, 2000]);
  // Yaw turns the near way round: 3.0 to 3.1 to -3.0 is a small turn, not nearly a whole one.
  assert.ok(Math.abs(keys[2].yaw - keys[1].yaw) < 0.3, `near way: ${keys[1].yaw} -> ${keys[2].yaw}`);
  for (const k of keys) {
    const p = shapedAt(keys, k.t, RAW_STYLE)!;
    assert.ok(Math.abs(p.x - k.x) < 1e-9 && Math.abs(p.y - k.y) < 1e-9 && Math.abs(p.yaw - k.yaw) < 1e-9, 'passes through each keyframe');
  }
  // Smooth: no corner at the middle key (the speed either side of it matches).
  const h = 5;
  const vIn = (shapedAt(keys, 1000)!.y - shapedAt(keys, 1000 - h)!.y) / h;
  const vOut = (shapedAt(keys, 1000 + h)!.y - shapedAt(keys, 1000)!.y) / h;
  assert.ok(Math.abs(vIn - vOut) < 1e-3, `no corner: ${vIn} vs ${vOut}`);
  // A key at nearly the same moment replaces the old one instead of stacking.
  assert.equal(addKey(keys, { ...keys[1], t: 1030, x: 99 }).length, 3);
  assert.equal(addKey(keys, { ...keys[1], t: 1030, x: 99 })[1].x, 99);
  // Retimed: the pose arrives when its key now sits.
  const moved = moveKey(keys, 1, 1500);
  assert.ok(Math.abs(shapedAt(moved, 1500)!.y - 8) < 1e-9);
  // Saved and loaded like any path (one shape for keyframes and recordings).
  assert.deepEqual(parsePath(JSON.parse(JSON.stringify(keys)), 1e6), keys);
});

test('subject lock: the camera turns to keep the subject centred while the path moves it', () => {
  const actorsAt = (ms: number) => [{ key: 'me', pos: { x: 20 + Math.floor(ms / 600), y: 0, z: 10 }, facing: { x: 0, z: 1 } }];
  const aim = actorAim({}, actorsAt, 'me');
  const keys = thinPath(Array.from({ length: 31 }, (_, i) => ({ t: i * 100, x: i, y: 6, z: 0, yaw: 0, pitch: 0, fov: 45 })));
  for (let t = 300; t <= 2700; t += 300) {
    const pose = segmentPathPose({ path: keys, pathStyle: { ...RAW_STYLE, lookAt: true } }, t, aim)!;
    const look = { x: pose.target.x - pose.position.x, y: pose.target.y - pose.position.y, z: pose.target.z - pose.position.z };
    const want = aim(t)!;
    const to = { x: want.x - pose.position.x, y: want.y - pose.position.y, z: want.z - pose.position.z };
    const cos = (look.x * to.x + look.y * to.y + look.z * to.z) / (Math.hypot(look.x, look.y, look.z) * Math.hypot(to.x, to.y, to.z));
    assert.ok(cos > 0.9999, `centred at ${t}`);
  }
  // The aim glides across a tile step (positions jump each 600 ms tick, the aim must not).
  let prev = aim(0)!.x;
  for (let t = 10; t < 3000; t += 10) {
    const x = aim(t)!.x;
    assert.ok(Math.abs(x - prev) < 0.05, `no jump at ${t}`);
    prev = x;
  }
  // Teleports are left out of the average instead of dragging the aim across the map.
  const tp = subjectAim((ms) => ({ x: ms < 1000 ? 0 : 100, y: 0, z: 0 }));
  assert.ok(Math.abs(tp(1100)!.x - 100) < 1e-9 && Math.abs(tp(950)!.x) < 1e-9);
});

test('preview and export agree: a path pose is a pure function of time, whatever order frames are drawn in', () => {
  const { samples } = shakyFlight(5000, 0.2, 11);
  const keys = mergeRecording(undefined, samples);
  const seg = { path: keys, pathStyle: { smooth: 0.6, ease: true, even: true, lookAt: true } };
  const actorsAt = (ms: number) => [{ key: 'me', pos: { x: 5 + Math.floor(ms / 600) * 0.5, y: 0, z: -3 }, facing: { x: 0, z: 1 } }];
  // The preview: a fresh memo, frames at the viewport's uneven rate, forward.
  const previewAim = actorAim({}, actorsAt, 'me');
  const preview = new Map<number, unknown>();
  for (let t = 0, i = 0; t <= 5000; t += 1000 / 60 + ((i++ % 3) - 1) * 4) preview.set(Math.round(t), segmentPathPose(seg, Math.round(t), previewAim));
  // The export: another memo, its own frame times, drawn backwards and through a copy saved and loaded.
  const saved = parseSegment(JSON.parse(JSON.stringify({ replayId: 1, inMs: 0, outMs: 5000, effects: [], camera: 'path', hud: true, label: '', ...seg })))!;
  assert.deepEqual(saved.pathStyle, seg.pathStyle);
  const exportAim = actorAim({}, actorsAt, 'me');
  for (const t of [...preview.keys()].reverse()) assert.deepEqual(segmentPathPose(saved, t, exportAim), preview.get(t), `frame ${t}`);
});

test('record at a slowed rate: the path is in clip time and flies at the same clip-time speed as at 1x', () => {
  /** Holds W for `wallMs` of real time with the replay at `rate`, recording scene ms like the studio does. */
  const fly = (rate: number, wallMs: number) => {
    const rig = new CineRig({ x: 0, y: 5, z: 0, yaw: 0, pitch: 0, fov: 45 });
    rig.smoothing = 0;
    const samples: CamKey[] = [];
    let scene = 0;
    const dt = 1 / 60;
    for (let wall = 0; wall < wallMs; wall += dt * 1000) {
      const c = rig.step({ ...still, move: { f: 1, r: 0, u: 0 }, rate }, dt);
      scene += dt * 1000 * rate;
      samples.push({ t: scene, x: c.x, y: c.y, z: c.z, yaw: c.yaw, pitch: c.pitch, fov: c.fov });
    }
    return thinPath(samples);
  };
  const full = fly(1, 2000);
  const quarter = fly(0.25, 8000);
  // Eight seconds flown at a quarter speed is two seconds of clip.
  assert.ok(Math.abs(quarter[quarter.length - 1].t - 2000) < 40, `clip time: ${quarter[quarter.length - 1].t}`);
  // And once under way the camera moves as fast through clip time, so it plays back at the pace it would have had at 1x.
  const pace = (k: CamKey[]) => {
    const a = pathAt(k, 1000)!;
    const b = pathAt(k, 1800)!;
    return Math.hypot(b.x - a.x, b.z - a.z) / 0.8;
  };
  assert.ok(Math.abs(pace(quarter) - FLY_SPEED) < 0.1, `${pace(quarter)} tiles a clip second at 0.25x`);
  assert.ok(Math.abs(pace(full) - FLY_SPEED) < 0.1, `${pace(full)} tiles a clip second at 1x`);
  // The wheel's speed steps.
  assert.equal(nextFlySpeed(1, 1), 1.4);
  assert.equal(nextFlySpeed(1, -1), 0.7);
  assert.equal(nextFlySpeed(0.25, -1), 0.25);
});

test('path styles validate', () => {
  assert.equal(parsePathStyle(null), undefined);
  assert.deepEqual(parsePathStyle({ smooth: 7, ease: true, even: 'yes', lookAt: true }), { smooth: 1, ease: true, even: false, lookAt: true });
  assert.deepEqual(parsePathStyle({}), RAW_STYLE);
});
