// Clip video storage, the database half: what a person uses, their warnings, keeping a new video, and
// the daily expiry (api/cron/clip-storage). The rules are lib/clipStorageRules; the store is lib/clipVideo.

import { and, desc, eq, gte, inArray, isNotNull, or, sql } from 'drizzle-orm';

import { db } from '@/db';
import { clipRenders, clipReplays, clipStorageState, clips, replayAudioTracks, replaySessions, userNotices, type Clip } from '@/db/schema';
import { storableClip } from '@/lib/clipFit';
import {
  clipGraceOver,
  clipPinAllowed,
  clipStorageNoticeText,
  clipStorageQuota,
  clipUploadVerdict,
  formatClipBytes,
  nextClipStanding,
  pickClipsToExpire,
  type ClipWarnPct,
} from '@/lib/clipStorageRules';
import { clipVideoKeys, storeClipVideo, type ClipVideoDeps } from '@/lib/clipVideo';
import { log } from '@/lib/logger';
import { clipsBucket, delKeys, put } from '@/lib/storage';
import { supporterForUser, supporterForUsers } from '@/lib/supporter';
import { recordingOn } from '@/lib/recordingSwitch';

/** user_notices kind for every clip storage notice; ref_id says which (80, 100, 0 expired, -1 refused, -2 old recordings removed). lib/notices links it to the Clips settings. */
export const CLIP_STORAGE_NOTICE_KIND = 'clip-storage';

/**
 * The real store: lib/clipFit remux, lib/storage put/delete in the PRIVATE clips bucket
 * (S3_CLIPS_BUCKET, lib/storage clipsBucket). Null when there is none (production without it).
 */
export function clipVideoDeps(): ClipVideoDeps | null {
  const bucket = clipsBucket();
  if (!bucket) return null;
  return {
    remux: storableClip,
    put: (key, body, contentType, opts) => put(key, body, contentType, { ...opts, bucket }),
    del: (keys) => delKeys(keys, bucket),
  };
}

/**
 * What a person's stored clip videos add up to, and the part of it that is pinned; and their recorded
 * sessions' tape (replay_sessions.bytes), which shares the budget but never pushes a video out: tape
 * only takes the room videos leave (tapeRoom), its oldest sessions going first.
 */
export interface ClipStorageUsage {
  used: number;
  pinned: number;
  quota: number;
  tape: number;
}

async function usageRows(userIds: number[]): Promise<Map<number, { used: number; pinned: number }>> {
  const out = new Map<number, { used: number; pinned: number }>();
  if (userIds.length === 0) return out;
  const rows = await db
    .select({
      userId: clips.userId,
      used: sql<string>`coalesce(sum(${clips.videoBytes}), 0)`,
      pinned: sql<string>`coalesce(sum(${clips.videoBytes}) filter (where ${clips.pinnedAt} is not null), 0)`,
    })
    .from(clips)
    // clan-scope: global -- a person's own stored clip videos, whatever clan they were posted in.
    .where(and(inArray(clips.userId, userIds), isNotNull(clips.videoKey)))
    .groupBy(clips.userId);
  for (const r of rows) out.set(r.userId, { used: Number(r.used), pinned: Number(r.pinned) });
  // Recorded voice counts too (lib/voice): a session's tracks, and a clip's (pinned with its clip).
  const voice = await db
    .select({
      userId: replayAudioTracks.userId,
      used: sql<string>`coalesce(sum(${replayAudioTracks.bytes}), 0)`,
      pinned: sql<string>`coalesce(sum(${replayAudioTracks.bytes}) filter (where ${clips.pinnedAt} is not null), 0)`,
    })
    .from(replayAudioTracks)
    .leftJoin(clips, eq(clips.id, replayAudioTracks.clipId))
    // clan-scope: global -- a person's own stored voice, like their clip videos above.
    .where(inArray(replayAudioTracks.userId, userIds))
    .groupBy(replayAudioTracks.userId);
  for (const v of voice) {
    const u = out.get(v.userId) ?? { used: 0, pinned: 0 };
    out.set(v.userId, { used: u.used + Number(v.used), pinned: u.pinned + Number(v.pinned) });
  }
  // Replay videos (lib/clipRenders): kept beside the OBS clip, counted the same (pinned with their clip).
  const rendered = await db
    .select({
      userId: clipRenders.userId,
      used: sql<string>`coalesce(sum(${clipRenders.videoBytes}), 0)`,
      pinned: sql<string>`coalesce(sum(${clipRenders.videoBytes}) filter (where ${clips.pinnedAt} is not null), 0)`,
    })
    .from(clipRenders)
    .innerJoin(clips, eq(clips.id, clipRenders.clipId))
    // clan-scope: global -- a person's own replay videos, like their clip videos above.
    .where(and(inArray(clipRenders.userId, userIds), isNotNull(clipRenders.videoKey)))
    .groupBy(clipRenders.userId);
  for (const r of rendered) {
    const u = out.get(r.userId) ?? { used: 0, pinned: 0 };
    out.set(r.userId, { used: u.used + Number(r.used), pinned: u.pinned + Number(r.pinned) });
  }
  // Poster stills (lib/clipPoster): small, counted the same (pinned with their clip), never expired on their own.
  const posters = await db
    .select({
      userId: clips.userId,
      used: sql<string>`coalesce(sum(${clipReplays.posterBytes}), 0)`,
      pinned: sql<string>`coalesce(sum(${clipReplays.posterBytes}) filter (where ${clips.pinnedAt} is not null), 0)`,
    })
    .from(clipReplays)
    .innerJoin(clips, eq(clips.id, clipReplays.clipId))
    // clan-scope: global -- a person's own poster stills, like their clip videos above.
    .where(and(inArray(clips.userId, userIds), isNotNull(clipReplays.posterKey)))
    .groupBy(clips.userId);
  for (const r of posters) {
    const u = out.get(r.userId) ?? { used: 0, pinned: 0 };
    out.set(r.userId, { used: u.used + Number(r.used), pinned: u.pinned + Number(r.pinned) });
  }
  return out;
}

/** One person's recorded tape, in stored bytes. */
async function tapeBytes(userId: number): Promise<number> {
  const [r] = await db
    .select({ n: sql<string>`coalesce(sum(${replaySessions.bytes}), 0)` })
    .from(replaySessions)
    .where(eq(replaySessions.userId, userId));
  return Number(r?.n ?? 0);
}

/** One person's usage and budget (their own Supporter tier; free when it can't be read). */
export async function clipStorageUsage(userId: number): Promise<ClipStorageUsage> {
  const [rows, tier, tape] = await Promise.all([usageRows([userId]), supporterForUser(userId).then((s) => s?.tier.id ?? null).catch(() => null), tapeBytes(userId).catch(() => 0)]);
  const u = rows.get(userId) ?? { used: 0, pinned: 0 };
  return { ...u, quota: clipStorageQuota(tier), tape };
}

/** Room each person's tape was last given, read again every few minutes (a chunk lands every 45 s). */
const roomSeen = new Map<number, { at: number; room: number }>();
const ROOM_FRESH_MS = 5 * 60_000;

/**
 * The room a person's recorded sessions may take: their storage budget less their clip videos (a
 * video always wins over tape). Null when it can't be read (the caller keeps its own cap).
 */
export async function tapeRoom(userId: number, now = Date.now()): Promise<number | null> {
  const hit = roomSeen.get(userId);
  if (hit && now - hit.at < ROOM_FRESH_MS) return hit.room;
  try {
    const [rows, tier] = await Promise.all([usageRows([userId]), supporterForUser(userId).then((s) => s?.tier.id ?? null)]);
    const room = Math.max(0, clipStorageQuota(tier) - (rows.get(userId)?.used ?? 0));
    if (roomSeen.size > 10_000) roomSeen.clear();
    roomSeen.set(userId, { at: now, room });
    return room;
  } catch {
    return null;
  }
}

/** Tell them once a day at most that old recordings went to make room (ref_id -2). */
export async function noteTapeTrimmed(userId: number, sessions: number, now = Date.now()): Promise<void> {
  const [recent] = await db
    .select({ id: userNotices.id })
    .from(userNotices)
    .where(and(eq(userNotices.userId, userId), eq(userNotices.kind, CLIP_STORAGE_NOTICE_KIND), eq(userNotices.refId, -2), gte(userNotices.createdAt, new Date(now - 86_400_000).toISOString())))
    .limit(1);
  if (recent) return;
  const text = clipStorageNoticeText('tape', { used: 0, quota: 0, expired: sessions });
  await db
    .insert(userNotices)
    .values({ userId, kind: CLIP_STORAGE_NOTICE_KIND, refId: -2, title: text.title, body: text.body, createdAt: new Date(now).toISOString() })
    .catch((e) => log.warn('clip-storage.tape-notice-failed', { userId, error: (e as Error).message }));
}

async function notify(userId: number, which: 'warn80' | 'warn100' | 'expired' | 'refused' | 'full', facts: Parameters<typeof clipStorageNoticeText>[1]): Promise<void> {
  const text = clipStorageNoticeText(which, { ...facts, replays: await recordingOn(userId) });
  // ref_id: 80 / 100 the warnings, 0 an expiry, -1 a refused upload (either reason).
  const refId = which === 'warn80' ? 80 : which === 'warn100' ? 100 : which === 'expired' ? 0 : -1;
  await db
    .insert(userNotices)
    .values({ userId, kind: CLIP_STORAGE_NOTICE_KIND, refId, title: text.title, body: text.body, createdAt: new Date().toISOString() })
    .catch((e) => log.warn('clip-storage.notice-failed', { userId, which, error: (e as Error).message }));
}

/**
 * Count again and bring their standing up to date: the grace starts or clears, and a warning goes out
 * the first time a line (80%, 100%) is crossed. Returns the usage and when they went over.
 */
export async function refreshClipStorage(userId: number, now = Date.now(), usage?: ClipStorageUsage): Promise<ClipStorageUsage & { overSince: number | null }> {
  const u = usage ?? (await clipStorageUsage(userId));
  const prevRow = await db.query.clipStorageState.findFirst({ where: eq(clipStorageState.userId, userId) });
  const prev = { overSince: prevRow?.overSince?.getTime() ?? null, notifiedPct: (prevRow?.notifiedPct ?? 0) as ClipWarnPct };
  const { standing, warn } = nextClipStanding(prev, u.used, u.quota, now);
  if (!prevRow || prev.overSince !== standing.overSince || prev.notifiedPct !== standing.notifiedPct) {
    const values = { overSince: standing.overSince != null ? new Date(standing.overSince) : null, notifiedPct: standing.notifiedPct, updatedAt: new Date(now) };
    await db.insert(clipStorageState).values({ userId, ...values }).onConflictDoUpdate({ target: clipStorageState.userId, set: values });
  }
  if (warn) await notify(userId, warn === 100 ? 'warn100' : 'warn80', { used: u.used, quota: u.quota });
  return { ...u, overSince: standing.overSince };
}

/**
 * May a new video of `incoming` bytes be kept (lib/clipStorageRules clipUploadVerdict)? Counted per
 * login across all their characters. A refusal tells them once a day at most.
 */
/**
 * A backlog clip (recorded earlier, kept on the player's PC by Anvil Reel) fits whole or not at all: it
 * never starts the grace that expires their older clips to make room. `room`: the bytes still free.
 */
export async function clipBacklogFits(userId: number, incoming: number): Promise<{ ok: true } | { ok: false; room: number }> {
  if (!clipsBucket()) return { ok: true };
  const usage = await clipStorageUsage(userId);
  return usage.used + Math.max(0, incoming) <= usage.quota ? { ok: true } : { ok: false, room: Math.max(0, usage.quota - usage.used) };
}

export async function clipStorageGate(userId: number, incoming: number, now = Date.now()): Promise<{ ok: true } | { ok: false; error: string; usage: ClipStorageUsage }> {
  // No clips bucket: nothing is kept, so nothing to refuse for.
  if (!clipsBucket()) return { ok: true };
  const [usage, state] = await Promise.all([clipStorageUsage(userId), db.query.clipStorageState.findFirst({ where: eq(clipStorageState.userId, userId) })]);
  const verdict = clipUploadVerdict({ ...usage, incoming, overSince: state?.overSince?.getTime() ?? null, now });
  if (verdict === 'ok') return { ok: true };
  const facts = verdict === 'pinned' ? { used: usage.pinned, quota: usage.quota } : { used: usage.used, quota: usage.quota };
  const text = clipStorageNoticeText(verdict === 'pinned' ? 'refused' : 'full', facts);
  const [recent] = await db
    .select({ id: userNotices.id })
    .from(userNotices)
    .where(
      and(
        eq(userNotices.userId, userId),
        eq(userNotices.kind, CLIP_STORAGE_NOTICE_KIND),
        eq(userNotices.refId, -1),
        gte(userNotices.createdAt, new Date(now - 86_400_000).toISOString()),
      ),
    )
    .orderBy(desc(userNotices.id))
    .limit(1);
  if (!recent) await notify(userId, verdict === 'pinned' ? 'refused' : 'full', facts);
  return { ok: false, error: `${text.title}. ${text.body}`, usage };
}

/**
 * May this clip be pinned? Pins never expire, so pinned clips plus this one must fit the owner's budget
 * (per login, across their characters). A clip the site keeps no video for weighs nothing.
 */
export async function clipPinFits(clip: Pick<Clip, 'userId' | 'videoKey' | 'videoBytes'>): Promise<{ ok: true } | { ok: false; error: string }> {
  if (!clip.videoKey || !clip.videoBytes) return { ok: true };
  const usage = await clipStorageUsage(clip.userId);
  if (clipPinAllowed(usage.pinned, clip.videoBytes, usage.quota)) return { ok: true };
  return {
    ok: false,
    error: `Pinned clips never expire, and pinning this one would put them past your ${formatClipBytes(usage.quota)} of clip storage (${formatClipBytes(usage.pinned)} pinned now). Unpin another first.`,
  };
}

/**
 * Keep a just-posted clip's video in storage and record it on the clip. Never throws: a clip that
 * can't be kept stays as it was (Discord-only), and the reason is logged.
 */
export async function saveClipVideo(clip: Pick<Clip, 'id' | 'userId'>, upload: ArrayBuffer, deps: ClipVideoDeps | null = clipVideoDeps()): Promise<boolean> {
  if (!deps) {
    log.warn('clip-storage.no-bucket', { clipId: clip.id });
    return false;
  }
  try {
    const stored = await storeClipVideo(deps, clip.userId, upload);
    if (!stored) {
      log.warn('clip-storage.not-kept', { clipId: clip.id });
      return false;
    }
    await db
      .update(clips)
      .set({ videoKey: stored.videoKey, posterKey: stored.posterKey, videoBytes: stored.videoBytes, videoStoredAt: new Date(), videoExpiredAt: null })
      .where(eq(clips.id, clip.id));
    await refreshClipStorage(clip.userId).catch((e) => log.warn('clip-storage.refresh-failed', { userId: clip.userId, error: (e as Error).message }));
    return true;
  } catch (e) {
    log.warn('clip-storage.store-failed', { clipId: clip.id, error: (e as Error).message });
    return false;
  }
}

/**
 * Delete a clip's stored objects and forget them. `expired`: the quota took it (the card stays and
 * says so); otherwise the owner deleted the clip.
 */
export async function dropClipVideo(clip: Pick<Clip, 'id' | 'userId' | 'videoKey' | 'posterKey'>, opts: { expired: boolean }, deps: ClipVideoDeps | null = clipVideoDeps()): Promise<void> {
  // Its replay video (lib/clipRenders) goes with it: one clip, its videos together. Its poster still
  // (lib/clipPoster) goes only when the owner deletes the clip: an expired video's card keeps it.
  const hadRender = await dropClipRender(clip.id, deps);
  if (!opts.expired) await dropClipPoster(clip.id, deps);
  const keys = clipVideoKeys(clip);
  if (keys.length === 0) {
    if (hadRender && opts.expired) await db.update(clips).set({ videoExpiredAt: new Date() }).where(eq(clips.id, clip.id));
    return;
  }
  // No bucket configured any more: the objects can't be reached from here; the row still forgets them.
  if (deps) await deps.del(keys);
  else log.warn('clip-storage.drop-no-bucket', { clipId: clip.id });
  await db
    .update(clips)
    .set({ videoKey: null, posterKey: null, ...(opts.expired ? { videoExpiredAt: new Date() } : {}) })
    .where(eq(clips.id, clip.id));
}

/** A clip's poster still (lib/clipPoster): its object deleted, then forgotten. */
export async function dropClipPoster(clipId: number, deps: ClipVideoDeps | null = clipVideoDeps()): Promise<void> {
  const row = await db.query.clipReplays.findFirst({ where: eq(clipReplays.clipId, clipId), columns: { posterKey: true } });
  if (!row?.posterKey) return;
  if (deps) await deps.del([row.posterKey]);
  else log.warn('clip-storage.drop-poster-no-bucket', { clipId });
  await db.update(clipReplays).set({ posterKey: null, posterBytes: null }).where(eq(clipReplays.clipId, clipId));
}

/** A clip's replay video: its objects deleted, then its row. True when there was one. */
export async function dropClipRender(clipId: number, deps: ClipVideoDeps | null = clipVideoDeps()): Promise<boolean> {
  const row = await db.query.clipRenders.findFirst({ where: eq(clipRenders.clipId, clipId), columns: { id: true, videoKey: true, posterKey: true } });
  if (!row) return false;
  const keys = [row.videoKey, row.posterKey].filter((k): k is string => !!k);
  if (keys.length && deps) await deps.del(keys);
  else if (keys.length) log.warn('clip-storage.drop-render-no-bucket', { clipId });
  await db.delete(clipRenders).where(eq(clipRenders.id, row.id));
  return keys.length > 0;
}

/**
 * The daily pass (api/cron/clip-storage): for everyone holding videos or over their budget, count again
 * (warnings), and for those over it longer than the grace, expire their oldest unpinned videos until
 * they fit. `dryRun` lists what it would expire and changes nothing.
 */
export async function runClipStorageSweep(now = Date.now(), opts: { dryRun?: boolean } = {}): Promise<{ people: number; expired: { userId: number; clipIds: number[]; bytes: number }[] }> {
  const holders = [
    ...(await db.selectDistinct({ userId: clips.userId }).from(clips).where(isNotNull(clips.videoKey))),
    ...(await db.selectDistinct({ userId: clipRenders.userId }).from(clipRenders).where(isNotNull(clipRenders.videoKey))),
  ];
  const flagged = await db.select({ userId: clipStorageState.userId }).from(clipStorageState).where(isNotNull(clipStorageState.overSince));
  const userIds = [...new Set([...holders, ...flagged].map((r) => r.userId))];
  const expired: { userId: number; clipIds: number[]; bytes: number }[] = [];
  const BATCH = 200;
  for (let i = 0; i < userIds.length; i += BATCH) {
    const ids = userIds.slice(i, i + BATCH);
    const [rows, tiers] = await Promise.all([usageRows(ids), supporterForUsers(ids).catch(() => new Map())]);
    for (const userId of ids) {
      const u = { ...(rows.get(userId) ?? { used: 0, pinned: 0 }), quota: clipStorageQuota(tiers.get(userId)?.tier.id ?? null), tape: 0 };
      try {
        const standing = opts.dryRun ? null : await refreshClipStorage(userId, now, u);
        const overSince = standing ? standing.overSince : (await db.query.clipStorageState.findFirst({ where: eq(clipStorageState.userId, userId) }))?.overSince?.getTime() ?? null;
        if (u.used <= u.quota || !clipGraceOver(overSince, now)) continue;
        // A clip's videos weigh together: its OBS copy and its replay video (lib/clipRenders) expire as one.
        const held = await db
          .select({
            id: clips.id,
            userId: clips.userId,
            videoKey: clips.videoKey,
            posterKey: clips.posterKey,
            bytes: sql<string>`coalesce(${clips.videoBytes}, 0) + coalesce(${clipRenders.videoBytes}, 0)`,
            pinnedAt: clips.pinnedAt,
            storedAt: sql<Date | null>`coalesce(${clips.videoStoredAt}, ${clipRenders.finishedAt})`,
          })
          .from(clips)
          .leftJoin(clipRenders, and(eq(clipRenders.clipId, clips.id), isNotNull(clipRenders.videoKey)))
          // clan-scope: global -- one person's own stored clip videos.
          .where(and(eq(clips.userId, userId), or(isNotNull(clips.videoKey), isNotNull(clipRenders.videoKey))));
        const pick = new Set(
          pickClipsToExpire(
            held.map((c) => ({ id: c.id, bytes: Number(c.bytes ?? 0), pinned: c.pinnedAt != null, storedAt: c.storedAt ? new Date(c.storedAt).getTime() : 0 })),
            u.quota,
          ),
        );
        if (pick.size === 0) continue;
        const going = held.filter((c) => pick.has(c.id));
        const bytes = going.reduce((t, c) => t + Number(c.bytes ?? 0), 0);
        expired.push({ userId, clipIds: going.map((c) => c.id), bytes });
        if (opts.dryRun) continue;
        for (const c of going) await dropClipVideo(c, { expired: true });
        await notify(userId, 'expired', { used: u.used - bytes, quota: u.quota, expired: going.length });
        await refreshClipStorage(userId, now);
        log.info('clip-storage.expired', { userId, clips: going.length, bytes });
      } catch (e) {
        log.warn('clip-storage.sweep-failed', { userId, error: (e as Error).message });
      }
    }
  }
  return { people: userIds.length, expired };
}
