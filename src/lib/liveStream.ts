import { randomBytes } from 'node:crypto';
import { gunzipSync, gzipSync } from 'node:zlib';
import { and, asc, desc, eq, gte, inArray, isNotNull, isNull, lt, lte, or, sql } from 'drizzle-orm';

import { db } from '@/db';
import { accounts, clanMemberships, eventParticipants, players, replaySessions, replayLiveSuspensions, replayStreamBatches, replayStreams, replayStreamSignals, replayStreamViewers, users } from '@/db/schema';
import { parseReplay } from '@/lib/clipReplay';
import { log } from '@/lib/logger';
import { liveLowLatencyOn } from '@/lib/clipRules';
import { liveNextPayload, liveNoticePayload, liveRevokePayload } from '@/lib/push/liveWire';
import { pushEnabled } from '@/lib/serverInfo';
import { getNotifyPrefs } from '@/lib/notifyPrefsStore';
import { chatShown, filterChatKinds } from '@/lib/chatShowRules';
import { hiddenGroups, sanitizeLive, scrubPrivate } from '@/lib/replay3d/privacy';
import { noteTapeAssets, settingsHiders, settingsValues, type AssetNeed } from '@/lib/replayAssets';
import { putSettings, SETTINGS_REFS_MAX, tapeRefs } from '@/lib/replayAssetRules';
import { readTape } from '@/lib/tapeCodec';
import { batchHidden, batchPaused, livePaused, pauseOverdue, trailAfter } from '@/lib/reelBrowseRules';
import { batchSignals, mayRegisterSignal, MAX_SIGNALS_PER_STREAM } from '@/lib/liveGroupRules';
import { noteOverlayGaps } from '@/lib/overlayGaps';
import { overlaysNotDrawn } from '@/lib/replay3d/overlays/overlayMap';
import { assembleWindow, type LooseReplay } from '@/lib/replaySessionRules';
import {
  LIVE_BATCH_MAX_BYTES,
  LIVE_IDLE_MS,
  LIVE_JOIN_BACK_MS,
  LIVE_JOIN_WINDOW_MS,
  LIVE_STREAMS_PER_DAY,
  LIVE_VIEWER_TTL_MS,
  LIVE_WINDOW_MAX_BATCHES,
  batchSummary,
  canWatch,
  feedPicks,
  liveGate,
  listable,
  readLiveVisibility,
  keyMissing,
  ringDrop,
  streamLive,
  streamOver,
  joinChatFrom,
  leadFromSeq,
  windowPlan,
  type FeedCursor,
  type LiveToken,
  type LiveVisibility,
} from '@/lib/liveStreamRules';
import { suspended, suspendedMessage } from '@/lib/liveModRules';
import { KEEP_END_GRACE_MS, keepStopNote, readKeepStop } from '@/lib/liveKeepRules';
import { replayShareFor } from '@/lib/liveReplayRules';

/**
 * Live streams, the database half (lib/liveStreamRules has the rules). Batches come from the plugin
 * (POST /api/plugin/replay with a live token) into a short ring per stream in Postgres, so every
 * site copy on every box serves the same stream: viewers poll (/api/live/<key>), nothing is held in
 * one process's memory. The delay is applied here, on every read.
 */

/** `keep`: the stream is being saved as the streamer's recording, so Reel need not upload its own (lib/liveKeep). */
export type BatchStore = { ok: true; key: string; dup: boolean; need: AssetNeed; keep: boolean; visibility: string } | { ok: false; status: number; error: string };

/**
 * A kept stream's batch as the recording keeps it (lib/liveKeep): a copy of what Reel sent, scrubbed by the
 * recording rules (scrubPrivate with World Hider as the stream last said, the recording chat rules), its plugin
 * settings left as references as in any recording. Gzipped JSON, as the ring's own copy.
 */
function recordingCopy(parsed: LooseReplay, hider: boolean | null, hiderOf: (h: string) => boolean | null, show: ReturnType<typeof chatShown>): Buffer {
  const frames = structuredClone(parsed.frames) as unknown[][];
  scrubPrivate(frames, hider, hiderOf, show.private);
  filterChatKinds(frames, show);
  return gzipSync(Buffer.from(JSON.stringify({ ...parsed, frames })));
}

const newKey = () => randomBytes(16).toString('base64url');

/**
 * Adds one batch. The first to land (they travel on several threads) opens the stream with the
 * person's visibility and delay as they stand; a batch already held answers ok again; the plugin's
 * last one ends it. Opening a stream ends any other of the same character still running.
 */
/**
 * Whether one of the streamer's hidden interfaces was open as each recent batch ended (sanitizeLive), by stream
 * then seq: the next batch starts from it. Only this process's; a batch whose one before it isn't held here
 * starts as open (fail closed: its hovered item and menu go blank until its `wo` says otherwise).
 */
const hiddenOpenBySeq = new Map<number, Map<number, boolean | null>>();
function hiddenOpenAfter(streamId: number, seq: number): boolean | null {
  return hiddenOpenBySeq.get(streamId)?.get(seq) ?? null;
}
function noteHiddenOpen(streamId: number, seq: number, open: boolean | null): void {
  let m = hiddenOpenBySeq.get(streamId);
  if (!m) {
    if (hiddenOpenBySeq.size > 500) hiddenOpenBySeq.clear();
    hiddenOpenBySeq.set(streamId, (m = new Map()));
  }
  m.set(seq, open);
  for (const k of m.keys()) if (k < seq - 20) m.delete(k);
}

export async function storeLiveBatch(t: LiveToken, userId: number, accountId: number, clanId: number | null, gz: Buffer, now = Date.now(), region: number | null = null): Promise<BatchStore> {
  if (gz.length === 0 || gz.length > LIVE_BATCH_MAX_BYTES) return { ok: false, status: 413, error: 'Batch too large' };
  // A v2 tape (lib/reelTape). The ring keeps it as frames (v1 JSON): every viewer's read takes ticks out of
  // it, and it is gone within minutes, so it is never stored as sent.
  const parsed = readTape(gz) as LooseReplay | null;
  if (!parsed) return { ok: false, status: 400, error: 'Not a replay' };
  const refs = tapeRefs(parsed.frames);
  if (refs.rlFrames > SETTINGS_REFS_MAX) return { ok: false, status: 400, error: 'Too many settings references' };
  const sum = batchSummary(parsed.frames, t, now);
  if (typeof sum === 'string') return { ok: false, status: 400, error: sum };
  const hidden = batchHidden(parsed.frames) === true;
  // Logged out or hopping (pause ticks, `pz`): still live, the Live now card says Paused; past the grace it ends.
  const paused = batchPaused(parsed.frames);
  // The party and instance hashes (`grp`), read before the viewers' scrub drops them: co-stream matching only.
  const signals = hidden ? null : batchSignals(parsed.frames);
  // And the RuneLite overlays it showed that the site doesn't redraw yet (the streamer's own note; never to viewers).
  const gaps = overlaysNotDrawn(parsed.frames);
  // The interfaces the streamer keeps from viewers (read each batch: a change applies at once).
  const clips = (await getNotifyPrefs(userId)).clips;
  const hide = hiddenGroups(clips.liveHide);
  // Settings named by reference: the scrub below reads World Hider from the stored ones (one not held counts
  // as on: fail closed), then the values are put in for viewers (who fetch nothing else), only where they
  // change; one not held is left out.
  const settings = await settingsValues(userId, refs.rl);
  const hiders = await settingsHiders(userId, refs.rl);

  let opened = false;
  const out = await db.transaction(async (tx) => {
    await tx.execute(sql`select pg_advisory_xact_lock(hashtext('replay-stream'), ${userId})`);
    let [s] = await tx
      .select({ id: replayStreams.id, key: replayStreams.key, accountId: replayStreams.accountId, endedAt: replayStreams.endedAt, delayMs: replayStreams.delayMs, firstMs: replayStreams.firstMs, worldHider: replayStreams.worldHider, trail: replayStreams.activityTrail, visibility: replayStreams.visibility, keep: replayStreams.publicReplay, keepSeq: replayStreams.keepSeq, keepStop: replayStreams.keepStop, keepEndedAt: replayStreams.keepEndedAt })
      .from(replayStreams)
      .where(and(eq(replayStreams.userId, userId), eq(replayStreams.clientKey, t.startMs)))
      .limit(1);
    if (!s) {
      const [{ n }] = await tx
        .select({ n: sql<number>`count(*)::int` })
        .from(replayStreams)
        .where(and(eq(replayStreams.userId, userId), gte(replayStreams.createdAt, new Date(now - 86_400_000))));
      if (n >= LIVE_STREAMS_PER_DAY) return { ok: false as const, status: 429, error: 'Too many streams today' };
      // Platform staff suspended their live (lib/liveStaff): no new stream until it runs out.
      const [hold] = await tx.select({ until: replayLiveSuspensions.until }).from(replayLiveSuspensions).where(eq(replayLiveSuspensions.userId, userId)).limit(1);
      if (suspended(hold, now)) return { ok: false as const, status: 403, error: suspendedMessage(hold!.until) };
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
          // The title they set as their default in Your studio (lib/clipRules liveTitle); none, the default name.
          title: prefs.clips.liveTitle || null,
          // "Keep a replay" from the start when the streamer set it as their default (lib/liveKeep), where it can be shared.
          publicReplay: prefs.clips.liveKeep && replayShareFor({ visibility: prefs.clips.liveVis, clanId }) != null,
          startedAt: new Date(t.startMs),
          firstMs: sum.fromMs,
          lastMs: sum.toMs,
          lastSeenAt: new Date(now),
        })
        .returning({ id: replayStreams.id, key: replayStreams.key, accountId: replayStreams.accountId, endedAt: replayStreams.endedAt, delayMs: replayStreams.delayMs, firstMs: replayStreams.firstMs, worldHider: replayStreams.worldHider, trail: replayStreams.activityTrail, visibility: replayStreams.visibility, keep: replayStreams.publicReplay, keepSeq: replayStreams.keepSeq, keepStop: replayStreams.keepStop, keepEndedAt: replayStreams.keepEndedAt });
    }
    if (s.accountId !== accountId) return { ok: false as const, status: 410, error: 'Another character’s stream' };
    // Batches travel on several threads: one sent before the last may land just after it.
    if (s.endedAt && now - s.endedAt.getTime() > 15_000) return { ok: false as const, status: 409, error: 'Stream ended' };
    // Made fit for viewers before it is kept: only the HUD fields viewers are sent, the hidden interfaces closed,
    // no private messages, and no world number unless World Hider was seen off (kept on the stream: a batch
    // without the plugin settings goes by the last that had them) (lib/replay3d/privacy). Then only the chat
    // the streamer shows on a stream like this one (lib/chatShowRules), whatever the plugin sent.
    const show = chatShown(clips.liveChat, readLiveVisibility(s.visibility));
    // Kept (lib/liveKeep): the recording's own copy, from what Reel sent, by the recording rules (as a Reel recording
    // keeps it: the owner's recording, filtered for anyone else when read), before the viewers' scrub below.
    const keeping = s.keep && !s.keepStop && !s.keepEndedAt;
    const rec = keeping ? recordingCopy(parsed, s.worldHider, (h) => hiders.get(h) ?? null, chatShown(clips.recChat, 'rec')) : null;
    const scrub = sanitizeLive(parsed.frames as unknown[], hide, s.worldHider, (h) => hiders.get(h) ?? null, hide.size ? hiddenOpenAfter(s.id, t.seq - 1) : false, show.private);
    if (hide.size) noteHiddenOpen(s.id, t.seq, scrub.hiddenOpen);
    if (filterChatKinds(parsed.frames as unknown[], show)) scrub.changed = true;
    putSettings(parsed.frames, settings);
    const data = gzipSync(Buffer.from(JSON.stringify(parsed)));
    if (data.length > LIVE_BATCH_MAX_BYTES) return { ok: false as const, status: 413, error: 'Batch too large' };
    if (scrub.hider !== s.worldHider) await tx.update(replayStreams).set({ worldHider: scrub.hider }).where(eq(replayStreams.id, s.id));
    const put = await tx
      .insert(replayStreamBatches)
      .values({ streamId: s.id, seq: t.seq, fromMs: sum.fromMs, toMs: sum.toMs, key: t.key, bytes: data.length, data, rec })
      .onConflictDoNothing()
      .returning({ seq: replayStreamBatches.seq });
    if (!put.length) return { ok: true as const, key: s.key, dup: true, streamId: s.id, delayMs: s.delayMs, keep: false, kept: keeping, visibility: s.visibility };
    for (const [kind, hash] of [['party', signals?.party], ['inst', signals?.inst]] as const) {
      if (!hash) continue;
      // Client-supplied: a known hash only extends its times; a new one only under the stream's and the person's caps.
      const held = await tx
        .select({ kind: replayStreamSignals.kind, hash: replayStreamSignals.hash })
        .from(replayStreamSignals)
        .where(eq(replayStreamSignals.streamId, s.id))
        .limit(MAX_SIGNALS_PER_STREAM + 1);
      if (!held.some((h) => h.kind === kind && h.hash === hash)) {
        const [{ n }] = await tx
          .select({ n: sql<number>`count(*)::int` })
          .from(replayStreamSignals)
          .where(and(eq(replayStreamSignals.userId, userId), gte(replayStreamSignals.createdAt, new Date(now - 3_600_000))));
        if (!mayRegisterSignal(held.length, n)) continue;
      }
      await tx
          .insert(replayStreamSignals)
          .values({ streamId: s.id, userId, kind, hash, firstMs: sum.fromMs, lastMs: sum.toMs })
          .onConflictDoUpdate({
            target: [replayStreamSignals.streamId, replayStreamSignals.kind, replayStreamSignals.hash],
            set: { firstMs: sql`least(${replayStreamSignals.firstMs}, ${sum.fromMs})`, lastMs: sql`greatest(${replayStreamSignals.lastMs}, ${sum.toMs})` },
          });
    }
    // Where the streamer is (the Live tab's "doing what"), at this batch's newest tick: read back only as of the delay.
    // Hidden (Be right back) and paused (logged out, hopping) say nothing; the region the Reel sent otherwise.
    const trail = trailAfter(s.trail, { paused, hidden, region }, sum.toMs);
    await tx
      .update(replayStreams)
      .set({
        firstMs: sql`least(${replayStreams.firstMs}, ${sum.fromMs})`,
        lastMs: sql`greatest(${replayStreams.lastMs}, ${sum.toMs})`,
        lastSeenAt: new Date(now),
        ...(trail ? { activityTrail: trail } : {}),
        ...(t.end || (paused && pauseOverdue(trail, sum.toMs)) ? { endedAt: new Date(now) } : {}),
      })
      .where(eq(replayStreams.id, s.id));
    // The ring, after every batch (key or not): what no viewer can need any more goes, and it never
    // passes its byte cap. A stream sending no key batches is ended: nobody could join it.
    const ring = await tx
      .select({ seq: replayStreamBatches.seq, fromMs: replayStreamBatches.fromMs, toMs: replayStreamBatches.toMs, key: replayStreamBatches.key, bytes: replayStreamBatches.bytes })
      .from(replayStreamBatches)
      .where(eq(replayStreamBatches.streamId, s.id));
    // Kept (lib/liveKeep): what isn't saved yet stays until it is (not once saving has stopped).
    const drop = ringDrop(ring, now, s.delayMs, undefined, s.keep && !s.keepStop ? s.keepSeq : null);
    if (drop.length) await tx.delete(replayStreamBatches).where(and(eq(replayStreamBatches.streamId, s.id), inArray(replayStreamBatches.seq, drop)));
    if (keyMissing(ring, Math.min(s.firstMs, sum.fromMs))) {
      await tx.update(replayStreams).set({ endedAt: new Date(now) }).where(eq(replayStreams.id, s.id));
      // Nobody can join it: none of it is kept (batches still in flight land and go the same way).
      await tx.delete(replayStreamBatches).where(eq(replayStreamBatches.streamId, s.id));
      return { ok: false as const, status: 409, error: 'No key batch' };
    }
    return { ok: true as const, key: s.key, dup: false, streamId: s.id, delayMs: s.delayMs, keep: s.keep && !s.keepStop, kept: keeping, visibility: s.visibility };
  });
  // A stream starting tidies the rest (the daily cron does too): quiet streams end, played-out rings go.
  if (opened) void purgeStreams(new Date(now)).catch((e: unknown) => log.warn('live-stream.purge-failed', { message: (e as Error).message }));
  if (!out.ok) return out;
  if (!out.dup && gaps.length) await noteOverlayGaps({ stream: out.streamId }, userId, gaps).catch((e: unknown) => log.warn('overlay-gaps.note-fail', { message: (e as Error).message }));
  // Watch pages on the push socket hear of it (lib/push/liveRoom): after the commit, never holding the reply up.
  if (!out.dup && pushEnabled()) {
    const notice = liveNoticePayload({ streamId: out.streamId, seq: t.seq, fromMs: sum.fromMs, toMs: sum.toMs, key: t.key, end: !!t.end, delayMs: out.delayMs });
    void db.execute(sql`select pg_notify('anvil_push', ${notice})`).catch((e: unknown) => log.warn('live-stream.notify-failed', { message: (e as Error).message }));
  }
  // The streamer's own tools on their platform (lib/streamTools): the batch's game messages, as scrubbed for
  // viewers above, fold into the stream's tally and the overlay is nudged. After the reply, never holding it up.
  if (!out.dup) {
    const frames = parsed.frames as unknown[];
    void import('@/lib/streamTools/db').then((m) => m.foldLiveBatch(userId, out.streamId, frames)).catch((e: unknown) => log.warn('stream-tools.fold-failed', { message: (e as Error).message }));
  }
  // Kept (lib/liveKeep): each key batch saves the whole chunks before it; the end saves the rest once its late
  // batches have landed. After the reply, never holding it up.
  if (out.keep && !out.dup && (t.key || t.end)) {
    const streamId = out.streamId;
    void import('@/lib/liveKeep').then((m) => m.flushKeep(streamId)).catch((e: unknown) => log.warn('live-keep.flush-failed', { message: (e as Error).message }));
  }
  if (!out.dup && t.end) {
    const streamId = out.streamId;
    setTimeout(() => void import('@/lib/liveKeep').then((m) => m.finishKeep(streamId)).catch((e: unknown) => log.warn('live-keep.finish-failed', { message: (e as Error).message })), Math.max(KEEP_END_GRACE_MS, out.delayMs) + 1_000).unref?.();
  }
  // A stream that just opened tells its followers (lib/liveFollow): after the reply, never holding it up.
  if (opened) void import('@/lib/liveFollow').then((m) => m.alertFollowers(out.key, now)).catch((e: unknown) => log.warn('live-follow.alert-failed', { message: (e as Error).message }));
  // And the pages still on this character's earlier streams (ended, or just ended by this one) hear there is a
  // new one: each asks the site whether it may watch it (lib/liveNext), so nothing about it goes out here.
  if (opened && pushEnabled()) void tellEarlierStreams(accountId, out.streamId, now).catch((e: unknown) => log.warn('live-stream.next-failed', { message: (e as Error).message }));
  // Only now, the batch kept: what it names is marked seen, and what the site lacks is asked for.
  let need: AssetNeed = { img: [], rl: [] };
  try {
    need = await noteTapeAssets(userId, refs, now);
  } catch (err) {
    log.warn('replay-assets.note-fail', { userId }, err);
  }
  return { ok: true, key: out.key, dup: out.dup, need, keep: out.kept, visibility: out.visibility };
}

/** How far back a character's earlier streams hear of a new one (pages left on the ended card). */
export const LIVE_NEXT_BACK_MS = 6 * 3_600_000;

/** The character's earlier streams heard from in the last LIVE_NEXT_BACK_MS, told a new one opened (lib/push/liveRoom next). */
export async function tellEarlierStreams(accountId: number, newStreamId: number, now = Date.now()): Promise<number[]> {
  const rows = await db
    .select({ id: replayStreams.id })
    .from(replayStreams)
    .where(and(eq(replayStreams.accountId, accountId), lt(replayStreams.id, newStreamId), gte(replayStreams.lastSeenAt, new Date(now - LIVE_NEXT_BACK_MS))))
    .orderBy(desc(replayStreams.id))
    .limit(20);
  const ids = rows.map((r) => r.id);
  if (ids.length) await db.execute(sql`select pg_notify('anvil_push', ${liveNextPayload(ids)})`);
  return ids;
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

/** A stream by its row id (same shape as streamByKey); null when there is none. */
export async function streamById(id: number): Promise<StreamRow | null> {
  const [row] = await db
    .select({ s: replayStreams, rsn: accounts.rsn, pBanned: players.banned, uBanned: users.banned })
    .from(replayStreams)
    .innerJoin(accounts, eq(accounts.id, replayStreams.accountId))
    .innerJoin(players, eq(players.id, accounts.playerId))
    .innerJoin(users, eq(users.id, replayStreams.userId))
    .where(eq(replayStreams.id, id))
    .limit(1);
  return row ? { ...row.s, rsn: row.rsn, ownerHidden: row.pBanned || row.uBanned } : null;
}

/**
 * A PUBLIC stream by its streamer's character name, the readable address /live/<name>
 * (lib/liveViewerRules livePath). One namespace only: a character name, and only a verified character
 * the streamer holds (accounts.rsn_normalized is unique, so a name is one character, never a clan's or
 * a space's slug that someone else could pick). Only a public stream answers here, never a clan or link
 * one (those are found by their key alone); that character's newest still running or just ended (it may
 * be playing out its delay). Null when none.
 */
export async function streamByName(name: string, now = Date.now()): Promise<StreamRow | null> {
  const rsnKey = name.replace(/-/g, ' ').trim().toLowerCase().replace(/[\s_]+/g, ' ');
  const [row] = await db
    .select({ s: replayStreams, rsn: accounts.rsn, pBanned: players.banned, uBanned: users.banned })
    .from(replayStreams)
    .innerJoin(accounts, eq(accounts.id, replayStreams.accountId))
    .innerJoin(players, eq(players.id, accounts.playerId))
    .innerJoin(users, eq(users.id, replayStreams.userId))
    // clan-scope: global -- a streamer's own public streams, by their verified character's name.
    .where(
      and(
        eq(replayStreams.visibility, 'public'),
        gte(replayStreams.lastSeenAt, new Date(now - LIVE_IDLE_MS - 10 * 60_000)),
        eq(accounts.rsnNormalized, rsnKey),
        isNotNull(accounts.verifiedAt),
        eq(users.playerId, accounts.playerId),
      ),
    )
    .orderBy(desc(replayStreams.startedAt))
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
  /** Logged out or hopping worlds as of the delay (still live: it resumes in this stream). */
  paused: boolean;
  viewers: number;
  /** The streamer's own recording of the same stretch (only ever told to the streamer): the stream as it kept itself first. */
  sessionId: number | null;
  /** The streamer only: "Keep a replay" (lib/liveKeep): on, something saved, and why saving stopped early. */
  keep?: { on: boolean; saved: boolean; stop: string | null };
  /** Low latency (the streamer's setting, at No delay only): viewers keep a buffer of about a second. */
  lowLatency: boolean;
  /** The streamer's title for it (drizzle/0384, lib/replayTitleRules), null for none. Plain text. */
  title: string | null;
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
  let keep: StreamState['keep'];
  if (opts.own) {
    const over = streamOver({ endedAt: ended, lastSeenAt: lastSeen, lastMs: s.lastMs, delayMs: s.delayMs }, now);
    // Stopped: its kept replay is closed (and shared) now, not at the next cleanup (lib/liveKeep).
    if (over && !s.keepEndedAt && (s.publicReplay || s.keepSessionId != null)) await (await import('@/lib/liveKeep')).finishKeep(s.id, now).catch((e: unknown) => log.warn('live-keep.finish-failed', { message: (e as Error).message }));
    const [k] = await db.select({ id: replayStreams.keepSessionId, stop: replayStreams.keepStop, on: replayStreams.publicReplay }).from(replayStreams).where(eq(replayStreams.id, s.id)).limit(1);
    const stop = readKeepStop(k?.stop);
    keep = { on: !!k?.on, saved: k?.id != null, stop: stop && keepStopNote(stop, (await getNotifyPrefs(s.userId)).clips.longSessions) };
    // The stream as it saved itself first: it holds all of the stream.
    sessionId = k?.id ?? null;
  }
  if (opts.own && sessionId == null) {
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
    paused: livePaused({ trail: s.activityTrail, delayMs: s.delayMs }, now),
    viewers,
    sessionId,
    ...(keep ? { keep } : {}),
    lowLatency: s.delayMs === 0 && liveLowLatencyOn((await getNotifyPrefs(s.userId)).clips),
    title: s.title ?? null,
    now,
  };
}

/**
 * A stretch of a stream [from, to] (epoch ms) as one replay, the shape /api/replays/:id answers,
 * never past the delay. Null when nothing is held there yet.
 */
export async function streamWindow(s: StreamRow, from: number, to: number, now = Date.now(), leadMs = 0): Promise<LooseReplay | null> {
  const gate = Math.min(s.lastMs, liveGate(now, s.delayMs));
  const ring = await db
    .select({ seq: replayStreamBatches.seq, fromMs: replayStreamBatches.fromMs, toMs: replayStreamBatches.toMs, key: replayStreamBatches.key, bytes: replayStreamBatches.bytes })
    .from(replayStreamBatches)
    .where(eq(replayStreamBatches.streamId, s.id));
  const plan = windowPlan(ring, from, to, gate);
  if (!plan) return null;
  // A viewer's stretch (`leadMs`): the batches before it too, for its lead (the plugin redraws' memory), within the batch cap.
  const fromSeq = leadMs > 0 ? leadFromSeq(ring, plan, leadMs, gate) : plan.fromSeq;
  const rows = await db
    .select({ data: replayStreamBatches.data })
    .from(replayStreamBatches)
    .where(and(eq(replayStreamBatches.streamId, s.id), gte(replayStreamBatches.seq, fromSeq), lte(replayStreamBatches.fromMs, plan.to)))
    .orderBy(asc(replayStreamBatches.seq))
    .limit(LIVE_WINDOW_MAX_BATCHES);
  const batches = rows.map((r) => parseReplay(r.data) as LooseReplay | null).filter((r): r is LooseReplay => r !== null);
  return assembleWindow(batches, plan.from, plan.to, -Infinity, false, leadMs);
}

/** One batch of the live feed: only the ticks the viewer hasn't had, never past the delay. */
export interface FeedBatch {
  seq: number;
  key: boolean;
  /** A batch before this one never came (lib/liveStreamRules feedPicks). */
  gap: boolean;
  frames: unknown[][];
  looks?: Record<string, unknown>;
}

/** What a viewer polling the live feed gets: the stream's state, and the ticks that came since its cursor. */
export interface StreamFeed {
  edgeMs: number;
  firstMs: number;
  live: boolean;
  over: boolean;
  delayMs: number;
  /** Null unless the viewer asked to be counted this time. */
  viewers: number | null;
  now: number;
  /** Where the viewer stands after this answer (null: nothing held yet). */
  cursor: FeedCursor | null;
  /** On joining: the stretch just behind the delayed edge as one replay, from the key batch before it. */
  join?: LooseReplay | null;
  batches?: FeedBatch[];
}

const framesOf = (r: LooseReplay | null): unknown[][] => (r && Array.isArray(r.frames) ? r.frames.filter((f) => Array.isArray(f) && typeof f[0] === 'number') : []);

/**
 * The live feed (GET /api/live/<key>/feed), asked about every 1.2 s by each viewer, so kept small:
 * joining (no cursor) hands the last few seconds before the delayed edge as one replay; after that,
 * only the ticks since the viewer's cursor, read from the few batches after it. The delay is applied
 * here on every read.
 */
export async function streamFeed(s: StreamRow, q: { cursor: FeedCursor | null; viewer: string | null; leadMs?: number }, now = Date.now()): Promise<StreamFeed> {
  const gate = Math.min(s.lastMs, liveGate(now, s.delayMs));
  const ended = s.endedAt?.getTime() ?? null;
  const lastSeen = s.lastSeenAt.getTime();
  const base = {
    edgeMs: gate,
    firstMs: s.firstMs,
    live: streamLive(ended, lastSeen, now),
    over: streamOver({ endedAt: ended, lastSeenAt: lastSeen, lastMs: s.lastMs, delayMs: s.delayMs }, now),
    delayMs: s.delayMs,
    viewers: q.viewer ? await touchViewer(s.id, q.viewer, now) : null,
    now,
  };
  if (!q.cursor) {
    const ring = await db
      .select({ seq: replayStreamBatches.seq, fromMs: replayStreamBatches.fromMs, toMs: replayStreamBatches.toMs, key: replayStreamBatches.key, bytes: replayStreamBatches.bytes })
      .from(replayStreamBatches)
      .where(eq(replayStreamBatches.streamId, s.id));
    const plan = windowPlan(ring, gate - LIVE_JOIN_BACK_MS, gate, gate);
    if (!plan) return { ...base, cursor: null, join: null };
    const leadMs = q.leadMs ?? 0;
    const rows = await db
      .select({ seq: replayStreamBatches.seq, fromMs: replayStreamBatches.fromMs, data: replayStreamBatches.data })
      .from(replayStreamBatches)
      .where(and(eq(replayStreamBatches.streamId, s.id), gte(replayStreamBatches.seq, Math.min(joinChatFrom(ring, plan, gate), leadMs > 0 ? leadFromSeq(ring, plan, leadMs, gate) : Infinity)), lte(replayStreamBatches.fromMs, plan.to)))
      .orderBy(asc(replayStreamBatches.seq))
      .limit(LIVE_WINDOW_MAX_BATCHES);
    // A viewer's join (`leadMs`) hands the ticks before it as its lead: the plugin redraws warm up on them (never drawn).
    const join = assembleWindow(
      rows.map((r) => parseReplay(r.data) as LooseReplay | null).filter((r): r is LooseReplay => r !== null),
      plan.from,
      plan.to,
      -Infinity,
      false,
      leadMs,
    );
    const lastMs = join ? (join.frames[join.frames.length - 1][0] as number) : null;
    // The batch the last tick handed came from: the newest that starts by it.
    let seq = plan.fromSeq;
    for (const r of rows) if (lastMs != null && r.fromMs <= lastMs) seq = Math.max(seq, r.seq);
    return { ...base, cursor: lastMs != null ? { seq, after: lastMs } : null, join };
  }
  const cursor = q.cursor;
  const ring = await db
    .select({ seq: replayStreamBatches.seq, fromMs: replayStreamBatches.fromMs, toMs: replayStreamBatches.toMs, key: replayStreamBatches.key, createdAt: replayStreamBatches.createdAt })
    .from(replayStreamBatches)
    .where(and(eq(replayStreamBatches.streamId, s.id), gte(replayStreamBatches.seq, cursor.seq), lte(replayStreamBatches.fromMs, gate)));
  const picks = feedPicks(
    ring.map((r) => ({ seq: r.seq, fromMs: r.fromMs, toMs: r.toMs, key: r.key, landedMs: r.createdAt.getTime() })),
    cursor,
    gate,
    now,
  );
  if (!picks.length) return { ...base, cursor, batches: [] };
  const rows = await db
    .select({ seq: replayStreamBatches.seq, data: replayStreamBatches.data })
    .from(replayStreamBatches)
    .where(and(eq(replayStreamBatches.streamId, s.id), inArray(replayStreamBatches.seq, picks.map((p) => p.seq))));
  const data = new Map(rows.map((r) => [r.seq, r.data]));
  const batches: FeedBatch[] = [];
  let at = cursor;
  for (const p of picks) {
    const buf = data.get(p.seq);
    const r = buf ? (parseReplay(buf) as LooseReplay | null) : null;
    const frames = framesOf(r).filter((f) => (f[0] as number) > at.after && (f[0] as number) <= gate);
    if (!frames.length) continue;
    batches.push({ seq: p.seq, key: p.key, gap: p.gap, frames, ...(r?.looks ? { looks: r.looks } : {}) });
    at = { seq: p.seq, after: frames[frames.length - 1][0] as number };
  }
  return { ...base, cursor: at, batches };
}

/**
 * Who may watch these streams may have narrowed (the streamer changed it, a mod banned or timed someone out):
 * their pages on the push socket are let go and ask again, through the stream's whole gate (lib/push/liveRoom
 * revoke). A clan's members leaving is told by migration 0375's trigger.
 */
export async function notifyLiveRevoke(streamIds: number[]): Promise<void> {
  if (!pushEnabled() || !streamIds.length) return;
  await db.execute(sql`select pg_notify('anvil_push', ${liveRevokePayload({ streams: streamIds })})`).catch((e: unknown) => log.warn('live-stream.revoke-failed', { message: (e as Error).message }));
}

/**
 * One kept batch for the push server (api/internal/push/live): its JSON as the ring keeps it (made fit for
 * the stream's audience when it was stored), and whether its streamer is now hidden from everyone else
 * (banned, or hidden by staff: the feed's gate, lib/liveStreamRules canWatch). Null when it isn't held.
 */
export async function liveBatchForPush(streamId: number, seq: number): Promise<{ json: Buffer; hidden: boolean } | null> {
  const [row] = await db
    .select({ data: replayStreamBatches.data, pBanned: players.banned, uBanned: users.banned })
    .from(replayStreamBatches)
    .innerJoin(replayStreams, eq(replayStreams.id, replayStreamBatches.streamId))
    .innerJoin(accounts, eq(accounts.id, replayStreams.accountId))
    .innerJoin(players, eq(players.id, accounts.playerId))
    .innerJoin(users, eq(users.id, replayStreams.userId))
    .where(and(eq(replayStreamBatches.streamId, streamId), eq(replayStreamBatches.seq, seq)))
    .limit(1);
  if (!row) return null;
  try {
    return { json: gunzipSync(row.data, { maxOutputLength: LIVE_BATCH_MAX_BYTES * 64 }), hidden: row.pBanned || row.uBanned };
  } catch {
    return null;
  }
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
    .where(and(scope, isNull(replayStreams.endedAt), isNull(replayStreams.hiddenAt), gte(replayStreams.lastSeenAt, new Date(now - LIVE_IDLE_MS)), inArray(replayStreams.visibility, ['public', 'clan'])))
    .orderBy(desc(replayStreams.startedAt))
    .limit(limit * 2);
  return rows
    .filter((r) => listable({ visibility: readLiveVisibility(r.s.visibility), clanId: r.s.clanId, ownerHidden: r.pBanned || r.uBanned }, place))
    .slice(0, limit)
    .map((r) => ({ key: r.s.key, rsn: r.rsn, startedAt: r.s.startedAt.toISOString(), delayMs: r.s.delayMs, visibility: readLiveVisibility(r.s.visibility) }));
}

/** The newest stream of this person still running (the plugin's You card), or null. */
export async function myLiveStream(userId: number, now = Date.now()): Promise<{ key: string; startedAtMs: number; viewers: number } | null> {
  const [row] = await db
    .select({
      key: replayStreams.key,
      startedAt: replayStreams.startedAt,
      // Who is watching now (the You card's "3 watching"): read only, unlike touchViewer.
      viewers: sql<number>`(select count(*)::int from ${replayStreamViewers} v where v.stream_id = "replay_streams"."id" and v.seen_at >= ${new Date(now - LIVE_VIEWER_TTL_MS).toISOString()}::timestamptz)`,
    })
    .from(replayStreams)
    .where(and(eq(replayStreams.userId, userId), isNull(replayStreams.endedAt), gte(replayStreams.lastSeenAt, new Date(now - LIVE_IDLE_MS))))
    .orderBy(desc(replayStreams.startedAt))
    .limit(1);
  return row ? { key: row.key, startedAtMs: row.startedAt.getTime(), viewers: Number(row.viewers) || 0 } : null;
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
  // Kept replays not closed yet are closed from the ring before it goes (lib/liveKeep).
  await (await import('@/lib/liveKeep')).finishStoppedKeeps(now).catch((e: unknown) => log.warn('live-keep.finish-failed', { message: (e as Error).message }));
  const done = db.select({ id: replayStreams.id }).from(replayStreams).where(or(lt(replayStreams.endedAt, playedOut), lt(replayStreams.lastSeenAt, playedOut)));
  const batches = await db.delete(replayStreamBatches).where(inArray(replayStreamBatches.streamId, done)).returning({ s: replayStreamBatches.streamId });
  await db.delete(replayStreamViewers).where(lt(replayStreamViewers.seenAt, new Date(t - 10 * 60_000)));
  const streams = await db.delete(replayStreams).where(lt(replayStreams.startedAt, new Date(t - 30 * 86_400_000))).returning({ id: replayStreams.id });
  return { ended: ended.length, batches: batches.length, streams: streams.length };
}
