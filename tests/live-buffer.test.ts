// The live watch page's buffer (lib/liveBuffer): the jitter buffer growing on stalls and shrinking
// back, what to add after a dropped batch, adding batches to the replay held and cutting it back,
// how the scene on screen moves to the new replay, following the live edge, leaving the map built.
//
// Run: npx tsx --test tests/live-buffer.test.ts

import { test } from 'node:test';
import assert from 'node:assert/strict';

import {
  HANDOVER_MAX_MS,
  MOUNT_MAX_MS,
  handoverDue,
  mountOverdue,
  remountWait,
  JITTER_BASE_MS,
  JITTER_CALM_MS,
  JITTER_GROW_MS,
  JITTER_MAX_MS,
  LIVE_HOLD_MS,
  LIVE_SKIP_AHEAD_MS,
  LIVE_TRIM_TO_MS,
  JITTER_LOW,
  JITTER_NORMAL,
  acceptFeed,
  bridgeBatch,
  bufferTarget,
  jitterModeOf,
  liveJitterMs,
  inLongHole,
  catchUpRate,
  LIVE_CATCH_UP_MAX,
  frameDiff,
  jitterSettle,
  jitterStalled,
  jitterStart,
  leavesAt,
  liveLeavesScene,
  liveMove,
  mergeFeed,
  trimFrom,
  debtBoost,
  debtStep,
  frameMotion,
  liveStatsNote,
  noteBatch,
  noteFrame,
  statsSummary,
  statsWindow,
  LIVE_DEBT_BOOST_MAX,
  LIVE_DEBT_FLOOR_MS,
  LIVE_DEBT_SEEK_MS,
  type FeedBatchLike,
  feedStalled,
} from '../src/lib/liveBuffer.ts';
import { HITCH_MS, paceMean } from '../src/lib/replay3d/three/pace.ts';
import { hudTimeline } from '../src/lib/replay3d/hud/state.ts';

const NOW = 1_797_000_000_000;
const me = (x: number, y: number) => ['me', -1, x * 128 + 64, y * 128 + 64, 0, -1, 808, -1, 0, 0];
const frame = (ms: number, ui: Record<string, unknown> | null = null, x = 3200, y = 3200) => [ms, 0, [me(x, y)], [], [], ui];
const batch = (seq: number, fromMs: number, n = 2, extra: Partial<FeedBatchLike> = {}): FeedBatchLike => ({
  seq,
  key: false,
  gap: false,
  frames: Array.from({ length: n }, (_, i) => frame(fromMs + i * 600)),
  looks: {},
  ...extra,
});

test('jitter: starts at the base, grows a step a stall up to the most, shrinks back after a calm', () => {
  let j = jitterStart(NOW);
  assert.equal(j.targetMs, JITTER_BASE_MS);
  j = jitterStalled(j, NOW + 1000);
  assert.equal(j.targetMs, JITTER_BASE_MS + JITTER_GROW_MS);
  for (let i = 0; i < 50; i++) j = jitterStalled(j, NOW + 2000);
  assert.equal(j.targetMs, JITTER_MAX_MS);
  assert.equal(jitterSettle(j, NOW + 2000 + JITTER_CALM_MS - 1), j, 'not calm long enough');
  const s = jitterSettle(j, NOW + 2000 + JITTER_CALM_MS);
  assert.ok(s.targetMs < JITTER_MAX_MS);
  let k = s;
  for (let i = 1; i < 100; i++) k = jitterSettle(k, NOW + 2000 + JITTER_CALM_MS * (i + 1));
  assert.equal(k.targetMs, JITTER_BASE_MS, 'never under the base');
});

test('after a dropped batch: the picture plays on across the hole instead of waiting for the next key batch', () => {
  const a = batch(1, NOW);
  // Batch 2 never came: 3 starts 1.8 s after 1's last tick, and its first tick's between-ticks samples
  // (and interface changes) point at ticks we don't have.
  const b = { ...batch(3, NOW + 2400, 2, { gap: true }) };
  b.frames = [frame(NOW + 2400, { af: [[100, [0, 1, 1, 0, 808, 0, -1]]], wf: [[50, { wo: [] }]], inv: [1, 1] }), frame(NOW + 3000, { af: [[1, [0, 2, 2, 0, 808, 0, -1]]] })];
  const c = batch(4, NOW + 3600);
  const r = acceptFeed([a, b, c], NOW - 600);
  assert.deepEqual(r.take.map((x) => x.seq), [1, 3, 4], 'nothing waits for a key batch');
  assert.deepEqual(r.holes, [[NOW + 600, NOW + 2400]]);
  assert.deepEqual(r.take[1].frames[0][5], { inv: [1, 1] }, 'what stands on its own stays');
  assert.ok((r.take[1].frames[1][5] as { af?: unknown }).af, 'later ticks lean on ticks we have: kept');
  assert.equal((b.frames[0][5] as { af?: unknown }).af !== undefined, true, 'the batch given is not changed');
  // No gap: everything, in order, untouched.
  assert.deepEqual(acceptFeed([a, c], null), { take: [a, c], holes: [] });
  // Merged, the replay goes on past the hole.
  const merged = mergeFeed({ v: 1, frames: a.frames, looks: {} }, r.take.slice(1), -Infinity)!;
  assert.deepEqual(merged.frames.map((f) => (f[0] as number) - NOW), [0, 600, 2400, 3000, 3600, 4200]);
});

test('"Reconnecting…" only while the picture crosses a hole over 3 s', () => {
  const holes: [number, number][] = [[NOW, NOW + 1800], [NOW + 10_000, NOW + 14_000]];
  assert.equal(inLongHole(holes, NOW + 900), false, 'a short hole says nothing');
  assert.equal(inLongHole(holes, NOW + 12_000), true);
  assert.equal(inLongHole(holes, NOW + 14_000), false, 'past it');
  assert.equal(inLongHole([], NOW), false);
});

test('merge: new ticks after the held ones, repeats once, the cut-back start carries the interface', () => {
  const held = { v: 1, frames: [frame(NOW, { inv: [1] }), frame(NOW + 600, { hp: 50 }), frame(NOW + 1200)], looks: {} };
  const next = mergeFeed(held, [batch(2, NOW + 1200, 3)], -Infinity)!;
  assert.deepEqual(next.frames.map((f) => f[0]), [NOW, NOW + 600, NOW + 1200, NOW + 1800, NOW + 2400]);
  const cut = mergeFeed(held, [batch(2, NOW + 1800)], NOW + 600)!;
  assert.deepEqual(cut.frames.map((f) => f[0]), [NOW + 600, NOW + 1200, NOW + 1800, NOW + 2400]);
  assert.deepEqual(cut.frames[0][5], { inv: [1], hp: 50 }, 'what was cut is folded into the first tick kept');
  // Starting afresh: nothing held is kept.
  const fresh = mergeFeed(held, [batch(9, NOW + 30_000)], -Infinity, true)!;
  assert.deepEqual(fresh.frames.map((f) => f[0]), [NOW + 30_000, NOW + 30_600]);
  assert.equal(mergeFeed(null, [], -Infinity), null);
});

test('diff: what the scene on screen drops and adds to become the replay held', () => {
  const f = (ms: number[]) => ms.map((m) => frame(m));
  assert.deepEqual(frameDiff(f([1, 2, 3]), f([1, 2, 3, 4, 5])), { dropped: 0, added: 2 });
  assert.deepEqual(frameDiff(f([1, 2, 3]), f([2, 3, 4])), { dropped: 1, added: 1 });
  assert.deepEqual(frameDiff(f([1, 2, 3]), f([1, 2, 3])), { dropped: 0, added: 0 });
  assert.deepEqual(frameDiff(f([1, 2, 3]), f([10, 11])), { dropped: 3, added: 2 });
  assert.deepEqual(frameDiff([], f([1, 2])), { dropped: 0, added: 2 });
});

test('trim: kept to two minutes once past the most held, never cutting under the picture', () => {
  assert.equal(trimFrom(NOW, NOW + LIVE_HOLD_MS, NOW + LIVE_HOLD_MS - 3000), null);
  const newest = NOW + LIVE_HOLD_MS + 1000;
  assert.equal(trimFrom(NOW, newest, newest - 3000), newest - LIVE_TRIM_TO_MS);
  assert.equal(trimFrom(NOW, newest, NOW + 5000), NOW + 3000, 'a viewer scrubbed back keeps what they watch');
});

test('following the edge: start at the buffer, wait out a stall, skip ahead when far behind', () => {
  const t = 3000;
  assert.deepEqual(liveMove({ playheadMs: NOW, newestMs: NOW + 2000, playing: false, targetMs: t, started: false }), { kind: 'wait' });
  assert.deepEqual(liveMove({ playheadMs: NOW, newestMs: NOW + 8000, playing: false, targetMs: t, started: false }), { kind: 'play', atMs: NOW + 5000 });
  // Stalled at the newest tick: wait until the buffer has filled again, then play on from there.
  assert.deepEqual(liveMove({ playheadMs: NOW, newestMs: NOW + 1000, playing: false, targetMs: t, started: true }), { kind: 'wait' });
  assert.deepEqual(liveMove({ playheadMs: NOW, newestMs: NOW + 3000, playing: false, targetMs: t, started: true }), { kind: 'play', atMs: NOW });
  // Stalled so long it is far behind: on at the buffer behind the newest.
  assert.deepEqual(liveMove({ playheadMs: NOW, newestMs: NOW + t + LIVE_SKIP_AHEAD_MS + 1, playing: false, targetMs: t, started: true }), { kind: 'play', atMs: NOW + LIVE_SKIP_AHEAD_MS + 1 });
  assert.deepEqual(liveMove({ playheadMs: NOW, newestMs: NOW + 4000, playing: true, targetMs: t, started: true }), { kind: 'none' });
  assert.deepEqual(liveMove({ playheadMs: NOW, newestMs: NOW + 20_000, playing: true, targetMs: t, started: true }), { kind: 'skip', atMs: NOW + 17_000 });
});

test('leaving the map built: the player past its edge (less a margin) asks for a new scene', () => {
  const bounds = { baseX: 3180, baseY: 3180, sizeX: 41, sizeY: 41 };
  assert.equal(liveLeavesScene([frame(NOW, null, 3200, 3200)], bounds), false);
  assert.equal(liveLeavesScene([frame(NOW, null, 3218, 3200)], bounds), true, 'inside, but within the margin');
  assert.equal(liveLeavesScene([frame(NOW, null, 3000, 3000)], bounds), true, 'a teleport');
  assert.equal(liveLeavesScene([[NOW, 0, [], [], []]], bounds), false, 'no player in the tick');
  assert.equal(leavesAt([frame(NOW), frame(NOW + 600, null, 2900, 3200), frame(NOW + 1200, null, 2900, 3200)], bounds), NOW + 600);
  assert.equal(leavesAt([frame(NOW)], bounds), null);
});

test('catching up: real speed at the buffer, a little faster behind it, never past the most', () => {
  assert.equal(catchUpRate(3000, 3000), 1);
  assert.equal(catchUpRate(3400, 3000), 1, 'a hair behind is fine');
  assert.equal(catchUpRate(5500, 3000), LIVE_CATCH_UP_MAX);
  assert.equal(catchUpRate(4500, 3000), 1.1);
  assert.equal(catchUpRate(60_000, 3000), LIVE_CATCH_UP_MAX);
});

test('low latency: a buffer of about a second, sized up by measured lateness, never past its max', () => {
  assert.equal(jitterModeOf(true), JITTER_LOW);
  assert.equal(jitterModeOf(false), JITTER_NORMAL);
  assert.ok(JITTER_LOW.baseMs >= 800 && JITTER_LOW.baseMs <= 1_200);
  assert.ok(JITTER_LOW.pollMs <= 600, 'asked at least every tick');
  // Too few arrivals: the base.
  assert.equal(liveJitterMs([5_000, 5_100], JITTER_LOW), JITTER_LOW.baseMs);
  // A steady link (the clocks' offset is the same in every one: only the spread counts).
  const steady = Array.from({ length: 20 }, (_, i) => 40_000 + 100 + (i % 5) * 60);
  assert.equal(liveJitterMs(steady, JITTER_LOW), JITTER_LOW.baseMs);
  // Late batches now and then: the buffer grows to cover them.
  const late = Array.from({ length: 20 }, (_, i) => 40_000 + (i % 4 === 0 ? 1_500 : 100));
  const t = liveJitterMs(late, JITTER_LOW);
  assert.ok(t >= 1_650 && t <= 1_700, String(t));
  // A terrible link stops at the max.
  assert.equal(liveJitterMs(Array.from({ length: 20 }, (_, i) => i * 1_000), JITTER_LOW), JITTER_LOW.maxMs);
  // Stalls still raise it, by the mode's small step; the larger of the two wins.
  let j = jitterStart(NOW, JITTER_LOW);
  assert.equal(j.targetMs, JITTER_LOW.baseMs);
  j = jitterStalled(j, NOW, JITTER_LOW);
  assert.equal(j.targetMs, JITTER_LOW.baseMs + JITTER_LOW.growMs);
  assert.equal(bufferTarget(j, steady, JITTER_LOW), JITTER_LOW.baseMs + JITTER_LOW.growMs);
  assert.equal(bufferTarget(j, late, JITTER_LOW), t);
  // And settle back down to the base, never under it.
  for (let i = 1; i < 50; i++) j = jitterSettle(j, NOW + JITTER_CALM_MS * i, JITTER_LOW);
  assert.equal(j.targetMs, JITTER_LOW.baseMs);
});

test('low latency catches up by playing a little faster (at most 1.05x), not by jumping', () => {
  const target = JITTER_LOW.baseMs;
  assert.equal(catchUpRate(target, target, JITTER_LOW.catchUpMax), 1);
  assert.equal(catchUpRate(target + 150, target, JITTER_LOW.catchUpMax), 1, 'within a fifth of the buffer');
  assert.ok(catchUpRate(target + 600, target, JITTER_LOW.catchUpMax) > 1);
  assert.equal(catchUpRate(target + 4_000, target, JITTER_LOW.catchUpMax), 1.05);
  // A lag that is still short of the skip-ahead plays on, faster: no jump.
  assert.equal(liveMove({ playheadMs: NOW, newestMs: NOW + target + 4_000, playing: true, targetMs: target, started: true }).kind, 'none');
  // The normal mode is as it was.
  assert.equal(catchUpRate(3_000 + 400, 3_000), 1);
  assert.equal(catchUpRate(3_000 + 20_000, 3_000), 1.15);
});

test('extendWait: new ticks wait for the next run while plenty is held ahead', async () => {
  const { extendWait, LIVE_EXTEND_EVERY_MS, LIVE_EXTEND_LEAD_MS } = await import('../src/lib/liveBuffer.ts');
  // Just added and 3 s held ahead: wait until the lead is down to its floor or the run is due.
  assert.equal(extendWait(3_000, 0), Math.min(LIVE_EXTEND_EVERY_MS, 3_000 - LIVE_EXTEND_LEAD_MS));
  assert.equal(extendWait(3_000, 1_000), LIVE_EXTEND_EVERY_MS - 1_000);
  // Due, or little held (Low latency's buffer, a stall coming): now.
  assert.equal(extendWait(3_000, LIVE_EXTEND_EVERY_MS), 0);
  assert.equal(extendWait(LIVE_EXTEND_LEAD_MS, 0), 0);
  assert.equal(extendWait(900, 100), 0);
  assert.equal(extendWait(Number.NaN, 0), 0);
});

test('live parity across a gap: the bridged first tick ends with the same interface as the whole tape', () => {
  // The XP tracker's fill turns from green (attack) to orange (magic) between the tick lost in the gap and the next one.
  const frameBox = [3, 524, 42, 140, 10, 3682339, 0, 0];
  const green = [3, 526, 42, 136, 8, 38400, 0, 1];
  const orange = [3, 527, 43, 44, 6, 9856000, 0, 1];
  const t0 = [NOW, 0, [], [], [], { w122: [frameBox, green] }];
  const lost = [NOW + 600, 0, [], [], [], null];
  // The plugin's tick diff is against the tick before, so the tick after carries the list whole; wf is the frames' changes before it.
  const t2 = [NOW + 1200, 0, [], [], [], { wf: [[300, { w122: [1, 0, [orange]] }]], w122: [frameBox, orange] }];
  const whole = hudTimeline([t0, lost, t2]);
  const bridged = bridgeBatch({ seq: 2, key: false, gap: true, frames: [t2] } as FeedBatchLike);
  assert.ok(!('wf' in (bridged.frames[0][5] as object)));
  const live = hudTimeline([t0, ...bridged.frames]);
  assert.deepEqual(live[live.length - 1].side.get(122), whole[whole.length - 1].side.get(122));
  assert.equal((live[live.length - 1].side.get(122) as unknown as { colour?: number }[]).at(-1)?.colour, 0x966400);
});

// ── Keeping to the wall clock (stream 9, 2026-12-15: the picture held a frame and jumped, again and again) ──

test('what the picture owes is counted both ways, so the noise of a frame never adds up', () => {
  // A frame read a frame late, then on time: -16 then +16. Counted one way only (as it was) that was a debt of 16 each pair.
  let d = 0;
  for (let i = 0; i < 500; i++) d = debtStep(d, i % 2 ? 16 : -16);
  assert.ok(Math.abs(d) <= 16, `noise stays noise (${d})`);
  // The recorder's tick stamps wobble by tens of ms: still nothing owed over a stretch.
  d = 0;
  for (let i = 0; i < 300; i++) d = debtStep(d, [30, -10, -25, 5][i % 4]);
  assert.ok(Math.abs(d) <= 40, `wobble (${d})`);
  assert.equal(debtBoost(d), 0, 'and no speed-up for it');
});

test('a real loss (long frames) is owed, and paid back by playing faster, not a jump', () => {
  let d = 0;
  // Four 400 ms frames: the playback counts 250 ms of each.
  for (let i = 0; i < 4; i++) d = debtStep(d, 150);
  assert.equal(d, 600);
  assert.ok(d < LIVE_DEBT_SEEK_MS, 'not a seek');
  const boost = debtBoost(d);
  assert.ok(boost > 0 && boost <= LIVE_DEBT_BOOST_MAX);
  // Played at 1 + boost against an edge asking 1: each 16 ms frame pays boost * 16 back.
  let frames = 0;
  while (d > 30 && frames < 1_000) {
    d = debtStep(d, -16 * debtBoost(d));
    frames++;
  }
  assert.ok(frames < 360, `paid back within about five seconds at 60 fps (${frames} frames)`);
});

test('a seek, a new stretch or a step back is not a loss; running ahead only counts a little', () => {
  assert.equal(debtStep(400, -3_000), 0);
  assert.equal(debtStep(400, 9_000), 0);
  assert.equal(debtStep(0, Number.NaN), 0);
  assert.equal(debtStep(0, -900), LIVE_DEBT_FLOOR_MS);
  assert.equal(debtBoost(LIVE_DEBT_FLOOR_MS), 0);
  assert.equal(debtBoost(10_000), LIVE_DEBT_BOOST_MAX);
});

test('frameMotion: even, held, a jump; seeks and rebases are not judged', () => {
  assert.equal(frameMotion(16, 16.7, 1), 'even');
  assert.equal(frameMotion(18, 16.7, 1.1), 'even');
  assert.equal(frameMotion(0, 16.7, 1), 'held', 'the frame after a seek did not move');
  assert.equal(frameMotion(110, 33, 1), 'jump', 'a 60+ ms seek on top of a frame');
  assert.equal(frameMotion(250, 400, 1), 'even', 'a long frame counts 250 ms (the playback caps it)');
  assert.equal(frameMotion(-600, 16, 1), null, 'old ticks dropped off the front');
  assert.equal(frameMotion(8_000, 16, 1), null, 'Go to live');
  assert.equal(frameMotion(16, 0, 1), null);
});

test('stats for nerds: the window, and whose fault a stutter is', () => {
  const w = statsWindow();
  const T = 1_000_000;
  // 10 s at 60 fps, batches every 1.2 s.
  for (let t = 0; t < 10_000; t += 16.7) noteFrame(w, T + t, 16.7, 'even');
  for (let t = 0; t < 30_000; t += 1_200) noteBatch(w, T - 20_000 + t);
  const ok = statsSummary(w, T + 10_000);
  assert.ok(ok.fps >= 58 && ok.fps <= 61, String(ok.fps));
  assert.equal(ok.slow, 0);
  assert.ok(ok.batchGapMs <= 1_200);
  assert.equal(liveStatsNote(ok, true, 3_000), 'Batches on time, frames smooth.');
  // The machine: 12 fps, batches still on time.
  const busy = statsWindow();
  for (let t = 0; t < 10_000; t += 83) noteFrame(busy, T + t, 83, 'even');
  for (let t = 0; t < 30_000; t += 1_200) noteBatch(busy, T - 20_000 + t);
  assert.match(liveStatsNote(statsSummary(busy, T + 10_000), true, 3_000), /this machine/);
  // The link: nothing for 5 s, frames fine.
  const late = statsWindow();
  for (let t = 0; t < 10_000; t += 16.7) noteFrame(late, T + t, 16.7, 'even');
  noteBatch(late, T + 4_000);
  noteBatch(late, T + 5_000);
  assert.match(liveStatsNote(statsSummary(late, T + 10_000), true, 3_000), /the stream or the link/);
  // Ended: no batches is right.
  assert.equal(liveStatsNote(statsSummary(late, T + 10_000), false, 3_000), 'Batches on time, frames smooth.');
  // Old frames leave the window.
  noteFrame(w, T + 60_000, 16.7, 'held');
  assert.equal(statsSummary(w, T + 60_000).frames, 1);
});

test('a stop at the scene edge grows the buffer only when the feed ran dry, not while a scene is built', () => {
  // Ticks held past the scene's newest (a new place being mounted, or not yet added): not a stall of the feed.
  assert.equal(feedStalled(10_000, 5_000, false), false);
  assert.equal(feedStalled(10_000, 9_800, true), false);
  // Nothing newer held: the feed ran dry.
  assert.equal(feedStalled(5_000, 5_000, false), true);
  assert.equal(feedStalled(5_400, 5_000, false), true);
  assert.equal(feedStalled(null, 5_000, false), true);
});

test('pace check: one-off stalls (a scene built) are left out of the mean, so the picture is not stepped down', () => {
  // 43 frames at 16.7 ms and two 250 ms stalls: the plain mean reads slow (27 ms), the check reads 16.7.
  assert.ok((43 * 16.7 + 500) / 45 > 26);
  assert.equal(Math.round(paceMean(43 * 16.7, 43, 500, 2) * 10) / 10, 16.7);
  // A machine under 10 fps (most frames long): counted, so it still steps down.
  assert.ok(paceMean(100, 2, 8 * 150, 8) > 100);
  assert.ok(HITCH_MS >= 100);
});

test('a new place\'s scene never waits behind the old picture for good (CoX: the old one held, "Catching up" and 19 s behind)', () => {
  const t0 = 1_000_000;
  assert.equal(handoverDue(0, t0), false);
  assert.equal(handoverDue(t0, t0 + HANDOVER_MAX_MS - 1), false);
  assert.equal(handoverDue(t0, t0 + HANDOVER_MAX_MS), true);
});

test('a scene build that never finishes or fails is built again, sooner the first time (a CoX loc threw while building)', () => {
  const t0 = 1_000_000;
  assert.equal(mountOverdue(0, t0 + 10 * MOUNT_MAX_MS), false);
  assert.equal(mountOverdue(t0, t0 + MOUNT_MAX_MS - 1), false);
  assert.equal(mountOverdue(t0, t0 + MOUNT_MAX_MS), true);
  assert.equal(remountWait(1), 1_000);
  assert.equal(remountWait(2), 2_000);
  assert.ok(remountWait(3) > remountWait(2));
  // Failing every time: retried at a steady pace, never given up and never faster than the first wait.
  assert.equal(remountWait(50), remountWait(4));
  assert.equal(remountWait(0), 1_000);
});
