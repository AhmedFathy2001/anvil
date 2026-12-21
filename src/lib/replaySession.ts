import { createHash, randomBytes } from 'node:crypto';
import { gzipSync } from 'node:zlib';
import { and, asc, desc, eq, gte, inArray, isNotNull, isNull, lt, lte, or, sql, type SQL } from 'drizzle-orm';

import { db } from '@/db';
import { clipReplays, clips, replaySessionChunks, replaySessions, replayStreams } from '@/db/schema';
import { log } from '@/lib/logger';
import { deleteTape, tapeBytes, tapeBytesAll, tapeStore } from '@/lib/replayTape';
import { serverNpcInfo } from '@/lib/studio/npcNames';
import { serverLootOptions } from '@/lib/studio/itemFacts';
import { noteTapeTrimmed, tapeRoom } from '@/lib/clipStorage';
import { getNotifyPrefs } from '@/lib/notifyPrefsStore';
import { replayStamp } from '@/lib/replay3d/cacheVersions';
import { chatShown, filterChatKinds, type ChatShow } from '@/lib/chatShowRules';
import { scrubPrivate } from '@/lib/replay3d/privacy';
import { keepImages, noteTapeAssets, settingsHiders, settingsValues, type AssetNeed } from '@/lib/replayAssets';
import { putSettings, SETTINGS_REFS_MAX, tapeRefs, type TapeRefs } from '@/lib/replayAssetRules';
import { readTape, writeTape } from '@/lib/tapeCodec';
import { noteOverlayGaps } from '@/lib/overlayGaps';
import { overlaysNotDrawn } from '@/lib/replay3d/overlays/overlayMap';
import { KEEP_SEQ_BASE, longestUncovered } from '@/lib/liveKeepRules';
import type { ShareRange } from '@/lib/recordingAccess';
import { readRecordingVisibility, type RecordingVisibility } from '@/lib/recordingRules';
import {
  SESSION_CHUNK_MAX_BYTES,
  SESSION_MAX_CHUNKS,
  SESSION_CUT_MAX_BYTES,
  SESSION_CUTS_MAX,
  SESSION_RETENTION_MS,
  sessionRaidAfter,
  SESSIONS_PER_DAY,
  SESSION_WINDOW_LEAD_BYTES,
  SESSION_WINDOW_LEAD_CHUNKS,
  SESSION_WINDOW_MAX_BYTES,
  SESSION_WINDOW_MAX_CHUNKS,
  WINDOW_LEAD_MS,
  assembleWindow,
  chunkAllowed,
  chunkSummary,
  clampWindow,
  MOMENTS_VERSION,
  momentsCurrent,
  sessionAreas,
  sessionDuration,
  sessionLive,
  sessionMoments,
  sessionName,
  sessionRaidOf,
  sessionsToEvict,
  tapeKey,
  partVerdict,
  SESSION_EXTENDED_MS,
  SESSION_PART_MS,
  SESSION_USER_MAX_BYTES,
  sessionPartChunks,
  type LooseReplay,
  type SessionClosed,
  type SessionToken,
} from '@/lib/replaySessionRules';
import { FILE_SOURCE, isFromFile } from '@/lib/replayFileRules';
import { fromStreamKey, recordingTitle } from '@/lib/replayTitleRules';
import { copyVoiceToClip, deleteSessionVoice } from '@/lib/voice/voiceStore';

/**
 * Recorded sessions, the database half (lib/replaySessionRules has the rules and the joining).
 * Chunks come from the plugin (POST /api/plugin/replay with a session token); the owner lists,
 * loads a window of, cuts and deletes their sessions (/api/replays/sessions). Everything is scoped
 * by the owner's user id: nobody else ever reads a session.
 */

export type ChunkStore = { ok: true; sessionId: number; dup: boolean; need: AssetNeed } | { ok: false; status: number; error: string; room?: number };

/** A backlog chunk that doesn't fit: refused whole (507), what fits said, nothing of theirs deleted. */
export const STORAGE_FULL = 'storage full';

/** The tape keys of these sessions' chunks (read before the rows go, deleted after the commit). */
async function tapeKeysOf(q: Pick<typeof db, 'select'>, sessionIds: number[]): Promise<string[]> {
  if (sessionIds.length === 0) return [];
  const rows = await q
    .select({ k: replaySessionChunks.dataKey })
    .from(replaySessionChunks)
    .where(and(inArray(replaySessionChunks.sessionId, sessionIds), isNotNull(replaySessionChunks.dataKey)));
  return rows.map((r) => r.k).filter((k): k is string => !!k);
}

/**
 * Adds one chunk. The first chunk to land (any seq: they travel on several threads) opens the
 * session; a chunk already held answers ok again (a retry); the plugin's last one closes it. One
 * recording of the plugin's (its token's start) may roll into several sessions, its parts
 * (lib/replaySessionRules partVerdict): after a logout, at the length cap (6 h, 12 h with Long
 * recordings) and when play starts again after an idle pause. An idle chunk past the pause is refused
 * (409) and stored nowhere.
 *
 * The tape goes to the private bucket FIRST (lib/replayTape, at tapeKey: the same key for a retry of
 * the same chunk), then the row is written naming it. A chunk the store refuses is kept in the row's
 * own `data` instead (scripts/replay-tape-to-r2.mjs moves it later), so an outage loses no tape. An
 * object written for a chunk that is then refused, or that was already held in `data`, is deleted.
 *
 * `backlog`: a chunk recorded earlier and kept on the player's PC (Anvil Reel, not signed in then). It
 * never makes room by deleting their older sessions as a live recording does: over the room it is
 * refused (507 storage full, with the bytes still free) and stays on their PC.
 *
 * `live`: a chunk of a live stream the streamer keeps (lib/liveKeep), not the plugin's. Its session is keyed by
 * the stream's id (`clientKey`, never a plugin's start time: those have 12 digits or more) and checked against
 * the stream's start; it starts at its first tick and never rolls into another: a stream that stops playing or
 * logs out for a while stays one replay. Over its length cap it is refused (409) and so is a chunk past the
 * room it has (507): saving stops there and nothing of theirs is deleted to make room. `hider`: World Hider as
 * the stream last said, for its first chunk.
 */
/** The recording a chunk goes into, if it has one yet (for the overlap check before anything is written). */
async function recordingOf(
  q: Pick<typeof db, 'select'>,
  ofRecording: SQL | undefined,
  live: { sessionId?: number | null } | null,
  userId: number,
  accountId: number,
  sum: { fromMs: number; toMs: number },
  fromFile = false,
): Promise<number | null> {
  const [r] = await q.select({ id: replaySessions.id }).from(replaySessions).where(ofRecording).orderBy(desc(replaySessions.part)).limit(1);
  if (r) return r.id;
  return live || fromFile ? null : joinableStreamRecording(q, userId, accountId, sum);
}

/**
 * A kept live stream's recording (lib/liveKeep) a Reel recording heard of for the first time joins: of the same
 * character, no Reel recording in it yet, and reaching this chunk (still being kept, or ended under two minutes
 * before it). A Reel recording started while the stream is kept skips its uploads (the live reply's `keep`), so its
 * first chunk is often the end's or one after the stream.
 */
async function joinableStreamRecording(q: Pick<typeof db, 'select'>, userId: number, accountId: number, sum: { fromMs: number; toMs: number }): Promise<number | null> {
  const [r] = await q
    .select({ id: replaySessions.id })
    .from(replaySessions)
    .innerJoin(replayStreams, eq(replayStreams.keepSessionId, replaySessions.id))
    .where(
      and(
        eq(replaySessions.userId, userId),
        eq(replaySessions.accountId, accountId),
        // The stream's own recording (not a Reel recording it wrote into), with no Reel recording joined yet.
        sql`${replaySessions.clientKey} = ${replayStreams.id}`,
        isNull(replaySessions.reelKey),
        // Never one with anything uploaded from a file in it (lib/replayFileImport).
        isNull(replaySessions.source),
        lte(replaySessions.startedAt, new Date(sum.toMs + 60_000)),
        or(isNull(replayStreams.keepEndedAt), gte(replaySessions.lastMs, sum.fromMs - 120_000)),
        gte(replaySessions.lastMs, sum.fromMs - 6 * 3_600_000),
      ),
    )
    .orderBy(desc(replaySessions.lastMs))
    .limit(1);
  return r?.id ?? null;
}

export async function storeSessionChunk(
  t: SessionToken,
  userId: number,
  accountId: number,
  gz: Buffer,
  now = Date.now(),
  opts: { backlog?: boolean; live?: { clientKey: number; startMs: number; hider: boolean | null; sessionId?: number | null }; source?: typeof FILE_SOURCE } = {},
): Promise<ChunkStore> {
  const live = opts.live ?? null;
  // Uploaded from a file (lib/replayFileImport): marks the recording it lands in, and never joins a kept live stream's.
  const fromFile = opts.source === FILE_SOURCE;
  const clientKey = live ? live.clientKey : t.startMs;
  // Which of their sessions this chunk's recording is: a kept stream's own (or the Reel recording it writes into),
  // else the plugin's, by its start time or as the Reel recording that joined a kept stream's (`reelKey`).
  const mine = eq(replaySessions.userId, userId);
  const ofRecording = live?.sessionId
    ? and(mine, eq(replaySessions.id, live.sessionId))
    : live
      ? and(mine, eq(replaySessions.clientKey, clientKey))
      : and(mine, or(eq(replaySessions.clientKey, clientKey), eq(replaySessions.reelKey, clientKey)));
  if (gz.length === 0 || gz.length > SESSION_CHUNK_MAX_BYTES) return { ok: false, status: 413, error: 'Chunk too large' };
  // A v2 tape (lib/reelTape), read as frames for the summary and the scrub; kept as it came unless the scrub changes it.
  const parsed = readTape(gz) as LooseReplay | null;
  if (!parsed) return { ok: false, status: 400, error: 'Not a replay' };
  const refs = tapeRefs(parsed.frames);
  // RuneLite overlays it showed that the site doesn't redraw yet, read before the scrub drops `ov` from what is kept.
  const gaps = overlaysNotDrawn(parsed.frames);
  if (refs.rlFrames > SETTINGS_REFS_MAX) return { ok: false, status: 400, error: 'Too many settings references' };
  const stamp = replayStamp(parsed.frames as readonly (readonly unknown[])[]);
  const [npcInfo, loot, prefs, room] = await Promise.all([serverNpcInfo(stamp), serverLootOptions(stamp), getNotifyPrefs(userId).catch(() => null), tapeRoom(userId, now)]);
  const summarize = (r: LooseReplay) => chunkSummary(r, live ? live.startMs : t.startMs, { npcName: (id) => npcInfo(id)?.name ?? null, npcInfo, ...loot });
  const whole = summarize(parsed);
  if (typeof whole === 'string') return { ok: false, status: 400, error: whole };
  const capMs = prefs?.clips.longSessions ? SESSION_EXTENDED_MS : SESSION_PART_MS;

  // A retry of a chunk already held answers before anything is written.
  const [held] = await db
    .select({ id: replaySessions.id, accountId: replaySessions.accountId })
    .from(replaySessionChunks)
    .innerJoin(replaySessions, eq(replaySessions.id, replaySessionChunks.sessionId))
    .where(and(ofRecording, eq(replaySessionChunks.seq, t.seq)))
    .limit(1);
  if (held) return held.accountId === accountId ? { ok: true, sessionId: held.id, dup: true, need: await assetsNeeded(userId, refs, now) } : { ok: false, status: 410, error: 'Another character’s session' };

  // Never kept: private messages, and world numbers unless World Hider was seen off (the session keeps what
  // its chunks last said, for a chunk without the plugin settings) (lib/replay3d/privacy). Done before the
  // tape goes anywhere, so the bucket only ever holds the scrubbed copy.
  const [prev] = await db.select({ h: replaySessions.worldHider }).from(replaySessions).where(ofRecording).orderBy(desc(replaySessions.part)).limit(1);
  // Settings named by reference count as their stored value says, one not held as World Hider on.
  const hiders = await settingsHiders(userId, refs.rl);
  // Then only the chat the person shows in recordings (lib/chatShowRules), as their switches stand now.
  const show = chatShown(prefs?.clips.recChat ?? {}, 'rec');
  const scrub = scrubPrivate(parsed.frames as unknown[], prev ? prev.h : (live?.hider ?? null), (h) => hiders.get(h) ?? null, show.private);
  if (filterChatKinds(parsed.frames as unknown[], show)) scrub.changed = true;
  // What the person's storage counts: this tape as kept. The images and settings it names are not in it
  // (shared images are nobody's; settings are a few small values a person, lib/replayAssets).
  let data = scrub.changed ? writeTape(parsed) : gz;
  let sum = whole;
  // One recording, never the same stretch twice (a kept stream and Reel's recording of it, lib/liveKeep): the ticks
  // the recording already holds are left out, and of what remains the longest run is kept (one chunk that plays
  // on its own). Nothing left: already held. Storage counts each stretch once.
  const target = await recordingOf(db, ofRecording, live, userId, accountId, whole, fromFile);
  if (target != null) {
    const spans = await db
      .select({ f: replaySessionChunks.fromMs, t: replaySessionChunks.toMs })
      .from(replaySessionChunks)
      .where(and(eq(replaySessionChunks.sessionId, target), gte(replaySessionChunks.toMs, whole.fromMs), lte(replaySessionChunks.fromMs, whole.toMs)));
    if (spans.length) {
      const run = longestUncovered(
        parsed.frames.map((f) => (Array.isArray(f) ? Number(f[0]) : NaN)),
        spans.map((x) => [x.f, x.t] as [number, number]),
      );
      const cut = run && assembleWindow([parsed], run[0], run[1]);
      const cutSum = cut ? summarize(cut) : null;
      if (!cut || !cutSum || typeof cutSum === 'string') return { ok: true, sessionId: target, dup: true, need: await assetsNeeded(userId, refs, now) };
      sum = cutSum;
      data = writeTape(cut);
    }
  }
  if (data.length > SESSION_CHUNK_MAX_BYTES) return { ok: false, status: 413, error: 'Chunk too large' };

  const store = tapeStore();
  const key = tapeKey(userId, clientKey, t.seq);
  let onStore = false;
  if (store) {
    try {
      await store.put(key, data);
      onStore = true;
    } catch (err) {
      log.warn('replay-tape.put-fail', { userId, seq: t.seq, bytes: data.length }, err);
    }
  }

  const evictedKeys: string[] = [];
  let heldKey: string | null = null;
  const out = await db.transaction(async (tx) => {
    await tx.execute(sql`select pg_advisory_xact_lock(hashtext('replay-session'), ${userId})`);
    // A backlog chunk, or a kept stream's (it never deletes their other recordings to make room: saving stops).
    if (opts.backlog || live) {
      const [{ used }] = await tx
        .select({ used: sql<number>`coalesce(sum(${replaySessions.bytes}), 0)::bigint` })
        .from(replaySessions)
        .where(eq(replaySessions.userId, userId));
      const cap = room ?? SESSION_USER_MAX_BYTES;
      if (Number(used) + data.length > cap) return { ok: false as const, status: 507, error: STORAGE_FULL, room: Math.max(0, cap - Number(used)) };
    }
    const cols = {
      id: replaySessions.id,
      accountId: replaySessions.accountId,
      endSeq: replaySessions.endSeq,
      raid: replaySessions.raid,
      part: replaySessions.part,
      startedAt: replaySessions.startedAt,
      lastMs: replaySessions.lastMs,
      activeMs: replaySessions.activeMs,
      closed: replaySessions.closed,
      chunks: replaySessions.chunks,
      worldHider: replaySessions.worldHider,
    };
    let parts = await tx.select(cols).from(replaySessions).where(ofRecording).orderBy(desc(replaySessions.part));
    // A kept stream writing into a recording that has since gone: into its own instead.
    if (!parts.length && live?.sessionId) parts = await tx.select(cols).from(replaySessions).where(and(mine, eq(replaySessions.clientKey, clientKey))).orderBy(desc(replaySessions.part));
    // Reel's recording heard of for the first time while a kept stream's recording runs (Reel skipped its
    // uploads while the stream saved itself): it joins that one, so there is one recording.
    if (!parts.length && !live && !fromFile) {
      const joined = await joinableStreamRecording(tx, userId, accountId, sum);
      if (joined != null) {
        await tx
          .update(replaySessions)
          .set({ reelKey: t.startMs, endSeq: null, startedAt: sql`least(${replaySessions.startedAt}, ${new Date(sum.fromMs).toISOString()}::timestamptz)`, updatedAt: new Date(now) })
          .where(eq(replaySessions.id, joined));
        parts = await tx.select(cols).from(replaySessions).where(eq(replaySessions.id, joined));
      }
    }
    const open = async (part: number) => {
      const [{ n }] = await tx
        .select({ n: sql<number>`count(*)::int` })
        .from(replaySessions)
        .where(and(eq(replaySessions.userId, userId), gte(replaySessions.createdAt, new Date(now - 86_400_000))));
      if (n >= SESSIONS_PER_DAY) return null;
      const [row] = await tx
        .insert(replaySessions)
        .values({
          userId,
          accountId,
          clientKey,
          part,
          raid: t.raid,
          // The first part starts when the plugin started; a later one at its first tick.
          // A kept live stream's at its first tick saved (the switch may go on mid-stream).
          startedAt: new Date(part === 0 && !live ? t.startMs : sum.fromMs),
          lastMs: sum.toMs,
          activeMs: sum.activeAt,
          worldHider: scrub.hider,
          source: fromFile ? FILE_SOURCE : null,
        })
        .returning(cols);
      return row;
    };
    // The part the chunk's time falls in: the newest that started before it (chunks land out of order).
    const latest = parts[0];
    let s = parts.find((p) => p.startedAt.getTime() <= sum.fromMs + 60_000) ?? parts[parts.length - 1];
    if (!s) {
      const row = await open(0);
      if (!row) return { ok: false as const, status: 429, error: 'Too many sessions today' };
      s = row;
    } else if (live) {
      // A kept stream: one session, never rolled; past its length, saving stops.
      if (sum.toMs > s.startedAt.getTime() + capMs || s.chunks >= sessionPartChunks(capMs)) {
        if (s.closed !== 'cap') await tx.update(replaySessions).set({ closed: 'cap', updatedAt: new Date(now) }).where(eq(replaySessions.id, s.id));
        return { ok: false as const, status: 409, error: 'Session closed' };
      }
    } else if (s.id === latest.id && s.chunks > 0) {
      const v = partVerdict({ startedMs: s.startedAt.getTime(), lastMs: s.lastMs, activeMs: s.activeMs, closed: (s.closed as SessionClosed | null) ?? null, chunks: s.chunks }, sum, capMs);
      if (v.act === 'idle') {
        // Paused: this chunk and every idle one after it is kept nowhere; the plugin panel says so.
        if (s.closed !== 'idle') await tx.update(replaySessions).set({ closed: 'idle', updatedAt: new Date(now) }).where(eq(replaySessions.id, s.id));
        return { ok: false as const, status: 409, error: 'Paused: no activity' };
      }
      if (v.act === 'roll') {
        if (s.accountId !== accountId) return { ok: false as const, status: 410, error: 'Another character’s session' };
        await tx
          .update(replaySessions)
          .set({ closed: s.closed ?? v.closed, endSeq: s.endSeq ?? sql`(select max(${replaySessionChunks.seq}) from ${replaySessionChunks} where ${replaySessionChunks.sessionId} = ${s.id})` })
          .where(eq(replaySessions.id, s.id));
        const row = await open(s.part + 1);
        if (!row) return { ok: false as const, status: 429, error: 'Too many sessions today' };
        s = row;
      }
    }
    if (s.accountId !== accountId) return { ok: false as const, status: 410, error: 'Another character’s session' };
    // A kept stream's chunk numbers are its own (lib/liveKeepRules KEEP_SEQ_BASE), past the plugin's.
    // (A kept stream's chunks are numbered past the plugin's, lib/liveKeepRules KEEP_SEQ_BASE, and never closed by its end.)
    if (live ? t.seq < KEEP_SEQ_BASE || t.seq >= SESSION_MAX_CHUNKS : !chunkAllowed(t.seq, s.endSeq)) return { ok: false as const, status: 409, error: 'Session closed' };
    // The same stretch landed meanwhile from the other source: asked again, it is cut to what is new.
    const [clash] = await tx
      .select({ seq: replaySessionChunks.seq })
      .from(replaySessionChunks)
      .where(and(eq(replaySessionChunks.sessionId, s.id), gte(replaySessionChunks.toMs, sum.fromMs), lte(replaySessionChunks.fromMs, sum.toMs)))
      .limit(1);
    if (clash) return { ok: false as const, status: 503, error: 'Busy: try again' };
    const put = await tx
      .insert(replaySessionChunks)
      .values({
        sessionId: s.id,
        seq: t.seq,
        fromMs: sum.fromMs,
        toMs: sum.toMs,
        ticks: sum.ticks,
        // What the person's storage counts (lib/clipStorage): the stored gzip, wherever it lives.
        bytes: data.length,
        data: onStore ? null : data,
        dataKey: onStore ? key : null,
        moments: sum.moments,
      })
      .onConflictDoNothing()
      .returning({ seq: replaySessionChunks.seq });
    if (!put.length) {
      // Landed meanwhile from another thread: ours is spare unless it is the very object that row names.
      const [other] = await tx
        .select({ k: replaySessionChunks.dataKey })
        .from(replaySessionChunks)
        .where(and(eq(replaySessionChunks.sessionId, s.id), eq(replaySessionChunks.seq, t.seq)));
      heldKey = other?.k ?? null;
      return { ok: true as const, sessionId: s.id, dup: true, trimmed: 0 };
    }
    // The raid as this chunk shows it (ToA's level, set after recording began), else the one the token names when none was.
    const raid = sessionRaidOf(sessionRaidAfter(s.raid, t.raid), [sum.moments]);
    await tx
      .update(replaySessions)
      .set({
        chunks: sql`${replaySessions.chunks} + 1`,
        ticks: sql`${replaySessions.ticks} + ${sum.ticks}`,
        bytes: sql`${replaySessions.bytes} + ${data.length}`,
        ...(scrub.hider !== s.worldHider ? { worldHider: scrub.hider } : {}),
        lastMs: sql`greatest(${replaySessions.lastMs}, ${sum.toMs})`,
        ...(sum.activeAt != null ? { activeMs: sql`greatest(coalesce(${replaySessions.activeMs}, 0), ${sum.activeAt})` } : {}),
        endSeq: t.end ? t.seq : s.endSeq,
        ...(raid !== s.raid ? { raid } : {}),
        // Any of it from a file and the whole recording is marked so (never proof).
        ...(fromFile ? { source: FILE_SOURCE } : {}),
        updatedAt: new Date(now),
      })
      .where(eq(replaySessions.id, s.id));
    // Over the room their clip storage leaves (lib/clipStorage tapeRoom): their oldest sessions make room (never this one).
    const all = await tx
      .select({ id: replaySessions.id, startedAt: replaySessions.startedAt, bytes: replaySessions.bytes })
      .from(replaySessions)
      .where(eq(replaySessions.userId, userId));
    // A backlog chunk or a kept stream's was checked to fit above: it never deletes anything of theirs.
    const evict = opts.backlog || live
      ? []
      : sessionsToEvict(
          all.map((r) => ({ id: r.id, startedAt: r.startedAt.getTime(), bytes: r.bytes })),
          s.id,
          room ?? SESSION_USER_MAX_BYTES,
        );
    if (evict.length) {
      evictedKeys.push(...(await tapeKeysOf(tx, evict)));
      await tx.delete(replaySessions).where(and(eq(replaySessions.userId, userId), inArray(replaySessions.id, evict)));
    }
    return { ok: true as const, sessionId: s.id, dup: false, trimmed: evict.length };
  });
  const spare = onStore && !(out.ok && !out.dup) && heldKey !== key;
  await deleteTape([...evictedKeys, ...(spare ? [key] : [])]);
  if (!out.ok) return out;
  // RuneLite overlays it showed that the site doesn't redraw yet: the recorder's note and the staff counts.
  if (!out.dup) {
    if (gaps.length) await noteOverlayGaps({ session: out.sessionId }, userId, gaps).catch((err: unknown) => log.warn('overlay-gaps.note-fail', { sessionId: out.sessionId }, err));
  }
  if (out.trimmed) await noteTapeTrimmed(userId, out.trimmed, now).catch(() => undefined);
  // Only now, the chunk kept: what it names is marked seen, and what the site lacks is asked for.
  return { ok: true, sessionId: out.sessionId, dup: out.dup, need: await assetsNeeded(userId, refs, now) };
}

/** What to ask the recorder to upload (lib/replayAssets); never fails a stored chunk. */
async function assetsNeeded(userId: number, refs: TapeRefs, now: number): Promise<AssetNeed> {
  try {
    return await noteTapeAssets(userId, refs, now);
  } catch (err) {
    log.warn('replay-assets.note-fail', { userId }, err);
    return { img: [], rl: [] };
  }
}

export interface MySession {
  id: number;
  /** What it shows as: its title, else its default name (lib/replayTitleRules recordingTitle). */
  name: string;
  /** The owner's title (drizzle/0384), null for the default name. */
  title: string | null;
  raid: string | null;
  startedAt: string;
  durationMs: number;
  ticks: number;
  bytes: number;
  live: boolean;
  /** When it is deleted (clips cut from it stay). */
  expiresAt: string;
  /** Why it stopped before the plugin's last word (lib/replaySessionRules SESSION_CLOSED_LABELS), or null. */
  closed: SessionClosed | null;
  /** Some of it was uploaded from a file (lib/replayFileRules): "Uploaded from a file", never proof. */
  fromFile: boolean;
  /** Who else may watch it (lib/recordingRules): 'private' for the owner and their mods only. */
  visibility: RecordingVisibility;
}

function toMine(r: typeof replaySessions.$inferSelect, now: number): MySession {
  const start = r.startedAt.getTime();
  return {
    id: r.id,
    name: recordingTitle({ title: r.title, raid: r.raid, startedAt: r.startedAt, fromStream: fromStreamKey(r.clientKey) }),
    title: r.title ?? null,
    raid: r.raid,
    startedAt: r.startedAt.toISOString(),
    durationMs: sessionDuration(start, r.lastMs),
    ticks: r.ticks,
    bytes: r.bytes,
    live: !r.closed && sessionLive(r.endSeq, r.updatedAt.getTime(), now),
    expiresAt: new Date(start + SESSION_RETENTION_MS).toISOString(),
    closed: r.closed === 'logout' || r.closed === 'cap' || r.closed === 'idle' ? r.closed : null,
    fromFile: isFromFile(r.source),
    visibility: readRecordingVisibility(r.visibility),
  };
}

/**
 * A recording's row as someone it was shared with for a stretch sees it (lib/recordingAccess ShareRange): every
 * field from the stretch alone, never the whole recording's (its raid, ticks, length, start or state). Its name
 * is its owner's title, else a stream's default for the stretch's date, else the raid the stretch shows.
 */
function rangedRow(r: typeof replaySessions.$inferSelect, range: ShareRange, chunks: readonly { fromMs: number; toMs: number; bytes: number; moments: unknown }[]): MySession {
  const raid = sessionRaidOf(null, chunks.map((c) => c.moments));
  const from = new Date(range.fromMs);
  return {
    id: r.id,
    name: recordingTitle({ title: r.title, raid, startedAt: from, fromStream: true }),
    title: r.title ?? null,
    raid,
    startedAt: from.toISOString(),
    durationMs: Math.max(0, range.toMs - range.fromMs),
    ticks: Math.round(Math.max(0, range.toMs - range.fromMs) / 600),
    bytes: chunks.reduce((n, c) => n + c.bytes, 0),
    live: false,
    expiresAt: new Date(range.fromMs + SESSION_RETENTION_MS).toISOString(),
    closed: null,
    // Whoever watches is told: never hidden from a viewer.
    fromFile: isFromFile(r.source),
    visibility: 'private',
  };
}

/** Your sessions, newest first. */
export async function mySessions(userId: number, limit = 100): Promise<MySession[]> {
  const now = Date.now();
  const rows = await db.select().from(replaySessions).where(eq(replaySessions.userId, userId)).orderBy(desc(replaySessions.startedAt)).limit(limit);
  return rows.map((r) => toMine(r, now));
}

async function ownSession(userId: number, id: number) {
  const [row] = await db
    .select()
    .from(replaySessions)
    .where(and(eq(replaySessions.id, id), eq(replaySessions.userId, userId)))
    .limit(1);
  return row ?? null;
}

export interface SessionCutRow {
  id: number;
  title: string | null;
  /** Offsets from the session's start. */
  fromMs: number;
  toMs: number;
}

export interface SessionOverview extends MySession {
  /** The stretches held, as offsets from the start (a gap is a chunk that never came). */
  spans: [number, number][];
  moments: ReturnType<typeof sessionMoments>;
  /** Where the player stood: each change of map region (lib/studio/sessionPlayer names them). */
  areas: ReturnType<typeof sessionAreas>;
  /** Stretches already cut from it (newest first). */
  cuts: SessionCutRow[];
  /**
   * Its stored chunks, [seq, from, to, stored bytes] (offsets from the start), in seq order: what the
   * session player buffers (lib/studio/sessionBuffer, fetched one at a time from sessionChunk).
   */
  chunks: [number, number, number, number][];
}

/** Chunks whose moments were read by an older MOMENTS_VERSION are read again, this many per overview. */
const MOMENTS_BACKFILL = 120;

/** The clips cut from one of your sessions (lib/replaySession cutSession keys them "session:<id>:<from>"). */
async function sessionCuts(userId: number, id: number, start: number): Promise<SessionCutRow[]> {
  const rows = await db
    .select({ id: clips.id, title: clips.title, key: sql<string>`${clips.moments}->0->>'key'`, saveAt: clips.saveAt })
    .from(clips)
    .where(and(eq(clips.userId, userId), eq(clips.status, 'session'), sql`${clips.moments}->0->>'key' like ${`session:${id}:%`}`))
    .orderBy(desc(clips.id))
    .limit(100);
  return rows.map((r) => {
    const fromAbs = Number(r.key.split(':')[2]);
    return { id: r.id, title: r.title, fromMs: Math.max(0, fromAbs - start), toMs: Math.max(0, (r.saveAt?.getTime() ?? fromAbs) - start) };
  });
}

/**
 * One of your sessions for its page: its list row, the stretches held and its marked moments. Null when not yours.
 * `range` (lib/recordingAccess ShareRange: someone a stream shared it with): only that stretch, as if the recording
 * were just that, its start, length, chunks, moments and areas.
 */
export async function sessionOverview(userId: number, id: number, range: ShareRange | null = null): Promise<SessionOverview | null> {
  const row = await ownSession(userId, id);
  if (!row) return null;
  const start = range ? range.fromMs : row.startedAt.getTime();
  const chunks = await db
    .select({ seq: replaySessionChunks.seq, fromMs: replaySessionChunks.fromMs, toMs: replaySessionChunks.toMs, bytes: replaySessionChunks.bytes, moments: replaySessionChunks.moments })
    .from(replaySessionChunks)
    .where(and(eq(replaySessionChunks.sessionId, id), range ? and(gte(replaySessionChunks.toMs, range.fromMs), lte(replaySessionChunks.fromMs, range.toMs)) : undefined))
    .orderBy(asc(replaySessionChunks.fromMs), asc(replaySessionChunks.seq));
  // Chunks read before this MOMENTS_VERSION (or before area marks): read their ticks again, once.
  const stale = chunks.filter((c) => !momentsCurrent(c.moments)).slice(0, MOMENTS_BACKFILL);
  if (stale.length) {
    const rows = await db
      .select({ seq: replaySessionChunks.seq, data: replaySessionChunks.data, dataKey: replaySessionChunks.dataKey })
      .from(replaySessionChunks)
      .where(and(eq(replaySessionChunks.sessionId, id), inArray(replaySessionChunks.seq, stale.map((c) => c.seq))));
    // From the bucket or the row (lib/replayTape). One the store can't reach now is tried on a later visit.
    const store = tapeStore();
    const bytes = await Promise.all(
      rows.map((d) =>
        tapeBytes(d, store).catch((err): undefined => {
          log.warn('replay-tape.moments-read-fail', { sessionId: id, seq: d.seq }, err);
          return undefined;
        }),
      ),
    );
    for (const [i, d] of rows.entries()) {
      const c = chunks.find((x) => x.seq === d.seq);
      if (!c || bytes[i] === undefined) continue;
      const r = readTape(bytes[i]) as LooseReplay | null;
      const stamp = replayStamp(r?.frames as readonly (readonly unknown[])[] | undefined);
      const [npcInfo, loot] = await Promise.all([serverNpcInfo(stamp), serverLootOptions(stamp)]);
      const npcName = (id: number) => npcInfo(id)?.name ?? null;
      const sum = r ? chunkSummary(r, start, { npcName, npcInfo, ...loot }) : null;
      // One that can't be read again keeps what it has, marked so it isn't tried on every visit.
      c.moments = sum && typeof sum !== 'string' ? sum.moments : [...(Array.isArray(c.moments) ? (c.moments as unknown[]) : []), [c.fromMs, 'v', '', MOMENTS_VERSION]];
      await db.update(replaySessionChunks).set({ moments: c.moments }).where(and(eq(replaySessionChunks.sessionId, id), eq(replaySessionChunks.seq, d.seq)));
    }
  }
  // The raid as the chunks show it (ToA's level), for sessions named before it was read.
  // (Not through a range: what it reads there is the stretch's, never the recording's.)
  const raid = range ? row.raid : sessionRaidOf(row.raid, chunks.map((c) => c.moments));
  if (!range && raid !== row.raid) {
    await db.update(replaySessions).set({ raid }).where(and(eq(replaySessions.id, id), eq(replaySessions.userId, userId)));
    row.raid = raid;
  }
  // Seen through a range: each chunk cut to it, and only the moments inside it.
  if (range) {
    for (const c of chunks) {
      c.fromMs = Math.max(c.fromMs, range.fromMs);
      c.toMs = Math.min(c.toMs, range.toMs);
      c.moments = Array.isArray(c.moments) ? (c.moments as unknown[]).filter((m) => Array.isArray(m) && typeof m[0] === 'number' && m[0] >= range.fromMs && m[0] <= range.toMs) : c.moments;
    }
  }
  // Neighbouring chunks (one tick apart) join into one stretch.
  const spans: [number, number][] = [];
  for (const c of chunks) {
    const f = Math.max(0, c.fromMs - start);
    const t = Math.max(f, c.toMs - start);
    const prev = spans[spans.length - 1];
    if (prev && f - prev[1] <= 2_000) prev[1] = Math.max(prev[1], t);
    else spans.push([f, t]);
  }
  return {
    ...(range ? rangedRow(row, range, chunks) : toMine(row, Date.now())),
    spans,
    moments: sessionMoments(chunks.map((c) => c.moments), start),
    areas: sessionAreas(chunks.map((c) => c.moments), start),
    cuts: range ? [] : await sessionCuts(userId, id, start).catch(() => []),
    chunks: chunks.map((c) => [c.seq, Math.max(0, c.fromMs - start), Math.max(0, c.toMs - start), c.bytes]),
  };
}

/**
 * One stored chunk of your session, as stored (gzipped replay JSON): the session player fetches and
 * decodes these itself (lib/studio/sessionBuffer), joining them into stretches as the server's
 * sessionWindow does. Null when not yours or not there.
 */
export async function sessionChunk(userId: number, id: number, seq: number, range: ShareRange | null = null): Promise<Buffer | null> {
  const row = await ownSession(userId, id);
  if (!row) return null;
  const [c] = await db
    .select({ data: replaySessionChunks.data, dataKey: replaySessionChunks.dataKey, fromMs: replaySessionChunks.fromMs, toMs: replaySessionChunks.toMs })
    .from(replaySessionChunks)
    .where(and(eq(replaySessionChunks.sessionId, id), eq(replaySessionChunks.seq, seq)))
    .limit(1);
  if (!c) return null;
  // Seen through a range: none outside it, one reaching past it cut to it.
  if (range && (c.toMs < range.fromMs || c.fromMs > range.toMs)) return null;
  // The owner check above came first; the bytes come from the private bucket or the row (lib/replayTape).
  const gz = await tapeBytes(c);
  if (!range || !gz || (c.fromMs >= range.fromMs && c.toMs <= range.toMs)) return gz;
  const r = readTape(gz) as LooseReplay | null;
  const cut = r && assembleWindow([r], Math.max(c.fromMs, range.fromMs), Math.min(c.toMs, range.toMs), range.fromMs);
  return cut ? writeTape(cut) : null;
}

/**
 * A stored chunk as someone other than its owner gets it: only the chat its owner shows in recordings as their
 * switches stand now (lib/chatShowRules), as the window read gives it. The same bytes when nothing goes.
 */
export function shownChunk(gz: Buffer, show: ChatShow): Buffer {
  const r = readTape(gz);
  if (!r || !filterChatKinds(r.frames as unknown[], show)) return gz;
  return writeTape(r);
}

/**
 * The plugin settings your session's chunks name by hash (lib/reelTape `{"$rl": hash}`), for the session
 * player to put back in. Only your own values, only for a session of yours. Null when not yours.
 */
export async function sessionSettings(userId: number, id: number, hashes: string[]): Promise<Record<string, unknown> | null> {
  if (!(await ownSession(userId, id))) return null;
  return Object.fromEntries([...(await settingsValues(userId, hashes))].map(([h, v]) => [h, v.value]));
}

/**
 * A stretch of one of your sessions (offsets from its start, at most SESSION_WINDOW_MAX_MS) as one
 * replay, only the chunks that reach it read. Null when not yours or nothing is held there.
 */
export async function sessionWindow(
  userId: number,
  id: number,
  from: number,
  to: number,
  range: ShareRange | null = null,
  withLead = false,
): Promise<{ replay: LooseReplay; from: number; to: number; row: typeof replaySessions.$inferSelect } | 'too-big' | null> {
  const row = await ownSession(userId, id);
  if (!row) return null;
  // Seen through a range (lib/recordingAccess): offsets from its start, never past it, nothing before it carried in.
  const start = range ? range.fromMs : row.startedAt.getTime();
  const w = clampWindow(from, to, range ? Math.max(0, range.toMs - range.fromMs) : sessionDuration(start, row.lastMs));
  if (!w) return null;
  const fromAbs = start + w.from;
  const toAbs = start + w.to;
  // A viewer's window also reads the chunks of the minute before it (its `lead`, the plugin redraws' memory), never before a range.
  const leadFrom = withLead ? Math.max(fromAbs - WINDOW_LEAD_MS, range ? range.fromMs : -Infinity) : fromAbs;
  // Chunks that reach the window (the first one's earlier ticks build its interface).
  const rows = await db
    .select({ data: replaySessionChunks.data, dataKey: replaySessionChunks.dataKey, bytes: replaySessionChunks.bytes, toMs: replaySessionChunks.toMs })
    .from(replaySessionChunks)
    .where(and(eq(replaySessionChunks.sessionId, id), gte(replaySessionChunks.toMs, leadFrom), lte(replaySessionChunks.fromMs, toAbs)))
    .orderBy(asc(replaySessionChunks.fromMs), asc(replaySessionChunks.seq))
    .limit(SESSION_WINDOW_MAX_CHUNKS + SESSION_WINDOW_LEAD_CHUNKS);
  // Held to SESSION_WINDOW_MAX_BYTES stored in all (each chunk was already capped when it came); those only
  // before it (the lead's) to SESSION_WINDOW_LEAD_BYTES more, the newest of them first.
  let held = 0;
  const kept = rows.filter((r) => r.toMs >= fromAbs).slice(0, SESSION_WINDOW_MAX_CHUNKS).filter((r) => (held += r.bytes) <= SESSION_WINDOW_MAX_BYTES);
  let leadHeld = 0;
  const before = rows
    .filter((r) => r.toMs < fromAbs)
    .slice(-SESSION_WINDOW_LEAD_CHUNKS)
    .reverse()
    .filter((r) => (leadHeld += r.bytes) <= SESSION_WINDOW_LEAD_BYTES)
    .reverse();
  const tape = await tapeBytesAll([...before, ...kept]);
  const chunks = tape.map((b) => readTape(b) as LooseReplay | null).filter((r): r is LooseReplay => r !== null);
  const replay = assembleWindow(chunks, fromAbs, toAbs, range ? range.fromMs : -Infinity, false, withLead ? WINDOW_LEAD_MS : 0);
  if (!replay) return null;
  // The settings it names put back in (a window goes to the studio and to cuts whole), after joining and
  // only where they change, never past the cut's size in all: a tape naming a big value over and over
  // can't make the server build something huge. The lead's too (its plugins' settings, never drawn).
  const values = await settingsValues(userId, tapeRefs([...(replay.lead ?? []), ...replay.frames]).rl);
  // A lead naming more than a little: left off (it only warms the plugins up), never a reason to refuse the window.
  if (replay.lead && putSettings(replay.lead, values) > SESSION_CUT_MAX_BYTES / 4) delete replay.lead;
  const added = putSettings(replay.frames, values);
  if (added > SESSION_CUT_MAX_BYTES) {
    log.warn('replay-session.window-settings-too-big', { userId, sessionId: id, added });
    return 'too-big';
  }
  return { replay, from: w.from, to: w.to, row };
}

export type SessionCut = { ok: true; clipId: number } | { ok: false; status: number; error: string };

const fmtClock = (ms: number) => {
  const s = Math.floor(ms / 1000);
  const h = Math.floor(s / 3600);
  const m = Math.floor((s % 3600) / 60);
  const sec = String(s % 60).padStart(2, '0');
  return h ? `${h}:${String(m).padStart(2, '0')}:${sec}` : `${m}:${sec}`;
};

/**
 * Cuts a stretch of one of your sessions into a replay of its own: a private clip row with its scene
 * replay, so the studio opens it, sequences use it and it outlives the session. Never posted anywhere.
 */
export async function cutSession(userId: number, id: number, from: number, to: number, title: string | null, madeBy: number | null = null, range: ShareRange | null = null): Promise<SessionCut> {
  const w = await sessionWindow(userId, id, from, to, range);
  if (w === 'too-big') return { ok: false, status: 413, error: 'That stretch is too busy to keep whole. Try a shorter one.' };
  if (!w) return { ok: false, status: 404, error: 'Nothing recorded there' };
  const gz = gzipSync(Buffer.from(JSON.stringify(w.replay)));
  // The shared images it names stay as long as the clip does.
  await keepImages(tapeRefs(w.replay.frames).img);
  if (gz.length > SESSION_CUT_MAX_BYTES) return { ok: false, status: 413, error: 'That stretch is too busy to keep whole. Try a shorter one.' };
  const base = range ? range.fromMs : w.row.startedAt.getTime();
  const fromAbs = base + w.from;
  const text = `${sessionName(w.row.raid)}, ${fmtClock(w.from)} to ${fmtClock(w.to)}`;
  const made: SessionCut = await db.transaction(async (tx) => {
    await tx.execute(sql`select pg_advisory_xact_lock(hashtext('replay-session-cut'), ${userId})`);
    const [{ n }] = await tx
      .select({ n: sql<number>`count(*)::int` })
      .from(clips)
      .where(and(eq(clips.userId, userId), eq(clips.status, 'session')));
    if (n >= SESSION_CUTS_MAX) return { ok: false as const, status: 409, error: `You can keep ${SESSION_CUTS_MAX} cuts from sessions. Delete one first.` };
    const [clip] = await tx
      .insert(clips)
      .values({
        userId,
        accountId: w.row.accountId,
        clanId: null,
        moments: [{ key: `session:${id}:${fromAbs}`, kind: 'manual', text, at: fromAbs, eventId: null }],
        saveAt: new Date(base + w.to),
        status: 'session',
        title: title?.trim().slice(0, 80) || null,
        // A mod's cut is the owner's clip, credited to the mod (lib/recordingRules).
        clippedBy: madeBy != null && madeBy !== userId ? madeBy : null,
      })
      .returning({ id: clips.id });
    await tx.insert(clipReplays).values({
      clipId: clip.id,
      tokenHash: createHash('sha256').update(randomBytes(24)).digest('hex'),
      data: gz,
      bytes: gz.length,
      ticks: w.replay.frames.length,
      uploadedAt: new Date(),
      // Cut from a recording uploaded from a file: the clip carries the mark (never proof).
      source: isFromFile(w.row.source) ? FILE_SOURCE : null,
    });
    return { ok: true as const, clipId: clip.id };
  });
  // The stretch's voice goes with it (lib/voice): its own copy, so it outlives the session. Best effort.
  if (made.ok) await copyVoiceToClip(userId, id, made.clipId, fromAbs, base + w.to).catch((e: unknown) => console.error('[replay-session] voice copy', e));
  return made;
}

export async function deleteSession(userId: number, id: number): Promise<boolean> {
  // Its audio's objects now, not at the next sweep.
  await deleteSessionVoice(userId, id).catch((e: unknown) => console.error('[replay-session] voice delete', e));
  const { gone, keys } = await db.transaction(async (tx) => {
    const [own] = await tx
      .select({ id: replaySessions.id })
      .from(replaySessions)
      .where(and(eq(replaySessions.id, id), eq(replaySessions.userId, userId)))
      .for('update');
    if (!own) return { gone: false, keys: [] as string[] };
    const keys = await tapeKeysOf(tx, [id]);
    await tx.delete(replaySessions).where(and(eq(replaySessions.id, id), eq(replaySessions.userId, userId)));
    return { gone: true, keys };
  });
  // Its tape in the private bucket goes once the rows are gone.
  await deleteTape(keys);
  return gone;
}

/**
 * The daily cleanup (cron/media-retention): sessions started more than 90 days ago go, chunks with
 * them. Clips cut from a session are rows of their own and stay. In batches, so one run stays short.
 */
export async function purgeOldSessions(now: Date, opts: { dryRun?: boolean; batch?: number } = {}): Promise<{ sessions: number; bytes: number }> {
  const cutoff = new Date(now.getTime() - SESSION_RETENTION_MS);
  const due = await db
    .select({ id: replaySessions.id, bytes: replaySessions.bytes })
    .from(replaySessions)
    .where(lt(replaySessions.startedAt, cutoff))
    .limit(opts.batch ?? 500);
  const bytes = due.reduce((t, r) => t + r.bytes, 0);
  if (!opts.dryRun && due.length) {
    const keys = await db.transaction(async (tx) => {
      const ids = due.map((r) => r.id);
      const keys = await tapeKeysOf(tx, ids);
      await tx.delete(replaySessions).where(and(inArray(replaySessions.id, ids), lt(replaySessions.startedAt, cutoff)));
      return keys;
    });
    // And their tape in the private bucket.
    await deleteTape(keys);
  }
  return { sessions: due.length, bytes };
}

/**
 * Every stored chunk of one session in order, unpacked (for the owner's download of the original,
 * lib/recordingAccess). One at a time, so a 4-hour session never sits in memory whole. Its owner's id.
 */
export async function* sessionChunksInOrder(ownerId: number, id: number): AsyncGenerator<{ seq: number; bytes: Buffer }> {
  const row = await ownSession(ownerId, id);
  if (!row) return;
  const seqs = await db.select({ seq: replaySessionChunks.seq }).from(replaySessionChunks).where(eq(replaySessionChunks.sessionId, id)).orderBy(asc(replaySessionChunks.fromMs), asc(replaySessionChunks.seq));
  for (const { seq } of seqs) {
    const b = await sessionChunk(ownerId, id, seq);
    if (b) yield { seq, bytes: b };
  }
}
