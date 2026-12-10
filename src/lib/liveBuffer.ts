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

export const jitterStart = (now: number): Jitter => ({ targetMs: JITTER_BASE_MS, calmSince: now });

/** The picture caught up with the newest tick held: hold a little more from now on. */
export const jitterStalled = (j: Jitter, now: number): Jitter => ({ targetMs: Math.min(JITTER_MAX_MS, j.targetMs + JITTER_GROW_MS), calmSince: now });

/** A long calm: back a step towards the base. */
export function jitterSettle(j: Jitter, now: number): Jitter {
  if (j.targetMs <= JITTER_BASE_MS || now - j.calmSince < JITTER_CALM_MS) return j;
  return { targetMs: Math.max(JITTER_BASE_MS, j.targetMs - JITTER_SHRINK_MS), calmSince: now };
}

/** A batch of the live feed (lib/liveStream FeedBatch). */
export interface FeedBatchLike {
  seq: number;
  key: boolean;
  gap: boolean;
  frames: unknown[][];
  looks?: Record<string, unknown>;
}

/**
 * Which of a feed answer's batches to add. After a dropped batch the ticks don't follow on and the
 * interface's changes in it are lost, so nothing is added until the next key batch (it carries the
 * whole interface): the picture plays what it has, then starts again from that key batch (`restart`).
 */
export function acceptFeed(batches: readonly FeedBatchLike[], waitingKey: boolean): { take: FeedBatchLike[]; restart: boolean; waitingKey: boolean } {
  let take: FeedBatchLike[] = [];
  let restart = false;
  let waiting = waitingKey;
  for (const b of batches) {
    if (b.gap) waiting = true;
    if (waiting) {
      if (!b.key) continue;
      take = [];
      restart = true;
      waiting = false;
    }
    take.push(b);
  }
  return { take, restart, waitingKey: waiting };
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
export function catchUpRate(leadMs: number, targetMs: number): number {
  const over = leadMs - targetMs - 500;
  if (over <= 0) return 1;
  return Math.round(Math.min(LIVE_CATCH_UP_MAX, 1 + over / 10_000) * 100) / 100;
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
