/**
 * The live watch page's buffer, the pure half (components/live/LivePlayer drives it). The page polls
 * the live feed (GET /api/live/<key>/feed) about every 1.2 s, the plugin's own pace, and adds what
 * came to the replay already playing, a few seconds behind the newest tick it holds: the jitter
 * buffer. A stall (the newest tick reached) grows the buffer a step; a long calm shrinks it back.
 * No clock of its own and no DOM: tested in tests/live-buffer.test.ts.
 */
import type { SceneBounds } from '@/lib/replay3d/planner';
import { assembleWindow, WINDOW_CHAT_LINES, type LooseReplay } from '@/lib/replaySessionRules';
import { LIVE_LEAD_MS } from '@/lib/liveStreamRules';

/** The feed is asked this often (the plugin sends a batch every 2 ticks, 1.2 s). */
export const LIVE_POLL_MS = 1_200;
/** Answers in a row without a reply before the poll backs off, and the longest it backs off to. */
export const LIVE_POLL_MAX_BACKOFF_MS = 10_000;
/** The viewer is counted on every this many polls (the count is only written every 10 s anyway). */
export const LIVE_COUNT_EVERY = 5;

/**
 * The jitter buffer: how far behind the newest tick held the picture plays. 2 s: Reel sends a batch a tick
 * (600 ms) and the box has them about 90 ms later (p95 about 115 ms, stream 11 on beta), so a second over one
 * batch's wait still covers a late one; a link that wobbles more grows it (liveJitterMs, a stall).
 */
export const JITTER_BASE_MS = 2_000;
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

/**
 * A new place's scene waits behind the old picture at most this long (LivePlayer's hand-over): then it goes on
 * screen whatever the old one is doing, so a picture that never reaches the new scene's first tick can't hold it.
 */
export const HANDOVER_MAX_MS = 4_000;
/** A scene still not built after this long is given up and built again from the newest ticks held. */
export const MOUNT_MAX_MS = 30_000;
/** The wait before building again after a scene failed (doubled each failure in a row, up to the last). */
const REMOUNT_WAITS_MS = [1_000, 2_000, 4_000, 8_000];

/** Whether the scene waiting to take over (since `pendingSince`) goes on screen now regardless. */
export function handoverDue(pendingSince: number, now: number): boolean {
  return pendingSince > 0 && now - pendingSince >= HANDOVER_MAX_MS;
}

/** Whether a scene being built since `mountSince` has taken too long and is built again. */
export function mountOverdue(mountSince: number, now: number): boolean {
  return mountSince > 0 && now - mountSince >= MOUNT_MAX_MS;
}

/** How long to wait before building a scene again after `failures` failed in a row (1 or more). */
export function remountWait(failures: number): number {
  return REMOUNT_WAITS_MS[Math.min(REMOUNT_WAITS_MS.length, Math.max(1, failures)) - 1];
}

/** A tick's worth: held ticks newer than the scene's by less are the same edge. */
const TICK_GRACE_MS = 600;

/**
 * Whether the picture stopping at the scene's newest tick is the feed running dry (a stall that grows the
 * buffer), not the page: a new scene being built (a teleport, an instance entered) or ticks held but not
 * yet added to the scene. Those are waits the buffer can't help with; counted as stalls, each instance
 * entered left the stream a second further behind for minutes (No delay played about 5 s behind).
 */
export function feedStalled(heldNewestMs: number | null, sceneNewestMs: number, mounting: boolean): boolean {
  if (mounting) return false;
  return heldNewestMs == null || heldNewestMs <= sceneNewestMs + TICK_GRACE_MS;
}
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
  // Put together again (the held replay is one assembleWindow made): the lines keep the times that gave them.
  // The held replay's lead (and the ticks cut off now) stays its lead while it holds less than a lead's worth of its own
  // (just joined, or a new scene): the plugin redraws' memory outlives the cut. Past that, the picture near the edge has
  // a minute of memory in what is held, and the lead would only cost every extend its timelines again (smoothness).
  return assembleWindow(parts, restart ? -Infinity : keepFromMs, Infinity, -Infinity, true, heldSpan(parts) < LIVE_LEAD_MS ? LIVE_LEAD_MS : 0);
}

/** From the first tick of the parts to their newest (ms), 0 for none. */
function heldSpan(parts: readonly LooseReplay[]): number {
  let lo = Infinity;
  let hi = -Infinity;
  for (const p of parts) {
    const a = p.frames[0]?.[0];
    const b = p.frames[p.frames.length - 1]?.[0];
    if (typeof a === 'number') lo = Math.min(lo, a);
    if (typeof b === 'number') hi = Math.max(hi, b);
  }
  return hi > lo ? hi - lo : 0;
}

/**
 * A join handed while a replay is already held (the tab came back, lib LivePlayer onVis): the join's chatbox holds only
 * what was said since the key batch it starts from (a key batch carries no chat history), so the lines the viewer
 * already had go before it, each with the time it came. Only those older than every line the join carries, so none
 * shows twice; the drawn forms (`cp`) go with them. Lines said while the tab was away and before the join's ring are
 * gone either way.
 */
export function carryChat(held: LooseReplay | null, join: LooseReplay): LooseReplay {
  const first = join.frames?.[0];
  if (!held?.frames?.length || !Array.isArray(first) || typeof first[0] !== 'number') return join;
  const at = first[0];
  const ui = first[5] && typeof first[5] === 'object' && !Array.isArray(first[5]) ? (first[5] as Record<string, unknown>) : {};
  const own = Array.isArray(ui.chat) ? ui.chat : [];
  // The oldest line the join already has (its carried lines are timed; its first tick's own are not).
  let from = at;
  for (const l of own) if (Array.isArray(l) && typeof l[3] === 'number' && l[3] < from) from = l[3];
  let lines: unknown[] = [];
  let drawn: unknown[] = [];
  for (const f of held.frames) {
    if (!Array.isArray(f) || typeof f[0] !== 'number') continue;
    const ms = f[0];
    if (ms >= from) break;
    const u = f[5] && typeof f[5] === 'object' && !Array.isArray(f[5]) ? (f[5] as Record<string, unknown>) : null;
    if (Array.isArray(u?.chat))
      for (const l of u.chat) {
        if (!Array.isArray(l) || l.length < 3) continue;
        // A carried line keeps its time (and stays the same line, so how it was drawn holds); a tick's own takes the tick's.
        const t = typeof l[3] === 'number' && Number.isFinite(l[3]) ? l[3] : ms;
        if (t < from) lines.push(t === l[3] ? l : [l[0], l[1], l[2], t, ...l.slice(4)]);
      }
    if (Array.isArray(u?.cp)) drawn = [...drawn, ...u.cp];
  }
  if (!lines.length) return join;
  lines = [...lines, ...own].slice(-WINDOW_CHAT_LINES);
  const g = [...first];
  while (g.length < 6) g.push(null);
  const cp = [...drawn, ...(Array.isArray(ui.cp) ? ui.cp : [])].slice(-WINDOW_CHAT_LINES);
  g[5] = { ...ui, chat: lines, ...(cp.length ? { cp } : {}) };
  return { ...join, frames: [g, ...join.frames.slice(1)] };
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

// ── Keeping to the wall clock ───────────────────────────────────────────────────────────────────────

/**
 * While the picture follows the edge it keeps to the wall clock: the playback clock gives up time on a long
 * frame (playback.ts counts at most 250 ms of one), and what it owes is made good. It used to be made good
 * by a seek once it passed 60 ms, with only losses counted, never gains. But a frame's loss is mostly noise
 * (the page's loop and the renderer's read the clock a frame apart, and the recorder's tick stamps wobble by
 * tens of ms), which counted one way only grows without end; and a seek loses the next frame (the playback
 * clock starts again after it), which is owed again. On a busy machine the picture held a frame and jumped,
 * a few times a second (scripts/live-perf, 4x CPU throttle: 94 jumps in 30 s). Now what it owes is counted
 * both ways, and made good by playing a little faster for a moment: never a jump, unless it owes so much
 * (a frozen tab, a long hang) that playing faster would take too long.
 */
/** Owed more than this: a seek. */
export const LIVE_DEBT_SEEK_MS = 1_500;
/** Ahead of the wall clock counts only this far (ahead is the buffer's business: it waits, never slows). */
export const LIVE_DEBT_FLOOR_MS = -400;
/** The most added to the speed to make a debt good, and the debt that adds it all. */
export const LIVE_DEBT_BOOST_MAX = 0.2;
export const LIVE_DEBT_BOOST_FULL_MS = 500;

/** What the picture owes after a frame that lost `lostMs` (wall clock at the speed it ran, less the game time it moved; negative: it gained). */
export function debtStep(debt: number, lostMs: number): number {
  // A seek, a new stretch, the viewer's own step: not a loss.
  if (!Number.isFinite(lostMs) || lostMs <= -1_000 || lostMs >= 5_000) return 0;
  return Math.max(LIVE_DEBT_FLOOR_MS, debt + lostMs);
}

/** And the least, so the last of a debt is paid in a second or two, not left to trail off. */
export const LIVE_DEBT_BOOST_MIN = 0.08;

/** The speed added to make a debt good: none for a hair, then LIVE_DEBT_BOOST_MIN up to LIVE_DEBT_BOOST_MAX. Rounded, as catchUpRate. */
export function debtBoost(debt: number): number {
  if (debt <= 30) return 0;
  const x = Math.max(LIVE_DEBT_BOOST_MIN, Math.min(LIVE_DEBT_BOOST_MAX, (debt / LIVE_DEBT_BOOST_FULL_MS) * LIVE_DEBT_BOOST_MAX));
  return Math.round(x * 100) / 100;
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

// ── Stats for nerds (components/live/LivePlayer LiveStats) ─────────────────────────────────────────────

/**
 * How one drawn frame moved the picture against the wall clock: `even`, `held` (it didn't move while
 * playing) or `jump` (it moved on by much more than the frame's time). `dPlayMs` the playback clock's step,
 * `dWallMs` the time between the two draws, `rate` the speed. Null: not a frame to judge (a seek back, a
 * new stretch, two draws at once).
 */
export type FrameMotion = 'even' | 'held' | 'jump';
export function frameMotion(dPlayMs: number, dWallMs: number, rate: number): FrameMotion | null {
  if (!(dWallMs > 4) || dPlayMs < -0.5 || dPlayMs > 2_000) return null;
  if (dPlayMs <= 0.5) return 'held';
  // The playback counts at most 250 ms of a frame (lib/replay3d/playback).
  const want = Math.min(250, dWallMs) * rate;
  return dPlayMs - want > Math.max(40, want * 0.5) ? 'jump' : 'even';
}

/** A frame slower than this counts as slow (under 20 fps). */
export const LIVE_SLOW_FRAME_MS = 50;
/** The stats look back this far. */
export const LIVE_STATS_WINDOW_MS = 10_000;
/** No batch for this long while live: the stream or the link, not the viewer's machine. */
export const LIVE_BATCH_LATE_MS = 3_000;

export interface LiveStatsWindow {
  frames: { at: number; dt: number; m: FrameMotion | null }[];
  /** When batches came (epoch ms). */
  batches: number[];
}
export const statsWindow = (): LiveStatsWindow => ({ frames: [], batches: [] });

const trim = <T>(xs: T[], keep: (x: T) => boolean) => {
  let i = 0;
  while (i < xs.length && !keep(xs[i])) i++;
  if (i) xs.splice(0, i);
};

export function noteFrame(w: LiveStatsWindow, at: number, dt: number, m: FrameMotion | null): void {
  w.frames.push({ at, dt, m });
  trim(w.frames, (f) => f.at > at - LIVE_STATS_WINDOW_MS);
}

export function noteBatch(w: LiveStatsWindow, at: number): void {
  w.batches.push(at);
  trim(w.batches, (b) => b > at - LIVE_STATS_WINDOW_MS * 3);
}

export interface LiveStatsSummary {
  fps: number;
  /** Of the window's frames: slow ones, and ones that held or jumped. */
  slow: number;
  uneven: number;
  frames: number;
  /** The longest wait between batches in the last 30 s, and since the last one (ms). */
  batchGapMs: number;
  batchAgeMs: number;
}

export function statsSummary(w: LiveStatsWindow, now: number): LiveStatsSummary {
  const fr = w.frames.filter((f) => f.at > now - LIVE_STATS_WINDOW_MS);
  const span = fr.reduce((a, f) => a + f.dt, 0);
  let gap = 0;
  for (let i = 1; i < w.batches.length; i++) gap = Math.max(gap, w.batches[i] - w.batches[i - 1]);
  const last = w.batches[w.batches.length - 1];
  return {
    fps: span > 0 ? Math.round((fr.length / span) * 1000) : 0,
    slow: fr.filter((f) => f.dt > LIVE_SLOW_FRAME_MS).length,
    uneven: fr.filter((f) => f.m === 'held' || f.m === 'jump').length,
    frames: fr.length,
    batchGapMs: gap,
    batchAgeMs: last != null ? Math.max(0, now - last) : -1,
  };
}

/**
 * One line saying where a stutter comes from, for the viewer: batches late (the stream or the link: the
 * streamer's upload, the site, the viewer's connection) or frames slow (this machine, too busy to draw).
 * `live`: the stream still runs (an ended one sends nothing, rightly).
 */
export function liveStatsNote(x: LiveStatsSummary, live: boolean, bufferMs: number): string {
  const late = live && (x.batchAgeMs > LIVE_BATCH_LATE_MS || x.batchGapMs > Math.max(LIVE_BATCH_LATE_MS, bufferMs));
  const slow = x.frames >= 10 && (x.fps < 24 || x.slow > x.frames * 0.15);
  if (late && slow) return 'Batches came late and frames are slow: both the link and this machine.';
  if (late) return 'Batches came late: the stream or the link, not this machine.';
  if (slow) return 'Batches on time, frames slow: this machine is too busy to draw smoothly.';
  if (x.frames >= 10 && x.uneven > x.frames * 0.05) return 'Batches on time, frames uneven.';
  return 'Batches on time, frames smooth.';
}
