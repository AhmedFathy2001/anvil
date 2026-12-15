// "Keep a replay" saves the live stream itself (lib/liveKeepRules): which ring batches become which recording
// chunks, when a chunk waits, what holds the ring, and the words the host bar shows.
//
// Run: npx tsx --test tests/live-keep-rules.test.ts

import { test } from 'node:test';
import assert from 'node:assert/strict';

import { KEEP_CHUNK_MAX_BYTES, KEEP_CHUNK_SPAN_MS, KEEP_LATE_MS, keepPlan, keepResumeAfter, keepStopFor, keepStopNote } from '../src/lib/liveKeepRules.ts';
import { ringDrop, type RingBatch } from '../src/lib/liveStreamRules.ts';
import { CLIP_DEFAULTS, normalizeClipPrefs } from '../src/lib/clipRules.ts';

const T0 = 1_797_000_000_000;
/** A stream sending a batch every `every` ms, a key batch every 30 s, from seq `from` for `n` batches. */
function stream(n: number, every = 2_000, from = 0, bytes = 4_000): RingBatch[] {
  return Array.from({ length: n }, (_, i) => {
    const seq = from + i;
    const fromMs = T0 + seq * every;
    return { seq, fromMs, toMs: fromMs + every - 600, key: (seq * every) % 30_000 === 0, bytes };
  });
}

test('chunks are whole key spans, two at a time, each starting at a key batch', () => {
  // 95 s: key batches at 0, 30, 60 and 90 s; the span from 90 s is still open.
  const ring = stream(48);
  const plan = keepPlan(ring, -1, false);
  assert.equal(plan.length, 1, 'the third span waits for the fourth to close');
  assert.equal(plan[0].fromSeq, 0);
  assert.equal(plan[0].toSeq, 29, 'up to the batch before the key at 60 s');
  assert.deepEqual(plan[0].seqs, Array.from({ length: 30 }, (_, i) => i));
  assert.ok(plan[0].toMs - plan[0].fromMs <= KEEP_CHUNK_SPAN_MS);
  for (const c of plan) assert.ok(ring.find((b) => b.seq === c.fromSeq)?.key);
  // Saved up to 29: the next starts at the key batch at 60 s once the span after it closes.
  assert.deepEqual(keepPlan(ring, 29, false), []);
  const more = keepPlan(stream(80), 29, false);
  assert.equal(more[0].fromSeq, 30);
});

test('the end writes the rest, the open span too', () => {
  const ring = stream(48);
  const plan = keepPlan(ring, -1, true);
  assert.deepEqual(
    plan.map((c) => [c.fromSeq, c.toSeq]),
    [
      [0, 29],
      [30, 47],
    ],
  );
  assert.deepEqual(keepPlan(ring, 47, true), [], 'nothing twice');
});

test('batches before the first key batch are passed over: a chunk must play on its own', () => {
  const ring = stream(40, 2_000, 5);
  const plan = keepPlan(ring, -1, true);
  assert.equal(plan[0].fromSeq, 15, 'the key at 30 s');
  assert.ok(plan.every((c) => c.seqs.every((s) => s >= 15)));
  assert.deepEqual(keepPlan(stream(10, 2_000, 1), -1, true), [], 'no key batch held: nothing yet');
});

test('a chunk with a batch missing waits for the late one, then goes without it', () => {
  const ring = stream(80).filter((b) => b.seq !== 20);
  const newest = Math.max(...ring.map((b) => b.toMs));
  const wait = keepPlan(
    ring.filter((b) => b.toMs < T0 + 30 * 2_000 + KEEP_LATE_MS / 2),
    -1,
    false,
  );
  assert.deepEqual(wait, [], 'too soon after it: waits');
  const plan = keepPlan(ring, -1, false);
  assert.ok(newest - plan[0].toMs >= KEEP_LATE_MS);
  assert.equal(plan[0].seqs.includes(20), false);
  assert.equal(plan[0].toSeq, 29);
});

test('a span too long or too big for one chunk goes as several, each built from the span’s key batch', () => {
  // Key batches only every 100 s (slow batches): one span is longer than a chunk may be.
  const slow = Array.from({ length: 12 }, (_, i) => ({ seq: i, fromMs: T0 + i * 10_000, toMs: T0 + i * 10_000 + 9_000, key: i % 10 === 0, bytes: 1_000 }));
  const plan = keepPlan(slow, -1, false);
  assert.deepEqual(
    plan.map((c) => [c.keySeq, c.fromSeq, c.toSeq]),
    [
      [0, 0, 7],
      [0, 8, 9],
    ],
  );
  for (const c of plan) assert.ok(c.toMs - c.fromMs <= KEEP_CHUNK_SPAN_MS);
  // A busy span: each piece under the byte cap, nothing of it left out.
  const big = stream(48, 2_000, 0, 30_000);
  const all = keepPlan(big, -1, true);
  for (const c of all) assert.ok(c.seqs.length * 30_000 <= KEEP_CHUNK_MAX_BYTES);
  assert.deepEqual(
    all.flatMap((c) => c.seqs),
    big.map((b) => b.seq),
  );
  assert.ok(all.some((c) => c.keySeq !== c.fromSeq && big[c.keySeq].key));
});

test('the ring holds what is not saved yet while kept, only the byte cap above it', () => {
  const now = T0 + 400_000;
  const ring = stream(200);
  const plain = ringDrop(ring, now, 0);
  assert.ok(plain.length > 0, 'not kept: the old batches go');
  const kept = ringDrop(ring, now, 0, undefined, 50);
  assert.ok(kept.every((s) => s <= 50), 'kept: nothing after where saving got to');
  const capped = ringDrop(ring, now, 0, 100_000, 50);
  assert.ok(capped.some((s) => s > 50), 'the byte cap still holds');
});

test('on again in the same stream saves only from then; the first time on saves what the ring holds', () => {
  assert.equal(keepResumeAfter(-1, 120), -1);
  assert.equal(keepResumeAfter(80, 120), 120);
  assert.equal(keepResumeAfter(80, null), 80);
});

test('why saving stopped, in plain words; anything else passes the chunk over', () => {
  assert.equal(keepStopFor(409), 'cap');
  assert.equal(keepStopFor(429), 'day');
  assert.equal(keepStopFor(507), 'room');
  assert.equal(keepStopFor(413), null);
  assert.equal(keepStopFor(400), null);
  assert.match(keepStopNote('cap', false), /6 hour/);
  assert.match(keepStopNote('cap', true), /12 hour/);
  for (const s of ['cap', 'day', 'room'] as const) assert.doesNotMatch(keepStopNote(s, false), / · /);
});

test('the per-person default: off unless switched on', () => {
  assert.equal(CLIP_DEFAULTS.liveKeep, false);
  assert.equal(normalizeClipPrefs({}).liveKeep, false);
  assert.equal(normalizeClipPrefs({ liveKeep: true }).liveKeep, true);
  assert.equal(normalizeClipPrefs({ liveKeep: 'yes' }).liveKeep, false);
});

test('longestUncovered: the longest run of ticks no stored span holds, or null', async () => {
  const { longestUncovered } = await import('../src/lib/liveKeepRules.ts');
  const ticks = [0, 600, 1200, 1800, 2400, 3000, 3600];
  assert.deepEqual(longestUncovered(ticks, []), [0, 3600]);
  assert.deepEqual(longestUncovered(ticks, [[0, 1200]]), [1800, 3600], 'the tail after a held head');
  assert.deepEqual(longestUncovered(ticks, [[1800, 4000]]), [0, 1200], 'the head before a held tail');
  assert.deepEqual(longestUncovered(ticks, [[600, 600], [2400, 2400]]), [1200, 1800], 'of runs, the longest (the first on a tie), the longer (first on a tie)');
  assert.equal(longestUncovered(ticks, [[-100, 5000]]), null, 'all held');
  assert.equal(longestUncovered([], []), null);
});
