/**
 * Replay videos, the database half (rules: lib/clipRenderRules; drawing: scripts/render-worker).
 *
 * When a clip's scene replay comes in (or its owner asks from the clip board) a job is queued: the
 * stretch around the moment, as the player saw it (the recording's own shape and size, at most 720p worth of pixels, 30 fps, through their own camera). The render worker, a separate process on another box, claims one
 * job at a time with its secret (RENDER_WORKER_SECRET) and gets a claim of its own for that attempt;
 * only that claim reads the job's tape and voice, and only it hands the finished MP4 back. The video is
 * kept in the PRIVATE clips bucket, counted in its owner's clip storage, beside (never instead of) the
 * member's OBS clip.
 *
 * NO JOBS ARE QUEUED NOW (lib/clipRenderRules RENDER_QUEUE_ON is off: no render worker runs). The worker's
 * side below stays for when one does; videos already drawn still play and still go into a post.
 *
 * Discord: a moment's post carries the member's OBS clip when one comes (the upload route, as ever).
 * When none comes within the OBS grace, or the member has OBS off, the embed posts with the clip's poster
 * still (lib/clipPoster, Anvil Reel's frame at the moment) and a "Watch replay" link; a poster that comes
 * after the post is edited in. A clip's status moves pending/replay → posting → posted under one
 * conditional update, the same one the OBS upload's claim uses, so one moment is never posted twice.
 */
import { createHash, randomBytes } from 'node:crypto';
import { and, asc, eq, gte, inArray, isNotNull, isNull, lt, sql } from 'drizzle-orm';

import { db } from '@/db';
import { accounts, clipRenders, clipReplays, clips, events, practiceBoards, type Clip, type ClipRender } from '@/db/schema';
import { clipPosterBytes } from '@/lib/clipPoster';
import { POSTER_FILENAME, watchReplayButton } from '@/lib/clipPosterRules';
import { nextSmallerTarget } from '@/lib/clipArchiveRules';
import { containerOf, fitClip, ClipBusyError } from '@/lib/clipFit';
import { parseReplay, replayOf } from '@/lib/clipReplay';
import {
  clipPostPlan,
  OBS_GRACE_MS,
  pickRenderJob,
  POST_MAX_AGE_MS,
  PRIORITY_BOARD,
  PRIORITY_DISCORD,
  RENDER_CAP_BYTES,
  RENDER_CLAIM_TTL_MS,
  RENDER_FPS,
  RENDER_HEIGHT,
  RENDER_MAX_AGE_MS,
  RENDER_MAX_ATTEMPTS,
  RENDER_QUEUE_ON,
  RENDER_WIDTH,
  renderFileName,
  renderGivenUp,
  renderObjectKeys,
  renderWindow,
  type RenderReason,
} from '@/lib/clipRenderRules';
import { clipCaption, clipLabel, parseClipMoments } from '@/lib/clipRules';
import { clipStorageGate, refreshClipStorage } from '@/lib/clipStorage';
import { clipWebhookUrl, resolveClipTarget, settleClip, type ClipTarget } from '@/lib/clipStore';
import { CLIP_CACHE_CONTROL } from '@/lib/clipVideo';
import { editClipMessageVideo, postClipMessage } from '@/lib/discord';
import { clipEmbed } from '@/lib/discordEmbeds';
import { boostedClanIdsForAccount, withBoosterAuthor } from '@/lib/clanBoosts';
import { log } from '@/lib/logger';
import { getNotifyPrefs, recChatOf } from '@/lib/notifyPrefsStore';
import { filterChatKinds } from '@/lib/chatShowRules';
import { scrubPrivate } from '@/lib/replay3d/privacy';
import { apexOrigin } from '@/lib/seo';
import { clipsBucket, delKeys, getObject, presignedGet, put } from '@/lib/storage';
import { supporterForUsers, withSupporterAuthor } from '@/lib/supporter';
import { clipVoice, segmentBytes, type VoiceTrackView } from '@/lib/voice/voiceStore';

const sha = (s: string) => createHash('sha256').update(s).digest('hex');

// ── Queueing ────────────────────────────────────────────────────────────────────────────────────

export type QueueResult = { ok: true; id: number; fresh: boolean } | { ok: false; why: 'no-clip' | 'no-tape' | 'no-store' | 'off' };

/** The moment on the tape's own clock (ms after its first tick stamp), and the tape's length. */
function tapeClock(frames: readonly (readonly unknown[])[], momentAt: number | null): { momentMs: number | null; tapeMs: number } {
  const first = Number(frames[0]?.[0]);
  const last = Number(frames[frames.length - 1]?.[0]);
  if (!Number.isFinite(first) || !Number.isFinite(last)) return { momentMs: null, tapeMs: 0 };
  return { momentMs: momentAt != null && momentAt > 0 ? momentAt - first : null, tapeMs: Math.max(0, last - first) };
}

/**
 * Queue a replay video for a clip whose scene replay is in. Once per clip: a second call finds the job
 * already there (a failed one asked for again by its owner starts over). Nothing without the private
 * bucket to keep it in, and nothing at all while RENDER_QUEUE_ON is off (no worker runs).
 */
export async function queueClipRender(clipId: number, reason: RenderReason): Promise<QueueResult> {
  if (!RENDER_QUEUE_ON) return { ok: false, why: 'off' };
  if (!clipsBucket()) return { ok: false, why: 'no-store' };
  const clip = await db.query.clips.findFirst({ where: eq(clips.id, clipId), columns: { id: true, userId: true, status: true, moments: true } });
  if (!clip) return { ok: false, why: 'no-clip' };
  const replay = await replayOf(clipId);
  const parsed = replay ? parseReplay(replay.data) : null;
  if (!parsed) return { ok: false, why: 'no-tape' };
  const moments = parseClipMoments(clip.moments);
  const { momentMs, tapeMs } = tapeClock(parsed.frames, moments[0]?.at ?? null);
  const win = renderWindow(momentMs, tapeMs);
  // A Discord post may wait on it: OBS off, or an OBS clip that may not come.
  const priority = reason === 'moment' && (clip.status === 'pending' || clip.status === 'replay') ? PRIORITY_DISCORD : PRIORITY_BOARD;
  const [row] = await db
    .insert(clipRenders)
    .values({ clipId, userId: clip.userId, reason, priority, fromMs: win.fromMs, toMs: win.toMs, width: RENDER_WIDTH, height: RENDER_HEIGHT })
    .onConflictDoNothing({ target: clipRenders.clipId })
    .returning({ id: clipRenders.id });
  if (row) return { ok: true, id: row.id, fresh: true };
  const held = await db.query.clipRenders.findFirst({ where: eq(clipRenders.clipId, clipId), columns: { id: true, status: true } });
  if (!held) return { ok: false, why: 'no-clip' };
  if (reason === 'request' && held.status === 'failed') {
    await db
      .update(clipRenders)
      .set({ status: 'queued', attempts: 0, error: null, claimHash: null, claimedAt: null, createdAt: new Date(), updatedAt: new Date(), reason })
      .where(and(eq(clipRenders.id, held.id), eq(clipRenders.status, 'failed')));
    return { ok: true, id: held.id, fresh: true };
  }
  return { ok: true, id: held.id, fresh: false };
}

/** The clip's OBS clip posted: its replay video is now for the clip board only, and waits behind ones Discord needs. */
export async function renderNotNeededForDiscord(clipId: number): Promise<void> {
  await db
    .update(clipRenders)
    .set({ priority: PRIORITY_BOARD, updatedAt: new Date() })
    .where(and(eq(clipRenders.clipId, clipId), eq(clipRenders.status, 'queued')));
}

/**
 * A scene replay just came in for a clip: post now when nothing waits on an OBS clip (OBS off). No video
 * is queued for it (RENDER_QUEUE_ON). In the background: the plugin's upload is answered first. Never throws.
 */
export function afterReplayStored(clipId: number): void {
  void (async () => {
    await queueClipRender(clipId, 'moment');
    await dispatchClipPost(clipId);
  })().catch((e: unknown) => log.warn('clip-render.after-replay-failed', { clipId, error: (e as Error).message }));
}

/** A poster just came in for a clip: into its post when that went out without one. Never throws. */
export function afterPosterStored(clipId: number): void {
  void dispatchClipPost(clipId).catch((e: unknown) => log.warn('clip-poster.dispatch-failed', { clipId, error: (e as Error).message }));
}

// ── The worker's side ───────────────────────────────────────────────────────────────────────────

/** What the worker is handed with a claim: everything it needs to draw the job, nothing about who it is of. */
export interface ClaimedRenderJob {
  id: number;
  /** The worker's proof for this attempt, sent back on every call about the job. Never stored. */
  claim: string;
  fromMs: number;
  toMs: number;
  width: number;
  height: number;
  fps: number;
  /** The file name the video gets (the moment's words). */
  filename: string;
}

/** Claim the next job for the worker, or null when none waits. */
export async function claimRenderJob(now = Date.now()): Promise<ClaimedRenderJob | null> {
  const claim = randomBytes(24).toString('base64url');
  const picked = await db.transaction(async (tx) => {
    const rows = await tx
      .select({ id: clipRenders.id, status: clipRenders.status, priority: clipRenders.priority, attempts: clipRenders.attempts, createdAt: clipRenders.createdAt, claimedAt: clipRenders.claimedAt })
      .from(clipRenders)
      .where(and(inArray(clipRenders.status, ['queued', 'rendering']), lt(clipRenders.attempts, RENDER_MAX_ATTEMPTS), gte(clipRenders.createdAt, new Date(now - RENDER_MAX_AGE_MS))))
      .orderBy(asc(clipRenders.priority), asc(clipRenders.createdAt), asc(clipRenders.id))
      .limit(25)
      .for('update', { skipLocked: true });
    const pick = pickRenderJob(
      rows.map((r) => ({ ...r, createdAt: r.createdAt.getTime(), claimedAt: r.claimedAt?.getTime() ?? null })),
      now,
    );
    if (!pick) return null;
    const [row] = await tx
      .update(clipRenders)
      .set({ status: 'rendering', attempts: sql`${clipRenders.attempts} + 1`, claimHash: sha(claim), claimedAt: new Date(now), updatedAt: new Date(now) })
      .where(eq(clipRenders.id, pick.id))
      .returning();
    return row ?? null;
  });
  if (!picked) return null;
  const clip = await db.query.clips.findFirst({ where: eq(clips.id, picked.clipId), columns: { moments: true, title: true } });
  const label = clip?.title || clipLabel(parseClipMoments(clip?.moments));
  return { id: picked.id, claim, fromMs: picked.fromMs, toMs: picked.toMs, width: picked.width, height: picked.height, fps: RENDER_FPS, filename: renderFileName(picked.clipId, label) };
}

/** The job a worker's claim names, while that claim is still the job's live attempt. Null otherwise. */
export async function jobForClaim(id: number, claim: string, now = Date.now()): Promise<ClipRender | null> {
  if (!Number.isSafeInteger(id) || id <= 0 || typeof claim !== 'string' || claim.length < 16 || claim.length > 128) return null;
  const row = await db.query.clipRenders.findFirst({ where: and(eq(clipRenders.id, id), eq(clipRenders.status, 'rendering'), eq(clipRenders.claimHash, sha(claim))) });
  if (!row?.claimedAt || now - row.claimedAt.getTime() > RENDER_CLAIM_TTL_MS) return null;
  return row;
}

/**
 * The job's tape as the worker draws it: the clip's scene replay, scrubbed of private messages and (World
 * Hider on) world numbers the way a session's tape is (lib/replay3d/privacy); its game sound plays as the
 * player heard it (lib/replay3d/audio). The same replay anyone allowed to watch the clip is shown.
 */
export async function renderTape(job: Pick<ClipRender, 'clipId' | 'userId'>): Promise<Record<string, unknown> | null> {
  const replay = await replayOf(job.clipId);
  if (!replay || replay.userId !== job.userId) return null;
  const parsed = parseReplay(replay.data);
  if (!parsed) return null;
  // Only the chat its owner shows in recordings (lib/chatShowRules); private messages, when shown, World Hider still scrubbed.
  const show = await recChatOf(job.userId);
  scrubPrivate(parsed.frames as unknown[], null, () => null, show.private);
  filterChatKinds(parsed.frames as unknown[], show);
  return { ...parsed };
}

/**
 * The job's voice tracks as a public viewer hears them (the video may go to a clan channel): never PC
 * audio when its owner keeps that off public replays, never a track staff muted (lib/voice/voiceStore).
 */
export function renderVoice(job: Pick<ClipRender, 'clipId' | 'userId'>): Promise<VoiceTrackView[]> {
  return clipVoice(job.clipId, job.userId, false);
}

/** One voice segment's bytes for the job, on the same public terms. */
export function renderVoiceSegment(job: Pick<ClipRender, 'clipId' | 'userId'>, trackId: number, seq: number): Promise<Buffer | null> {
  return segmentBytes(trackId, seq, { clipId: job.clipId, ownerId: job.userId, owner: false });
}

export type FinishResult = { ok: true } | { ok: false; status: number; error: string };

/**
 * The worker hands in the finished video (and a poster still). Checked (an MP4, under the Discord cap),
 * weighed against its owner's storage, kept, recorded, then the clip's Discord post gets it. A claim
 * that lost the job meanwhile keeps nothing.
 */
export async function finishRender(job: ClipRender, claim: string, video: Buffer, poster: Buffer | null, renderMs: number | null): Promise<FinishResult> {
  const bucket = clipsBucket();
  if (!bucket) return { ok: false, status: 503, error: 'No clip storage' };
  if (video.byteLength === 0 || video.byteLength > RENDER_CAP_BYTES || containerOf(new Uint8Array(video.buffer, video.byteOffset, Math.min(16, video.byteLength))) !== 'mov') {
    await failRender(job, claim, 'bad-video');
    return { ok: false, status: 400, error: 'Not an MP4 under the cap' };
  }
  const posterOk = poster && poster.byteLength > 0 && poster.byteLength <= 2 * 1024 * 1024 && poster[0] === 0xff && poster[1] === 0xd8 ? poster : null;
  const bytes = video.byteLength + (posterOk?.byteLength ?? 0);
  const gate = await clipStorageGate(job.userId, bytes);
  if (!gate.ok) {
    await settleJob(job.id, claim, { status: 'failed', error: 'storage-full' });
    return { ok: false, status: 507, error: gate.error };
  }
  const keys = renderObjectKeys(job.userId, randomBytes(18).toString('base64url'));
  const opts = { bucket, timeoutMs: 120_000, cacheControl: CLIP_CACHE_CONTROL };
  try {
    await put(keys.video, video, 'video/mp4', opts);
  } catch (e) {
    await delKeys([keys.video], bucket).catch(() => undefined);
    log.warn('clip-render.put-failed', { jobId: job.id, error: (e as Error).message });
    await failRender(job, claim, 'store-failed');
    return { ok: false, status: 502, error: 'Could not keep the video' };
  }
  const posterKey = posterOk
    ? await put(keys.poster, posterOk, 'image/jpeg', opts)
        .then(() => keys.poster)
        .catch(() => null)
    : null;
  const kept = await db
    .update(clipRenders)
    .set({
      status: 'done',
      videoKey: keys.video,
      posterKey,
      videoBytes: video.byteLength + (posterKey && posterOk ? posterOk.byteLength : 0),
      renderMs: renderMs != null && Number.isFinite(renderMs) ? Math.max(0, Math.min(2_000_000_000, Math.round(renderMs))) : null,
      finishedAt: new Date(),
      claimHash: null,
      error: null,
      updatedAt: new Date(),
    })
    .where(and(eq(clipRenders.id, job.id), eq(clipRenders.status, 'rendering'), eq(clipRenders.claimHash, sha(claim))))
    .returning({ id: clipRenders.id });
  if (!kept.length) {
    // Another attempt has the job now (this one was taken for dead): what it stored goes.
    await delKeys([keys.video, ...(posterKey ? [posterKey] : [])], bucket).catch(() => undefined);
    return { ok: false, status: 410, error: 'Claim lost' };
  }
  await refreshClipStorage(job.userId).catch((e) => log.warn('clip-render.storage-refresh-failed', { userId: job.userId, error: (e as Error).message }));
  log.info('clip-render.done', { jobId: job.id, clipId: job.clipId, bytes, renderMs });
  await dispatchClipPost(job.clipId).catch((e: unknown) => log.warn('clip-render.dispatch-failed', { clipId: job.clipId, error: (e as Error).message }));
  return { ok: true };
}

/** The attempt failed: tried again later while tries are left, else given up. */
export async function failRender(job: Pick<ClipRender, 'id' | 'attempts'>, claim: string, error: string): Promise<void> {
  await settleJob(job.id, claim, { status: job.attempts >= RENDER_MAX_ATTEMPTS ? 'failed' : 'queued', error: error.slice(0, 200) });
}

async function settleJob(id: number, claim: string, to: { status: 'queued' | 'failed'; error: string }): Promise<void> {
  await db
    .update(clipRenders)
    .set({ status: to.status, error: to.error, claimHash: null, claimedAt: null, updatedAt: new Date() })
    .where(and(eq(clipRenders.id, id), eq(clipRenders.status, 'rendering'), eq(clipRenders.claimHash, sha(claim))));
}

// ── The kept video ──────────────────────────────────────────────────────────────────────────────

/** A clip's finished replay video, or null. */
export async function doneRender(clipId: number): Promise<ClipRender | null> {
  const row = await db.query.clipRenders.findFirst({ where: and(eq(clipRenders.clipId, clipId), eq(clipRenders.status, 'done'), isNotNull(clipRenders.videoKey)) });
  return row ?? null;
}

/**
 * Signed links to a clip's replay video and its poster (CLIP_LINK_TTL_S, the private bucket), or null
 * when it has none. `download`: the link saves the file under this name rather than playing it. Ask only
 * after the viewer's check.
 */
export async function renderMedia(clipId: number, opts: { download?: string } = {}): Promise<{ url: string; poster: string | null } | null> {
  const bucket = clipsBucket();
  const row = bucket ? await doneRender(clipId) : null;
  if (!row?.videoKey || !bucket) return null;
  const [url, poster] = await Promise.all([
    presignedGet(row.videoKey, 600, bucket, opts.download ? { download: opts.download } : undefined),
    row.posterKey ? presignedGet(row.posterKey, 600, bucket) : null,
  ]);
  return { url, poster };
}

// ── Discord ─────────────────────────────────────────────────────────────────────────────────────

/** The board name a clip's caption may carry: a real board's, never a practice board's. */
async function boardName(eventId: number | null): Promise<string | null> {
  if (eventId == null) return null;
  const practice = await db.query.practiceBoards.findFirst({ where: eq(practiceBoards.eventId, eventId), columns: { eventId: true } });
  if (practice) return null;
  // clan-scope: global -- the board the site itself stored on this member's own clip; only its name is read.
  const event = await db.query.events.findFirst({ where: eq(events.id, eventId), columns: { name: true } });
  return event?.name ?? null;
}

/** The embed a clip posts with, built as the OBS upload builds it (lib/discordEmbeds clipEmbed, the author line). */
async function clipPostEmbed(clip: Clip, target: ClipTarget): Promise<Record<string, unknown>> {
  const moments = parseClipMoments(clip.moments);
  const acct = await db.query.accounts.findFirst({ where: eq(accounts.id, clip.accountId), columns: { rsn: true } });
  const rsn = acct?.rsn ?? null;
  const raw = clipEmbed({ rsn, moment: clipCaption(rsn, moments) || null, eventName: await boardName(moments[0]?.eventId ?? null).catch(() => null) }) as unknown as Record<string, unknown>;
  const supporter = (await supporterForUsers([clip.userId]).catch(() => new Map())).get(clip.userId) ?? null;
  const boosted = target.destKind === 'clan' && (await boostedClanIdsForAccount(clip.accountId).catch(() => new Set<number>())).has(target.clanId);
  return boosted ? withBoosterAuthor(raw, apexOrigin()) : withSupporterAuthor(raw, supporter?.tier.id ?? null, apexOrigin(), supporter?.style ?? null, supporter?.tenure.id ?? null);
}

/** The replay video's bytes from the bucket, with its file name. */
async function renderFile(render: ClipRender, clip: Clip): Promise<{ bytes: ArrayBuffer; filename: string } | null> {
  const bucket = clipsBucket();
  if (!bucket || !render.videoKey) return null;
  const got = await getObject(render.videoKey, { bucket, timeoutMs: 30_000 }).catch(() => null);
  if (!got?.bytes.byteLength) return null;
  const b = got.bytes;
  return { bytes: b.buffer.slice(b.byteOffset, b.byteOffset + b.byteLength) as ArrayBuffer, filename: renderFileName(clip.id, clip.title || clipLabel(parseClipMoments(clip.moments))) };
}

/**
 * Send `file`, and when the clan's server says it is too big (413), the next size down (as the OBS
 * upload does, lib/clipArchiveRules nextSmallerTarget). `send` is one try.
 */
async function sendShrinking<R extends { ok: boolean; status: number }>(file: { bytes: ArrayBuffer; filename: string }, send: (f: { bytes: ArrayBuffer; filename: string }) => Promise<R>): Promise<{ result: R; file: { bytes: ArrayBuffer; filename: string } }> {
  let sent = file;
  let result = await send(sent);
  for (let cap = nextSmallerTarget(sent.bytes.byteLength); result.status === 413 && cap != null; cap = nextSmallerTarget(sent.bytes.byteLength)) {
    let smaller: { bytes: ArrayBuffer; filename: string } | null = null;
    try {
      smaller = await fitClip(sent.bytes, sent.filename, cap, 0);
    } catch (err) {
      if (!(err instanceof ClipBusyError)) throw err;
    }
    if (!smaller || smaller.bytes.byteLength >= sent.bytes.byteLength) break;
    sent = smaller;
    result = await send(sent);
  }
  return { result, file: sent };
}

/** The clip's scene replay row: whether it came in, and its poster still. */
type TapeRow = { uploadedAt: Date | null; posterKey: string | null; posterSentAt: Date | null };

/** The poster still as an attachment, and the embed pointing at it; the embed as it was when there is none. */
async function withPoster(embed: Record<string, unknown>, tape: TapeRow | null): Promise<{ embed: Record<string, unknown>; file: { bytes: ArrayBuffer; filename: string } | null }> {
  const bytes = tape?.posterKey ? await clipPosterBytes(tape.posterKey) : null;
  if (!bytes) return { embed, file: null };
  return {
    embed: { ...embed, image: { url: `attachment://${POSTER_FILENAME}` } },
    file: { bytes: bytes.buffer.slice(bytes.byteOffset, bytes.byteOffset + bytes.byteLength) as ArrayBuffer, filename: POSTER_FILENAME },
  };
}

/** The "Watch replay" link button for a clip that has its scene replay (empty when it hasn't). */
export const replayLink = (clipId: number, hasTape: boolean) => (hasTape ? watchReplayButton(apexOrigin(), clipId) : undefined);

/**
 * Bring a clip's Discord post up to date (lib/clipRenderRules clipPostPlan): post it without an OBS clip
 * once nothing waits on one (its poster and a "Watch replay" link), edit its poster in when that came after,
 * or a replay video drawn before renders stopped. Settings are read now, as the OBS upload reads them: Clips
 * off, sharing off, the clan's clips feed off or no destination, and nothing posts. Safe to call any time,
 * from anywhere, more than once.
 */
export async function dispatchClipPost(clipId: number, now = Date.now()): Promise<'wait' | 'posted' | 'attached' | 'none'> {
  const clip = await db.query.clips.findFirst({ where: eq(clips.id, clipId) });
  // Deleted, or hidden by its owner or the clan's staff: nothing more goes to Discord for it.
  if (!clip || clip.removedAt || clip.hiddenAt || clip.clanHiddenAt) return 'none';
  const [tapeRow, render] = await Promise.all([
    db.query.clipReplays.findFirst({ where: eq(clipReplays.clipId, clipId), columns: { uploadedAt: true, posterKey: true, posterSentAt: true } }),
    db.query.clipRenders.findFirst({ where: eq(clipRenders.clipId, clipId) }),
  ]);
  const tape = tapeRow ?? null;
  const plan = clipPostPlan(
    {
      status: clip.status,
      postVia: clip.postVia,
      createdAt: clip.createdAt.getTime(),
      hasTape: !!tape?.uploadedAt,
      render: render ? { done: render.status === 'done' && !!render.videoKey, attached: render.attachedAt != null, failed: render.status === 'failed' } : null,
      poster: tape?.posterKey ? { sent: tape.posterSentAt != null } : null,
      hasMessage: !!clip.messageId,
    },
    now,
  );
  if (plan === 'post') return postWithoutObs(clip, render ?? null, tape);
  if (plan === 'attach' && render) return attachRender(clip, render, !!tape?.uploadedAt);
  if (plan === 'poster' && tape) return attachPoster(clip, tape);
  return plan === 'wait' ? 'wait' : 'none';
}

async function postWithoutObs(clip: Clip, render: ClipRender | null, tape: TapeRow | null): Promise<'posted' | 'none'> {
  const was = clip.status as 'pending' | 'replay';
  // The claim: the same move the OBS upload makes (lib/clipStore claimClip), so only one of them posts.
  const claimed = await db
    .update(clips)
    .set({ status: 'posting', postVia: 'render' })
    .where(and(eq(clips.id, clip.id), eq(clips.status, was), isNull(clips.postVia)))
    .returning({ id: clips.id });
  if (!claimed.length) return 'none';
  // Nothing posted. An OBS-on clip with nowhere to go waits on for its OBS upload, marked as tried (the
  // upload keeps it on their profile, lib/clipStore 'kept'); 'failed' when Discord refused. A replay-only
  // clip goes back to being one, marked as tried.
  const undo = (failed: boolean) =>
    db
      .update(clips)
      .set(was === 'pending' ? (failed ? { status: 'failed', postVia: null } : { status: 'pending', postVia: 'none' }) : { status: 'replay', postVia: 'none' })
      .where(eq(clips.id, clip.id));
  try {
    const prefs = (await getNotifyPrefs(clip.userId)).clips;
    const target = prefs.on ? await resolveClipTarget(clip.userId, clip.clanId, prefs) : null;
    if (!target) {
      await undo(false);
      return 'none';
    }
    const base = await clipPostEmbed(clip, target);
    const components = replayLink(clip.id, !!tape?.uploadedAt);
    // A replay video drawn before renders stopped still goes in; otherwise the poster still, when one came.
    const ready = render?.status === 'done' && render.videoKey ? await renderFile(render, clip) : null;
    let posted: Awaited<ReturnType<typeof postClipMessage>>;
    let filename: string | null = null;
    let posterSent = false;
    if (ready) {
      const r = await sendShrinking(ready, (f) => postClipMessage(target.url, { embed: base, attachment: f, clanId: target.clanId, components }));
      posted = r.result;
      filename = r.file.filename;
      // Too big for that server even shrunk: the embed alone, as when no video is ready.
      if (!posted.ok && posted.status === 413) {
        posted = await postClipMessage(target.url, { embed: base, attachment: null, clanId: target.clanId, components });
        filename = null;
      }
    } else {
      const { embed, file } = await withPoster(base, tape);
      posted = await postClipMessage(target.url, { embed, attachment: file, clanId: target.clanId, components });
      posterSent = !!file && posted.ok;
    }
    if (!posted.ok || !posted.webhookUrl) {
      await undo(true);
      log.warn('clip-render.post-failed', { clipId: clip.id, status: posted.status });
      return 'none';
    }
    await settleClip(clip.id, {
      status: 'posted',
      destKind: target.destKind,
      destRef: target.destRef,
      webhookUrl: posted.webhookUrl,
      channelId: posted.message?.channel_id ?? null,
      messageId: posted.message?.id ?? null,
      // Only a video's name: the poster is never taken for the clip's file.
      filename: filename ? (posted.message?.attachments?.[0]?.filename ?? filename) : '',
    });
    // Posted with the video in it (or it could never fit there): nothing to edit in later.
    if (render && ready) await db.update(clipRenders).set({ attachedAt: new Date(), ...(filename ? {} : { error: 'too-big-for-channel' }) }).where(eq(clipRenders.id, render.id));
    if (posterSent) await db.update(clipReplays).set({ posterSentAt: new Date() }).where(eq(clipReplays.clipId, clip.id));
    log.info('clip-render.posted', { clipId: clip.id, withVideo: !!filename, withPoster: posterSent });
    return 'posted';
  } catch (e) {
    await undo(true).catch(() => undefined);
    throw e;
  }
}

/** The message the clip posted, the webhook that owns it, and the embed as it would be built now. */
async function postedMessage(clip: Clip): Promise<{ hook: string; embed: Record<string, unknown> } | null> {
  const hook = await clipWebhookUrl(clip);
  // The webhook it posted through is gone: nothing can edit that message any more.
  if (!hook) return null;
  // The embed as it would be built now (the author line may have changed: that is fine on an edit).
  const target: ClipTarget = clip.destKind === 'clan' && clip.clanId != null ? { destKind: 'clan', destRef: clip.destRef ?? '', clanId: clip.clanId, url: hook } : { destKind: 'personal', destRef: clip.destRef ?? '', clanId: null, url: hook };
  return { hook, embed: await clipPostEmbed(clip, target) };
}

/** The poster came after the post: edited into the message (its embed's image), the replay link kept. */
async function attachPoster(clip: Clip, tape: TapeRow): Promise<'attached' | 'none'> {
  // Claimed by marking it sent first: two sweeps never edit one message twice.
  const claimed = await db
    .update(clipReplays)
    .set({ posterSentAt: new Date() })
    .where(and(eq(clipReplays.clipId, clip.id), isNull(clipReplays.posterSentAt), isNotNull(clipReplays.posterKey)))
    .returning({ clipId: clipReplays.clipId });
  if (!claimed.length || !clip.messageId) return 'none';
  const release = () => db.update(clipReplays).set({ posterSentAt: null }).where(eq(clipReplays.clipId, clip.id));
  try {
    const msg = await postedMessage(clip);
    if (!msg) return 'none';
    const { embed, file } = await withPoster(msg.embed, tape);
    if (!file) {
      await release();
      return 'none';
    }
    const result = await editClipMessageVideo(msg.hook, clip.messageId, { embed, attachment: file, components: replayLink(clip.id, !!tape.uploadedAt) });
    if (result.ok) {
      log.info('clip-poster.attached', { clipId: clip.id });
      return 'attached';
    }
    // 404: the message is gone (deleted in Discord). Done either way, but a passing failure is tried again.
    if (result.status === 404 || result.status === 413) return 'none';
    await release();
    return 'none';
  } catch (e) {
    await release().catch(() => undefined);
    throw e;
  }
}

async function attachRender(clip: Clip, render: ClipRender, hasTape: boolean): Promise<'attached' | 'none'> {
  // Claimed by marking it attached first: two sweeps never edit one message twice.
  const claimed = await db
    .update(clipRenders)
    .set({ attachedAt: new Date() })
    .where(and(eq(clipRenders.id, render.id), isNull(clipRenders.attachedAt)))
    .returning({ id: clipRenders.id });
  if (!claimed.length || !clip.messageId) return 'none';
  const release = () => db.update(clipRenders).set({ attachedAt: null }).where(eq(clipRenders.id, render.id));
  try {
    const msg = await postedMessage(clip);
    if (!msg) return 'none';
    const file = await renderFile(render, clip);
    if (!file) {
      await release();
      return 'none';
    }
    const { result, file: sent } = await sendShrinking(file, (f) => editClipMessageVideo(msg.hook, clip.messageId!, { embed: msg.embed, attachment: f, components: replayLink(clip.id, hasTape) }));
    if (result.ok) {
      await db
        .update(clips)
        .set({ filename: result.message?.attachments?.[0]?.filename ?? sent.filename })
        .where(eq(clips.id, clip.id));
      log.info('clip-render.attached', { clipId: clip.id, bytes: sent.bytes.byteLength });
      return 'attached';
    }
    // 404: the message is gone (deleted in Discord); 413: too big for that server even shrunk. Either way done.
    if (result.status === 404 || result.status === 413) {
      await db.update(clipRenders).set({ error: result.status === 413 ? 'too-big-for-channel' : 'message-gone' }).where(eq(clipRenders.id, render.id));
      return 'none';
    }
    await release();
    return 'none';
  } catch (e) {
    await release().catch(() => undefined);
    throw e;
  }
}

// ── The minute sweep (api/cron/clip-renders) ────────────────────────────────────────────────────

/**
 * Every minute: give up jobs out of tries or too old; post the clips whose OBS grace ran out (and any
 * replay-only clip whose post was missed); edit posters (and videos drawn before renders stopped) into
 * posts that went out without them; and, only while RENDER_QUEUE_ON, queue a video for a recent clip
 * whose replay came in without one.
 */
export async function runClipRenderSweep(now = Date.now()): Promise<{ gaveUp: number; posted: number; attached: number; queued: number }> {
  let gaveUp = 0;
  const open = await db
    .select({ id: clipRenders.id, status: clipRenders.status, priority: clipRenders.priority, attempts: clipRenders.attempts, createdAt: clipRenders.createdAt, claimedAt: clipRenders.claimedAt })
    .from(clipRenders)
    .where(inArray(clipRenders.status, ['queued', 'rendering']))
    .limit(500);
  for (const j of open) {
    const why = renderGivenUp({ ...j, createdAt: j.createdAt.getTime(), claimedAt: j.claimedAt?.getTime() ?? null }, now);
    if (!why) continue;
    await db
      .update(clipRenders)
      .set({ status: 'failed', error: why, claimHash: null, updatedAt: new Date(now) })
      .where(and(eq(clipRenders.id, j.id), inArray(clipRenders.status, ['queued', 'rendering'])));
    gaveUp++;
  }

  const since = new Date(now - RENDER_MAX_AGE_MS);
  // Not yet posted: only within the post window (lib/clipRenderRules POST_MAX_AGE_MS); posted ones may still get their poster.
  const postSince = new Date(now - POST_MAX_AGE_MS);
  const hasTape = sql`exists (select 1 from "clip_replays" cr where cr."clip_id" = "clips"."id" and cr."uploaded_at" is not null)`;
  // clan-scope: global -- the platform's own upkeep of clip posts, each settled by its own clip's settings.
  const due = await db
    .select({ id: clips.id })
    .from(clips)
    .where(
      and(
        gte(clips.createdAt, since),
        hasTape,
        sql`(
          (${clips.status} = 'pending' and ${clips.postVia} is null and ${clips.createdAt} <= ${new Date(now - OBS_GRACE_MS)} and ${clips.createdAt} >= ${postSince})
          or (${clips.status} = 'replay' and ${clips.postVia} is null and ${clips.createdAt} >= ${postSince})
          or (${clips.status} = 'posted' and ${clips.postVia} = 'render' and (
            exists (select 1 from "clip_renders" r where r."clip_id" = "clips"."id" and r."status" = 'done' and r."attached_at" is null)
            or exists (select 1 from "clip_replays" cp where cp."clip_id" = "clips"."id" and cp."poster_key" is not null and cp."poster_sent_at" is null)))
        )`,
      ),
    )
    .orderBy(asc(clips.createdAt))
    .limit(50);
  let posted = 0;
  let attached = 0;
  for (const c of due) {
    const r = await dispatchClipPost(c.id, now).catch((e: unknown) => {
      log.warn('clip-render.sweep-dispatch-failed', { clipId: c.id, error: (e as Error).message });
      return 'none' as const;
    });
    if (r === 'posted') posted++;
    if (r === 'attached') attached++;
  }

  // A render post cut off half way (the process stopped between its claim and Discord's answer): failed,
  // so it never sits as 'posting' for good. Whether Discord got it can't be known; it isn't tried again.
  // clan-scope: global -- the same platform upkeep, one clip at a time by its own state.
  await db
    .update(clips)
    .set({ status: 'failed' })
    .where(and(eq(clips.status, 'posting'), eq(clips.postVia, 'render'), lt(clips.createdAt, new Date(now - 30 * 60_000)), gte(clips.createdAt, since)));

  // A replay that came in while the queue step failed (or before this shipped, within the hour).
  let queued = 0;
  if (RENDER_QUEUE_ON && clipsBucket()) {
    const missing = await db
      .select({ id: clips.id })
      .from(clips)
      .innerJoin(clipReplays, eq(clipReplays.clipId, clips.id))
      .where(
        and(
          isNotNull(clipReplays.uploadedAt),
          gte(clipReplays.uploadedAt, new Date(now - 60 * 60_000)),
          inArray(clips.status, ['pending', 'posting', 'posted', 'kept', 'local', 'replay']),
          sql`not exists (select 1 from "clip_renders" r where r."clip_id" = "clips"."id")`,
        ),
      )
      .limit(50);
    for (const m of missing) if ((await queueClipRender(m.id, 'moment').catch(() => null))?.ok) queued++;
  }
  return { gaveUp, posted, attached, queued };
}
