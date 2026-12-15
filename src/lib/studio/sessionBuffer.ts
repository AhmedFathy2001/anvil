/**
 * The session player's buffer, the pure half (lib/studio/sessionLoader runs it): which of a recorded
 * session's chunks to have fetched and decoded, in what order, what to cancel after a seek and what to
 * let go of. Chunks are the plugin's own (lib/replaySessionRules: about 45 s each, overlapping a
 * little), fetched as stored. A session's tape is small (7 to 8 MB an hour, gzipped), so normally the
 * whole of it is fetched as it opens, nearest the playhead first, and kept, like a video file: a seek
 * never waits on the network. Only a session past WHOLE_MAX_BYTES (many hours) is read as a window
 * around the playhead: ahead by time (growing with the speed), a little behind for scrubbing back, the
 * rest let go of. Times are offsets from the session's start (ms). No DOM, no network: tested in
 * tests/replay-session-buffer.
 */

/** One stored chunk of a session, as the overview lists it. */
export interface BufferChunk {
  seq: number;
  /** Its first and last tick, as offsets from the session's start. */
  from: number;
  to: number;
  /** Its stored (gzipped) size. */
  bytes: number;
}

/**
 * A session stored in more than this (gzipped) is read as a window around the playhead, not whole.
 * Tape gzips about 23 to 1 against what it takes decoded in the page (session 8: 41 min, 5.0 MB
 * stored, 114 MB of heap), so this is about 1.7 hours and 280 MB held.
 */
export const WHOLE_MAX_BYTES = 12 << 20;

/** Whether the whole session is fetched and kept (its stored size at most WHOLE_MAX_BYTES). */
export const readsWhole = (chunks: readonly BufferChunk[], max = WHOLE_MAX_BYTES): boolean => chunks.reduce((n, c) => n + c.bytes, 0) <= max;

/** How far ahead of the playhead is read at 1x (scaled by the speed above it). */
export const AHEAD_MS = 90_000;
/** How far behind the playhead stays held, for scrubbing back. */
export const BEHIND_MS = 25_000;
/** Chunk fetches in flight at once. */
export const FETCH_AT_ONCE = 3;
/** Decoded chunks held at most, read as a window (their stored size times DECODED_PER_STORED, estimated). */
export const HELD_MAX_BYTES = 160 << 20;
/** A chunk's replay decoded takes about this many times its gzipped size in memory (session 8: 23). */
export const DECODED_PER_STORED = 23;
/** Two held chunks this close (or overlapping) show as one buffered stretch. */
export const JOIN_MS = 2_000;

/**
 * The stretch to have held around `playhead`: the whole session when `whole`, else BEHIND_MS behind
 * it and AHEAD_MS (times the speed, at least 1x) ahead.
 */
export function keepRange(playhead: number, speed: number, durationMs: number, whole = false): { from: number; to: number } {
  if (whole) return { from: 0, to: Math.max(0, durationMs) };
  const ahead = AHEAD_MS * Math.max(1, Number.isFinite(speed) ? speed : 1);
  return { from: Math.max(0, playhead - BEHIND_MS), to: Math.min(Math.max(0, durationMs), playhead + ahead) };
}

/** The chunks that reach `from`..`to` in time order (as the server's window read picks them; a kept stream's and Reel's share one recording). */
export function chunksIn(chunks: readonly BufferChunk[], from: number, to: number): BufferChunk[] {
  return chunks.filter((c) => c.to >= from && c.from <= to).sort((a, b) => a.from - b.from || a.seq - b.seq);
}

/**
 * The chunks wanted now, most wanted first: those holding `must` (the stretch the player has to build
 * next, the one under the playhead), in time order from the playhead; then ahead to the end of the
 * keep range, nearest first; then behind, nearest first.
 */
export function wantedChunks(
  chunks: readonly BufferChunk[],
  playhead: number,
  speed: number,
  durationMs: number,
  must?: { from: number; to: number } | null,
  whole = false,
): BufferChunk[] {
  const keep = keepRange(playhead, speed, durationMs, whole);
  const first = must ? chunksIn(chunks, must.from, must.to) : [];
  const firstSet = new Set(first.map((c) => c.seq));
  // The stretch the player must build: the chunk under the playhead, then on, then back.
  const fwd = (c: BufferChunk) => (c.to >= playhead ? Math.max(0, c.from - playhead) : Infinity);
  const back = (c: BufferChunk) => playhead - c.to;
  const byPlayhead = (a: BufferChunk, b: BufferChunk) => {
    const fa = fwd(a);
    const fb = fwd(b);
    if (fa !== fb) return fa - fb;
    // Two under the playhead: the one begun first (a stretch is joined from it on).
    return a.to >= playhead && b.to >= playhead ? a.from - b.from || a.seq - b.seq : back(a) - back(b);
  };
  first.sort(byPlayhead);
  const rest = chunksIn(chunks, keep.from, keep.to).filter((c) => !firstSet.has(c.seq));
  const ahead = rest.filter((c) => c.to >= playhead).sort(byPlayhead);
  const behind = rest.filter((c) => c.to < playhead).sort((a, b) => back(a) - back(b));
  return [...first, ...ahead, ...behind];
}

/**
 * What to start fetching now: the most wanted chunks not held and not already in flight, as many as
 * the free fetch slots allow (`atOnce` in flight in all).
 */
export function toFetch(wanted: readonly BufferChunk[], held: ReadonlySet<number>, inFlight: ReadonlySet<number>, atOnce = FETCH_AT_ONCE): BufferChunk[] {
  const free = Math.max(0, atOnce - inFlight.size);
  if (!free) return [];
  return wanted.filter((c) => !held.has(c.seq) && !inFlight.has(c.seq)).slice(0, free);
}

/**
 * Fetches in flight that are no longer wanted (a seek far away): cancelled, so the ones that are
 * wanted get the connection. A chunk still wanted keeps going, whatever its place.
 */
export function toCancel(inFlight: ReadonlySet<number>, wanted: readonly BufferChunk[]): number[] {
  const want = new Set(wanted.map((c) => c.seq));
  return [...inFlight].filter((s) => !want.has(s));
}

/** A held chunk: when it was last wanted (any clock) and its stored size. */
export interface HeldChunk {
  seq: number;
  bytes: number;
  usedAt: number;
}

/**
 * Held chunks to let go of to bring them under `maxBytes` (decoded, estimated): never one in `keep`;
 * of the others, the least recently wanted first. Nothing when under the cap.
 */
export function toEvict(held: readonly HeldChunk[], keep: ReadonlySet<number>, maxBytes = HELD_MAX_BYTES): number[] {
  let total = held.reduce((n, h) => n + h.bytes * DECODED_PER_STORED, 0);
  if (total <= maxBytes) return [];
  const out: number[] = [];
  for (const h of [...held].filter((x) => !keep.has(x.seq)).sort((a, b) => a.usedAt - b.usedAt)) {
    if (total <= maxBytes) break;
    out.push(h.seq);
    total -= h.bytes * DECODED_PER_STORED;
  }
  return out;
}

/** The held chunks as buffered stretches, in order (neighbours and overlaps joined), for the timeline. */
export function bufferedRanges(chunks: readonly BufferChunk[], held: ReadonlySet<number>, join = JOIN_MS): [number, number][] {
  const out: [number, number][] = [];
  for (const c of chunks.filter((x) => held.has(x.seq)).sort((a, b) => a.from - b.from)) {
    const prev = out[out.length - 1];
    if (prev && c.from - prev[1] <= join) prev[1] = Math.max(prev[1], c.to);
    else out.push([c.from, c.to]);
  }
  return out;
}

/** How far past `at` the buffered stretch holding it runs (0 when `at` is not buffered). */
export function bufferedAhead(ranges: readonly (readonly [number, number])[], at: number): number {
  const r = ranges.find(([f, t]) => at >= f && at <= t);
  return r ? r[1] - at : 0;
}

/** Whether every chunk reaching `from`..`to` is held (a stretch the player can build without waiting on the network). */
export function stretchHeld(chunks: readonly BufferChunk[], held: ReadonlySet<number>, from: number, to: number): boolean {
  const need = chunksIn(chunks, from, to);
  return need.length > 0 && need.every((c) => held.has(c.seq));
}
