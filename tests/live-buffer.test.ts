// The live watch page's buffer (lib/liveBuffer): the jitter buffer growing on stalls and shrinking
// back, what to add after a dropped batch, adding batches to the replay held and cutting it back,
// how the scene on screen moves to the new replay, following the live edge, leaving the map built.
//
// Run: npx tsx --test tests/live-buffer.test.ts

import { test } from 'node:test';
import assert from 'node:assert/strict';

import {
  JITTER_BASE_MS,
  JITTER_CALM_MS,
  JITTER_GROW_MS,
  JITTER_MAX_MS,
  LIVE_HOLD_MS,
  LIVE_SKIP_AHEAD_MS,
  LIVE_TRIM_TO_MS,
  acceptFeed,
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
  type FeedBatchLike,
} from '../src/lib/liveBuffer.ts';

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

test('after a dropped batch: nothing added until the next key batch, which starts afresh', () => {
  const a = batch(1, NOW);
  const b = batch(3, NOW + 2400, 2, { gap: true });
  const c = batch(4, NOW + 3600);
  const k = batch(5, NOW + 4800, 2, { key: true });
  const d = batch(6, NOW + 6000);
  let r = acceptFeed([a, b, c], false);
  assert.deepEqual(r.take.map((x) => x.seq), [1]);
  assert.equal(r.waitingKey, true);
  r = acceptFeed([k, d], r.waitingKey);
  assert.deepEqual(r.take.map((x) => x.seq), [5, 6]);
  assert.equal(r.restart, true);
  assert.equal(r.waitingKey, false);
  // No gap: everything, in order.
  assert.deepEqual(acceptFeed([a, c], false), { take: [a, c], restart: false, waitingKey: false });
  // A key batch right after the gap: starts there.
  assert.deepEqual(acceptFeed([a, { ...k, gap: true }], false).take.map((x) => x.seq), [5]);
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
