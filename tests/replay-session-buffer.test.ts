// Run: npx tsx --test tests/replay-session-buffer.test.ts (pure: no database, no browser).
import { test } from 'node:test';
import assert from 'node:assert/strict';

import {
  AHEAD_MS,
  BEHIND_MS,
  DECODED_PER_STORED,
  FETCH_AT_ONCE,
  WHOLE_MAX_BYTES,
  bufferedAhead,
  bufferedRanges,
  chunksIn,
  keepRange,
  readsWhole,
  stretchHeld,
  toCancel,
  toEvict,
  toFetch,
  wantedChunks,
  type BufferChunk,
} from '../src/lib/studio/sessionBuffer.ts';
import { PLAY_WINDOW_MS, SEEK_SETTLE_MS, TICK_STEP_MS, WARM_MAX, warmOrder } from '../src/lib/studio/sessionPlayer.ts';

/** A session of `n` chunks the plugin's way: one every 45 s, each 60 s long (15 s overlap), 100 KB stored. */
const session = (n: number, bytes = 100_000): BufferChunk[] => Array.from({ length: n }, (_, i) => ({ seq: i, from: i * 45_000, to: i * 45_000 + 60_000, bytes }));
const seqs = (l: readonly BufferChunk[]) => l.map((c) => c.seq);

test('session buffer: a session of ordinary size is read whole, a very long one as a window', () => {
  assert.equal(readsWhole(session(55)), true);
  // Past WHOLE_MAX_BYTES stored (hours of tape).
  assert.equal(readsWhole(session(10, WHOLE_MAX_BYTES / 9)), false);
  assert.equal(readsWhole([]), true);
});

test('session buffer: the keep range is ahead by time (scaled by speed, never under 1x) and a little behind', () => {
  assert.deepEqual(keepRange(100_000, 1, 1_000_000), { from: 100_000 - BEHIND_MS, to: 100_000 + AHEAD_MS });
  assert.deepEqual(keepRange(100_000, 4, 1_000_000), { from: 100_000 - BEHIND_MS, to: 100_000 + 4 * AHEAD_MS });
  assert.deepEqual(keepRange(100_000, 0.5, 1_000_000), { from: 100_000 - BEHIND_MS, to: 100_000 + AHEAD_MS });
  // Clamped to the session.
  assert.deepEqual(keepRange(5_000, 1, 60_000), { from: 0, to: 60_000 });
  assert.deepEqual(keepRange(5_000, Number.NaN, 1_000_000), { from: 0, to: 5_000 + AHEAD_MS });
  // Whole: the session.
  assert.deepEqual(keepRange(500_000, 1, 1_000_000, true), { from: 0, to: 1_000_000 });
});

test('session buffer: chunks reaching a stretch are those the server would read for it', () => {
  const s = session(10);
  assert.deepEqual(seqs(chunksIn(s, 100_000, 120_000)), [1, 2]);
  assert.deepEqual(seqs(chunksIn(s, 0, 0)), [0]);
  assert.deepEqual(seqs(chunksIn(s, 1_000_000, 2_000_000)), []);
});

test('session buffer: the chunk under the playhead comes first, then ahead nearest first, then behind', () => {
  const s = session(40);
  const dur = 40 * 45_000 + 15_000;
  const w = wantedChunks(s, 480_000, 1, dur);
  // 480 s is in chunk 10 (450-510), 11 (495-555) starts next.
  assert.deepEqual(seqs(w), [10, 11, 12, 9]);
  // Nothing past the keep range ahead (570 s), and the behind ones (from 455 s) last, nearest first.
  assert.ok(w.every((c) => c.from <= 480_000 + AHEAD_MS));
  const behind = w.filter((c) => c.to < 480_000);
  assert.deepEqual(seqs(behind), [9]);
  assert.equal(w.at(-1)!.seq, 9);
});

test('session buffer: the stretch the player must build is fetched before anything else', () => {
  const s = session(40);
  const dur = 40 * 45_000 + 15_000;
  // A seek to 1000 s: the window 960-1080 s must be built, so its chunks lead, from the playhead on.
  const w = wantedChunks(s, 1_000_000, 1, dur, { from: 960_000, to: 1_080_000 });
  assert.deepEqual(seqs(w).slice(0, 5), [21, 22, 23, 24, 20]);
});

test('session buffer: read whole, every chunk is wanted, nearest the playhead first', () => {
  const s = session(30);
  const dur = 30 * 45_000 + 15_000;
  const w = wantedChunks(s, 600_000, 1, dur, null, true);
  assert.equal(w.length, 30);
  assert.deepEqual(new Set(seqs(w)), new Set(seqs(s)));
  assert.equal(w[0].seq, 12);
  // Ahead before behind.
  assert.ok(seqs(w).indexOf(29) < seqs(w).indexOf(11));
});

test('session buffer: fetches fill the free slots with the most wanted chunks not held or under way', () => {
  const s = session(10);
  const wanted = wantedChunks(s, 0, 4, 500_000);
  const next = toFetch(wanted, new Set([0]), new Set([1]));
  assert.equal(next.length, FETCH_AT_ONCE - 1);
  assert.deepEqual(seqs(next), [2, 3]);
  assert.deepEqual(toFetch(wanted, new Set(), new Set([1, 2, 3])), []);
});

test('session buffer: a seek cancels the fetches no longer wanted, and keeps the wanted ones going', () => {
  const s = session(60);
  const dur = 60 * 45_000;
  const before = wantedChunks(s, 0, 1, dur);
  const inFlight = new Set(seqs(toFetch(before, new Set(), new Set())));
  assert.deepEqual([...inFlight], [0, 1, 2]);
  const after = wantedChunks(s, 2_000_000, 1, dur);
  assert.deepEqual(toCancel(inFlight, after).sort(), [0, 1, 2]);
  // A small step on: all still wanted.
  assert.deepEqual(toCancel(inFlight, wantedChunks(s, 20_000, 1, dur)), []);
});

test('session buffer: eviction lets go of the least recently used chunks outside the keep set, only past the cap', () => {
  const held = [
    { seq: 1, bytes: 100, usedAt: 5 },
    { seq: 2, bytes: 100, usedAt: 1 },
    { seq: 3, bytes: 100, usedAt: 3 },
    { seq: 4, bytes: 100, usedAt: 0 },
  ];
  const cap = 100 * DECODED_PER_STORED * 2;
  assert.deepEqual(toEvict(held, new Set([4])), []);
  // Over the cap by two: 4 is kept (in range) whatever its age, so 2 then 3 go.
  assert.deepEqual(toEvict(held, new Set([4]), cap), [2, 3]);
  // Everything kept: nothing to give up, even over the cap.
  assert.deepEqual(toEvict(held, new Set([1, 2, 3, 4]), cap), []);
});

test('session buffer: buffered ranges join overlapping and neighbouring chunks, and say how far ahead is held', () => {
  const s = session(6);
  assert.deepEqual(bufferedRanges(s, new Set()), []);
  assert.deepEqual(bufferedRanges(s, new Set([0, 1, 2, 4])), [
    [0, 150_000],
    [180_000, 240_000],
  ]);
  const r = bufferedRanges(s, new Set([0, 1, 2, 4]));
  assert.equal(bufferedAhead(r, 100_000), 50_000);
  assert.equal(bufferedAhead(r, 160_000), 0);
  assert.equal(stretchHeld(s, new Set([0, 1, 2]), 0, 120_000), true);
  assert.equal(stretchHeld(s, new Set([0, 2]), 0, 120_000), false);
  assert.equal(stretchHeld(s, new Set([0]), 900_000, 1_000_000), false);
});

test('session player: game data is warmed for the next stretch, the one before, then the seek targets nearest first', () => {
  const dur = PLAY_WINDOW_MS * 20;
  // Playing window 5; chapters at 0, 1300 s and 300 s; a moment in window 5 itself.
  const order = warmOrder(5, [0, 1_300_000, 300_000, 650_000], dur);
  assert.deepEqual(order, [6, 4, 2, 0, 10]);
  assert.deepEqual(warmOrder(0, [], PLAY_WINDOW_MS * 2), [1]);
  assert.ok(warmOrder(10, Array.from({ length: 40 }, (_, i) => i * 60_000), dur).length <= WARM_MAX);
  // Seeks settle before a stretch is built; a tick step is one game tick.
  assert.ok(SEEK_SETTLE_MS > 0 && SEEK_SETTLE_MS < 300);
  assert.equal(TICK_STEP_MS, 600);
});

test('session buffer: of two chunks under the playhead, the one begun first leads', () => {
  const s = session(20);
  // 500 s is in chunks 10 (450-510) and 11 (495-555).
  assert.deepEqual(seqs(wantedChunks(s, 500_000, 1, 20 * 45_000)).slice(0, 3), [10, 11, 12]);
});

test('session player: idle warming goes on to every other stretch, nearest the playhead first', () => {
  const dur = PLAY_WINDOW_MS * 6;
  assert.deepEqual(warmOrder(2, [], dur, WARM_MAX, true), [3, 1, 0, 4, 5]);
  assert.deepEqual(warmOrder(0, [PLAY_WINDOW_MS * 5], dur, WARM_MAX, true), [1, 5, 2, 3, 4]);
  assert.deepEqual(warmOrder(2, [], dur), [3, 1]);
});
