/**
 * Replay videos: the rules (lib/clipRenders keeps, scripts/render-worker draws). A clip's scene replay
 * drawn into an MP4 on the render worker, kept beside the member's OBS clip, and sent to Discord only
 * when no OBS clip came for that moment.
 *
 * Pure: no database, no `@/` imports, so tests need neither.
 */

import { CLIP_FIT_BYTES } from './clipArchiveRules.ts';

/**
 * The most a replay video is drawn at: 1280 x 720 worth of pixels, 30 frames a second. A job keeps these
 * as its budget; the video itself has the recording's own shape and size (its client canvas, the whole
 * game window as the player saw it: lib/replay3d/export recordedSize), scaled down only when bigger than
 * this. No black bars, no vertical crop.
 */
export const RENDER_WIDTH = 1280;
export const RENDER_HEIGHT = 720;
export const RENDER_FPS = 30;
/** The stretch drawn around the moment: as an OBS clip is cut (lib/clipFit CLIP_TAIL_S 15 s, ~12 s before and ~3 s after). */
export const RENDER_BEFORE_MS = 12_000;
export const RENDER_AFTER_MS = 3_000;
/** A job is tried this many times (a worker that died mid-render counts as a try). */
export const RENDER_MAX_ATTEMPTS = 3;
/** A claim not finished in this long is taken as dead, and the job may be claimed again. A 15 s clip took
 * ~7 minutes on two busy cores with SwiftShader (no GPU), so this leaves room for a slow one. */
export const RENDER_CLAIM_TTL_MS = 25 * 60_000;
/** A job still waiting after this is let go ('failed', 'stale'): a backlog never grows without end. */
export const RENDER_MAX_AGE_MS = 24 * 60 * 60_000;
/**
 * How long a Discord post waits for the member's OBS clip before it goes out without it: the OBS flow's
 * own window for an upload that hasn't come (lib/clipRules CLIP_PENDING_GRACE_MS, 2 minutes from the
 * order; a test holds them equal). Not imported: the render worker loads these rules, and lib/clipRules
 * pulls in the whole moments catalogue.
 */
export const OBS_GRACE_MS = 2 * 60_000;
/** Video bitrate ceiling, kbps: plenty for 720p of a mostly still 3D scene. */
export const RENDER_MAX_KBPS = 4_000;
/** Audio on the finished file, kbps (as lib/clipFit's re-encode). */
export const RENDER_AUDIO_KBPS = 96;
/** Rate-control slack and container overhead: aim this far under the cap. */
const HEADROOM = 0.85;
/** Size cap for a replay video: the same Discord limit an OBS clip is fitted under (lib/clipArchiveRules). */
export const RENDER_CAP_BYTES = CLIP_FIT_BYTES;

export type RenderStatus = 'queued' | 'rendering' | 'done' | 'failed';
export type RenderReason = 'moment' | 'request';

/** Priorities: a Discord post waits on it, or only the clip board does. */
export const PRIORITY_DISCORD = 0;
export const PRIORITY_BOARD = 1;

/**
 * The stretch to draw, as tape ms (ms after the replay's first tick stamp): {@link RENDER_BEFORE_MS}
 * before the moment to {@link RENDER_AFTER_MS} after, slid to fit inside the tape; the whole tape when it
 * is shorter. `momentMs` is the moment on the same clock (null: the tape's own end, where a clip saves).
 */
export function renderWindow(momentMs: number | null, tapeMs: number): { fromMs: number; toMs: number } {
  const len = Math.max(0, Math.round(tapeMs));
  const want = RENDER_BEFORE_MS + RENDER_AFTER_MS;
  if (len <= want) return { fromMs: 0, toMs: len };
  const at = momentMs == null || !Number.isFinite(momentMs) ? len - RENDER_AFTER_MS : Math.min(len, Math.max(0, Math.round(momentMs)));
  let from = at - RENDER_BEFORE_MS;
  let to = at + RENDER_AFTER_MS;
  if (from < 0) {
    to -= from;
    from = 0;
  }
  if (to > len) {
    from -= to - len;
    to = len;
  }
  return { fromMs: Math.max(0, from), toMs: to };
}

export interface RenderJobRow {
  id: number;
  status: string;
  priority: number;
  attempts: number;
  createdAt: number;
  claimedAt: number | null;
}

/** May this job be claimed now: waiting, or claimed by a worker that went quiet; tries and age left. */
export function claimable(j: RenderJobRow, now: number): boolean {
  if (j.attempts >= RENDER_MAX_ATTEMPTS || now - j.createdAt > RENDER_MAX_AGE_MS) return false;
  if (j.status === 'queued') return true;
  return j.status === 'rendering' && (j.claimedAt == null || now - j.claimedAt > RENDER_CLAIM_TTL_MS);
}

/** The next job for the worker: claimable, the most urgent first (a Discord post waiting), then the oldest. Null: none. */
export function pickRenderJob(jobs: readonly RenderJobRow[], now: number): RenderJobRow | null {
  let best: RenderJobRow | null = null;
  for (const j of jobs) {
    if (!claimable(j, now)) continue;
    if (!best || j.priority < best.priority || (j.priority === best.priority && (j.createdAt < best.createdAt || (j.createdAt === best.createdAt && j.id < best.id)))) best = j;
  }
  return best;
}

/** A job that can never be claimed again: out of tries, or too old. The sweep marks these failed. */
export function renderGivenUp(j: RenderJobRow, now: number): 'attempts' | 'stale' | null {
  if (j.status !== 'queued' && j.status !== 'rendering') return null;
  if (j.status === 'rendering' && j.claimedAt != null && now - j.claimedAt <= RENDER_CLAIM_TTL_MS) return null;
  if (j.attempts >= RENDER_MAX_ATTEMPTS) return 'attempts';
  return now - j.createdAt > RENDER_MAX_AGE_MS ? 'stale' : null;
}

/** Video kbps for `seconds` of replay video under `capBytes` with its audio: the ceiling, or less when the cap needs it. Null: can't be done watchably. */
export function renderVideoKbps(seconds: number, capBytes: number = RENDER_CAP_BYTES): number | null {
  if (!(seconds > 0)) return null;
  const total = Math.floor((capBytes * 8 * HEADROOM) / seconds / 1000);
  const video = total - RENDER_AUDIO_KBPS;
  return video >= 300 ? Math.min(video, RENDER_MAX_KBPS) : null;
}

/**
 * The worker's final encode (ffmpeg): H.264 + AAC in a faststart MP4 every Discord client plays, at
 * `videoKbps`, two threads. The input is the browser's own file (an MP4 from WebCodecs); local files only.
 */
export function renderEncodeArgs(input: string, output: string, videoKbps: number, threads = 2): string[] {
  return [
    '-hide_banner', '-loglevel', 'error', '-y',
    '-protocol_whitelist', 'file', '-i', input,
    '-map', '0:v:0', '-map', '0:a?',
    '-c:v', 'libx264', '-preset', 'veryfast', '-pix_fmt', 'yuv420p',
    '-b:v', `${videoKbps}k`, '-maxrate', `${videoKbps}k`, '-bufsize', `${videoKbps * 2}k`,
    '-c:a', 'aac', '-b:a', `${RENDER_AUDIO_KBPS}k`, '-ac', '2',
    '-threads', String(Math.max(1, Math.min(2, threads))), '-movflags', '+faststart', output,
  ];
}

/**
 * Replay videos are not queued (no render worker runs): a clip without an OBS video posts to Discord with its
 * poster still and a "Watch replay" link instead (lib/clipPoster). The worker, its routes and the drawn videos
 * already kept stay as they are; turning this on queues jobs again (lib/clipRenders queueClipRender) for the
 * clip board only. Discord posts never wait on one either way (clipPostPlan).
 */
export const RENDER_QUEUE_ON = false;

// ── Discord: the OBS clip, or its poster and a link to the replay ──────────────────────────────────

export interface ClipPostState {
  /** clips.status */
  status: string;
  /** clips.post_via ('render': posted without an OBS video) */
  postVia: string | null;
  /** When the clip was ordered (ms). */
  createdAt: number;
  /** Its scene replay came in. */
  hasTape: boolean;
  /** A replay video drawn before renders stopped: done and stored, and whether the Discord message has it yet. Null: none. */
  render: { done: boolean; attached: boolean; failed?: boolean } | null;
  /** Its poster still (Anvil Reel's frame at the moment): kept, and whether the Discord message has it yet. Null: none came. */
  poster?: { sent: boolean } | null;
  /** The post's Discord message is known. */
  hasMessage: boolean;
}

/**
 * What to do about a clip's Discord post now:
 *   'wait'    an OBS clip may still come (or its upload is in flight): nothing yet
 *   'post'    post it without an OBS clip: the embed with its poster (when one came) and a "Watch replay" link
 *   'poster'  it went out without its poster; the poster came since: edit it in
 *   'attach'  it went out without a video; a replay video drawn before renders stopped is ready: edit it in
 *   'none'    nothing to do (posted with its OBS clip, already complete, or never a Discord clip)
 *
 * A clip ordered with OBS on ('pending') waits {@link OBS_GRACE_MS}; with OBS off ('replay') there is
 * no clip to wait for. Either needs its scene replay (the link goes there). Never waits on a render.
 * A clip whose OBS upload claimed it ('posting', 'posted' via OBS) is the OBS clip's alone, and one kept
 * on the site with nowhere to post ('kept') never posts.
 */
export function clipPostPlan(c: ClipPostState, now: number): 'wait' | 'post' | 'poster' | 'attach' | 'none' {
  if (c.status === 'posting') return 'wait';
  if (c.status === 'posted') {
    if (c.postVia !== 'render' || !c.hasMessage) return 'none';
    if (c.render?.done) return c.render.attached ? 'none' : 'attach';
    return c.poster && !c.poster.sent ? 'poster' : 'none';
  }
  // Too old to be news: never posted late (a sweep catching up, or the clips from before posters on its first run).
  const fresh = now - c.createdAt <= POST_MAX_AGE_MS;
  if (c.status === 'pending') {
    if (!obsGraceOver(c.createdAt, now)) return 'wait';
    // Tried already and found nowhere to post (postVia 'none'): its OBS upload, if it comes, keeps it on their profile.
    return c.hasTape && fresh && c.postVia == null ? 'post' : 'none';
  }
  // A replay-only clip is posted once: a try that found nowhere to go (or failed) marks it ('none').
  if (c.status === 'replay') return c.hasTape && c.postVia == null && fresh ? 'post' : 'none';
  return 'none';
}

/** A clip ordered longer ago than this never posts without its OBS clip (it would be old news in the channel). */
export const POST_MAX_AGE_MS = 30 * 60_000;

/** The OBS clip's grace is over: a post may go out without it. */
export const obsGraceOver = (createdAt: number, now: number) => now - createdAt >= OBS_GRACE_MS;

/**
 * An OBS clip arriving after its moment already went to Discord without it (poster and replay link): the site keeps it
 * (both on the clip board) and posts nothing. Only one kept per clip.
 */
export function lateObsKeeps(c: { status: string; postVia: string | null; videoKey: string | null; fileHash: string | null }): boolean {
  return c.status === 'posted' && c.postVia === 'render' && !c.videoKey && !c.fileHash;
}

/** A finished video's object keys: under the owner's folder like an OBS clip's, marked as a replay video. */
export function renderObjectKeys(userId: number, random: string): { video: string; poster: string } {
  const base = `clips/${Math.trunc(userId)}/r-${random.replace(/[^A-Za-z0-9_-]/g, '')}`;
  return { video: `${base}.mp4`, poster: `${base}.jpg` };
}

/** The download's file name: the clip's anchor text, filename-safe, else its id. */
export function renderFileName(clipId: number, label: string | null | undefined): string {
  const stem = (label ?? '')
    .normalize('NFKD')
    .replace(/[^\w\s-]+/g, '')
    .trim()
    .replace(/\s+/g, '-')
    .slice(0, 60)
    .replace(/^-+|-+$/g, '');
  return `${stem || `anvil-replay-${clipId}`}.mp4`;
}
