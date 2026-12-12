import { randomBytes } from 'node:crypto';
import { and, asc, desc, eq, gte, inArray, isNull, lt, sql } from 'drizzle-orm';

import { db } from '@/db';
import { replayAudioReports, replayAudioSegments, replayAudioTracks, replaySessions, replayStreams, replayVoicePrefs } from '@/db/schema';
import { LIVE_IDLE_MS, readLiveVisibility, type LiveVisibility } from '@/lib/liveStreamRules';
import { SESSION_IDLE_MS } from '@/lib/replaySessionRules';
import { clipStorageGate } from '@/lib/clipStorage';
import { clipsBucket, delKeys, getObject, put } from '@/lib/storage';

import {
  addRange,
  isVoiceKind,
  readClock,
  readRanges,
  segmentProblem,
  segmentsIn,
  sessionTakes,
  TRACK_LABELS,
  VOICE_CODEC,
  VOICE_ENCODING,
  VOICE_SESSION_MAX_TRACKS,
  VOICE_TRACK_MAX_SEGMENTS,
  voiceObjectKey,
  type MuteRange,
  type VoiceReportReason,
  type VoiceTrackKind,
} from './voiceRules';

/**
 * Voice, the database and bucket half (lib/voice/voiceRules has the rules). Recorded tracks belong to
 * their owner's session; every read here is scoped by the owner, or for a clip by whoever may see it
 * (the route checks that), and leaves out what staff muted. Segment objects live in the PRIVATE
 * bucket and are only ever handed out through the site after those checks, never cached.
 */

// ── Choices ─────────────────────────────────────────────────────────────────────────────────────

export interface VoicePrefs {
  /** They have accepted the PC audio warning (once, on any device). */
  pcAck: boolean;
  pcOn: boolean;
  mutePcPublic: boolean;
  /** Staff turned their live voice off. */
  blocked: boolean;
}

export async function voicePrefs(userId: number): Promise<VoicePrefs> {
  const [r] = await db.select().from(replayVoicePrefs).where(eq(replayVoicePrefs.userId, userId)).limit(1);
  return { pcAck: !!r?.pcAckAt, pcOn: !!r?.pcAckAt && !!r?.pcOn, mutePcPublic: r?.mutePcPublic ?? true, blocked: !!r?.staffBlockedAt };
}

/** Saves what changed. PC audio can't be switched on before the warning is accepted. */
export async function setVoicePrefs(userId: number, patch: { pcAck?: boolean; pcOn?: boolean; mutePcPublic?: boolean }): Promise<VoicePrefs> {
  const cur = await voicePrefs(userId);
  const ack = cur.pcAck || patch.pcAck === true;
  const set = {
    ...(patch.pcAck === true && !cur.pcAck ? { pcAckAt: new Date() } : {}),
    ...(typeof patch.pcOn === 'boolean' ? { pcOn: ack && patch.pcOn } : {}),
    ...(typeof patch.mutePcPublic === 'boolean' ? { mutePcPublic: patch.mutePcPublic } : {}),
    updatedAt: new Date(),
  };
  await db.insert(replayVoicePrefs).values({ userId, ...set }).onConflictDoUpdate({ target: replayVoicePrefs.userId, set });
  return voicePrefs(userId);
}

// ── What the voice page attaches to ─────────────────────────────────────────────────────────────

export interface VoiceTarget {
  live: { id: number; key: string; delayMs: number; visibility: LiveVisibility } | null;
  session: { id: number; startedAtMs: number; lastMs: number } | null;
}

/** The streamer's stream running now and the session recording now (either may be missing). */
export async function voiceTarget(userId: number, now = Date.now()): Promise<VoiceTarget> {
  const [[stream], [session]] = await Promise.all([
    db
      .select({ id: replayStreams.id, key: replayStreams.key, delayMs: replayStreams.delayMs, visibility: replayStreams.visibility })
      .from(replayStreams)
      .where(and(eq(replayStreams.userId, userId), isNull(replayStreams.endedAt), gte(replayStreams.lastSeenAt, new Date(now - LIVE_IDLE_MS))))
      .orderBy(desc(replayStreams.startedAt))
      .limit(1),
    db
      .select({ id: replaySessions.id, startedAt: replaySessions.startedAt, lastMs: replaySessions.lastMs })
      .from(replaySessions)
      .where(and(eq(replaySessions.userId, userId), isNull(replaySessions.endSeq), gte(replaySessions.updatedAt, new Date(now - SESSION_IDLE_MS))))
      .orderBy(desc(replaySessions.startedAt))
      .limit(1),
  ]);
  return {
    live: stream ? { id: stream.id, key: stream.key, delayMs: stream.delayMs, visibility: readLiveVisibility(stream.visibility) } : null,
    session: session ? { id: session.id, startedAtMs: session.startedAt.getTime(), lastMs: session.lastMs } : null,
  };
}

/** The stream with this id if it is this person's and still running (the live voice ticket). */
export async function ownLiveStream(userId: number, now = Date.now()): Promise<VoiceTarget['live']> {
  return (await voiceTarget(userId, now)).live;
}

// ── Recording ───────────────────────────────────────────────────────────────────────────────────

export type Made<T> = ({ ok: true } & T) | { ok: false; status: number; error: string };

/** A new track on one of your sessions, for one run of the voice page. */
export async function createTrack(userId: number, sessionId: number, kind: VoiceTrackKind, label: string | null): Promise<Made<{ id: number }>> {
  const [s] = await db
    .select({ id: replaySessions.id, endSeq: replaySessions.endSeq, updatedAt: replaySessions.updatedAt })
    .from(replaySessions)
    .where(and(eq(replaySessions.id, sessionId), eq(replaySessions.userId, userId)))
    .limit(1);
  if (!s) return { ok: false, status: 404, error: 'Not found' };
  const closed = sessionTakes('track', { ended: s.endSeq != null, updatedAtMs: s.updatedAt.getTime() }, Date.now());
  if (closed) return { ok: false, status: 409, error: closed };
  const [{ n }] = await db.select({ n: sql<number>`count(*)::int` }).from(replayAudioTracks).where(eq(replayAudioTracks.sessionId, sessionId));
  if (n >= VOICE_SESSION_MAX_TRACKS) return { ok: false, status: 409, error: 'This session has as many audio tracks as it can hold.' };
  const [row] = await db
    .insert(replayAudioTracks)
    .values({ userId, sessionId, kind, label: (label ?? '').trim().slice(0, 40) || TRACK_LABELS[kind], codec: VOICE_CODEC, channels: VOICE_ENCODING[kind].channels })
    .returning({ id: replayAudioTracks.id });
  return { ok: true, id: row.id };
}

async function ownTrack(userId: number, trackId: number) {
  const [t] = await db
    .select({ track: replayAudioTracks, startedAt: replaySessions.startedAt, lastMs: replaySessions.lastMs, sessionUpdatedAt: replaySessions.updatedAt, endSeq: replaySessions.endSeq })
    .from(replayAudioTracks)
    .leftJoin(replaySessions, eq(replaySessions.id, replayAudioTracks.sessionId))
    .where(and(eq(replayAudioTracks.id, trackId), eq(replayAudioTracks.userId, userId)))
    .limit(1);
  return t ?? null;
}

/**
 * Stores one segment of your track: the object in the private bucket, then its row. The same seq
 * again answers ok (a retry after a lost answer) without storing it twice.
 */
export async function storeSegment(userId: number, trackId: number, seq: number, bytes: Buffer, span: { fromMs: number; toMs: number }, clockRaw: unknown, now = Date.now()): Promise<Made<{ dup: boolean }>> {
  const bucket = clipsBucket();
  if (!bucket) return { ok: false, status: 503, error: 'Audio storage is not set up here.' };
  const t = await ownTrack(userId, trackId);
  if (!t || !t.startedAt || !t.sessionUpdatedAt || t.track.sessionId == null) return { ok: false, status: 404, error: 'Not found' };
  const closed = sessionTakes('segment', { ended: t.endSeq != null, updatedAtMs: t.sessionUpdatedAt.getTime() }, now);
  if (closed) return { ok: false, status: 409, error: closed };
  const problem = segmentProblem({ ...span, bytes: bytes.length }, { startMs: t.startedAt.getTime(), lastMs: t.lastMs ?? t.startedAt.getTime() }, now);
  if (problem) return { ok: false, status: 400, error: problem };
  if (t.track.segments >= VOICE_TRACK_MAX_SEGMENTS) return { ok: false, status: 409, error: 'This track is full.' };
  const [have] = await db
    .select({ seq: replayAudioSegments.seq })
    .from(replayAudioSegments)
    .where(and(eq(replayAudioSegments.trackId, trackId), eq(replayAudioSegments.seq, seq)))
    .limit(1);
  if (have) return { ok: true, dup: true };
  // The person's storage budget: voice counts with their clips (clipStorage usage).
  const gate = await clipStorageGate(userId, bytes.length, now);
  if (!gate.ok) return { ok: false, status: 413, error: gate.error };
  const key = voiceObjectKey(userId, trackId, seq, randomBytes(9).toString('base64url'));
  await put(key, bytes, 'audio/webm', { bucket, cacheControl: 'private, no-store', timeoutMs: 30_000 });
  const inserted = await db
    .insert(replayAudioSegments)
    .values({ trackId, seq, fromMs: Math.round(span.fromMs), toMs: Math.round(span.toMs), bytes: bytes.length, objectKey: key, clock: readClock(clockRaw) })
    .onConflictDoNothing()
    .returning({ seq: replayAudioSegments.seq });
  if (!inserted.length) {
    // Lost a race with the same upload: this object is a spare.
    await delKeys([key], bucket);
    return { ok: true, dup: true };
  }
  await db
    .update(replayAudioTracks)
    .set({
      bytes: sql`${replayAudioTracks.bytes} + ${bytes.length}`,
      segments: sql`${replayAudioTracks.segments} + 1`,
      firstMs: sql`least(coalesce(${replayAudioTracks.firstMs}, ${Math.round(span.fromMs)}), ${Math.round(span.fromMs)})`,
      lastMs: sql`greatest(coalesce(${replayAudioTracks.lastMs}, ${Math.round(span.toMs)}), ${Math.round(span.toMs)})`,
      updatedAt: new Date(),
    })
    .where(eq(replayAudioTracks.id, trackId));
  return { ok: true, dup: false };
}

/** A stretch your track was muted live (tape ms): kept so playback and the studio leave it silent. */
export async function addTrackMute(userId: number, trackId: number, r: MuteRange): Promise<boolean> {
  const t = await ownTrack(userId, trackId);
  if (!t) return false;
  const mutes = addRange(readRanges(t.track.mutes), { from: r.from, to: r.to });
  await db
    .update(replayAudioTracks)
    .set({ mutes: mutes.map((m) => [m.from, m.to]), updatedAt: new Date() })
    .where(eq(replayAudioTracks.id, trackId));
  return true;
}

// ── Playback ────────────────────────────────────────────────────────────────────────────────────

export interface VoiceSegmentView {
  seq: number;
  fromMs: number;
  toMs: number;
  bytes: number;
}

export interface VoiceTrackView {
  id: number;
  kind: VoiceTrackKind;
  label: string;
  channels: number;
  mutes: MuteRange[];
  segments: VoiceSegmentView[];
}

async function tracksWithSegments(where: ReturnType<typeof and>, span?: { from: number; to: number }): Promise<VoiceTrackView[]> {
  const tracks = await db.select().from(replayAudioTracks).where(where).orderBy(asc(replayAudioTracks.id));
  if (!tracks.length) return [];
  const segs = await db
    .select({ trackId: replayAudioSegments.trackId, seq: replayAudioSegments.seq, fromMs: replayAudioSegments.fromMs, toMs: replayAudioSegments.toMs, bytes: replayAudioSegments.bytes })
    .from(replayAudioSegments)
    .where(
      inArray(
        replayAudioSegments.trackId,
        tracks.map((t) => t.id),
      ),
    )
    .orderBy(asc(replayAudioSegments.fromMs));
  return tracks
    .filter((t) => isVoiceKind(t.kind))
    .map((t) => {
      const mine = segs.filter((s) => s.trackId === t.id).map(({ seq, fromMs, toMs, bytes }) => ({ seq, fromMs, toMs, bytes }));
      return { id: t.id, kind: t.kind as VoiceTrackKind, label: t.label, channels: t.channels, mutes: readRanges(t.mutes), segments: span ? segmentsIn(mine, span.from, span.to) : mine };
    })
    .filter((t) => t.segments.length > 0);
}

/** Your session's voice tracks with their segments (staff-muted ones left out). */
export async function sessionVoice(userId: number, sessionId: number): Promise<VoiceTrackView[]> {
  return tracksWithSegments(and(eq(replayAudioTracks.sessionId, sessionId), eq(replayAudioTracks.userId, userId), isNull(replayAudioTracks.staffMutedAt)));
}

/**
 * A clip's voice tracks. `owner`: its owner watching; anyone else does not get PC audio when the owner
 * keeps it off public replays. The route has already checked the viewer may see the clip.
 */
export async function clipVoice(clipId: number, ownerId: number, owner: boolean): Promise<VoiceTrackView[]> {
  const tracks = await tracksWithSegments(and(eq(replayAudioTracks.clipId, clipId), eq(replayAudioTracks.userId, ownerId), isNull(replayAudioTracks.staffMutedAt)));
  if (owner) return tracks;
  const prefs = await voicePrefs(ownerId);
  return prefs.mutePcPublic ? tracks.filter((t) => t.kind !== 'pc') : tracks;
}

/**
 * One segment's bytes, for a viewer the caller has already cleared for `scope` (a session of theirs,
 * or a clip they may see). Null when it isn't part of that, is staff-muted, or is gone.
 */
export async function segmentBytes(trackId: number, seq: number, scope: { sessionId: number; userId: number } | { clipId: number; ownerId: number; owner: boolean }): Promise<Buffer | null> {
  const bucket = clipsBucket();
  if (!bucket) return null;
  const [row] = await db
    .select({ key: replayAudioSegments.objectKey, kind: replayAudioTracks.kind, userId: replayAudioTracks.userId, sessionId: replayAudioTracks.sessionId, clipId: replayAudioTracks.clipId, muted: replayAudioTracks.staffMutedAt })
    .from(replayAudioSegments)
    .innerJoin(replayAudioTracks, eq(replayAudioTracks.id, replayAudioSegments.trackId))
    .where(and(eq(replayAudioSegments.trackId, trackId), eq(replayAudioSegments.seq, seq)))
    .limit(1);
  if (!row || row.muted) return null;
  if ('sessionId' in scope) {
    if (row.sessionId !== scope.sessionId || row.userId !== scope.userId) return null;
  } else {
    if (row.clipId !== scope.clipId || row.userId !== scope.ownerId) return null;
    if (!scope.owner && row.kind === 'pc' && (await voicePrefs(scope.ownerId)).mutePcPublic) return null;
  }
  const got = await getObject(row.key, { bucket, timeoutMs: 20_000 });
  return got?.bytes ?? null;
}

// ── Deleting and the quota ──────────────────────────────────────────────────────────────────────

async function dropTracks(ids: number[]): Promise<number> {
  if (!ids.length) return 0;
  const bucket = clipsBucket();
  const keys = await db.select({ key: replayAudioSegments.objectKey }).from(replayAudioSegments).where(inArray(replayAudioSegments.trackId, ids));
  if (bucket && keys.length) await delKeys(keys.map((k) => k.key), bucket);
  const gone = await db.delete(replayAudioTracks).where(inArray(replayAudioTracks.id, ids)).returning({ id: replayAudioTracks.id });
  return gone.length;
}

/** Deletes your session's audio now (the replay stays). Resolves to how many tracks went. */
export async function deleteSessionVoice(userId: number, sessionId: number): Promise<number> {
  const rows = await db
    .select({ id: replayAudioTracks.id })
    .from(replayAudioTracks)
    .where(and(eq(replayAudioTracks.sessionId, sessionId), eq(replayAudioTracks.userId, userId)));
  return dropTracks(rows.map((r) => r.id));
}

/** Deletes one of your tracks (a session's or a clip's). */
export async function deleteTrack(userId: number, trackId: number): Promise<boolean> {
  const t = await ownTrack(userId, trackId);
  return t ? (await dropTracks([trackId])) > 0 : false;
}

/**
 * Bytes of audio held, for the storage quota (lib/clipStorageRules): every track this person owns,
 * or one session's. Counted from the rows, the same way clip bytes are.
 */
export async function voiceBytes(where: { userId: number; sessionId?: number }): Promise<number> {
  // Always one person's: a session id alone could read someone else's totals.
  const own = eq(replayAudioTracks.userId, where.userId);
  const [{ n }] = await db
    .select({ n: sql<number>`coalesce(sum(${replayAudioTracks.bytes}), 0)::bigint` })
    .from(replayAudioTracks)
    .where(where.sessionId != null ? and(own, eq(replayAudioTracks.sessionId, where.sessionId)) : own);
  return Number(n) || 0;
}

/**
 * Cutting a stretch of a session into a clip (lib/replaySession cutSession) takes its audio with it:
 * every segment reaching [fromMs, toMs) is copied to tracks of the clip's own, so the clip keeps its
 * voice after the session is gone. Best effort: a copy that fails leaves the clip without it.
 */
export async function copyVoiceToClip(userId: number, sessionId: number, clipId: number, fromMs: number, toMs: number): Promise<number> {
  const bucket = clipsBucket();
  if (!bucket) return 0;
  const tracks = await db
    .select()
    .from(replayAudioTracks)
    .where(and(eq(replayAudioTracks.sessionId, sessionId), eq(replayAudioTracks.userId, userId), isNull(replayAudioTracks.staffMutedAt)));
  let copied = 0;
  for (const t of tracks) {
    const segs = await db.select().from(replayAudioSegments).where(eq(replayAudioSegments.trackId, t.id));
    const pick = segmentsIn(segs, fromMs, toMs);
    if (!pick.length) continue;
    const [nt] = await db
      .insert(replayAudioTracks)
      .values({ userId, clipId, kind: t.kind, label: t.label, codec: t.codec, channels: t.channels, mutes: readRanges(t.mutes).filter((m) => m.to > fromMs && m.from < toMs).map((m) => [m.from, m.to]) })
      .returning({ id: replayAudioTracks.id });
    let bytes = 0;
    let first = Infinity;
    let last = -Infinity;
    for (const [i, s] of pick.entries()) {
      const got = await getObject(s.objectKey, { bucket, timeoutMs: 20_000 }).catch(() => null);
      if (!got) continue;
      const key = voiceObjectKey(userId, nt.id, i, randomBytes(9).toString('base64url'));
      await put(key, got.bytes, 'audio/webm', { bucket, cacheControl: 'private, no-store', timeoutMs: 30_000 });
      await db.insert(replayAudioSegments).values({ trackId: nt.id, seq: i, fromMs: s.fromMs, toMs: s.toMs, bytes: s.bytes, objectKey: key, clock: s.clock });
      bytes += s.bytes;
      first = Math.min(first, s.fromMs);
      last = Math.max(last, s.toMs);
      copied++;
    }
    await db
      .update(replayAudioTracks)
      .set({ bytes, segments: copied, firstMs: Number.isFinite(first) ? first : null, lastMs: Number.isFinite(last) ? last : null })
      .where(eq(replayAudioTracks.id, nt.id));
  }
  return copied;
}

/**
 * The daily sweep (cron/media-retention): tracks whose session and clip are both gone (deleted by
 * their owner, or the session's 90 days ran out) go with their objects. A little grace so a track
 * made a moment ago and not linked yet is never caught.
 */
export async function purgeVoice(now: Date, opts: { dryRun?: boolean; batch?: number } = {}): Promise<{ tracks: number }> {
  const due = await db
    .select({ id: replayAudioTracks.id })
    .from(replayAudioTracks)
    .where(and(isNull(replayAudioTracks.sessionId), isNull(replayAudioTracks.clipId), lt(replayAudioTracks.updatedAt, new Date(now.getTime() - 3_600_000))))
    .limit(opts.batch ?? 500);
  if (opts.dryRun) return { tracks: due.length };
  return { tracks: await dropTracks(due.map((r) => r.id)) };
}

// ── Reports and staff ───────────────────────────────────────────────────────────────────────────

export async function recordVoiceReport(reporterId: number, r: { trackId: number | null; streamId: number | null; ownerId: number; kind: VoiceTrackKind; atMs: number | null; reason: VoiceReportReason; note: string | null }): Promise<void> {
  await db.insert(replayAudioReports).values({ reporterId, ownerId: r.ownerId, trackId: r.trackId, streamId: r.streamId, kind: r.kind, atMs: r.atMs, reason: r.reason, note: r.note });
}

/** Who owns a track, when a viewer may report it (the route checks they could hear it). */
export async function trackOwner(trackId: number): Promise<{ userId: number; clipId: number | null; sessionId: number | null; kind: string } | null> {
  const [t] = await db
    .select({ userId: replayAudioTracks.userId, clipId: replayAudioTracks.clipId, sessionId: replayAudioTracks.sessionId, kind: replayAudioTracks.kind })
    .from(replayAudioTracks)
    .where(eq(replayAudioTracks.id, trackId))
    .limit(1);
  return t ?? null;
}

export type VoiceReportRow = typeof replayAudioReports.$inferSelect;

export async function listVoiceReports(open: boolean, limit = 100): Promise<VoiceReportRow[]> {
  return db
    .select()
    .from(replayAudioReports)
    .where(open ? isNull(replayAudioReports.handledAt) : sql`${replayAudioReports.handledAt} is not null`)
    .orderBy(desc(replayAudioReports.createdAt))
    .limit(limit);
}

export type StaffVoiceAction = 'mute' | 'unmute' | 'delete' | 'block' | 'unblock' | 'dismiss';

/**
 * Staff acting on a report: mute (or unmute) its track, delete it, turn the owner's live voice off
 * (any running stream's voice room is closed at once through the push server), or dismiss it. Every
 * other open report on the same track or owner closes with it where it applies.
 */
export async function staffVoiceAction(staffId: number, reportId: number, action: StaffVoiceAction): Promise<boolean> {
  const [rep] = await db.select().from(replayAudioReports).where(eq(replayAudioReports.id, reportId)).limit(1);
  if (!rep) return false;
  const now = new Date();
  if ((action === 'mute' || action === 'unmute' || action === 'delete') && rep.trackId == null) return false;
  if ((action === 'block' || action === 'unblock') && rep.ownerId == null) return false;
  if (action === 'mute' || action === 'unmute') {
    await db
      .update(replayAudioTracks)
      .set({ staffMutedAt: action === 'mute' ? now : null, updatedAt: now })
      .where(eq(replayAudioTracks.id, rep.trackId!));
  } else if (action === 'delete') {
    await dropTracks([rep.trackId!]);
  } else if (action === 'block' || action === 'unblock') {
    const set = action === 'block' ? { staffBlockedAt: now, staffBlockedBy: staffId, updatedAt: now } : { staffBlockedAt: null, staffBlockedBy: null, updatedAt: now };
    await db
      .insert(replayVoicePrefs)
      .values({ userId: rep.ownerId!, ...set })
      .onConflictDoUpdate({ target: replayVoicePrefs.userId, set });
    if (action === 'block') {
      const live = await db
        .select({ id: replayStreams.id })
        .from(replayStreams)
        .where(and(eq(replayStreams.userId, rep.ownerId!), isNull(replayStreams.endedAt)));
      if (live.length) await db.execute(sql`select pg_notify('anvil_push', ${JSON.stringify({ k: 'voice-off', s: live.map((l) => l.id) })})`);
    }
  }
  const outcome = { mute: 'muted', unmute: 'unmuted', delete: 'deleted', block: 'blocked', unblock: 'unblocked', dismiss: 'dismissed' }[action];
  await db.update(replayAudioReports).set({ outcome, handledBy: staffId, handledAt: now }).where(eq(replayAudioReports.id, reportId));
  return true;
}
