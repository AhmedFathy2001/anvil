import { createHash, randomBytes } from 'node:crypto';
import { gzipSync } from 'node:zlib';
import { and, desc, eq, gte, inArray, isNull, sql } from 'drizzle-orm';

import { db } from '@/db';
import { alias } from 'drizzle-orm/pg-core';

import { accounts, clanStaff, clans, clipReplays, clips, players, replayStreamMods, replayStreams, users } from '@/db/schema';
import { parseClipMoments } from '@/lib/clipRules';
import { REPLAY_MAX_BYTES } from '@/lib/clipReplay';
import { streamWindow, type StreamRow } from '@/lib/liveStream';
import { readLiveVisibility, liveGate } from '@/lib/liveStreamRules';
import {
  clipQuota,
  clipRights,
  clipStretch,
  mayRecut,
  clipPath,
  readClipVisibility,
  codeLengthFor,
  codeUnlocks,
  isPublicCode,
  shareCodeFrom,
  type ClipRights,
  type LiveClipLength,
} from '@/lib/liveViewerRules';

/**
 * Clips cut from a live stream (lib/liveViewerRules has the rules): a viewer's "Clip this" keeps the
 * stretch they were just shown as the STREAMER's clip (clips.user_id), credited to the viewer
 * (clipped_by), with its stream's visibility and a short /clip/<code> address. The streamer and
 * their mods edit it; the viewer who cut it watches, shares and downloads it.
 */

/** Clips have status 'live' when cut from a stream: never in a clan feed (those are 'posted'). */
export const LIVE_CLIP_STATUS = 'live';

/**
 * Their role on the streamer's creator space (clan_staff on a `kind = 'creator'` clan the streamer
 * owns), the highest when there are several, or 'moderator' for a mod the streamer named on a
 * stream (replay_stream_mods). Null: none, or `actorId` is the streamer themself.
 */
export async function modRoleFor(streamerId: number, actorId: number | null): Promise<string | null> {
  if (actorId == null || actorId === streamerId) return null;
  const rows = await db
    .select({ role: clanStaff.role })
    .from(clanStaff)
    .innerJoin(clans, eq(clans.id, clanStaff.clanId))
    // clan-scope: global -- the streamer's own creator spaces, found by their owner row.
    .where(
      and(
        eq(clanStaff.userId, actorId),
        eq(clans.kind, 'creator'),
        sql`exists (select 1 from ${clanStaff} o where o.clan_id = ${clans.id} and o.user_id = ${streamerId} and o.role = 'owner')`,
      ),
    );
  // Mods the streamer named from a stream's Moderation tab (lib/liveMod) count as moderators too.
  const [named] = await db
    .select({ userId: replayStreamMods.userId })
    .from(replayStreamMods)
    .where(and(eq(replayStreamMods.streamerId, streamerId), eq(replayStreamMods.userId, actorId)))
    .limit(1);
  const roles = rows.map((r) => r.role);
  if (named) roles.push('moderator');
  const rank = (r: string) => ['member', 'moderator', 'treasurer', 'admin', 'owner'].indexOf(r);
  return roles.sort((a, b) => rank(b) - rank(a))[0] ?? null;
}

/** A fresh unused short code (a clash with an existing one, vanishingly rare, tries again). */
export async function newShareCode(length: number): Promise<string> {
  // A short code space (32^6) fills only slowly, but tries a few more times than a long one needs.
  for (let i = 0; i < 8; i++) {
    const code = shareCodeFrom(randomBytes(length), length);
    const [hit] = await db.select({ id: clips.id }).from(clips).where(eq(clips.shareCode, code)).limit(1);
    if (!hit) return code;
  }
  throw new Error('no free share code');
}

const clockOf = (ms: number) => {
  const s = Math.max(0, Math.floor(ms / 1000));
  const h = Math.floor(s / 3600);
  const m = Math.floor((s % 3600) / 60);
  return h ? `${h}:${String(m).padStart(2, '0')}:${String(s % 60).padStart(2, '0')}` : `${m}:${String(s % 60).padStart(2, '0')}`;
};

export interface LiveClipMade {
  id: number;
  code: string;
  /** Its address: /clip/<name>/<short> when public, /clip/<code> otherwise. */
  path: string;
  lengthS: number;
  /** Where in the stream it ends, "41:12" from the stream's start. */
  at: string;
  fromMs: number;
  toMs: number;
}

export type LiveClipResult = { ok: true; clip: LiveClipMade } | { ok: false; status: number; error: string };

/** How many clips this person and this stream have had lately (lib/liveViewerRules clipQuota). */
async function clipCounts(streamId: number, userId: number, now: number) {
  const [row] = await db
    .select({
      mineHere: sql<number>`count(*) filter (where ${clips.streamId} = ${streamId} and ${clips.clippedBy} = ${userId} and ${clips.createdAt} > ${new Date(now - 10 * 60_000)})::int`,
      mineDay: sql<number>`count(*) filter (where ${clips.clippedBy} = ${userId} and ${clips.createdAt} > ${new Date(now - 86_400_000)})::int`,
      streamHour: sql<number>`count(*) filter (where ${clips.streamId} = ${streamId} and ${clips.createdAt} > ${new Date(now - 3_600_000)})::int`,
    })
    .from(clips)
    .where(and(gte(clips.createdAt, new Date(now - 86_400_000)), sql`(${clips.clippedBy} = ${userId} or ${clips.streamId} = ${streamId})`));
  return { mineHere10Min: row?.mineHere ?? 0, mineDay: row?.mineDay ?? 0, streamHour: row?.streamHour ?? 0 };
}

/**
 * "Clip this": keeps `lengthS` seconds of the stream ending at `atMs` (where the viewer's picture
 * was) as the streamer's clip, credited to `viewerId`. The caller has already checked the viewer may
 * watch the stream (its visibility); the delay is applied here: nothing newer than anyone may see now.
 */
export async function clipFromStream(s: StreamRow, viewerId: number, atMs: number, lengthS: number, now = Date.now()): Promise<LiveClipResult> {
  const stretch = clipStretch({ atMs, lengthS, gateMs: Math.min(s.lastMs, liveGate(now, s.delayMs)), firstMs: s.firstMs });
  if (!stretch.ok) return { ok: false, status: 400, error: stretch.error };
  // Counted under a lock per clipper, so a burst of presses can't all pass the same count.
  const quota = clipQuota(await clipCounts(s.id, viewerId, now));
  if (!quota.ok) return { ok: false, status: 429, error: quota.error };
  const w = await streamWindow(s, stretch.from, stretch.to, now);
  if (!w || !w.frames.length) return { ok: false, status: 404, error: 'That part of the stream has gone.' };
  const gz = gzipSync(Buffer.from(JSON.stringify(w)));
  if (gz.length > REPLAY_MAX_BYTES) return { ok: false, status: 413, error: 'That stretch is too busy to keep whole. Try 30 seconds.' };
  const fromMs = Number(w.frames[0][0]);
  const toMs = Number(w.frames[w.frames.length - 1][0]);
  const at = clockOf(toMs - s.firstMs);
  const visibility = readLiveVisibility(s.visibility);
  // Short and readable for a public clip, long and unguessable for anything else (lib/liveViewerRules).
  const code = await newShareCode(codeLengthFor(visibility));
  const made = await db.transaction(async (tx) => {
    await tx.execute(sql`select pg_advisory_xact_lock(hashtext('live-clip'), ${viewerId})`);
    const again = clipQuota(await clipCounts(s.id, viewerId, now));
    if (!again.ok) return { ok: false as const, status: 429, error: again.error };
    const [clip] = await tx
      .insert(clips)
      .values({
        userId: s.userId,
        accountId: s.accountId,
        clanId: s.clanId,
        moments: [{ key: `live:${s.id}:${fromMs}`, kind: 'manual', text: `Live, ${at}`, at: fromMs, eventId: null }],
        saveAt: new Date(toMs),
        status: LIVE_CLIP_STATUS,
        clippedBy: viewerId === s.userId ? null : viewerId,
        streamId: s.id,
        shareCode: code,
        visibility,
      })
      .returning({ id: clips.id });
    await tx.insert(clipReplays).values({
      clipId: clip.id,
      tokenHash: createHash('sha256').update(randomBytes(24)).digest('hex'),
      data: gz,
      bytes: gz.length,
      ticks: w.frames.length,
      uploadedAt: new Date(now),
    });
    return { ok: true as const, id: clip.id };
  });
  if (!made.ok) return made;
  return { ok: true, clip: { id: made.id, code, path: clipPath(code, s.rsn), lengthS: Math.round((toMs - fromMs) / 1000), at, fromMs, toMs } };
}

export interface LiveClipRow {
  id: number;
  ownerId: number;
  accountId: number;
  clippedBy: number | null;
  streamId: number | null;
  clanId: number | null;
  visibility: string | null;
  removed: boolean;
  title: string | null;
  moments: unknown;
  createdAt: Date;
  saveAt: Date;
  code: string;
  rsn: string;
  clipperName: string | null;
  ticks: number | null;
  /** Its streamer banned or erased, or the clip hidden by them or their clan (lib/liveViewerRules ClipParty). */
  ownerHidden: boolean;
}

const streamer = alias(users, 'streamer');

/**
 * A clip by its code, with its streamer's character and the clipper's name. Null when there is none.
 * A short code finds only a public clip: it never names an unlisted or clan one, whatever row has it.
 */
export async function clipByCode(code: string): Promise<LiveClipRow | null> {
  const [r] = await db
    .select({
      id: clips.id,
      ownerId: clips.userId,
      accountId: clips.accountId,
      clippedBy: clips.clippedBy,
      streamId: clips.streamId,
      clanId: clips.clanId,
      visibility: clips.visibility,
      removedAt: clips.removedAt,
      title: clips.title,
      moments: clips.moments,
      createdAt: clips.createdAt,
      saveAt: clips.saveAt,
      rsn: accounts.rsn,
      clipperName: users.displayName,
      ticks: clipReplays.ticks,
      pBanned: players.banned,
      uBanned: streamer.banned,
      erasedAt: accounts.erasedAt,
      hiddenAt: clips.hiddenAt,
      clanHiddenAt: clips.clanHiddenAt,
    })
    .from(clips)
    .innerJoin(accounts, eq(accounts.id, clips.accountId))
    .innerJoin(players, eq(players.id, accounts.playerId))
    .innerJoin(streamer, eq(streamer.id, clips.userId))
    .innerJoin(clipReplays, eq(clipReplays.clipId, clips.id))
    .leftJoin(users, eq(users.id, clips.clippedBy))
    // clan-scope: global -- one clip by its unguessable code; who may see it is clipRights.
    .where(and(eq(clips.shareCode, code), isPublicCode(code) ? eq(clips.visibility, 'public') : undefined))
    .limit(1);
  if (!r) return null;
  const { pBanned, uBanned, erasedAt, hiddenAt, clanHiddenAt, ...row } = r;
  const ownerHidden = !!pBanned || !!uBanned || erasedAt != null || hiddenAt != null || clanHiddenAt != null;
  return { ...row, removed: r.removedAt != null, code, clipperName: r.clipperName ?? null, ownerHidden };
}

/** The clip's id by its row id (for /api/replays/:id), the same fields; null when it is not a stream clip. */
export async function streamClipById(id: number): Promise<LiveClipRow | null> {
  const [r] = await db.select({ code: clips.shareCode }).from(clips).where(eq(clips.id, id)).limit(1);
  return r?.code ? clipByCode(r.code) : null;
}

/**
 * What this viewer may do with a stream clip. `code`: the code they came by (null: by id, the
 * studio's way, which opens nothing on its own). A short code unlocks only a public clip, a long one
 * a link clip (lib/liveViewerRules codeUnlocks). Asks the streamer's creator space only when the
 * viewer is signed in, and the clip's clan only for a clan clip.
 */
export async function rightsFor(c: LiveClipRow, viewerId: number | null, code: string | null, insider: (clanId: number) => Promise<boolean>): Promise<ClipRights> {
  const visibility = readClipVisibility(c.visibility);
  const modRole = viewerId != null && viewerId !== c.ownerId ? await modRoleFor(c.ownerId, viewerId) : null;
  const needInsider = visibility === 'clan' && c.clanId != null && viewerId != null;
  const inClan = needInsider ? await insider(c.clanId!).catch(() => false) : false;
  const viaCode = code != null && code === c.code && codeUnlocks(code, visibility);
  return clipRights({ ownerId: c.ownerId, clippedBy: c.clippedBy, visibility, removed: c.removed, ownerHidden: c.ownerHidden }, { userId: viewerId, modRole, insider: inClan, viaCode });
}

/** A stream clip's name: its own title, else its moment's words ("Live, 41:12"). */
export function liveClipName(c: Pick<LiveClipRow, 'title' | 'moments' | 'rsn'>): string {
  if (c.title?.trim()) return c.title.trim().slice(0, 80);
  const m = parseClipMoments(c.moments)[0];
  return m?.text ? `${c.rsn}, ${m.text.toLowerCase()}` : `${c.rsn} live`;
}

/**
 * Cuts the clip again at another length (30, 45 or 60 s), ending where it ended: the one who
 * clipped it in the minutes after, or its editors while the stream still holds the stretch.
 */
export async function recutLiveClip(c: LiveClipRow, rights: ClipRights, lengthS: LiveClipLength, now = Date.now()): Promise<LiveClipResult> {
  if (!mayRecut(rights, c.createdAt.getTime(), now)) return { ok: false, status: 403, error: 'Only the streamer and their mods can change this clip now.' };
  if (c.streamId == null) return { ok: false, status: 404, error: 'Its stream has gone.' };
  const [st] = await db
    .select({ s: replayStreams, rsn: accounts.rsn })
    .from(replayStreams)
    .innerJoin(accounts, eq(accounts.id, replayStreams.accountId))
    .where(eq(replayStreams.id, c.streamId))
    .limit(1);
  if (!st) return { ok: false, status: 404, error: 'Its stream has gone.' };
  const s: StreamRow = { ...st.s, rsn: st.rsn, ownerHidden: false };
  const toMs = c.saveAt.getTime();
  const stretch = clipStretch({ atMs: toMs, lengthS, gateMs: Math.min(s.lastMs, liveGate(now, s.delayMs)), firstMs: s.firstMs });
  if (!stretch.ok) return { ok: false, status: 400, error: stretch.error };
  const w = await streamWindow(s, stretch.from, stretch.to, now);
  if (!w || !w.frames.length) return { ok: false, status: 404, error: 'The stream no longer holds that much. The clip stays as it was.' };
  const gz = gzipSync(Buffer.from(JSON.stringify(w)));
  if (gz.length > REPLAY_MAX_BYTES) return { ok: false, status: 413, error: 'That stretch is too busy to keep whole.' };
  const fromMs = Number(w.frames[0][0]);
  const endMs = Number(w.frames[w.frames.length - 1][0]);
  await db.update(clipReplays).set({ data: gz, bytes: gz.length, ticks: w.frames.length }).where(eq(clipReplays.clipId, c.id));
  return { ok: true, clip: { id: c.id, code: c.code, path: clipPath(c.code, c.rsn), lengthS: Math.round((endMs - fromMs) / 1000), at: clockOf(endMs - s.firstMs), fromMs, toMs: endMs } };
}

/** Renames a stream clip (its editors only; the caller has checked). */
export async function renameLiveClip(id: number, title: string | null): Promise<void> {
  await db.update(clips).set({ title: title?.trim().slice(0, 80) || null }).where(eq(clips.id, id));
}

/** Deletes a stream clip (its streamer only; the caller has checked). Its replay goes with it. */
export async function deleteLiveClip(id: number, ownerId: number): Promise<boolean> {
  const gone = await db.delete(clips).where(and(eq(clips.id, id), eq(clips.userId, ownerId), eq(clips.status, LIVE_CLIP_STATUS))).returning({ id: clips.id });
  return gone.length > 0;
}

export interface ClippedByMe {
  id: number;
  code: string;
  path: string;
  title: string;
  rsn: string;
  createdAt: string;
  ticks: number | null;
}

/** The clips this person cut from other people's streams, newest first: their own clip board's credit list. */
export async function clipsIClipped(userId: number, limit = 40): Promise<ClippedByMe[]> {
  const rows = await db
    .select({ id: clips.id, code: clips.shareCode, title: clips.title, moments: clips.moments, createdAt: clips.createdAt, rsn: accounts.rsn, ticks: clipReplays.ticks })
    .from(clips)
    .innerJoin(accounts, eq(accounts.id, clips.accountId))
    .innerJoin(clipReplays, eq(clipReplays.clipId, clips.id))
    .where(and(eq(clips.clippedBy, userId), isNull(clips.removedAt)))
    .orderBy(desc(clips.createdAt))
    .limit(limit);
  return rows
    .filter((r): r is typeof r & { code: string } => !!r.code)
    .map((r) => ({ id: r.id, code: r.code, path: clipPath(r.code, r.rsn), title: liveClipName(r), rsn: r.rsn, createdAt: r.createdAt.toISOString(), ticks: r.ticks }));
}

/** How many clips have been cut from these streams (the rail's foot line). */
export async function clipsFromStream(streamId: number): Promise<number> {
  const [r] = await db.select({ n: sql<number>`count(*)::int` }).from(clips).where(and(inArray(clips.streamId, [streamId]), isNull(clips.removedAt)));
  return r?.n ?? 0;
}
