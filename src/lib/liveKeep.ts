import { and, asc, desc, eq, gt, gte, isNotNull, isNull, lt, lte, or, sql } from 'drizzle-orm';

import { db } from '@/db';
import { replaySessionChunks, replaySessions, replayStreamBatches, replayStreams } from '@/db/schema';
import { parseReplay } from '@/lib/clipReplay';
import { log } from '@/lib/logger';
import { setRecordingVisibility } from '@/lib/recordingAccess';
import { storeSessionChunk } from '@/lib/replaySession';
import { carryStreamTitle } from '@/lib/replayTitle';
import { assembleWindow, type LooseReplay } from '@/lib/replaySessionRules';
import { writeTape } from '@/lib/tapeCodec';
import { KEEP_END_GRACE_MS, KEEP_SEQ_BASE, keepPlan, keepStopFor } from '@/lib/liveKeepRules';
import { replayShareFor } from '@/lib/liveReplayRules';
import { LIVE_IDLE_MS, liveGate, readLiveVisibility } from '@/lib/liveStreamRules';

/**
 * "Keep a replay" saves the live stream itself, the database half (lib/liveKeepRules has the rules).
 *
 * While the switch is on, each batch Reel sends is kept twice in the ring (lib/liveStream): the viewers' copy
 * (sanitizeLive, the stream's chat rules) and the recording's copy (`rec`: what Reel sent, by the recording rules,
 * scrubPrivate and the person's chat rules for recordings, as a Reel recording keeps it). The recording's copies
 * are joined into chunks of whole key spans and stored through the recording path (lib/replaySession
 * storeSessionChunk), into the private bucket, counted against their storage.
 *
 * One recording, never two: when Anvil Reel's Record session runs on the same character, the stream writes into
 * that recording (reelRecordingAt); a Reel recording begun while the stream is kept joins the stream's
 * (replaySession joinableStreamRecording). Reel skips its uploads while the live reply says `keep`; any stretch
 * both send anyway (an older Reel) is stored once (replaySession longestUncovered). The kept chunks are numbered
 * from KEEP_SEQ_BASE, past Reel's. Who watches it is the recording's (lib/recordingAccess): the owner's own until
 * the stream ends, then shared with exactly the stream's audience (lib/liveReplayRules replayShareFor).
 *
 * Nothing here runs on the push path: liveStream calls it after the batch's reply, once per key batch.
 */

/** A stream's columns this reads. */
const COLS = {
  id: replayStreams.id,
  userId: replayStreams.userId,
  accountId: replayStreams.accountId,
  clanId: replayStreams.clanId,
  visibility: replayStreams.visibility,
  startedAt: replayStreams.startedAt,
  firstMs: replayStreams.firstMs,
  worldHider: replayStreams.worldHider,
  endedAt: replayStreams.endedAt,
  endedBy: replayStreams.endedBy,
  lastSeenAt: replayStreams.lastSeenAt,
  lastMs: replayStreams.lastMs,
  delayMs: replayStreams.delayMs,
  publicReplay: replayStreams.publicReplay,
  replaySessionId: replayStreams.replaySessionId,
  keepSessionId: replayStreams.keepSessionId,
  keepSeq: replayStreams.keepSeq,
  keepChunks: replayStreams.keepChunks,
  keepStop: replayStreams.keepStop,
  keepEndedAt: replayStreams.keepEndedAt,
  keepFromMs: replayStreams.keepFromMs,
  keepToMs: replayStreams.keepToMs,
};
type KeepRow = { [K in keyof typeof COLS]: (typeof replayStreams.$inferSelect)[K] };

async function keepRow(streamId: number): Promise<KeepRow | null> {
  const [r] = await db.select(COLS).from(replayStreams).where(eq(replayStreams.id, streamId)).limit(1);
  return (r as KeepRow | undefined) ?? null;
}

/** Only one flush of a stream at a time in this process (another process is kept off by the claim below). */
const flushing = new Map<number, Promise<void>>();

/**
 * Saves the stream's whole chunks not saved yet (`final`: everything held, the open span too; `switchedOff`: the
 * streamer just turned the switch off, everything held up to that batch). Each chunk is
 * claimed first (the stream's `keepSeq` moved past it, only from where this read it), so two processes never
 * write the same one; a chunk that fails to store for a passing reason gives its claim back and is tried again
 * on the next key batch (the ring holds unsaved batches: lib/liveStreamRules ringDrop). A chunk refused for the
 * length cap, the day's recordings or storage stops saving (`keepStop`, said in the host bar).
 */
export function flushKeep(streamId: number, opts: { final?: boolean; switchedOff?: number | null } = {}, now = Date.now()): Promise<void> {
  const prev = flushing.get(streamId) ?? Promise.resolve();
  const off = opts.switchedOff === undefined ? undefined : (opts.switchedOff ?? -1);
  const run = prev.then(() => flushOnce(streamId, !!opts.final || off !== undefined, off, now)).catch((err: unknown) => log.warn('live-keep.flush-failed', { streamId }, err));
  flushing.set(streamId, run);
  void run.finally(() => {
    if (flushing.get(streamId) === run) flushing.delete(streamId);
  });
  return run;
}

async function flushOnce(streamId: number, final: boolean, offAt: number | undefined, now: number): Promise<void> {
  const switchedOff = offAt !== undefined;
  const s = await keepRow(streamId);
  // Saving: the switch on (or just turned off: what came before it), not stopped, and (except for the end's own
  // last flush) not closed yet.
  if (!s || (!s.publicReplay && !switchedOff) || s.keepStop || (!final && s.keepEndedAt)) return;
  const ring = await db
    .select({ seq: replayStreamBatches.seq, fromMs: replayStreamBatches.fromMs, toMs: replayStreamBatches.toMs, key: replayStreamBatches.key, bytes: replayStreamBatches.bytes })
    .from(replayStreamBatches)
    .where(and(eq(replayStreamBatches.streamId, streamId), gt(replayStreamBatches.seq, s.keepSeq), offAt !== undefined ? lte(replayStreamBatches.seq, offAt) : undefined));
  let at = s.keepSeq;
  for (const c of keepPlan(ring, at, final)) {
    const [claim] = await db
      .update(replayStreams)
      .set({ keepSeq: c.toSeq, keepChunks: sql`${replayStreams.keepChunks} + 1` })
      .where(
        and(
          eq(replayStreams.id, streamId),
          eq(replayStreams.keepSeq, at),
          switchedOff ? undefined : eq(replayStreams.publicReplay, true),
          isNull(replayStreams.keepStop),
          final ? undefined : isNull(replayStreams.keepEndedAt),
        ),
      )
      .returning({ n: replayStreams.keepChunks });
    // Another process got there first, or the switch went off: it carries on from there.
    if (!claim) return;
    const chunkSeq = KEEP_SEQ_BASE + claim.n - 1;
    const giveBack = () =>
      db
        .update(replayStreams)
        .set({ keepSeq: at, keepChunks: sql`${replayStreams.keepChunks} - 1` })
        .where(and(eq(replayStreams.id, streamId), eq(replayStreams.keepSeq, c.toSeq), eq(replayStreams.keepChunks, claim.n)));
    try {
      // The recording's own copy of each batch (made by the recording rules as it came), else, for one from
      // before the switch went on, the viewers' copy (stricter: it only keeps less).
      const rows = await db
        .select({ data: sql<Buffer>`coalesce(${replayStreamBatches.rec}, ${replayStreamBatches.data})` })
        .from(replayStreamBatches)
        .where(and(eq(replayStreamBatches.streamId, streamId), gte(replayStreamBatches.seq, c.keySeq), lte(replayStreamBatches.seq, c.toSeq)))
        .orderBy(asc(replayStreamBatches.seq));
      const batches = rows.map((r) => parseReplay(r.data) as LooseReplay | null).filter((r): r is LooseReplay => r !== null);
      const tape = assembleWindow(batches, c.fromMs, c.toMs);
      if (tape) {
        // One recording: Anvil Reel's recording running on this character, when there is one, else the stream's own.
        const into = s.keepSessionId ?? (await reelRecordingAt(s.userId, s.accountId, c.fromMs));
        const r = await storeSessionChunk({ startMs: s.startedAt.getTime(), seq: chunkSeq, end: false, raid: null }, s.userId, s.accountId, writeTape(tape), now, {
          live: { clientKey: s.id, startMs: Math.min(s.startedAt.getTime(), s.firstMs), hider: s.worldHider, sessionId: into },
        });
        // Saved: the recording's copies before this chunk's key batch are needed no more.
        // What the recording is shared for at the end: from the first tick saved to the last (lib/recordingAccess).
        if (r.ok)
          await db
            .update(replayStreams)
            .set({ keepFromMs: sql`least(coalesce(${replayStreams.keepFromMs}, ${c.fromMs}), ${c.fromMs})`, keepToMs: sql`greatest(coalesce(${replayStreams.keepToMs}, ${c.toMs}), ${c.toMs})` })
            .where(eq(replayStreams.id, streamId));
        if (r.ok) await db.update(replayStreamBatches).set({ rec: null }).where(and(eq(replayStreamBatches.streamId, streamId), lt(replayStreamBatches.seq, c.keySeq), isNotNull(replayStreamBatches.rec)));
        if (r.ok) {
          if (r.sessionId !== s.keepSessionId) {
            await db.update(replayStreams).set({ keepSessionId: r.sessionId }).where(eq(replayStreams.id, streamId));
            s.keepSessionId = r.sessionId;
            // The stream's title names its recording (one of Reel's it wrote into too, when that has none).
            await carryStreamTitle(streamId);
          }
        } else {
          const stop = keepStopFor(r.status);
          if (stop) {
            await db.update(replayStreams).set({ keepStop: stop }).where(eq(replayStreams.id, streamId));
            log.info('live-keep.stopped', { streamId, stop });
            return;
          }
          // A chunk that can't be one (too big, out of order): passed over, saving goes on.
          log.warn('live-keep.chunk-refused', { streamId, seq: chunkSeq, status: r.status, error: r.error });
        }
      }
    } catch (err) {
      await giveBack().catch(() => undefined);
      throw err;
    }
    at = c.toSeq;
  }
}

/**
 * Anvil Reel's recording of this character running at `ms` (its newest chunk under two minutes before), which a
 * kept stream writes into rather than starting a second recording. Null when there is none.
 */
async function reelRecordingAt(userId: number, accountId: number, ms: number): Promise<number | null> {
  const [r] = await db
    .select({ id: replaySessions.id })
    .from(replaySessions)
    .where(
      and(
        eq(replaySessions.userId, userId),
        eq(replaySessions.accountId, accountId),
        isNull(replaySessions.endSeq),
        // A plugin's start time, not a stream's id (a stream's own recording is found by its id).
        gt(replaySessions.clientKey, 1_000_000_000_000),
        gte(replaySessions.lastMs, ms - 120_000),
        lte(replaySessions.startedAt, new Date(ms + 60_000)),
      ),
    )
    .orderBy(desc(replaySessions.lastMs))
    .limit(1);
  return r?.id ?? null;
}

/** The streamer's own recording that covers the stream (the newest that overlaps it), or null. */
export async function recordingOfStream(s: { userId: number; accountId: number; firstMs: number; lastMs: number }): Promise<number | null> {
  const [rec] = await db
    .select({ id: replaySessions.id })
    .from(replaySessions)
    .where(and(eq(replaySessions.userId, s.userId), eq(replaySessions.accountId, s.accountId), lte(replaySessions.startedAt, new Date(s.lastMs)), gte(replaySessions.lastMs, s.firstMs)))
    .orderBy(desc(replaySessions.startedAt))
    .limit(1);
  return rec?.id ?? null;
}

/**
 * Whether a stream has stopped for good: ended, or gone quiet (as lib/liveStream purgeStreams ends it), and its
 * delay has played it out (a replay shared sooner would show its delayed viewers what they haven't seen yet).
 */
const streamStopped = (s: Pick<KeepRow, 'endedAt' | 'lastSeenAt' | 'lastMs' | 'delayMs'>, now: number): boolean =>
  (s.endedAt != null || now - s.lastSeenAt.getTime() >= LIVE_IDLE_MS) && liveGate(now, s.delayMs) >= s.lastMs;

/**
 * The stream ended: its last chunks are saved, its recording closed, and (the switch on) shared with exactly the
 * stream's audience. Once a stream (claimed by `keepEndedAt`); nothing when it still runs, or ended less than
 * KEEP_END_GRACE_MS ago. A stream gone quiet
 * is ended here as the cleanup would end it. A stream staff ended keeps its replay private (the streamer can
 * still share it by hand). Returns the recording it shared, or null.
 */
export async function finishKeep(streamId: number, now = Date.now()): Promise<number | null> {
  const s = await keepRow(streamId);
  if (!s || s.keepEndedAt || !streamStopped(s, now)) return null;
  // Just ended: Reel's last batches may still be on their way (the end's own timer comes back for it).
  if (s.endedAt && now - s.endedAt.getTime() < KEEP_END_GRACE_MS) return null;
  if (!s.publicReplay && s.keepSessionId == null) return null;
  const [claim] = await db
    .update(replayStreams)
    .set({ keepEndedAt: new Date(now), ...(s.endedAt ? {} : { endedAt: s.lastSeenAt }) })
    .where(and(eq(replayStreams.id, streamId), isNull(replayStreams.keepEndedAt)))
    .returning({ id: replayStreams.id });
  if (!claim) return null;
  await flushKeep(streamId, { final: true }, now);
  const after = await keepRow(streamId);
  if (!after) return null;
  if (!after.keepSessionId) {
    // Nothing saved (the ring had no whole span yet): the streamer's own recording of it, when there is one, as before.
    if (!after.publicReplay || after.endedBy === 'staff') return null;
    // Shared that way already (a stream from before streams saved themselves): left as it is.
    if (after.replaySessionId != null) return after.replaySessionId;
    const own = await recordingOfStream({ userId: after.userId, accountId: after.accountId, firstMs: after.firstMs, lastMs: after.lastMs });
    return own != null ? shareKept(after, own) : null;
  }
  // Closed: its last chunk is the plugin's last word, as a recorder's own end says. Not a recording Anvil Reel
  // records too (its own, or one it joined): Reel's end closes that one, and its chunks after the stream go on in it.
  await db
    .update(replaySessions)
    .set({ endSeq: sql`coalesce(${replaySessions.endSeq}, (select max(${replaySessionChunks.seq}) from ${replaySessionChunks} where ${replaySessionChunks.sessionId} = ${after.keepSessionId}))`, updatedAt: new Date(now) })
    .where(and(eq(replaySessions.id, after.keepSessionId), eq(replaySessions.userId, after.userId), eq(replaySessions.clientKey, after.id), isNull(replaySessions.reelKey)));
  if (!after.publicReplay || after.endedBy === 'staff') return null;
  return shareKept(after, after.keepSessionId);
}

/**
 * The stretch of a recording a stream shares (lib/recordingAccess ShareRange): what it saved, first tick to last
 * (the switch turned off and on: from the first stretch kept to the last), else the stream's whole time. Anyone
 * but the owner reads only that: a Reel recording the stream wrote into keeps the rest private.
 */
export async function streamShareRange(streamId: number): Promise<{ fromMs: number; toMs: number }> {
  const [r] = await db
    .select({ kf: replayStreams.keepFromMs, kt: replayStreams.keepToMs, f: replayStreams.firstMs, t: replayStreams.lastMs })
    .from(replayStreams)
    .where(eq(replayStreams.id, streamId))
    .limit(1);
  if (!r) return { fromMs: 0, toMs: -1 };
  return r.kf != null && r.kt != null ? { fromMs: r.kf, toMs: r.kt } : { fromMs: r.f, toMs: r.t };
}

/** Shares a recording with exactly the stream's audience and notes it on the stream. Null when it can't be. */
export async function shareKept(s: Pick<KeepRow, 'id' | 'userId' | 'visibility' | 'clanId'>, sessionId: number): Promise<number | null> {
  const share = replayShareFor({ visibility: readLiveVisibility(s.visibility), clanId: s.clanId });
  if (!share) return null;
  const w = await setRecordingVisibility(s.userId, sessionId, share.visibility, share.clanId, await streamShareRange(s.id));
  if (!w.ok) return null;
  await db.update(replayStreams).set({ replaySessionId: sessionId, replayShare: share.visibility }).where(eq(replayStreams.id, s.id));
  return sessionId;
}

/**
 * Streams the cleanup is about to take the batches of (lib/liveStream purgeStreams) whose kept replay isn't
 * closed yet: closed now, from the ring, before it goes. At most `limit` a run (the daily cron gets the rest).
 */
export async function finishStoppedKeeps(now: Date, limit = 50): Promise<number> {
  const quiet = new Date(now.getTime() - LIVE_IDLE_MS);
  const rows = await db
    .select({ id: replayStreams.id })
    .from(replayStreams)
    .where(
      and(
        isNull(replayStreams.keepEndedAt),
        or(eq(replayStreams.publicReplay, true), sql`${replayStreams.keepSessionId} is not null`),
        or(sql`${replayStreams.endedAt} is not null`, lt(replayStreams.lastSeenAt, quiet)),
      ),
    )
    .limit(limit);
  let n = 0;
  for (const r of rows) {
    try {
      await finishKeep(r.id, now.getTime());
      n += 1;
    } catch (err) {
      log.warn('live-keep.finish-failed', { streamId: r.id }, err);
    }
  }
  return n;
}
