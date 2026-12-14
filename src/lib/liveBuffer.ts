/**
 * The live watch page's buffer, the pure half (components/live/LivePlayer drives it). The page polls
 * the live feed (GET /api/live/<key>/feed) about every 1.2 s, the plugin's own pace, and adds what
 * came to the replay already playing, a few seconds behind the newest tick it holds: the jitter
 * buffer. A stall (the newest tick reached) grows the buffer a step; a long calm shrinks it back.
 * No clock of its own and no DOM: tested in tests/live-buffer.test.ts.
 */
import type { SceneBounds } from '@/lib/replay3d/planner';
import { assembleWindow, type LooseReplay } from '@/lib/replaySessionRules';

/** The feed is asked this often (the plugin sends a batch every 2 ticks, 1.2 s). */
export const LIVE_POLL_MS = 1_200;
/** Answers in a row without a reply before the poll backs off, and the longest it backs off to. */
export const LIVE_POLL_MAX_BACKOFF_MS = 10_000;
/** The viewer is counted on every this many polls (the count is only written every 10 s anyway). */
export const LIVE_COUNT_EVERY = 5;

/** The jitter buffer: how far behind the newest tick held the picture plays. */
export const JITTER_BASE_MS = 3_000;
export const JITTER_MAX_MS = 10_000;
/** Grown this much at each stall. */
export const JITTER_GROW_MS = 1_000;
/** And shrunk back this much after each stretch this long without one. */
export const JITTER_SHRINK_MS = 500;
export const JITTER_CALM_MS = 45_000;

/** Further behind than the buffer by this much (a slow machine, a long stall) and the picture skips ahead. */
export const LIVE_SKIP_AHEAD_MS = 8_000;
/** A stall shows "Catching up" only once it has lasted this long (a blink is not worth a notice). */
export const LIVE_STALL_NOTICE_MS = 700;
/** Behind the buffer by more than this, the viewer has gone back: "Go to live" shows. */
export const LIVE_BEHIND_MS = 4_000;
/** The page keeps at most this much of the stream to scrub back through, cut back to the second figure. */
export const LIVE_HOLD_MS = 150_000;
export const LIVE_TRIM_TO_MS = 120_000;

export interface Jitter {
  targetMs: number;
  /** Since when nothing has stalled (epoch ms). */
  calmSince: number;
}

/** How the buffer is sized: the normal one, or Low latency's (the streamer's setting, at No delay only). */
export interface JitterMode {
  baseMs: number;
  maxMs: number;
  growMs: number;
  shrinkMs: number;
  /** The poll's pace, and the fastest the picture plays to catch up. */
  pollMs: number;
  catchUpMax: number;
}
export const JITTER_NORMAL: JitterMode = { baseMs: JITTER_BASE_MS, maxMs: JITTER_MAX_MS, growMs: JITTER_GROW_MS, shrinkMs: JITTER_SHRINK_MS, pollMs: 1_200, catchUpMax: 1.15 };
/**
 * Low latency: Reel sends every tick, the page asks every 0.5 s and plays about a second behind,
 * more only as the batches' measured lateness (liveJitterMs) or a stall asks for it.
 */
export const JITTER_LOW: JitterMode = { baseMs: 1_000, maxMs: 6_000, growMs: 300, shrinkMs: 100, pollMs: 500, catchUpMax: 1.05 };
export const jitterModeOf = (lowLatency: boolean): JitterMode => (lowLatency ? JITTER_LOW : JITTER_NORMAL);

export const jitterStart = (now: number, mode: JitterMode = JITTER_NORMAL): Jitter => ({ targetMs: mode.baseMs, calmSince: now });

/** The picture caught up with the newest tick held: hold a little more from now on. */
export const jitterStalled = (j: Jitter, now: number, mode: JitterMode = JITTER_NORMAL): Jitter => ({ targetMs: Math.min(mode.maxMs, j.targetMs + mode.growMs), calmSince: now });

/** A long calm: back a step towards the base. */
export function jitterSettle(j: Jitter, now: number, mode: JitterMode = JITTER_NORMAL): Jitter {
  if (j.targetMs <= mode.baseMs || now - j.calmSince < JITTER_CALM_MS) return j;
  return { targetMs: Math.max(mode.baseMs, j.targetMs - mode.shrinkMs), calmSince: now };
}

/** Arrivals kept to measure lateness by, and the margin kept over it. */
export const JITTER_SAMPLES = 40;
export const JITTER_MARGIN_MS = 250;

/**
 * The buffer the measured lateness asks for: of each feed answer, how long after its newest tick it
 * reached the page (`lags`, ms: the viewer's clock less the streamer's, so their clocks' offset is in
 * every one alike). What matters is how much later than the quickest a tick may come: the spread
 * from the quickest to the 90th percentile, plus a margin. Never under the mode's base or over its max.
 */
export function liveJitterMs(lags: readonly number[], mode: JitterMode): number {
  if (lags.length < 4) return mode.baseMs;
  const xs = [...lags].sort((a, b) => a - b);
  const p90 = xs[Math.min(xs.length - 1, Math.floor(xs.length * 0.9))];
  return Math.min(mode.maxMs, Math.max(mode.baseMs, Math.round(p90 - xs[0] + JITTER_MARGIN_MS)));
}

/** The buffer the picture keeps to: the larger of what stalls grew it to and what lateness asks for. */
export const bufferTarget = (j: Jitter, lags: readonly number[], mode: JitterMode): number => Math.max(j.targetMs, liveJitterMs(lags, mode));

/** A batch of the live feed (lib/liveStream FeedBatch). */
export interface FeedBatchLike {
  seq: number;
  key: boolean;
  gap: boolean;
  frames: unknown[][];
  looks?: Record<string, unknown>;
}

/** A hole in the feed longer than this shows "Reconnecting…" while the picture crosses it. */
export const LIVE_HOLE_HINT_MS = 3_000;

/** Of a tick's HUD fields, those that only make sense next to the tick before it (lib/replay3d gameView, hud/state). */
const AFTER_PREVIOUS = ['af', 'wf'];

/** A batch's first tick with what leans on the missing tick before it left out (its actors, HUD and the rest stand on their own). */
export function bridgeBatch(b: FeedBatchLike): FeedBatchLike {
  const f = b.frames[0];
  const ui = f?.[5];
  if (!ui || typeof ui !== 'object' || Array.isArray(ui) || !AFTER_PREVIOUS.some((k) => k in ui)) return b;
  const rest = { ...(ui as Record<string, unknown>) };
  for (const k of AFTER_PREVIOUS) delete rest[k];
  const first = [...f];
  first[5] = Object.keys(rest).length ? rest : null;
  return { ...b, frames: [first, ...b.frames.slice(1)] };
}

/**
 * Which of a feed answer's batches to add: all of them, in order. A batch the server gave up waiting for
 * (`gap`: it never came) no longer stops the picture until the next key batch: the ticks after the hole
 * play on (the replay holds everyone where they were across it, then goes on from the next tick), with
 * the first tick's between-ticks samples, which point at the missing tick, left out. The interface keeps
 * what it last had and is whole again at the next key batch (every 30 s). `holes`: each hole's [last tick
 * before it, first tick after it] (epoch ms; `lastMs` is the newest tick held before this answer).
 */
export function acceptFeed(batches: readonly FeedBatchLike[], lastMs: number | null): { take: FeedBatchLike[]; holes: [number, number][] } {
  const take: FeedBatchLike[] = [];
  const holes: [number, number][] = [];
  let last = lastMs;
  for (const b of batches) {
    if (!b.frames.length) continue;
    const first = msOf(b.frames[0] as unknown[]);
    if (b.gap && last != null && first > last) holes.push([last, first]);
    take.push(b.gap ? bridgeBatch(b) : b);
    last = msOf(b.frames[b.frames.length - 1] as unknown[]);
  }
  return { take, holes };
}

/** Whether the picture at `headMs` is crossing a hole long enough to say so ("Reconnecting…"). */
export function inLongHole(holes: readonly (readonly [number, number])[], headMs: number): boolean {
  return holes.some(([from, to]) => to - from > LIVE_HOLE_HINT_MS && headMs > from && headMs < to);
}

const msOf = (f: unknown[]): number => f[0] as number;

/**
 * The replay held with new batches added, and its oldest ticks dropped from `keepFromMs` on (the
 * first tick kept then carries the whole interface as it stood, lib/replaySessionRules assembleWindow).
 * `restart`: the batches start afresh, nothing held is kept.
 */
export function mergeFeed(held: LooseReplay | null, batches: readonly FeedBatchLike[], keepFromMs: number, restart = false): LooseReplay | null {
  const parts: LooseReplay[] = [];
  if (held && !restart) parts.push(held);
  for (const b of batches) parts.push({ v: 1, frames: b.frames, looks: b.looks });
  if (!parts.length) return held;
  return assembleWindow(parts, restart ? -Infinity : keepFromMs, Infinity);
}

/** How a replay on screen becomes `next`: its first `dropped` ticks gone, `added` new ones after its last. */
export function frameDiff(shown: readonly unknown[][], next: readonly unknown[][]): { dropped: number; added: number } {
  if (!shown.length) return { dropped: 0, added: next.length };
  if (!next.length) return { dropped: shown.length, added: 0 };
  const first = msOf(next[0] as unknown[]);
  const last = msOf(shown[shown.length - 1] as unknown[]);
  let dropped = 0;
  while (dropped < shown.length && msOf(shown[dropped] as unknown[]) < first) dropped++;
  let added = 0;
  for (let i = next.length - 1; i >= 0 && msOf(next[i] as unknown[]) > last; i--) added++;
  // Nothing of the old one is left: all of it went, all of the new one is new.
  if (dropped === shown.length) added = next.length;
  return { dropped, added };
}

/**
 * New ticks are added to the scene on screen in runs, not one batch at a time: each addition works the
 * whole held replay out again (its timeline, overlays, interface), a long task on a slow machine, and
 * batches come every tick over the push socket. While the scene still holds more than LIVE_EXTEND_LEAD_MS
 * ahead of the picture, what came waits, at most LIVE_EXTEND_EVERY_MS since the last addition. The
 * normal buffer (3 s) then takes ticks about every 1.5 s; Low latency's (1 s) at once, as before.
 */
export const LIVE_EXTEND_EVERY_MS = 1_800;
export const LIVE_EXTEND_LEAD_MS = 1_500;

/** How long new ticks may wait before they're added (0: now). `leadMs`: the scene's newest tick less the picture's; `sinceMs`: since the last addition. */
export function extendWait(leadMs: number, sinceMs: number): number {
  if (!(leadMs > LIVE_EXTEND_LEAD_MS) || !(sinceMs < LIVE_EXTEND_EVERY_MS)) return 0;
  return Math.ceil(Math.min(LIVE_EXTEND_EVERY_MS - sinceMs, leadMs - LIVE_EXTEND_LEAD_MS));
}

/** Where to cut the held replay back to, keeping a little before the picture. Null: nothing to cut yet. */
export function trimFrom(firstMs: number, newestMs: number, playheadMs: number): number | null {
  if (newestMs - firstMs <= LIVE_HOLD_MS) return null;
  return Math.min(newestMs - LIVE_TRIM_TO_MS, playheadMs - 2_000);
}

export type LiveMove =
  /** Not enough held yet: wait (the first start, or after a stall). */
  | { kind: 'wait' }
  /** Start (or start again) here, the buffer behind the newest tick. */
  | { kind: 'play'; atMs: number }
  /** Far behind: jump forward to the buffer behind the newest tick. */
  | { kind: 'skip'; atMs: number }
  /** Carry on. */
  | { kind: 'none' };

/**
 * What the picture should do now, following the live edge. `playheadMs` the game time on screen,
 * `newestMs` the newest tick held, `playing` whether the clock runs (it stops at the newest tick:
 * a stall). Starting, the picture goes straight to the buffer behind the newest; stalled, it waits
 * until the buffer has filled again; far behind, it skips ahead.
 */
export function liveMove(s: { playheadMs: number; newestMs: number; playing: boolean; targetMs: number; started: boolean }): LiveMove {
  const lead = s.newestMs - s.playheadMs;
  if (!s.started) return lead >= s.targetMs ? { kind: 'play', atMs: s.newestMs - s.targetMs } : { kind: 'wait' };
  if (!s.playing) return lead >= s.targetMs ? { kind: 'play', atMs: lead > s.targetMs + LIVE_SKIP_AHEAD_MS ? s.newestMs - s.targetMs : s.playheadMs } : { kind: 'wait' };
  if (lead > s.targetMs + LIVE_SKIP_AHEAD_MS) return { kind: 'skip', atMs: s.newestMs - s.targetMs };
  return { kind: 'none' };
}

/** The fastest the picture runs to catch up with its buffer (a slow machine drops frames and falls behind). */
export const LIVE_CATCH_UP_MAX = 1.15;

/**
 * How fast the picture plays following the live edge: real speed at the buffer or nearer, a little
 * faster the further behind it is (up to LIVE_CATCH_UP_MAX), so a slow machine or a stall's wait
 * is made up smoothly rather than by a jump. Rounded, so the speed isn't set again every frame.
 */
export function catchUpRate(leadMs: number, targetMs: number, max = LIVE_CATCH_UP_MAX): number {
  // Low latency keeps a buffer of about a second: behind it by a fifth of that already plays faster.
  const slack = Math.min(500, targetMs / 5);
  const over = leadMs - targetMs - slack;
  if (over <= 0) return 1;
  return Math.round(Math.min(max, 1 + over / 10_000) * 100) / 100;
}

/**
 * Whether new ticks leave the map the scene was built for (a teleport, a raid's next room): the
 * recording player outside it, short of its edge (the map's last tiles blend into nothing). Then the
 * scene is built again where they went.
 */
export function liveLeavesScene(frames: readonly (readonly unknown[])[], bounds: SceneBounds, margin = 4): boolean {
  for (const f of frames) {
    const actors = Array.isArray(f[2]) ? (f[2] as unknown[]) : [];
    const me = actors.find((a) => Array.isArray(a) && a[0] === 'me') as unknown[] | undefined;
    if (!me || typeof me[2] !== 'number' || typeof me[3] !== 'number') continue;
    const tx = me[2] >> 7;
    const ty = me[3] >> 7;
    if (tx < bounds.baseX + margin || ty < bounds.baseY + margin || tx >= bounds.baseX + bounds.sizeX - margin || ty >= bounds.baseY + bounds.sizeY - margin) return true;
  }
  return false;
}

/** The first tick of `frames` that leaves the scene (liveLeavesScene), as epoch ms; null when none does. */
export function leavesAt(frames: readonly (readonly unknown[])[], bounds: SceneBounds, margin = 4): number | null {
  for (const f of frames) if (liveLeavesScene([f], bounds, margin)) return f[0] as number;
  return null;
}

// ── Batches over the push socket (lib/liveSocket) ──────────────────────────────────────────────────────

/** With the socket up the feed is asked only this often: it counts the viewer and reads live/over. */
export const LIVE_PUSH_BEAT_MS = 15_000;

/** The socket up yet quiet this long (a stream sends a batch every tick or two): the feed is asked at its own pace again. */
export const LIVE_PUSH_QUIET_MS = 5_000;
/** While the socket is up the page looks this often whether the feed is due (no request unless it is). */
export const LIVE_PUSH_WAKE_MS = 1_000;

/**
 * Whether the feed is due now: at the mode's own pace without the socket (or before the page holds a replay,
 * or when the socket has gone quiet: a link that died without closing), else only at the socket's beat.
 */
export function feedDue(o: { pushUp: boolean; holding: boolean; quietMs: number; sinceAskMs: number; pollMs: number }): boolean {
  if (!o.pushUp || !o.holding || o.quietMs >= LIVE_PUSH_QUIET_MS) return o.sinceAskMs >= o.pollMs;
  return o.sinceAskMs >= LIVE_PUSH_BEAT_MS;
}

/**
 * The feed refused this page (401, 403 or 404: not theirs to watch any more, or the recording switch off) while
 * it holds a socket: the socket is closed and the picture stops. Never back to polling: the feed would refuse
 * that too, and the socket must not outlive what the feed allows.
 */
export const feedRevoked = (status: number, socketHeld: boolean): boolean => socketHeld && (status === 401 || status === 403 || status === 404);

/**
 * What to do with a batch off the socket, given where the page stands (`cursor`: the batch and tick it
 * reached, as the feed's): 'apply' it, or first 'fill' over HTTP, because the batch after the cursor's never
 * came by socket (a skipped send, a socket opened late) and the room didn't say it was dropped (`gap`). A
 * batch already tried once (`filled`) is applied either way: whatever is still missing was dropped.
 */
export function pushStep(cursor: { seq: number } | null, b: { seq: number; gap: boolean }, filled: boolean): 'apply' | 'fill' {
  if (!cursor || b.gap || filled || b.seq <= cursor.seq + 1) return 'apply';
  return 'fill';
}

/**
 * A socket batch as the page adds it: only its ticks newer than the newest held (the feed hands only those
 * too), marked `gap` when batches between were never had (the room said so, or a fill didn't find them).
 * Null when it brings nothing new.
 */
export function pushTake(b: FeedBatchLike, cursor: { seq: number; after: number } | null): FeedBatchLike | null {
  const after = cursor?.after ?? -Infinity;
  const frames = b.frames.filter((f) => (f[0] as number) > after);
  if (!frames.length) return null;
  const skipped = cursor != null && b.seq > cursor.seq + 1;
  return { ...b, frames, gap: b.gap || skipped };
}
