// "Keep a replay" saves the live stream itself: the pure rules (lib/liveKeep is the database half). No
// database, no `@/` imports.
//
// While the switch is on, the stream's batches (the ring, lib/liveStream) are written as chunks of a recording
// of the streamer's own, in the normal recording format and place, so the session player, the studio, clips,
// sharing and deletion work on it unchanged. A chunk is whole key spans (a key batch to the batch before the
// next), so each one plays on its own like a recorder's chunk.

import type { RingBatch } from './liveStreamRules.ts';

/** The longest stretch one saved chunk holds (a recording's chunk may span 90 s: replaySessionRules). */
export const KEEP_CHUNK_SPAN_MS = 80_000;
/** And at most this many ring bytes (a stored chunk is capped at 512 KB; the tape is re-encoded smaller). */
export const KEEP_CHUNK_MAX_BYTES = 400 * 1024;
/** A chunk with a batch missing waits this long after its last tick for the late one (batches travel on several threads). */
export const KEEP_LATE_MS = 20_000;
/** How long after the stream's end its last chunk is written (a batch sent before the end may land just after it). */
export const KEEP_END_GRACE_MS = 16_000;

export interface KeepChunk {
  /** The key batch its first tick's interface is built from (its own first batch, unless a span too big was split). */
  keySeq: number;
  /** Its first batch. */
  fromSeq: number;
  /** Its last batch: where saving has got to once it is written. */
  toSeq: number;
  seqs: number[];
  fromMs: number;
  toMs: number;
}

/**
 * The chunks to write next from the ring batches held, after the last batch saved (`after`), oldest first.
 * Batches before the first key batch can't start a chunk and are passed over. While the stream runs a chunk is
 * written only once it is whole: its key spans ended (a later key batch came), two spans or as many as fit, and
 * no batch missing unless its last tick is KEEP_LATE_MS behind the newest. `final` (the stream ended, or the
 * switch went off) writes the rest too, the span still open included.
 */
export function keepPlan(ring: readonly RingBatch[], after: number, final: boolean): KeepChunk[] {
  const sorted = ring.filter((b) => b.seq > after).sort((a, b) => a.seq - b.seq);
  const first = sorted.findIndex((b) => b.key);
  if (first < 0) return [];
  const spans: RingBatch[][] = [];
  for (const b of sorted.slice(first)) {
    if (b.key || !spans.length) spans.push([b]);
    else spans[spans.length - 1].push(b);
  }
  // The newest span is still open unless the stream is over.
  const whole = final ? spans.length : spans.length - 1;
  const newestMs = sorted.reduce((m, b) => Math.max(m, b.toMs), -Infinity);
  const out: KeepChunk[] = [];
  let i = 0;
  while (i < whole) {
    // A span too long or too big for one chunk goes as several; each after the first is built from the span's key
    // batch (assembleWindow), so it still plays on its own.
    const pieces = splitSpan(spans[i]);
    if (pieces.length > 1) {
      const keySeq = spans[i][0].seq;
      for (const p of pieces) out.push({ keySeq, fromSeq: p[0].seq, toSeq: p[p.length - 1].seq, seqs: p.map((b) => b.seq), fromMs: p[0].fromMs, toMs: p[p.length - 1].toMs });
      i += 1;
      continue;
    }
    let take = pieces[0];
    let j = i + 1;
    // Up to two spans (about a minute, as a recorder's chunk), while they fit.
    if (j < whole && j - i < 2) {
      const more = [...take, ...spans[j]];
      if (fits(more)) {
        take = more;
        j += 1;
      }
    }
    // Still running: a single span waits for the next one to see whether it joins, unless it can't.
    if (!final && j - i < 2 && j >= whole && (j >= spans.length || fits([...take, ...spans[j]]))) break;
    const seqs = take.map((b) => b.seq);
    const gap = seqs.some((s, k) => k > 0 && s !== seqs[k - 1] + 1);
    const lastMs = take[take.length - 1].toMs;
    if (!final && gap && newestMs - lastMs < KEEP_LATE_MS) break;
    out.push({ keySeq: take[0].seq, fromSeq: take[0].seq, toSeq: take[take.length - 1].seq, seqs, fromMs: take[0].fromMs, toMs: lastMs });
    i = j;
  }
  return out;
}

const fits = (bs: readonly RingBatch[]): boolean => bs[bs.length - 1].toMs - bs[0].fromMs <= KEEP_CHUNK_SPAN_MS && bs.reduce((n, b) => n + b.bytes, 0) <= KEEP_CHUNK_MAX_BYTES;

/** A span as the runs of it that each fit in a chunk (one, as a rule). A batch too big alone is a run of its own. */
function splitSpan(span: readonly RingBatch[]): RingBatch[][] {
  const out: RingBatch[][] = [[span[0]]];
  for (const b of span.slice(1)) {
    const cur = out[out.length - 1];
    if (fits([...cur, b])) cur.push(b);
    else out.push([b]);
  }
  return out;
}

/** Why saving stopped before the stream ended. */
export type KeepStop = 'cap' | 'day' | 'room';
export const readKeepStop = (v: unknown): KeepStop | null => (v === 'cap' || v === 'day' || v === 'room' ? v : null);

/** A refused chunk (lib/replaySession storeSessionChunk) as the reason saving stops; null: skip it and go on. */
export function keepStopFor(status: number): KeepStop | null {
  if (status === 409) return 'cap';
  if (status === 429) return 'day';
  if (status === 507) return 'room';
  return null;
}

/** The host bar's words for it. */
export function keepStopNote(stop: KeepStop, longSessions: boolean): string {
  if (stop === 'cap') return `Saving stopped: this replay reached the ${longSessions ? 12 : 6} hour limit. What was saved is kept.`;
  if (stop === 'day') return 'Saving stopped: you have started too many recordings today. What was saved is kept.';
  return 'Saving stopped: your recordings are out of storage. Delete some to make room, then turn this on again.';
}

/**
 * Turning the switch on again in the same stream saves from then on, never what played while it was off
 * (the ring still holds the last two minutes of that). The first time on, what the ring holds is saved too.
 */
export const keepResumeAfter = (keepSeq: number, newestSeq: number | null): number => (keepSeq >= 0 && newestSeq != null ? Math.max(keepSeq, newestSeq) : keepSeq);

/**
 * A kept stream's chunk numbers in its recording start here (Reel's own count from 0, at most a few hundred in a
 * 12-hour recording), so a recording both write into (one recording, lib/liveKeep) never has two chunks of one
 * number. Under SESSION_MAX_CHUNKS (4800): 1800 kept chunks of 30 s at the least is 15 hours.
 */
export const KEEP_SEQ_BASE = 3000;

/**
 * Of a chunk's ticks (their ms), the longest run of ones no stored chunk's span ([from, to], inclusive) holds: what
 * a chunk adds to a recording that already holds part of its stretch. Null when every tick is held.
 */
export function longestUncovered(ticks: readonly number[], spans: readonly (readonly [number, number])[]): [number, number] | null {
  const held = (ms: number) => spans.some(([f, t]) => ms >= f && ms <= t);
  let best: [number, number] | null = null;
  let run: [number, number] | null = null;
  for (const ms of [...ticks].filter(Number.isFinite).sort((a, b) => a - b)) {
    if (held(ms)) {
      run = null;
      continue;
    }
    run = run ? [run[0], ms] : [ms, ms];
    if (!best || run[1] - run[0] > best[1] - best[0]) best = [run[0], run[1]];
  }
  return best;
}
