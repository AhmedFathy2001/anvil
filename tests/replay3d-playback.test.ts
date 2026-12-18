// Run: npx tsx --test tests/replay3d-playback.test.ts (pure: no database, no cache, no WebGL).
import { test } from 'node:test';
import assert from 'node:assert/strict';

import {
  actorStateAt,
  buildTimeline,
  moveAt,
  moveMs,
  RUN_STEP,
  seqCyclesTo,
  seqFrameAt,
  tickAt,
  TELEPORT_UNITS,
  tickSkips,
  turnAt,
  WALK_STEP,
  type SeqTiming,
} from '../src/lib/replay3d/actors.ts';
import { attachShots, buildHits, buildShots, decodeHitsplat, hitsplatAlpha, hitsplatText, prefetchHitsplats, projectileAt, PROJECTILE } from '../src/lib/replay3d/effects.ts';
import { FIXTURE_REPLAY } from '../src/lib/replay3d/fixture.ts';
import { replayNeedsAll, type ReplayActor } from '../src/lib/replay3d/planner.ts';
import { BODY_FIND, BODY_REPLACE, bodyRecolours } from '../src/lib/replay3d/playerColours.ts';

const seq = (lengths: number[], frameStep = -1, maxLoops = 99, looping = false): SeqTiming => ({ lengths, frameStep, maxLoops, looping });

test('seq timing: the client steps frames one cycle late (a counter past the length)', () => {
  const s = seq([3, 2, 5]);
  assert.equal(seqFrameAt(s, 0, false), 0);
  assert.equal(seqFrameAt(s, 3, false), 0, 'the first frame shows one cycle more than its length');
  assert.equal(seqFrameAt(s, 4, false), 1);
  assert.equal(seqFrameAt(s, 5, false), 1);
  assert.equal(seqFrameAt(s, 6, false), 2);
  assert.equal(seqFrameAt(s, 10.9, false), 2);
  assert.equal(seqFrameAt(s, 11, false), -1, 'an action without a frame step ends after 10 + 1 cycles');
  assert.equal(seqFrameAt(s, 11, true), 0, 'a pose starts over');
  assert.equal(seqFrameAt(s, 15, true), 1);
  // Loops back over its last 2 frames (7 cycles + 1), forever unless `looping` caps it.
  const step = seq([3, 2, 5], 2);
  assert.equal(seqFrameAt(step, 11, false), 1);
  assert.equal(seqFrameAt(step, 14, false), 2);
  assert.equal(seqFrameAt(step, 11 + 8 * 50, false), 1);
  const capped = seq([3, 2, 5], 2, 2, true);
  assert.equal(seqFrameAt(capped, 11, false), 1);
  assert.equal(seqFrameAt(capped, 19, false), -1);
  assert.equal(seqFrameAt(seq([]), 0, false), -1);
  assert.equal(seqCyclesTo(s, 0), 1.5);
  assert.equal(seqCyclesTo(s, 2), 1 + 5 + 2.5);
});

test('movement: walk and run speeds, arrive early, teleports wait for the tick', () => {
  // One tile walking takes the whole tick.
  assert.deepEqual(moveAt(0, 0, 128, 0, 300, 600), [64, 0]);
  // A diagonal walk step moves both axes together and takes as long as one axis.
  assert.deepEqual(moveAt(0, 0, 128, 128, 300, 600), [64, 64]);
  // Half a tile at walking pace (4 units a cycle) is done in 16 cycles, then stands.
  assert.deepEqual(moveAt(0, 0, 64, 0, 300, 600), [60, 0]);
  assert.deepEqual(moveAt(0, 0, 64, 0, 320, 600), [64, 0]);
  assert.deepEqual(moveAt(0, 0, 64, 0, 500, 600), [64, 0]);
  // Two tiles: running, the whole tick.
  const [rx] = moveAt(0, 0, 256, 0, 300, 600);
  assert.equal(rx, 128);
  assert.equal(RUN_STEP, WALK_STEP * 2);
  // Each axis steps on its own: one tile east and half a tile north walks diagonally, then east.
  assert.deepEqual(moveAt(0, 0, 128, 64, 300, 600), [64, 64]);
  assert.equal(moveMs(128, 0), 600);
  assert.equal(moveMs(64, 0), 320, '16 cycles at 4 units');
  assert.equal(moveMs(0, 0), 0);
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

test('timeline: tick time, missed ticks snap, an attack sampled twice swings once', () => {
  // The recorder's clock wobbles, then the client hitched for about ten ticks.
  assert.deepEqual(tickSkips([0, 618, 1216, 7788, 7814, 8175]), [0, 0, 0, 10, 0, 0]);
  const frames = [
    [5000, 0, [A('p', 10, 10, { anim: 2067, pose: 2065 })], [], []],
    [5618, 0, [A('p', 10, 10, { anim: 2067, pose: 2065 })], [], []],
    [6216, 0, [A('p', 11, 10, { pose: 819 })], [], []],
    [12788, 0, [A('p', 20, 10, { pose: 819 })], [], []],
  ] as [number, number, ReplayActor[], unknown[], unknown[]][];
  // 2067 is 31 cycles (620 ms): still on at the next tick's sample, so the same swing.
  const timings: Record<number, SeqTiming> = { 2067: seq([1, 3, 2, 3, 7, 3, 2, 1, 5, 2, 2]), 2065: seq([21]), 819: seq([4, 4]) };
  const tl = buildTimeline(frames, (id) => (timings[id] ? timings[id].lengths.reduce((a, b) => a + b, 0) * 20 : undefined));
  assert.deepEqual(tl.times, [0, 600, 1200, 1800], 'tick i at i * 600 ms, whatever the stamps');
  assert.deepEqual(tl.skips, [0, 0, 0, 10]);
  const p = tl.tracks.get('p')!;
  assert.equal(p.samples[1]!.animStart, 0, 'one swing, not two');
  // Across the missed ticks the actor holds its spot, then is at the next one at once.
  const before = actorStateAt(tl, p, 1700, (id) => timings[id])!;
  assert.equal(before.x, 11 * 128 + 64);
  assert.equal(before.moving, false);
});

test('poses: walk while moving, the next tick\'s pose once arrived', () => {
  const frames = [
    [0, 0, [A('p', 10, 10, { pose: 808 })], [], []],
    [600, 0, [A('p', 10, 10, { pose: 808 })], [], []],
    [1200, 0, [A('p', 10.5, 10, { pose: 819 })], [], []],
    [1800, 0, [A('p', 11, 10, { pose: 808 })], [], []],
  ] as [number, number, ReplayActor[], unknown[], unknown[]][];
  const timings: Record<number, SeqTiming> = { 808: seq([5, 5]), 819: seq([4, 4]) };
  const timing = (id: number) => timings[id];
  const tl = buildTimeline(frames, () => undefined);
  const p = tl.tracks.get('p')!;
  // Set off just after tick 1 (recorded standing): walks in the pose it was caught in at tick 2.
  assert.equal(actorStateAt(tl, p, 700, timing)!.pose, 819);
  // Half a tile from tick 2 is done in 320 ms; then it stands in tick 3's pose.
  assert.equal(actorStateAt(tl, p, 1300, timing)!.pose, 819);
  assert.equal(actorStateAt(tl, p, 1600, timing)!.pose, 808);
});

// The newer recording fields: [10] look ref, [11] true tile, [12] action frame, [13] spot list,
// [14] overheads, [15] overhead text; frame [6] the game cycle.
const N = (key: string, x: number, y: number, tile: [number, number] | null, more: unknown[] = [], o: { anim?: number; pose?: number; ori?: number } = {}) =>
  [key, -1, x, y, o.ori ?? 0, o.anim ?? -1, o.pose ?? 808, -1, -1, 0, null, tile ? (tile[0] << 16) | tile[1] : null, ...more] as unknown as ReplayActor;

test('new fields: game cycles time the ticks; the walk follows the recorded spots evenly', () => {
  const c = (t: number) => t * 128 + 64;
  // Walking east a tile a tick: the true tile leads, the drawn spot follows a little behind it (4
  // units a cycle is 32 cycles a tile against 30-cycle ticks).
  const E = { pose: 819, ori: 1536 };
  const frames = [
    [0, 0, [N('p', c(10), c(10), [10, 10], [], { ori: 1536 })], [], [], null, 1000],
    [600, 0, [N('p', c(10), c(10), [11, 10], [], E)], [], [], null, 1030],
    [1200, 0, [N('p', c(10) + 120, c(10), [12, 10], [], E)], [], [], null, 1061],
    [1800, 0, [N('p', c(11) + 112, c(10), [13, 10], [], E)], [], [], null, 1090],
    [2400, 0, [N('p', c(12) + 104, c(10), [13, 10], [], { ori: 1536 })], [], [], null, 1120],
  ] as unknown as [number, number, ReplayActor[], unknown[], unknown[]][];
  const timings: Record<number, SeqTiming> = { 808: seq([5, 5]), 819: seq([4, 4]) };
  const timing = (id: number) => timings[id];
  const tl = buildTimeline(frames, () => undefined, () => undefined, { timing });
  assert.deepEqual(tl.times, [0, 600, 1220, 1800, 2400], 'ticks at their recorded game cycle');
  const p = tl.tracks.get('p')!;
  assert.ok(p.motion?.[1], 'stepped by the client rules from the true tiles');
  // Never stands still between ticks while the path has steps queued: an even walk.
  let stalls = 0;
  let last = actorStateAt(tl, p, 640, timing)!.x;
  for (let ms = 660; ms < 1800; ms += 20) {
    const x = actorStateAt(tl, p, ms, timing)!.x;
    if (x === last) stalls++;
    assert.ok(x >= last, 'never steps back');
    last = x;
  }
  assert.equal(stalls, 0);
  // In its last tick it walks on to its true tile (the rest of what it was sent) and stands there.
  const end = actorStateAt(tl, p, 2590, timing)!;
  assert.equal(end.x, c(13), 'stands on its true tile');
  assert.equal(end.moving, false);
});

test('hostile game cycles fall back to tick time and allocate nothing big', () => {
  const c = (t: number) => t * 128 + 64;
  const mk = (cycles: unknown[]) =>
    cycles.map((cy, i) => [i * 600, 0, [N('p', c(10 + i), c(10), [11 + i, 10])], [], [], null, cy]) as unknown as [number, number, ReplayActor[], unknown[], unknown[]][];
  for (const bad of [
    [0, 1e15, 2e15],
    [100, 50, 130],
    [0, 30, 30 + 4000],
    [0, -30, 60],
    [0, 30.5, 61],
    [0, Number.NaN, 60],
    [0, '30', 60],
  ]) {
    const tl = buildTimeline(mk(bad), () => undefined);
    assert.deepEqual(tl.times, [0, 600, 1200], `fell back for ${JSON.stringify(bad)}`);
  }
});

test('new fields: recorded frame places the action, spots rise and wait, overheads', () => {
  const timings: Record<number, SeqTiming> = { 2067: seq([1, 3, 2, 3, 7, 3, 2, 1, 5, 2, 2]), 808: seq([5, 5]), 90: seq([20, 20]) };
  const timing = (id: number) => timings[id];
  const spotTiming = (id: number) => (id === 7 ? timings[90] : undefined);
  const dur = (id: number) => (timings[id] ? (timings[id].lengths.reduce((a, b) => a + b, 0) + 1) * 20 : undefined);
  const frames = [
    [0, 0, [N('p', 0, 0, null, [0, [[7, 92, 10, 0]], [1, 2], 'Hi'], { anim: 2067 })], [], []],
    [600, 0, [N('p', 0, 0, null, [10, [[7, 92, 0, 0]], [-1, -1]], { anim: 2067 })], [], []],
    [1200, 0, [N('p', 0, 0, null, [2], { anim: 2067 })], [], []],
  ] as unknown as [number, number, ReplayActor[], unknown[], unknown[]][];
  const tl = buildTimeline(frames, dur, (id) => dur(id === 7 ? 90 : -1), { timing, spotTiming });
  const p = tl.tracks.get('p')!;
  // Frame 0 at tick 0: the server started it on that tick.
  assert.equal(p.samples[0]!.animStart, 0);
  assert.equal(p.samples[1]!.animStart, 0, 'frame 10 a tick later: the same swing');
  assert.equal(p.samples[2]!.animStart, 1200 - seqCyclesTo(timings[2067], 2) * 20, 'frame went back: a new swing');
  const at = (ms: number) => actorStateAt(tl, p, ms, timing, spotTiming)!;
  assert.equal(at(100).spots.length, 0, 'the spot waits its 10-cycle delay');
  assert.deepEqual(at(250).spots, [{ id: 7, frame: 0, height: 92 }]);
  assert.equal(at(700).spots[0]?.frame, 1, 'still the same spot, a tick on');
  assert.equal(at(100).skull, 1);
  assert.equal(at(100).prayer, 2);
  assert.equal(at(100).text, 'Hi');
  assert.equal(at(700).prayer, -1);
  assert.equal(at(700).text, null);
});

test('an action the server restarts every 3 ticks plays from each restart (picking herbs: a 40-cycle first frame)', () => {
  const pick = seq([40, 6, 7, 6, 7, 6, 6, 6, 6, 3, 4, 3]);
  const dur = () => (pick.lengths.reduce((a, b) => a + b, 0) + 1) * 20;
  const frames = [0, 0, 4, 0, 0, 4, 0].map((fr, i) => [i * 600, 0, [N('p', 0, 0, null, [fr], { anim: 2282 })], [], []]) as unknown as [number, number, ReplayActor[], unknown[], unknown[]][];
  const tl = buildTimeline(frames, dur, undefined, { timing: () => pick });
  const starts = tl.tracks.get('p')!.samples.map((s) => s!.animStart);
  assert.deepEqual(starts, [0, 0, 0, 1800, 1800, 1800, 3600]);
});

test('shots without a source take the attacker on the tile; nobody there, they stay on it', () => {
  const frames = [
    [0, 0, [A('a', 10, 10, { anim: 426 }), A('b', 10, 11), A('t', 15, 10)], [], [[1, null, null, 10, 10, 15, 10, 30], [2, null, null, 40, 40, 15, 10, 30]]],
  ] as unknown as [number, number, ReplayActor[], unknown[], unknown[]][];
  const tl = buildTimeline(frames, () => 600);
  const shots = buildShots(frames as unknown as unknown[][], tl.times);
  attachShots(shots, tl);
  assert.equal(shots[0].fromKey, 'a');
  assert.equal(shots[0].toKey, 't');
  assert.equal(shots[1].fromKey, null, 'nobody near: drawn from the tile');
  assert.equal(shots[1].toKey, 't');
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
      // Slot 2 still shows: the client goes on round to 3, not back to the free 0.
      ['a', 3],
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
  // The player moves on to a new instance (a raid's next room, hundreds of tiles off): the area is
  // where they spent the most ticks, and what was near the other place is left out.
  const room = (x: number) => [0, 0, [A('me', x, 6820), A('n1', x + 5, 6820)], [], []];
  const moved = replayNeedsAll([room(10336), room(10337), room(11089), room(11090), room(11091)] as never, {}, { maxRadius: 40 });
  assert.ok(Math.abs(moved.area.x - 11092) <= 3, `area x ${moved.area.x}`);
  assert.equal(moved.area.radius, 16);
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

test('moving through a tick: paced to land on the next recorded spot, never early then standing; run pace runs', () => {
  // Caught at the tick still walking (819) a tile and a half short, running (824) the rest.
  const frames = [
    [1000, 0, [A('me', 10, 10, { pose: 819 })], [], []],
    [1600, 0, [A('me', 10, 11.5, { pose: 824 })], [], []],
    [2200, 0, [A('me', 10, 13.5, { pose: 824 })], [], []],
    [2800, 0, [A('me', 10, 13.5)], [], []],
  ] as [number, number, ReplayActor[], unknown[], unknown[]][];
  const timings: Record<number, SeqTiming> = { 808: seq([5, 5]), 819: seq([4, 4, 4]), 824: seq([3, 3, 3]) };
  const timing = (id: number) => timings[id];
  const tl = buildTimeline(frames, () => undefined);
  const me = tl.tracks.get('me')!;
  const at = (ms: number) => actorStateAt(tl, me, ms, timing)!;
  // 192 units over a 600 ms tick: still on the way at 500 ms, at 5/6 of it.
  assert.equal(at(500).y, 10 * 128 + 64 + 160);
  assert.equal(at(500).moving, true);
  assert.equal(at(300).seq, 824, 'a run pace runs, though the tick caught it walking');
  // The last move ends the walk: it keeps the client's pace and stands once there.
  assert.equal(at(1200 + 590).y, 13.5 * 128 + 64);
});

test('hitsplat prefetch asks for the configs reference table with the types (no race with the scene prefetch)', async () => {
  const asked: string[] = [];
  const cache = {
    store: { fetchGroups: async (refs: Iterable<readonly [number, number]>) => void asked.push(...[...refs].map(([i, g]) => `${i}/${g}`)), holds: () => false, has: () => false },
    configArchive: () => {
      throw new Error('not fetched');
    },
    fontMetrics: () => null,
  } as unknown as Parameters<typeof prefetchHitsplats>[0];
  await prefetchHitsplats(cache, [16]);
  assert.ok(asked.includes('255/2') && asked.includes('2/32'), asked.join(' '));
});

test("hits: slotted as Actor.addHitSplat slots them (round from the last slot, start over when all are free, full actors by opcode 12)", () => {
  const at = (n: number) => Array.from({ length: n }, (_, i) => i * 600);
  // Two at once (slots 0, 1); 0 frees, 1 still busy: the next goes round to 2, not back to 0.
  let frames: unknown[][] = [
    [0, 0, [], [['a', 1, 1], ['a', 2, 1]], []],
    [0, 0, [], [['a', 3, 1]], []],
  ];
  const ends = (t: number) => (t === 1 ? 1000 : 2000);
  // Type 1 shows 1 s; type 2 shows 2 s.
  frames[0][3] = [['a', 1, 1], ['a', 2, 2]];
  assert.deepEqual(buildHits(frames, [0, 1200], ends).map((h) => h.slot), [0, 1, 2]);
  // Five at once: the fifth is dropped by default (-1) ...
  frames = [[0, 0, [], [1, 2, 3, 4, 5].map((n) => ['a', n, 1]), []]];
  const five = buildHits(frames, [0], 1000);
  assert.deepEqual(five.map((h) => h.slot), [0, 1, 2, 3]);
  // ... takes the soonest gone slot with 0, and that splat goes as it comes ...
  frames = [
    [0, 0, [], [1, 2, 3].map((n) => ['a', n, 1]), []],
    [0, 0, [], [['a', 4, 1], ['a', 5, 1]], []],
  ];
  const zero = buildHits(frames, at(2), 1000, () => 0);
  assert.deepEqual(zero.map((h) => h.slot), [0, 1, 2, 3, 0]);
  assert.equal(zero[0].end, 600);
  assert.equal(zero[4].end, 1600);
  // ... and with 1 the smallest amount, only when the new one is bigger.
  frames = [[0, 0, [], [['a', 9, 1], ['a', 2, 1], ['a', 7, 1], ['a', 8, 1], ['a', 5, 1], ['a', 1, 1]], []]];
  assert.deepEqual(buildHits(frames, [0], 1000, () => 1).map((h) => [h.amount, h.slot]), [[9, 0], [2, 1], [7, 2], [8, 3], [5, 1]]);
});

test('hitsplat types: opcode 12 is the full-actor rule', () => {
  assert.equal(decodeHitsplat(new Int8Array([0])).replace, -1);
  assert.equal(decodeHitsplat(new Int8Array([12, 1, 0])).replace, 1);
});

test("Yama's wave (spot 3278) plays on through the throne's id change: one start, no jump, gone after its last tick", () => {
  // Session 30 (stream 12): the throne's row as recorded, 124 (Yama on his throne) to 14157 (the empty throne) on the
  // wave's last tick, the spot's frame 30 cycles on each tick.
  const wave = [[3278, 0, 0, 1], [3278, 0, -30, 31], [3278, 0, -60, 61], [3278, 0, -90, 91], [3278, 0, -120, 121]];
  const row = (i: number) => {
    const r = N('throne', 6000, 6000, null, [-1, i < wave.length ? [wave[i]] : []]) as unknown as unknown[];
    r[1] = i === 4 ? 14157 : 124;
    return r;
  };
  const frames = Array.from({ length: 7 }, (_, i) => [i * 600, 0, [row(i)], [], [], null, 1000 + i * 30]) as unknown as [number, number, ReplayActor[], unknown[], unknown[]][];
  const lengths = Array.from({ length: 150 }, () => 1);
  const spotTiming = (id: number) => (id === 3278 ? seq(lengths) : undefined);
  const tl = buildTimeline(frames, () => undefined, () => 151 * 20, { spotTiming });
  const s = tl.tracks.get('throne')!.samples;
  const starts = s.slice(0, 5).map((x) => x!.spots[0]?.start);
  assert.deepEqual(new Set(starts).size, 1, 'one start the whole wave, the id change included');
  const at = (ms: number) => actorStateAt(tl, tl.tracks.get('throne')!, ms, () => undefined, spotTiming)!;
  const frameAt = [0, 300, 600, 1500, 2400, 2700].map((ms) => at(ms).spots[0]?.frame);
  for (let k = 1; k < frameAt.length; k++) assert.ok(frameAt[k]! > frameAt[k - 1]!, `frames climb: ${frameAt}`);
  assert.equal(at(3000).spots.length, 0, 'gone once the client stopped showing it');
});
