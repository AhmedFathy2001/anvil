import { randomBytes } from 'node:crypto';
import { and, asc, desc, eq, gte, inArray, isNotNull, isNull, lt, lte, or, sql } from 'drizzle-orm';

import { db } from '@/db';
import { accounts, clanMemberships, eventParticipants, players, replaySessions, replayStreamBatches, replayStreams, replayStreamViewers, users } from '@/db/schema';
import { parseReplay } from '@/lib/clipReplay';
import { log } from '@/lib/logger';
import { getNotifyPrefs } from '@/lib/notifyPrefsStore';
import { assembleWindow, type LooseReplay } from '@/lib/replaySessionRules';
import {
  LIVE_BATCH_MAX_BYTES,
  LIVE_IDLE_MS,
  LIVE_JOIN_WINDOW_MS,
  LIVE_STREAMS_PER_DAY,
  LIVE_VIEWER_TTL_MS,
  LIVE_WINDOW_MAX_BATCHES,
  batchSummary,
  canWatch,
  liveGate,
  listable,
  readLiveVisibility,
  ringPruneBelow,
  streamLive,
  streamOver,
  windowPlan,
  type LiveToken,
  type LiveVisibility,
} from '@/lib/liveStreamRules';

/**
 * Live streams, the database half (lib/liveStreamRules has the rules). Batches come from the plugin
 * (POST /api/plugin/replay with a live token) into a short ring per stream in Postgres, so every
 * site copy on every box serves the same stream: viewers poll (/api/live/<key>), nothing is held in
 * one process's memory. The delay is applied here, on every read.
 */

export type BatchStore = { ok: true; key: string; dup: boolean } | { ok: false; status: number; error: string };

const newKey = () => randomBytes(16).toString('base64url');

/**
 * Adds one batch. The first to land (they travel on several threads) opens the stream with the
 * person's visibility and delay as they stand; a batch already held answers ok again; the plugin's
 * last one ends it. Opening a stream ends any other of the same character still running.
 */
export async function storeLiveBatch(t: LiveToken, userId: number, accountId: number, clanId: number | null, gz: Buffer, now = Date.now()): Promise<BatchStore> {
  if (gz.length === 0 || gz.length > LIVE_BATCH_MAX_BYTES) return { ok: false, status: 413, error: 'Batch too large' };
  const parsed = parseReplay(gz) as LooseReplay | null;
  if (!parsed) return { ok: false, status: 400, error: 'Not a replay' };
  const sum = batchSummary(parsed.frames, t, now);
  if (typeof sum === 'string') return { ok: false, status: 400, error: sum };

  let opened = false;
  const out = await db.transaction(async (tx) => {
    await tx.execute(sql`select pg_advisory_xact_lock(hashtext('replay-stream'), ${userId})`);
    let [s] = await tx
      .select({ id: replayStreams.id, key: replayStreams.key, accountId: replayStreams.accountId, endedAt: replayStreams.endedAt, delayMs: replayStreams.delayMs })
      .from(replayStreams)
      .where(and(eq(replayStreams.userId, userId), eq(replayStreams.clientKey, t.startMs)))
      .limit(1);
    if (!s) {
      const [{ n }] = await tx
        .select({ n: sql<number>`count(*)::int` })
        .from(replayStreams)
        .where(and(eq(replayStreams.userId, userId), gte(replayStreams.createdAt, new Date(now - 86_400_000))));
      if (n >= LIVE_STREAMS_PER_DAY) return { ok: false as const, status: 429, error: 'Too many streams today' };
      const prefs = await getNotifyPrefs(userId);
      if (!prefs.clips.on) return { ok: false as const, status: 409, error: 'Clips are off' };
      // One stream a character at a time: an older one still open is over.
      await tx
        .update(replayStreams)
        .set({ endedAt: new Date(now) })
        .where(and(eq(replayStreams.userId, userId), eq(replayStreams.accountId, accountId), isNull(replayStreams.endedAt)));
      opened = true;
      [s] = await tx
        .insert(replayStreams)
        .values({
          key: newKey(),
          userId,
          accountId,
          clanId,
          clientKey: t.startMs,
          visibility: prefs.clips.liveVis,
          delayMs: prefs.clips.liveDelay * 1000,
          startedAt: new Date(t.startMs),
          firstMs: sum.fromMs,
          lastMs: sum.toMs,
          lastSeenAt: new Date(now),
        })
        .returning({ id: replayStreams.id, key: replayStreams.key, accountId: replayStreams.accountId, endedAt: replayStreams.endedAt, delayMs: replayStreams.delayMs });
    }
    if (s.accountId !== accountId) return { ok: false as const, status: 410, error: 'Another character’s stream' };
    // Batches travel on several threads: one sent before the last may land just after it.
    if (s.endedAt && now - s.endedAt.getTime() > 15_000) return { ok: false as const, status: 409, error: 'Stream ended' };
    const put = await tx
      .insert(replayStreamBatches)
      .values({ streamId: s.id, seq: t.seq, fromMs: sum.fromMs, toMs: sum.toMs, key: t.key, bytes: gz.length, data: gz })
      .onConflictDoNothing()
      .returning({ seq: replayStreamBatches.seq });
    if (!put.length) return { ok: true as const, key: s.key, dup: true };
    await tx
      .update(replayStreams)
      .set({
        firstMs: sql`least(${replayStreams.firstMs}, ${sum.fromMs})`,
        lastMs: sql`greatest(${replayStreams.lastMs}, ${sum.toMs})`,
        lastSeenAt: new Date(now),
        ...(t.end ? { endedAt: new Date(now) } : {}),
      })
      .where(eq(replayStreams.id, s.id));
    // The ring: on each key batch (every 30 s), what no viewer can need any more goes.
    if (t.key) {
      const ring = await tx
        .select({ seq: replayStreamBatches.seq, fromMs: replayStreamBatches.fromMs, toMs: replayStreamBatches.toMs, key: replayStreamBatches.key, bytes: replayStreamBatches.bytes })
        .from(replayStreamBatches)
        .where(eq(replayStreamBatches.streamId, s.id));
      const below = ringPruneBelow(ring, now, s.delayMs);
      if (below > 0) await tx.delete(replayStreamBatches).where(and(eq(replayStreamBatches.streamId, s.id), lt(replayStreamBatches.seq, below)));
    }
    return { ok: true as const, key: s.key, dup: false };
  });
  // A stream starting tidies the rest (the daily cron does too): quiet streams end, played-out rings go.
  if (opened) void purgeStreams(new Date(now)).catch((e: unknown) => log.warn('live-stream.purge-failed', { message: (e as Error).message }));
  return out;
}

export type StreamRow = typeof replayStreams.$inferSelect & { rsn: string; ownerHidden: boolean };

/** A stream by its address, with the streamer's character name and whether they are banned. Null when there is none. */
export async function streamByKey(key: string): Promise<StreamRow | null> {
  const [row] = await db
    .select({ s: replayStreams, rsn: accounts.rsn, pBanned: players.banned, uBanned: users.banned })
    .from(replayStreams)
    .innerJoin(accounts, eq(accounts.id, replayStreams.accountId))
    .innerJoin(players, eq(players.id, accounts.playerId))
    .innerJoin(users, eq(users.id, replayStreams.userId))
    .where(eq(replayStreams.key, key))
    .limit(1);
  return row ? { ...row.s, rsn: row.rsn, ownerHidden: row.pBanned || row.uBanned } : null;
}

/** Whether this viewer may watch the stream (lib/liveStreamRules canWatch); `insider` asked only for a clan stream. */
export async function mayWatch(s: StreamRow, viewerUserId: number | null, insider: (clanId: number) => Promise<boolean>): Promise<boolean> {
  const access = { visibility: readLiveVisibility(s.visibility), clanId: s.clanId, ownerUserId: s.userId, ownerHidden: s.ownerHidden };
  const needInsider = access.visibility === 'clan' && s.clanId != null && viewerUserId !== s.userId && !s.ownerHidden;
  return canWatch(access, { userId: viewerUserId, insider: needInsider ? await insider(s.clanId!).catch(() => false) : false });
}

export interface StreamState {
  key: string;
  rsn: string;
  visibility: LiveVisibility;
  delayMs: number;
  startedAt: string;
  /** The first tick held and the newest a viewer may have now (epoch ms; the delay applied). */
  firstMs: number;
  edgeMs: number;
  /** Still running (it may have stopped yet still be playing out its delay: then `over` is false). */
  live: boolean;
  /** Stopped and played out: nothing more will come. */
  over: boolean;
  viewers: number;
  /** The streamer's own recording of the same stretch (only ever told to the streamer). */
  sessionId: number | null;
  now: number;
}

/** Counts this viewer (a random id their browser keeps) and answers how many watch now. */
export async function touchViewer(streamId: number, viewer: string | null, now = Date.now()): Promise<number> {
  if (viewer) {
    const seen = new Date(now);
    await db
      .insert(replayStreamViewers)
      .values({ streamId, viewer, seenAt: seen })
      .onConflictDoUpdate({
        target: [replayStreamViewers.streamId, replayStreamViewers.viewer],
        set: { seenAt: seen },
        // Written at most every 10 s a viewer.
        setWhere: lt(replayStreamViewers.seenAt, new Date(now - 10_000)),
      });
  }
  const [{ n }] = await db
    .select({ n: sql<number>`count(*)::int` })
    .from(replayStreamViewers)
    .where(and(eq(replayStreamViewers.streamId, streamId), gte(replayStreamViewers.seenAt, new Date(now - LIVE_VIEWER_TTL_MS))));
  await db
    .update(replayStreams)
    .set({ peakViewers: n })
    .where(and(eq(replayStreams.id, streamId), lt(replayStreams.peakViewers, n)));
  return n;
}

/** A stream's state for its watch page; `own` adds the streamer's recording of it. */
export async function streamState(s: StreamRow, opts: { viewer: string | null; own: boolean }, now = Date.now()): Promise<StreamState> {
  const lastSeen = s.lastSeenAt.getTime();
  const ended = s.endedAt?.getTime() ?? null;
  const viewers = await touchViewer(s.id, opts.viewer, now);
  let sessionId: number | null = null;
  if (opts.own) {
    const [rec] = await db
      .select({ id: replaySessions.id })
      .from(replaySessions)
      .where(and(eq(replaySessions.userId, s.userId), eq(replaySessions.accountId, s.accountId), lte(replaySessions.startedAt, new Date(s.lastMs)), gte(replaySessions.lastMs, s.firstMs)))
      .orderBy(desc(replaySessions.startedAt))
      .limit(1);
    sessionId = rec?.id ?? null;
  }
  return {
    key: s.key,
    rsn: s.rsn,
    visibility: readLiveVisibility(s.visibility),
    delayMs: s.delayMs,
    startedAt: s.startedAt.toISOString(),
    firstMs: s.firstMs,
    edgeMs: Math.min(s.lastMs, liveGate(now, s.delayMs)),
    live: streamLive(ended, lastSeen, now),
    over: streamOver({ endedAt: ended, lastSeenAt: lastSeen, lastMs: s.lastMs, delayMs: s.delayMs }, now),
    viewers,
    sessionId,
    now,
  };
}

/**
 * A stretch of a stream [from, to] (epoch ms) as one replay, the shape /api/replays/:id answers,
 * never past the delay. Null when nothing is held there yet.
 */
export async function streamWindow(s: StreamRow, from: number, to: number, now = Date.now()): Promise<LooseReplay | null> {
  const gate = Math.min(s.lastMs, liveGate(now, s.delayMs));
  const ring = await db
    .select({ seq: replayStreamBatches.seq, fromMs: replayStreamBatches.fromMs, toMs: replayStreamBatches.toMs, key: replayStreamBatches.key, bytes: replayStreamBatches.bytes })
    .from(replayStreamBatches)
    .where(eq(replayStreamBatches.streamId, s.id));
  const plan = windowPlan(ring, from, to, gate);
  if (!plan) return null;
  const rows = await db
    .select({ data: replayStreamBatches.data })
    .from(replayStreamBatches)
    .where(and(eq(replayStreamBatches.streamId, s.id), gte(replayStreamBatches.seq, plan.fromSeq), lte(replayStreamBatches.fromMs, plan.to)))
    .orderBy(asc(replayStreamBatches.seq))
    .limit(LIVE_WINDOW_MAX_BATCHES);
  const batches = rows.map((r) => parseReplay(r.data) as LooseReplay | null).filter((r): r is LooseReplay => r !== null);
  return assembleWindow(batches, plan.from, plan.to);
}

export interface LiveNow {
  key: string;
  rsn: string;
  startedAt: string;
  delayMs: number;
  visibility: LiveVisibility;
}

/**
 * Streams running now for a "Live now" list: of a clan (its home), of some characters (a profile,
 * an event's players). Only what may be listed there (lib/liveStreamRules listable): never a link
 * stream, nor a banned streamer's, and a clan stream only in its own clan to people inside it.
 */
export async function liveNow(where: { clanId?: number; accountIds?: number[]; eventId?: number }, place: { clanId: number | null; insider: boolean }, now = Date.now(), limit = 12): Promise<LiveNow[]> {
  const scope =
    where.clanId != null
      ? // Started in this clan, by a character still seated in it (one removed or banned since drops off).
        and(
          eq(replayStreams.clanId, where.clanId),
          inArray(replayStreams.accountId, db.select({ id: clanMemberships.accountId }).from(clanMemberships).where(and(eq(clanMemberships.clanId, where.clanId), isNull(clanMemberships.leftAt)))),
        )
      : where.accountIds?.length
        ? inArray(replayStreams.accountId, where.accountIds)
        : where.eventId != null
          ? inArray(replayStreams.accountId, db.select({ id: eventParticipants.accountId }).from(eventParticipants).where(and(eq(eventParticipants.eventId, where.eventId), isNotNull(eventParticipants.accountId))))
          : null;
  if (!scope) return [];
  const rows = await db
    .select({ s: replayStreams, rsn: accounts.rsn, pBanned: players.banned, uBanned: users.banned })
    .from(replayStreams)
    .innerJoin(accounts, eq(accounts.id, replayStreams.accountId))
    .innerJoin(players, eq(players.id, accounts.playerId))
    .innerJoin(users, eq(users.id, replayStreams.userId))
    .where(and(scope, isNull(replayStreams.endedAt), gte(replayStreams.lastSeenAt, new Date(now - LIVE_IDLE_MS)), inArray(replayStreams.visibility, ['public', 'clan'])))
    .orderBy(desc(replayStreams.startedAt))
    .limit(limit * 2);
  return rows
    .filter((r) => listable({ visibility: readLiveVisibility(r.s.visibility), clanId: r.s.clanId, ownerHidden: r.pBanned || r.uBanned }, place))
    .slice(0, limit)
    .map((r) => ({ key: r.s.key, rsn: r.rsn, startedAt: r.s.startedAt.toISOString(), delayMs: r.s.delayMs, visibility: readLiveVisibility(r.s.visibility) }));
}

/** The newest stream of this person still running (the plugin's You card), or null. */
export async function myLiveStream(userId: number, now = Date.now()): Promise<{ key: string; startedAtMs: number } | null> {
  const [row] = await db
    .select({ key: replayStreams.key, startedAt: replayStreams.startedAt })
    .from(replayStreams)
    .where(and(eq(replayStreams.userId, userId), isNull(replayStreams.endedAt), gte(replayStreams.lastSeenAt, new Date(now - LIVE_IDLE_MS))))
    .orderBy(desc(replayStreams.startedAt))
    .limit(1);
  return row ? { key: row.key, startedAtMs: row.startedAt.getTime() } : null;
}

/**
 * The cleanup (cron/media-retention): streams gone quiet are ended; the batches of every stream
 * stopped and played out go (the row stays as a record for 30 days); old viewer rows go.
 */
export async function purgeStreams(now: Date, opts: { dryRun?: boolean } = {}): Promise<{ ended: number; batches: number; streams: number }> {
  const t = now.getTime();
  const quiet = new Date(t - LIVE_IDLE_MS);
  // Stopped, plus the longest delay and the join window: nobody can be watching any of it.
  const playedOut = new Date(t - LIVE_IDLE_MS - 5 * 60_000 - LIVE_JOIN_WINDOW_MS);
  if (opts.dryRun) {
    const [{ n }] = await db
      .select({ n: sql<number>`count(*)::int` })
      .from(replayStreamBatches)
      .innerJoin(replayStreams, eq(replayStreams.id, replayStreamBatches.streamId))
      .where(or(lt(replayStreams.endedAt, playedOut), lt(replayStreams.lastSeenAt, playedOut)));
    return { ended: 0, batches: n, streams: 0 };
  }
  const ended = await db
    .update(replayStreams)
    .set({ endedAt: sql`${replayStreams.lastSeenAt}` })
    .where(and(isNull(replayStreams.endedAt), lt(replayStreams.lastSeenAt, quiet)))
    .returning({ id: replayStreams.id });
  const done = db.select({ id: replayStreams.id }).from(replayStreams).where(or(lt(replayStreams.endedAt, playedOut), lt(replayStreams.lastSeenAt, playedOut)));
  const batches = await db.delete(replayStreamBatches).where(inArray(replayStreamBatches.streamId, done)).returning({ s: replayStreamBatches.streamId });
  await db.delete(replayStreamViewers).where(lt(replayStreamViewers.seenAt, new Date(t - 10 * 60_000)));
  const streams = await db.delete(replayStreams).where(lt(replayStreams.startedAt, new Date(t - 30 * 86_400_000))).returning({ id: replayStreams.id });
  return { ended: ended.length, batches: batches.length, streams: streams.length };
}
