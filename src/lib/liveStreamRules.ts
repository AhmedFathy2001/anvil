/**
 * Live streams of scene replays, the rules (lib/liveStream has the database half). The plugin's
 * "Go live" sends the tape's newest ticks every 2 ticks as a small batch (POST /api/plugin/replay
 * with an "l" token), and the whole interface as it stands every 30 s (a key batch) so a viewer can
 * join mid-stream. The site keeps a short ring of batches: the streamer's delay plus a join window.
 * Viewers are only ever handed ticks older than the delay. Pure: no database, no clock of its own.
 */

/** One batch: the same caps as a session chunk (512 KB gzipped, lib/replaySessionRules; lib/clipReplay caps the unpacked size). */
export const LIVE_BATCH_MAX_BYTES = 512 * 1024;
/** A batch is 2 ticks; a hitch (a slow frame, a hop) may bunch more, never past this many. */
export const LIVE_BATCH_MAX_TICKS = 100;
/** Nor span more than this (the plugin's tape keeps 60 s). */
export const LIVE_BATCH_MAX_SPAN_MS = 65_000;
/** Batches per minute per person (one client sends about 50). */
export const LIVE_BATCHES_PER_MIN = 120;
/** Low latency sends every tick (100 a minute) and tries a lost one again: more room. */
export const LIVE_BATCHES_PER_MIN_LOW = 240;
/** Streams a person may start in a day. */
export const LIVE_STREAMS_PER_DAY = 40;
/** The longest stream (a new one starts after it). */
export const LIVE_MAX_MS = 12 * 3_600_000;
/** Highest batch number: a stream that long at one batch a tick. */
export const LIVE_MAX_SEQ = LIVE_MAX_MS / 600;
/**
 * Logged out or hopping worlds while live: a pause, not the end (Anvil Reel's pause ticks, `pz`). Reel ends the
 * stream itself past this; the site ends one still paused a minute after it (a Reel that never did).
 */
export const LIVE_PAUSE_MAX_MS = 10 * 60_000;
export const LIVE_PAUSE_SLACK_MS = 60_000;
/** No batch for this long and the stream counts as over (a crash, a closed client); a paused stream still sends one every few seconds. */
export const LIVE_IDLE_MS = 3 * 60_000;
/** How far back from the delayed edge a viewer may join, kept beyond the delay. */
export const LIVE_JOIN_WINDOW_MS = 2 * 60_000;
/** Stored batches of one stream, at most (a busy scene at 5 min delay is far under). */
export const LIVE_RING_MAX_BYTES = 48 << 20;
/** The longest stretch one viewer request is handed. */
export const LIVE_WINDOW_MAX_MS = 90_000;
/** And the most batches read for it. */
export const LIVE_WINDOW_MAX_BATCHES = 400;
/** A viewer counts while it asked within this long. */
export const LIVE_VIEWER_TTL_MS = 30_000;

export type LiveVisibility = 'public' | 'clan' | 'link';
export const LIVE_VISIBILITIES: readonly LiveVisibility[] = ['public', 'clan', 'link'];
export const LIVE_VISIBILITY_LABELS: Record<LiveVisibility, string> = {
  public: 'Public, listed on Anvil',
  clan: 'My clan only',
  link: 'Anyone with the link',
};
export const readLiveVisibility = (v: unknown): LiveVisibility => (v === 'clan' || v === 'link' ? v : 'public');

/** The delays a streamer picks from, in seconds. */
export const LIVE_DELAYS = [0, 30, 60, 120, 300] as const;
export const LIVE_DELAY_DEFAULT = 60;
export const readLiveDelay = (v: unknown): number => (typeof v === 'number' && (LIVE_DELAYS as readonly number[]).includes(v) ? v : LIVE_DELAY_DEFAULT);

/** "No delay", "30 s delay", "1 min delay". */
export function delayLabel(seconds: number): string {
  if (seconds <= 0) return 'No delay';
  return seconds < 60 ? `${seconds} s delay` : `${seconds / 60} min delay`;
}

export interface LiveToken {
  /** When the plugin went live (epoch ms): the stream's key for this person. */
  startMs: number;
  seq: number;
  /** The plugin's last batch. */
  end: boolean;
  /** Carries the whole interface on its first tick: a viewer may start here. */
  key: boolean;
}

/**
 * A live batch's X-Replay-Token, "l<start ms>.<seq>.<end 0|1>.<key 0|1>". A clip's token is
 * base64url (never a dot) and a session's starts with "s", so none of them mix. Null when it isn't
 * one, or names a start that can't be (ahead of now, or older than the longest stream).
 */
export function parseLiveToken(token: string, now: number): LiveToken | null {
  const m = /^l(\d{12,14})\.(\d{1,6})\.([01])\.([01])$/.exec(token);
  if (!m) return null;
  const startMs = Number(m[1]);
  const seq = Number(m[2]);
  if (startMs > now + 5 * 60_000 || startMs < now - LIVE_MAX_MS) return null;
  if (seq > LIVE_MAX_SEQ) return null;
  return { startMs, seq, end: m[3] === '1', key: m[4] === '1' };
}

export const isLiveToken = (token: string): boolean => token.startsWith('l') && token.includes('.');

export interface BatchSummary {
  fromMs: number;
  toMs: number;
  ticks: number;
}

const plainObj = (v: unknown) => !!v && typeof v === 'object' && !Array.isArray(v);

/**
 * A batch checked: ticks in order, inside the stream (a little slack before its start for the tick
 * the tape held), not from the future, short. A key batch's first tick must carry the interface.
 * A string says why it is refused.
 */
export function batchSummary(frames: unknown, t: LiveToken, now: number): BatchSummary | string {
  if (!Array.isArray(frames) || !frames.length) return 'No ticks';
  if (frames.length > LIVE_BATCH_MAX_TICKS) return 'Too many ticks';
  let prev = -Infinity;
  for (const f of frames) {
    const ms = Array.isArray(f) ? f[0] : null;
    if (typeof ms !== 'number' || !Number.isFinite(ms) || ms < prev) return 'Ticks out of order';
    if (!Array.isArray((f as unknown[])[2])) return 'Not a tick';
    prev = ms;
  }
  const fromMs = (frames[0] as unknown[])[0] as number;
  const toMs = prev;
  if (fromMs < t.startMs - 70_000 || toMs > t.startMs + LIVE_MAX_MS) return 'Outside the stream';
  if (toMs > now + 60_000) return 'From the future';
  if (toMs - fromMs > LIVE_BATCH_MAX_SPAN_MS) return 'Batch too long';
  if (t.key && !plainObj((frames[0] as unknown[])[5])) return 'Key batch without the interface';
  return { fromMs, toMs, ticks: frames.length };
}

/** The newest tick a viewer may be handed now: the delay is the server's, never the viewer's. */
export const liveGate = (now: number, delayMs: number): number => now - Math.max(0, delayMs);

/** Whether a stream still runs: not ended by the plugin, and heard from lately. */
export const streamLive = (endedAt: number | null, lastSeenAt: number, now: number): boolean => endedAt == null && now - lastSeenAt < LIVE_IDLE_MS;

/**
 * When a stream stopped, as viewers see it: its end (or, gone quiet, its last batch). Viewers keep
 * watching until the delay has played it out.
 */
export function streamOver(s: { endedAt: number | null; lastSeenAt: number; lastMs: number; delayMs: number }, now: number): boolean {
  const stopped = s.endedAt != null || now - s.lastSeenAt >= LIVE_IDLE_MS;
  return stopped && liveGate(now, s.delayMs) >= s.lastMs;
}

export interface RingBatch {
  seq: number;
  fromMs: number;
  toMs: number;
  key: boolean;
  bytes: number;
}

/**
 * The ring after a new batch: batches below the returned seq go. Kept: everything a viewer joining
 * anywhere in the join window needs, from the newest key batch at or before the window's start; and
 * at most LIVE_RING_MAX_BYTES (the oldest go first, the newest key batch always stays). 0 drops none.
 */
export function ringPruneBelow(batches: readonly RingBatch[], now: number, delayMs: number, maxBytes = LIVE_RING_MAX_BYTES): number {
  if (!batches.length) return 0;
  const sorted = [...batches].sort((a, b) => a.seq - b.seq);
  const windowStart = liveGate(now, delayMs) - LIVE_JOIN_WINDOW_MS;
  let below = 0;
  for (const b of sorted) if (b.key && b.fromMs <= windowStart) below = b.seq;
  // Over the byte cap: move up to the next key batch until it fits (never past the newest key).
  let total = sorted.reduce((n, b) => n + (b.seq >= below ? b.bytes : 0), 0);
  if (total > maxBytes) {
    const keys = sorted.filter((b) => b.key && b.seq > below).map((b) => b.seq);
    for (const k of keys.slice(0, -1)) {
      if (total <= maxBytes) break;
      for (const b of sorted) if (b.seq >= below && b.seq < k) total -= b.bytes;
      below = k;
    }
  }
  return below;
}

/**
 * What goes from the ring after any new batch, key or not (seqs to delete): what ringPruneBelow
 * drops; when no key batch is held at or before the join window's start, every batch wholly before
 * it (no viewer can start there); and past `maxBytes`, the oldest batches one by one, never the
 * newest key batch, so a streamer that never sends a key batch still can't grow the ring.
 * `keepAfter`: the stream is being kept (lib/liveKeep) and batches after this seq aren't saved yet: they stay
 * until they are, held only by the byte cap.
 */
export function ringDrop(batches: readonly RingBatch[], now: number, delayMs: number, maxBytes = LIVE_RING_MAX_BYTES, keepAfter: number | null = null): number[] {
  if (!batches.length) return [];
  const sorted = [...batches].sort((a, b) => a.seq - b.seq);
  const windowStart = liveGate(now, delayMs) - LIVE_JOIN_WINDOW_MS;
  const below = ringPruneBelow(sorted, now, delayMs, maxBytes);
  const keyBefore = sorted.some((b) => b.key && b.fromMs <= windowStart);
  const drop = new Set<number>();
  for (const b of sorted) if ((keepAfter == null || b.seq <= keepAfter) && (b.seq < below || (!keyBefore && b.toMs < windowStart))) drop.add(b.seq);
  let total = sorted.reduce((n, b) => n + (drop.has(b.seq) ? 0 : b.bytes), 0);
  const newestKey = [...sorted].reverse().find((b) => b.key)?.seq;
  const newest = sorted[sorted.length - 1].seq;
  for (const b of sorted) {
    if (total <= maxBytes) break;
    if (drop.has(b.seq) || b.seq === newestKey || b.seq === newest) continue;
    drop.add(b.seq);
    total -= b.bytes;
  }
  return [...drop];
}

/** The plugin sends a key batch every 30 s; a stream with none for this long is refused and ended. */
export const LIVE_KEY_EVERY_MS = 30_000;
export const LIVE_KEY_MISSING_MS = 2 * LIVE_KEY_EVERY_MS + 15_000;

/**
 * Whether a stream has gone too long without a key batch: from its newest key batch held (or, with
 * none, from its first tick) to its newest tick. Without key batches no viewer can join, and the
 * ring would only be held by its byte cap.
 */
export function keyMissing(batches: readonly Pick<RingBatch, 'fromMs' | 'toMs' | 'key'>[], firstMs: number): boolean {
  if (!batches.length) return false;
  let lastKey = -Infinity;
  let newest = -Infinity;
  for (const b of batches) {
    if (b.key) lastKey = Math.max(lastKey, b.fromMs);
    newest = Math.max(newest, b.toMs);
  }
  return newest - (Number.isFinite(lastKey) ? lastKey : firstMs) > LIVE_KEY_MISSING_MS;
}

/**
 * The batches to read for a viewer's stretch [from, to] (epoch ms): from the newest key batch at or
 * before `from` (or the first key batch held, when `from` is older than the ring), through the last
 * one that starts by `to`. Null when no key batch is held yet. The stretch is clamped to the gate.
 */
export function windowPlan(
  batches: readonly RingBatch[],
  from: number,
  to: number,
  gate: number,
): { fromSeq: number; from: number; to: number } | null {
  if (!Number.isFinite(from) || !Number.isFinite(to)) return null;
  const sorted = [...batches].sort((a, b) => a.seq - b.seq);
  const keys = sorted.filter((b) => b.key && b.fromMs <= gate);
  if (!keys.length) return null;
  let start = keys[0];
  for (const k of keys) if (k.fromMs <= from) start = k;
  const f = Math.max(Math.floor(from), start.fromMs);
  let t = Math.min(Math.floor(to), gate);
  if (t - f > LIVE_WINDOW_MAX_MS) t = f + LIVE_WINDOW_MAX_MS;
  if (t <= f) return null;
  return { fromSeq: start.seq, from: f, to: t };
}

/**
 * Where a join's read starts: the batches of the ring back to LIVE_JOIN_WINDOW_MS before the gate, not only from the key
 * batch before the join, so its chatbox holds what was said in them (each tick carries only its new lines, and a key
 * batch none of the old ones: from the key batch alone the chatbox started empty). The ticks before the join only build
 * its first tick's interface and chat (assembleWindow). Never more than LIVE_WINDOW_MAX_BATCHES in all.
 */
export function joinChatFrom(ring: readonly RingBatch[], plan: { fromSeq: number; to: number }, gate: number): number {
  const back = windowPlan(ring, gate - LIVE_JOIN_WINDOW_MS, gate, gate);
  let from = Math.min(plan.fromSeq, back?.fromSeq ?? plan.fromSeq);
  const seqs = ring.filter((r) => r.seq >= from && r.fromMs <= plan.to).map((r) => r.seq).sort((a, b) => a - b);
  if (seqs.length > LIVE_WINDOW_MAX_BATCHES) from = Math.min(plan.fromSeq, seqs[seqs.length - LIVE_WINDOW_MAX_BATCHES]);
  return from;
}

/**
 * Where a viewer's stretch's read starts for its lead (lib/replaySessionRules assembleWindow `leadMs`): the key batch at or
 * before the tick `leadMs` before it (a lead's first tick carries the whole interface, its plugin settings too, only when
 * read from a key batch), never later than the stretch's own start, and never more than LIVE_WINDOW_MAX_BATCHES in all.
 */
export function leadFromSeq(ring: readonly RingBatch[], plan: { fromSeq: number; from: number; to: number }, leadMs: number, gate: number): number {
  const back = windowPlan(ring, plan.from - leadMs, plan.to, gate);
  let from = Math.min(plan.fromSeq, back?.fromSeq ?? plan.fromSeq);
  const seqs = ring.filter((r) => r.seq >= from && r.fromMs <= plan.to).map((r) => r.seq).sort((a, b) => a - b);
  if (seqs.length > LIVE_WINDOW_MAX_BATCHES) from = Math.min(plan.fromSeq, seqs[seqs.length - LIVE_WINDOW_MAX_BATCHES]);
  return from;
}

/** How far before a live viewer's join or stretch its lead reaches (the plugin redraws' memory, lib/liveStream). */
export const LIVE_LEAD_MS = 60_000;

export interface StreamAccess {
  visibility: LiveVisibility;
  /** The clan the stream was started in (the plugin's clan then), if any. */
  clanId: number | null;
  ownerUserId: number;
  /** The streamer is banned from the platform, or staff hid them. */
  ownerHidden: boolean;
}

/**
 * Whether this viewer may watch. The owner always; nobody else when the owner is hidden; a clan
 * stream only by someone inside that clan; public and link streams by anyone holding the address
 * (the address of every stream is unguessable, so a link stream is never found any other way).
 */
export function canWatch(s: StreamAccess, viewer: { userId: number | null; insider: boolean }): boolean {
  if (viewer.userId != null && viewer.userId === s.ownerUserId) return true;
  if (s.ownerHidden) return false;
  if (s.visibility === 'clan') return s.clanId != null && viewer.insider;
  return true;
}

/** Whether a stream goes on a "Live now" list: public ones everywhere, clan ones only to people inside that clan. */
export function listable(s: Pick<StreamAccess, 'visibility' | 'clanId' | 'ownerHidden'>, place: { clanId: number | null; insider: boolean }): boolean {
  if (s.ownerHidden || s.visibility === 'link') return false;
  if (s.visibility === 'public') return true;
  return s.clanId != null && s.clanId === place.clanId && place.insider;
}

/** An unguessable stream address: 16 random bytes, base64url. */
export const isStreamKey = (v: string): boolean => /^[A-Za-z0-9_-]{22}$/.test(v);

/**
 * The live feed (GET /api/live/<key>/feed): a viewer polls about every 1.2 s, the plugin's own
 * pace, and is handed only the ticks it hasn't had (from its cursor, the batch and tick it reached),
 * never past the delay. Batches travel on several threads, so one may land after the next: the feed
 * stops at a missing batch for a moment, then counts it as dropped (the viewer then waits for the next
 * key batch, which carries the whole interface again).
 */
/** A missing batch is waited for this long (from when the batch after it landed) before it counts as dropped. */
export const LIVE_HOLE_WAIT_MS = 2_500;
/** Batches handed in one answer, at most (a viewer that fell behind catches up over a few). */
export const LIVE_FEED_MAX_BATCHES = 40;
/** How far behind the delayed edge a viewer joins: a little more than its buffer, from the key batch before. */
export const LIVE_JOIN_BACK_MS = 8_000;

export interface FeedRow {
  seq: number;
  fromMs: number;
  toMs: number;
  key: boolean;
  /** When the batch landed (epoch ms). */
  landedMs: number;
}

export interface FeedCursor {
  /** The batch the viewer's newest tick came from. */
  seq: number;
  /** That tick (epoch ms): only newer ones are handed. */
  after: number;
}

export interface FeedPick {
  seq: number;
  key: boolean;
  /** A batch (or more) before this one never came: the ticks don't follow on. */
  gap: boolean;
}

/**
 * Which batches to hand a viewer at `cursor`: in order from its batch on, each holding a tick newer
 * than `after` and none starting past the gate; stopping at a missing batch until the one after it
 * has waited LIVE_HOLE_WAIT_MS (then it counts as dropped and the next is marked `gap`). Rows are the
 * ring's (any order).
 */
export function feedPicks(rows: readonly FeedRow[], cursor: FeedCursor, gate: number, now: number, max = LIVE_FEED_MAX_BATCHES): FeedPick[] {
  const sorted = rows.filter((r) => r.seq >= cursor.seq && r.toMs > cursor.after && r.fromMs <= gate).sort((a, b) => a.seq - b.seq);
  const out: FeedPick[] = [];
  for (const r of sorted) {
    if (out.length >= max) break;
    // The batch that should come next: the cursor's own (when it has more), else the one after.
    const want = out.length ? out[out.length - 1].seq + 1 : r.seq === cursor.seq ? cursor.seq : cursor.seq + 1;
    let gap = false;
    if (r.seq > want) {
      if (now - r.landedMs < LIVE_HOLE_WAIT_MS) break;
      gap = true;
    }
    out.push({ seq: r.seq, key: r.key, gap });
    // Cut by the gate: the rest of it, and what follows, comes next time.
    if (r.toMs > gate) break;
  }
  return out;
}

/** A feed cursor read from a query (null when it isn't one). */
export function readCursor(seq: string | null, after: string | null): FeedCursor | null {
  const s = Number(seq);
  const a = Number(after);
  if (!Number.isInteger(s) || s < 0 || s > LIVE_MAX_SEQ || !Number.isFinite(a) || a <= 0) return null;
  return { seq: s, after: a };
}
