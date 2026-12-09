import { test } from 'node:test';
import assert from 'node:assert/strict';

import { MoveType, Mover } from '../src/lib/replay3d/rs/movement.ts';
import { DEFAULT_RULES, scoreTrack, spread, stepTrack, type MotionSample } from '../src/lib/replay3d/motion.ts';
import { actorStateAt, buildTimeline, type SeqTiming } from '../src/lib/replay3d/actors.ts';
import type { ReplayActor } from '../src/lib/replay3d/planner.ts';

const C = (t: number) => t * 128 + 64;

test('mover: a walk is 4 units a cycle, a run 8, catching up 6 and 8 when steps pile up, a far step jumps', () => {
  const walk = new Mover(C(10), C(10), 1536);
  walk.queue(11, 10, MoveType.WALK);
  walk.cycle();
  assert.equal(walk.x - C(10), 4);
  const run = new Mover(C(10), C(10), 1536);
  run.queue(12, 10, MoveType.RUN);
  run.cycle();
  assert.equal(run.x - C(10), 8);
  const behind = new Mover(C(10), C(10), 1536);
  for (const x of [11, 12, 13]) behind.queue(x, 10, MoveType.WALK);
  behind.cycle();
  assert.equal(behind.x - C(10), 6, 'three steps queued: 6');
  behind.queue(14, 10, MoveType.WALK);
  behind.cycle();
  assert.equal(behind.x - C(10), 14, 'four: 8');
  const far = new Mover(C(10), C(10), 1536);
  far.queue(13, 10, MoveType.RUN);
  far.cycle();
  assert.equal(far.x, C(13), 'more than 256 units away: there at once');
});

test('mover: held by an animation it waits, then makes the held cycles up at 8 a cycle', () => {
  const m = new Mover(C(10), C(10), 1536);
  m.queue(11, 10, MoveType.WALK);
  m.queue(12, 10, MoveType.WALK);
  m.hold = true;
  for (let i = 0; i < 5; i++) m.cycle();
  assert.equal(m.x, C(10));
  m.hold = false;
  m.cycle();
  assert.equal(m.x - C(10), 8, 'catching up');
  assert.equal(m.stalled, 4);
});

/**
 * A synthetic recording made by the client's rules themselves: at each tick the drawn spot and the
 * true tile are sampled, one cycle later the tile is queued (a knight's run through the straight
 * neighbour first), then the rest of the tick is stepped.
 */
function record(tiles: [number, number][], cyclesPerTick = 30): MotionSample[] {
  const m = new Mover(C(tiles[0][0]), C(tiles[0][1]), 1536);
  const out: MotionSample[] = [];
  let [lx, ly] = tiles[0];
  tiles.forEach(([tx, ty], k) => {
    out.push({ cycle: 1000 + k * cyclesPerTick, x: m.x, y: m.y, orientation: m.rotation, tileX: tx, tileY: ty });
    m.cycle();
    const dx = tx - lx;
    const dy = ty - ly;
    const d = Math.max(Math.abs(dx), Math.abs(dy));
    if (d === 1) m.queue(tx, ty, MoveType.WALK);
    else if (d === 2) {
      if (Math.abs(dx) !== Math.abs(dy) && dx !== 0 && dy !== 0) m.queue(lx + Math.trunc(dx / 2), ly + Math.trunc(dy / 2), MoveType.RUN);
      m.queue(tx, ty, MoveType.RUN);
    }
    lx = tx;
    ly = ty;
    for (let c = 1; c < cyclesPerTick; c++) m.cycle();
  });
  return out;
}

// Walks east, breaks into a run with a knight's move, runs on, stops.
const TILES: [number, number][] = [[10, 10], [11, 10], [12, 10], [13, 10], [15, 11], [17, 12], [19, 12], [21, 12], [21, 12], [21, 12], [21, 12]];

test('score: the rules predict a recording made by the rules exactly; a wrong rule shows up', () => {
  const rec = record(TILES);
  const exact = scoreTrack(rec);
  assert.ok(exact.length >= rec.length - 1);
  assert.ok(exact.every((t) => t.err1 === 0), `one tick ahead: ${exact.map((t) => t.err1)}`);
  assert.ok(exact.every((t) => Number.isNaN(t.err2) || t.err2 === 0), 'two ticks ahead');
  assert.ok(exact.some((t) => t.moving) && exact.some((t) => !t.moving));
  const straight = scoreTrack(rec, undefined, { ...DEFAULT_RULES, runSplit: false });
  assert.ok(Math.max(...straight.map((t) => t.err1)) > 0, 'a knight run as one two-tile step goes diagonal first');
});

test('score: an actor first seen part way along gets the steps in between, not a jump', () => {
  // Seen first two tiles behind its true tile, running: which steps it was sent is a guess (here one
  // too few, so it runs a little slower that first tick); then it is on the record again.
  const rec = record(TILES).slice(5);
  const sc = scoreTrack(rec);
  assert.ok(sc[0].err1 < 128, `first tick ${sc[0].err1}`);
  assert.ok(sc.slice(1).every((t) => t.err1 === 0), `${sc.map((t) => t.err1)}`);
  const noSeed = scoreTrack(rec, undefined, { ...DEFAULT_RULES, seed: false });
  assert.ok(noSeed.slice(1).some((t) => t.err1 > 128), 'without: it jumps to its true tile and waits there');
});

test('spread: median and 90th percentile, ignoring NaN', () => {
  assert.deepEqual(spread([5, 1, NaN, 3, 2, 4]), { median: 3, p90: 4, n: 5 });
  assert.deepEqual(spread([]), { median: 0, p90: 0, n: 0 });
});

test('stepTrack: each tick ends on the next recorded spot and the path moves in small steps', () => {
  const rec = record(TILES);
  // Nudge one recorded spot: the miss is spread over the tick before it.
  rec[3] = { ...rec[3], x: rec[3].x + 6 };
  const paths = stepTrack(rec);
  for (let i = 0; i + 1 < rec.length; i++) {
    const p = paths[i]!;
    const n = p.x.length;
    assert.equal(n, 30);
    assert.ok(Math.abs(p.x[n - 1] - rec[i + 1].x) < 1e-6 && Math.abs(p.y[n - 1] - rec[i + 1].y) < 1e-6, `tick ${i} ends on the record`);
    let px = rec[i].x;
    for (let c = 0; c < n; c++) {
      assert.ok(Math.abs(p.x[c] - px) <= 17, `tick ${i} cycle ${c}: ${p.x[c] - px}`);
      px = p.x[c];
    }
  }
  assert.equal(paths[rec.length - 1], undefined, 'nothing after the last tick unless asked');
  assert.ok(stepTrack(rec, undefined, undefined, undefined, true)[rec.length - 1], 'the last tick, when asked');
});

const seq = (lengths: number[]): SeqTiming => ({ lengths, frameStep: -1, maxLoops: 99, looping: false });

test('playback: others walk and run by the rules, in the pose for what they are doing', () => {
  const rec = record(TILES);
  // Recorded poses as the client had them at each tick (walk 819, run 824, stand 808), one tick
  // caught in the walk although it was already running.
  const poses = [808, 819, 819, 819, 819, 824, 824, 824, 824, 808, 808];
  const frames = rec.map((s, k) => [
    k * 600,
    0,
    [['p', -1, s.x, s.y, s.orientation, -1, poses[k], -1, -1, 0, null, (s.tileX << 16) | s.tileY] as unknown as ReplayActor],
    [],
    [],
    null,
    s.cycle,
  ]) as unknown as [number, number, ReplayActor[], unknown[], unknown[]][];
  const timings: Record<number, SeqTiming> = { 808: seq([5, 5]), 819: seq([4, 4]), 824: seq([3, 3]) };
  const timing = (id: number) => timings[id];
  const tl = buildTimeline(frames, () => undefined, () => undefined, { timing });
  const p = tl.tracks.get('p')!;
  assert.ok(p.motion?.[1]);
  const at = (ms: number) => actorStateAt(tl, p, ms, timing)!;
  // On the recorded spot at every tick.
  for (let k = 0; k < rec.length; k++) assert.deepEqual([at(k * 600).x, at(k * 600).y], [rec[k].x, rec[k].y]);
  // Walking at 4 units a cycle in tick 2, running in tick 6, standing at the end.
  assert.equal(at(1500).pose, 819);
  assert.ok(at(1500).moving);
  assert.equal(at(3900).pose, 824);
  assert.ok(at(3900).moving);
  assert.equal(at(5700).pose, 808);
  assert.equal(at(5700).moving, false);
  // Never stands still on the way, never moves standing: the pose follows the drawn motion.
  // (The first cycle after a tick still steps the old path: from standing it sets off a cycle late.)
  for (let ms = 640; ms < 4800; ms += 20) {
    const a = at(ms - 20);
    const b = at(ms);
    const d = Math.max(Math.abs(b.x - a.x), Math.abs(b.y - a.y));
    assert.ok(d > 0, `moves at ${ms}`);
    assert.ok(d <= 17, `no jumps at ${ms}`);
    assert.ok(b.moving, `in a moving pose at ${ms}`);
  }
  // The same moment the same, however it is reached (scrubbing back and forth).
  const once = at(2345);
  at(5000);
  at(100);
  assert.deepEqual(at(2345), once);
});
