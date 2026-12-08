// Run: npx tsx --test tests/replay3d-playback.test.ts (pure: no database, no cache, no WebGL).
import { test } from 'node:test';
import assert from 'node:assert/strict';

import {
  actorStateAt,
  buildTimeline,
  moveAt,
  RUN_SPEED,
  seqFrameAt,
  tickAt,
  TELEPORT_UNITS,
  turnAt,
  WALK_SPEED,
  type SeqTiming,
} from '../src/lib/replay3d/actors.ts';
import { buildHits, buildShots, decodeHitsplat, hitsplatAlpha, hitsplatText, projectileAt, PROJECTILE } from '../src/lib/replay3d/effects.ts';
import { FIXTURE_REPLAY } from '../src/lib/replay3d/fixture.ts';
import { replayNeedsAll, type ReplayActor } from '../src/lib/replay3d/planner.ts';
import { BODY_FIND, BODY_REPLACE, bodyRecolours } from '../src/lib/replay3d/playerColours.ts';

const seq = (lengths: number[], frameStep = -1, maxLoops = 99, looping = false): SeqTiming => ({ lengths, frameStep, maxLoops, looping });

test('seq timing: frames by cycle, ends, loops and frame steps', () => {
  const s = seq([3, 2, 5]);
  assert.equal(seqFrameAt(s, 0, false), 0);
  assert.equal(seqFrameAt(s, 2.9, false), 0);
  assert.equal(seqFrameAt(s, 3, false), 1);
  assert.equal(seqFrameAt(s, 5, false), 2);
  assert.equal(seqFrameAt(s, 9.9, false), 2);
  assert.equal(seqFrameAt(s, 10, false), -1, 'an action without a frame step ends');
  assert.equal(seqFrameAt(s, 10, true), 0, 'a pose starts over');
  assert.equal(seqFrameAt(s, 13, true), 1);
  // Loops back over its last 2 frames (7 cycles), forever unless `looping` caps it.
  const step = seq([3, 2, 5], 2);
  assert.equal(seqFrameAt(step, 10, false), 1);
  assert.equal(seqFrameAt(step, 12, false), 2);
  assert.equal(seqFrameAt(step, 10 + 7 * 50, false), 1);
  const capped = seq([3, 2, 5], 2, 2, true);
  assert.equal(seqFrameAt(capped, 10, false), 1);
  assert.equal(seqFrameAt(capped, 17, false), -1);
  assert.equal(seqFrameAt(seq([]), 0, false), -1);
});

test('movement: walk and run speeds, arrive early, teleports wait for the tick', () => {
  // One tile walking takes the whole tick.
  assert.deepEqual(moveAt(0, 0, 128, 0, 300, 600), [64, 0]);
  // A diagonal walk step moves both axes together and takes as long as one axis.
  assert.deepEqual(moveAt(0, 0, 128, 128, 300, 600), [64, 64]);
  // Half a tile at walking speed is done in half the tick, then stands.
  assert.deepEqual(moveAt(0, 0, 64, 0, 300, 600), [64, 0]);
  assert.deepEqual(moveAt(0, 0, 64, 0, 150, 600), [32, 0]);
  // Two tiles: running, the whole tick.
  const [rx] = moveAt(0, 0, 256, 0, 300, 600);
  assert.equal(rx, 128);
  assert.ok(RUN_SPEED > WALK_SPEED);
  // Teleport: stays put until the next tick.
  assert.deepEqual(moveAt(0, 0, TELEPORT_UNITS + 1, 0, 500, 600), [0, 0]);
});

test('turning: the short way round at 32 units a cycle', () => {
  assert.equal(turnAt(0, 512, 0), 0);
  assert.equal(turnAt(0, 512, 100), 160);
  assert.equal(turnAt(0, 512, 1000), 512);
  // 0 → 1536 is a quarter turn the other way.
  assert.equal(turnAt(0, 1536, 100), 2048 - 160);
  assert.equal(turnAt(2000, 100, 20), 2032);
});

const A = (key: string, x: number, y: number, o: Partial<{ anim: number; pose: number; spot: number; ori: number; npc: number }> = {}): ReplayActor => [
  key,
  o.npc ?? -1,
  x * 128 + 64,
  y * 128 + 64,
  o.ori ?? 0,
  o.anim ?? -1,
  o.pose ?? 808,
  o.spot ?? -1,
  -1,
  0,
];

test('timeline: appear and leave on ticks, restart repeated animations', () => {
  const frames = [
    [1000, 0, [A('me', 10, 10, { anim: 422 }), A('n1', 5, 5, { npc: 3 })], [], []],
    [1600, 0, [A('me', 11, 10, { anim: 422, pose: 819 })], [], []],
    [2200, 0, [A('me', 12, 10, { anim: 422, pose: 819 })], [], []],
    [2800, 0, [A('me', 12, 10, { anim: 422 }), A('n1', 5, 5, { npc: 3 })], [], []],
  ] as [number, number, ReplayActor[], unknown[], unknown[]][];
  // seq 422 lasts 1000 ms; 808/819 loop.
  const timings: Record<number, SeqTiming> = { 422: seq([10, 20, 20]), 808: seq([5, 5]), 819: seq([4, 4, 4]) };
  const timing = (id: number) => timings[id];
  const tl = buildTimeline(frames, (id) => (timings[id] ? timings[id].lengths.reduce((a, b) => a + b, 0) * 20 : undefined));
  assert.deepEqual(tl.times, [0, 600, 1200, 1800]);
  assert.equal(tl.duration, 2400);
  assert.equal(tickAt(tl.times, 599), 0);
  assert.equal(tickAt(tl.times, 600), 1);
  assert.equal(tickAt(tl.times, 99999), 3);
  const me = tl.tracks.get('me')!;
  assert.equal(me.samples[0]!.animStart, 0);
  assert.equal(me.samples[1]!.animStart, 0, 'still playing: same start');
  assert.equal(me.samples[2]!.animStart, 1200, 'past its length: started again');
  assert.equal(me.samples[1]!.poseStart, 600);
  assert.equal(me.samples[2]!.poseStart, 600);
  // The npc is missing from ticks 1 and 2 (the recorder's actor cap) and back at tick 3: it stays.
  const n1 = tl.tracks.get('n1')!;
  assert.ok(actorStateAt(tl, n1, 300, timing));
  assert.ok(actorStateAt(tl, n1, 700, timing));
  assert.equal(n1.samples[1]!.filled, true);
  assert.ok(actorStateAt(tl, n1, 1900, timing));
  // Mid-walk, playing the action (frame 1 after 200 ms = 10 cycles), with the walk frame alongside.
  const s = actorStateAt(tl, me, 900, timing)!;
  assert.equal(s.x, 11 * 128 + 64 + 64);
  assert.equal(s.seq, 422);
  assert.equal(s.frame, 2);
  assert.equal(s.pose, 819);
  assert.ok(s.moving);
  // After the action ran out, the pose shows.
  const late = actorStateAt(tl, me, 2300, timing)!;
  assert.equal(late.seq, 808, 'started at 1200, so 1100 ms in it has ended: the idle pose shows');
});

test('projectiles: leave ahead of the source, arc up, land on the target', () => {
  const start = projectileAt(0, 0, 1280, 0, 0, 0, 40, 0);
  assert.equal(start.x, PROJECTILE.startDistance);
  assert.equal(start.h, PROJECTILE.startHeight);
  const end = projectileAt(0, 0, 1280, 0, 0, 0, 40, 40);
  assert.equal(Math.round(end.x), 1280);
  assert.equal(Math.round(end.h), PROJECTILE.endHeight);
  const early = projectileAt(0, 0, 1280, 0, 0, 0, 40, 5);
  assert.ok(early.h > PROJECTILE.startHeight, 'rises first');
  assert.ok(early.pitch > 0 && end.pitch < 0, 'noses up, then down');
  // Heading east (+x) is 1536 in client units.
  assert.equal(Math.round(start.yaw), 1536);
  // Ground heights carry through.
  assert.equal(projectileAt(0, 0, 640, 0, 100, 0, 10, 0).h, 100 + PROJECTILE.startHeight);
});

test('hits and shots from frames', () => {
  const frames = [
    [0, 0, [], [['a', 3, 16], ['a', 0, 12], ['b', 5, 17]], [[91, 'me', 'a', 10, 10, 12, 10, 50]]],
    [600, 0, [], [['a', 1, 16]], []],
    [1200, 0, [], [['a', 2, 16]], []],
  ];
  const hits = buildHits(frames, [0, 600, 1200], 1000);
  assert.deepEqual(
    hits.map((h) => [h.key, h.slot]),
    [
      ['a', 0],
      ['a', 1],
      ['b', 0],
      ['a', 2],
      ['a', 0],
    ],
  );
  const shots = buildShots(frames, [0, 600, 1200]);
  assert.equal(shots.length, 1);
  assert.equal(shots[0].end, 1000);
  assert.equal(shots[0].fromX, 10 * 128 + 64);
});

test('hitsplat types decode (RuneLite HitSplatLoader opcodes)', () => {
  // op5 middle sprite 1359 (big smart as a short), op8 format "%1", op9 50 cycles, op13 text y 1, op14 fade at 30.
  const bytes = [5, 0x05, 0x4f, 8, 0, 0x25, 0x31, 0, 9, 0, 50, 13, 0, 1, 14, 0, 30, 0];
  const t = decodeHitsplat(new Int8Array(bytes));
  assert.equal(t.middle, 1359);
  assert.equal(t.format, '%1');
  assert.equal(t.displayCycles, 50);
  assert.equal(t.textOffsetY, 1);
  assert.equal(hitsplatText(t, 42), '42');
  assert.equal(hitsplatAlpha(t, 10), 1);
  assert.equal(hitsplatAlpha(t, 40), 0.5);
  assert.equal(hitsplatAlpha(t, 50), 0);
});

test('body colours: the client tables, index 0 is the kit colour', () => {
  assert.deepEqual(bodyRecolours([0, 0, 0, 0, 0]).length, 1, 'only the second hair shade differs at 0');
  const r = bodyRecolours([3, 1, 2, 4, 7]);
  assert.deepEqual(r[0], [BODY_FIND[0], BODY_REPLACE[0][3]]);
  assert.ok(r.some(([from, to]) => from === 4550 && to === BODY_REPLACE[4][7]));
  for (const row of BODY_REPLACE) for (const v of row) assert.ok(v >= 0 && v <= 0xffff);
  // Out of range picks nothing for that part.
  assert.ok(!bodyRecolours([99, 0, 0, 0, 0]).some(([from]) => from === BODY_FIND[0]));
});

test('whole-replay planning: every actor, seq and projectile', () => {
  const n = replayNeedsAll(FIXTURE_REPLAY.frames, FIXTURE_REPLAY.looks);
  assert.ok(n.seqIds.includes(711) && n.seqIds.includes(6184) && n.seqIds.includes(5848));
  assert.ok(n.spotAnimIds.includes(90) && n.spotAnimIds.includes(91) && n.spotAnimIds.includes(92));
  assert.deepEqual(n.npcIds.sort(), [2790, 3029]);
  assert.equal(n.looks.length, 2);
  assert.ok(n.area.radius >= 16);
  // Actors far apart widen the area (capped).
  const far = replayNeedsAll(
    [[0, 0, [A('me', 3200, 3200), A('p1', 3260, 3200)], [], []]],
    {},
    { maxRadius: 40 },
  );
  assert.equal(far.area.x, 3230);
  assert.equal(far.area.radius, 33);
});

test('hits: a slot frees when its splat has gone, by the type\'s own display time', () => {
  // Two hits on one actor 1.2 s apart: with a 50-cycle (1 s) type the second reuses the centre
  // slot; with the old fixed 70 cycles it was pushed up onto the health bar.
  const frames = [
    [0, 0, [], [['a', 1, 17]], []],
    [0, 0, [], [], []],
    [0, 0, [], [['a', 16, 17]], []],
  ];
  const byType = buildHits(frames, [0, 600, 1200], () => 50 * 20);
  assert.deepEqual(
    byType.map((h) => h.slot),
    [0, 0],
  );
  assert.deepEqual(
    buildHits(frames, [0, 600, 1200], 70 * 20).map((h) => h.slot),
    [0, 1],
  );
});
