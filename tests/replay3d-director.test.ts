// Run: npx tsx --test tests/replay3d-director.test.ts (pure: camera maths, shot timing, branding timing, export sizes).
import { test } from 'node:test';
import assert from 'node:assert/strict';

import { presetPose } from '../src/lib/replay3d/camera/presets.ts';
import { blendPose, poseAtTime, TRANSITION_MS } from '../src/lib/replay3d/camera/shots.ts';
import { actorTrack, clipDuration, facingVector, tickAt, type TrackFrame } from '../src/lib/replay3d/camera/track.ts';
import type { CameraPose, Shot, Vec3 } from '../src/lib/replay3d/camera/types.ts';
import { codecCandidates, frameCount, outputSize } from '../src/lib/replay3d/export/formats.ts';
import { END_CARD_MS, momentAt, outputLength, phaseAt, TITLE_CARD_MS } from '../src/lib/replay3d/overlay/timeline.ts';
import type { ReplayActor } from '../src/lib/replay3d/planner.ts';

const near = (a: number, b: number, eps = 1e-6) => assert.ok(Math.abs(a - b) < eps, `${a} ≈ ${b}`);
const actor = (key: string, tx: number, ty: number, facing: number): ReplayActor => [key, -1, tx * 128, ty * 128, facing, -1, 808, -1, -1, 0];
// Scene mapping for tests: tiles, scene z = -north (as ReplayRenderer.worldToScene, flat ground).
const toScene = (x: number, y: number): Vec3 => ({ x: x / 128, y: 0, z: -y / 128 });
const frames: TrackFrame[] = [
  [1000, 0, [actor('me', 10, 10, 1024), actor('n1', 14, 10, 0)]],
  [1600, 0, [actor('me', 11, 10, 1536), actor('n1', 14, 10, 0)]],
  [2200, 0, [actor('me', 30, 10, 1536), actor('n1', 14, 10, 0)]],
];
const actorsAt = actorTrack(frames, toScene);
const base = { actorsAt, subject: 'me', aspect: 16 / 9 };

test('facing: 0 south, 512 west, 1024 north, 1536 east (scene z points south)', () => {
  const s = facingVector(0);
  near(s.x, 0);
  near(s.z, 1);
  near(facingVector(512).x, -1);
  near(facingVector(1024).z, -1);
  near(facingVector(1536).x, 1);
});

test('clip time maps to ticks; duration runs to the end of the last tick', () => {
  assert.equal(clipDuration(frames), 1800);
  assert.equal(tickAt(frames, -50), 0);
  assert.equal(tickAt(frames, 599), 0);
  assert.equal(tickAt(frames, 600), 1);
  assert.equal(tickAt(frames, 99999), 2);
});

test('actor track glides between ticks but not across a teleport', () => {
  near(actorsAt(300).find((a) => a.key === 'me')!.pos.x, 10.5);
  // 11 → 30 tiles in one tick is a teleport: holds at 11 until the tick.
  near(actorsAt(900).find((a) => a.key === 'me')!.pos.x, 11);
  near(actorsAt(1200).find((a) => a.key === 'me')!.pos.x, 30);
});

test('presets are pure functions of time', () => {
  for (const p of ['follow', 'pullOut', 'wide', 'pushIn', 'orbit', 'yourView'] as const) {
    assert.deepEqual(presetPose(p, { ...base, t: 450, start: 0 }), presetPose(p, { ...base, t: 450, start: 0 }));
  }
});

test('follow sits behind the subject, above, with who they fight ahead', () => {
  // n1 stands 4 tiles east of "me": the camera is west of them (smaller x), looking down past them at it.
  const pose = presetPose('follow', { ...base, t: 0, start: 0 });
  assert.ok(pose.position.x < pose.target.x - 3);
  assert.ok(pose.position.y > pose.target.y + 3, 'well above, not at ground level');
  assert.ok(pose.target.x > 10 && pose.target.x < 12, 'the centre leans toward the fight');
});

test('shots follow on springs: no step with the ticks, a cut on a teleport, the same with or without a memo', () => {
  const memo = {};
  const at = (t: number, m?: object) => presetPose('follow', { ...base, t, start: 0, memo: m });
  // Smooth: the camera's move between two frames 33 ms apart stays small while walking.
  for (let t = 100; t < 1100; t += 33) assert.ok(Math.hypot(at(t + 33).target.x - at(t).target.x, at(t + 33).target.z - at(t).target.z) < 0.25, `step at ${t}`);
  // The teleport (11 to 30 tiles at 1200): straight there, not a slide.
  assert.ok(at(1250).target.x > 25);
  assert.ok(at(1150).target.x < 13);
  // A memo keeps the steps; the answer is the same as working it out afresh (once settled).
  for (const t of [300, 900, 1700]) near(at(t, memo).target.x, at(t).target.x, 1e-3);
});

test('the map in the way: the camera rises (or comes in) until the subject can be seen', () => {
  const free = presetPose('follow', { ...base, t: 400, start: 0 });
  // A wall a tile west of everyone, 3 tiles high: blocks a line that passes it below that.
  const blocked = (a: { x: number; y: number }, b: { x: number; y: number }) => {
    const f = (9 - a.x) / (b.x - a.x);
    return f > 0 && f < 1 && a.y + (b.y - a.y) * f < 3;
  };
  const seen = presetPose('follow', { ...base, t: 400, start: 0, blocked });
  const elev = (p: CameraPose) => Math.atan2(p.position.y - p.target.y, Math.hypot(p.position.x - p.target.x, p.position.z - p.target.z));
  assert.ok(elev(seen) > elev(free) || Math.hypot(seen.position.x - seen.target.x, seen.position.z - seen.target.z) < Math.hypot(free.position.x - free.target.x, free.position.z - free.target.z));
});

test('pull out moves away over time, push in moves closer', () => {
  const dist = (p: CameraPose) => Math.hypot(p.position.x - p.target.x, p.position.y - p.target.y, p.position.z - p.target.z);
  assert.ok(dist(presetPose('pullOut', { ...base, t: 1500, start: 0 })) > dist(presetPose('pullOut', { ...base, t: 0, start: 0 })));
  assert.ok(dist(presetPose('pushIn', { ...base, t: 1500, start: 0 })) < dist(presetPose('pushIn', { ...base, t: 0, start: 0 })));
});

test('wide aims between the subject and those round them, never nearer for a tall frame', () => {
  const wide = presetPose('wide', { ...base, t: 0, start: 0 });
  assert.ok(wide.target.x > 10 && wide.target.x < 14);
  const tall = presetPose('wide', { ...base, aspect: 9 / 16, t: 0, start: 0 });
  const d = (p: CameraPose) => Math.hypot(p.position.x - p.target.x, p.position.z - p.target.z);
  assert.ok(d(tall) >= d(wide));
});

test('free uses its pose; no actors falls back to a fixed view', () => {
  const pose: CameraPose = { position: { x: 1, y: 2, z: 3 }, target: { x: 0, y: 0, z: 0 }, fov: 40 };
  assert.deepEqual(presetPose('free', { ...base, t: 0, start: 0, freePose: pose }), pose);
  assert.ok(presetPose('follow', { ...base, actorsAt: () => [], t: 0, start: 0 }).position);
});

test('shots: hold before the first, blend into the next, glide between free poses', () => {
  const shots: Shot[] = [
    { id: 'a', at: 0, preset: 'follow' },
    { id: 'b', at: 600, preset: 'wide' },
  ];
  assert.deepEqual(poseAtTime(shots, base, 300), presetPose('follow', { ...base, t: 300, start: 0 }));
  const mid = poseAtTime(shots, base, 600 + TRANSITION_MS / 2);
  const from = presetPose('follow', { ...base, t: 600 + TRANSITION_MS / 2, start: 0 });
  const to = presetPose('wide', { ...base, t: 600 + TRANSITION_MS / 2, start: 600 });
  assert.deepEqual(mid, blendPose(from, to, 0.5));
  assert.deepEqual(poseAtTime(shots, base, 600 + TRANSITION_MS), presetPose('wide', { ...base, t: 600 + TRANSITION_MS, start: 600 }));

  const p1: CameraPose = { position: { x: 0, y: 5, z: 0 }, target: { x: 0, y: 0, z: 0 }, fov: 45 };
  const p2: CameraPose = { position: { x: 10, y: 5, z: 0 }, target: { x: 10, y: 0, z: 0 }, fov: 45 };
  const free: Shot[] = [
    { id: 'f1', at: 1000, preset: 'free', pose: p1 },
    { id: 'f2', at: 2000, preset: 'free', pose: p2 },
  ];
  near(poseAtTime(free, base, 1500).position.x, 5);
  assert.deepEqual(poseAtTime(free, base, 500), p1);
  assert.deepEqual(poseAtTime(free, base, 2500), p2);
});

test('branding timing: title card, end card, corner mark', () => {
  const b = { title: 'Run', eventName: 'Bingo' };
  assert.equal(outputLength(5000, b), 5000 + END_CARD_MS);
  assert.equal(outputLength(5000, { endCard: false }), 5000);
  assert.equal(phaseAt(100, 5000, b).title, 1);
  assert.equal(phaseAt(100, 5000, b).mark, 0);
  assert.equal(phaseAt(TITLE_CARD_MS + 10, 5000, b).title, 0);
  assert.equal(phaseAt(TITLE_CARD_MS + 10, 5000, b).mark, 1);
  assert.equal(phaseAt(100, 5000, { titleCard: true }).title, 0, 'no title text, no card');
  const end = phaseAt(5000 + END_CARD_MS - 1, 5000, b);
  assert.equal(end.end, 1);
  assert.equal(end.sceneMs, 4999, 'scene holds on the last clip frame');
  assert.equal(phaseAt(3000, 5000, { watermark: false }).mark, 0);
});

test('moment cards slide in, hold, slide out; a later card replaces an earlier one', () => {
  const cards = [
    { at: 1000, title: 'A' },
    { at: 2000, title: 'B' },
  ];
  assert.equal(momentAt(cards, 900), null);
  assert.equal(momentAt(cards, 1000)!.shown, 0);
  assert.equal(momentAt(cards, 1600)!.shown, 1);
  assert.equal(momentAt(cards, 2500)!.card.title, 'B');
  assert.equal(momentAt(cards, 2000 + 3200), null);
});

test('export sizes, codec levels and frame counts', () => {
  assert.deepEqual(outputSize('16:9', '720p'), { width: 1280, height: 720 });
  assert.deepEqual(outputSize('9:16', '1080p'), { width: 1080, height: 1920 });
  assert.deepEqual(outputSize('1:1', '720p'), { width: 720, height: 720 });
  assert.equal(codecCandidates(1280, 720)[0].codec, 'avc1.64001f');
  assert.equal(codecCandidates(1080, 1920)[0].codec, 'avc1.640028');
  assert.equal(frameCount(8700), 261);
});

test('integration: the real playback drives the Director (seek applies at once, the last moment reads as the end)', async () => {
  const { fromPlayback } = await import('../src/lib/replay3d/export/playback.ts');
  const { tickPosition } = await import('../src/lib/replay3d/playback.ts');
  const log: string[] = [];
  let frameCb: ((ms: number) => void) | null = null;
  const real = {
    duration: 3000,
    ticks: 5,
    seek: (ms: number) => log.push(`seek ${ms}`),
    update: () => log.push('update'),
    play: () => log.push('play'),
    pause: () => log.push('pause'),
    setSpeed: (s: number) => log.push(`speed ${s}`),
    onFrame: (cb: (ms: number) => void) => {
      frameCb = cb;
      return () => (frameCb = null);
    },
    tickAt: (ms: number) => Math.min(4, Math.floor(ms / 600)),
    tickTime: (i: number) => i * 600,
  };
  const pb = fromPlayback(real as unknown as Parameters<typeof fromPlayback>[0]);
  assert.equal(pb.duration, 3000);
  await pb.seek(1234);
  assert.deepEqual(log, ['seek 1234', 'update']);
  const seen: number[] = [];
  pb.onTick((ms) => seen.push(ms));
  (frameCb as unknown as (ms: number) => void)(900);
  (frameCb as unknown as (ms: number) => void)(2999);
  assert.deepEqual(seen, [900, 3000]);
  near(tickPosition(real, 900), 1.5);
  near(tickPosition(real, 2700), 4.5);
  near(tickPosition(real, 0), 0);
});

test('follow: no swing at the start when the first tick faces south and the rest north', () => {
  const turn: TrackFrame[] = [[0, 0, [actor('me', 10, 10, 0)]]];
  for (let i = 1; i < 10; i++) turn.push([i * 600, 0, [actor('me', 10, 10, 1024)]]);
  const ctx = (t: number) => ({ actorsAt: actorTrack(turn, toScene), subject: 'me', aspect: 16 / 9, t, start: 0 });
  const p0 = presetPose('follow', ctx(0)).position;
  for (const t of [300, 600, 1200, 2400]) {
    const p = presetPose('follow', ctx(t)).position;
    near(p.x, p0.x);
    near(p.z, p0.z);
  }
  // Behind a subject that faces north (scene -z) is to its south (+z): the first tick's south is ignored.
  assert.ok(p0.z > -10 + 3, String(p0.z));
});

test('a big NPC between the camera and the subject: the camera rises over it', () => {
  // A 5-tile NPC standing 3 tiles west of "me" (where Follow's camera looks from, n1 being east).
  const withBig = (ms: number) => [...actorsAt(ms), { key: 'n9', pos: { x: 7, y: 0, z: -10 }, facing: { x: 1, z: 0 } }];
  const elev = (p: CameraPose) => Math.atan2(p.position.y - p.target.y, Math.hypot(p.position.x - p.target.x, p.position.z - p.target.z));
  const plain = presetPose('follow', { ...base, actorsAt: withBig, opponentAt: () => 'n1', t: 500, start: 0 });
  const seen = presetPose('follow', { ...base, actorsAt: withBig, opponentAt: () => 'n1', bulkOf: (k) => (k === 'n9' ? 5 : 1), t: 500, start: 0 });
  assert.ok(elev(seen) > elev(plain) + 0.1, `${elev(seen)} ${elev(plain)} ${JSON.stringify(plain)}`);
});

test('far shots sweep no faster than about half a tile a frame', () => {
  for (const p of ['wide', 'boss', 'orbit', 'follow'] as const) {
    let last = presetPose(p, { ...base, t: 0, start: 0 }).position;
    for (let t = 33; t < 2200; t += 33) {
      const now = presetPose(p, { ...base, t, start: 0 }).position;
      const d = Math.hypot(now.x - last.x, now.y - last.y, now.z - last.z);
      if (!(t > 1150 && t < 1300)) assert.ok(d < 0.55, `${p} at ${t}: ${d.toFixed(2)}`);
      last = now;
    }
  }
});
