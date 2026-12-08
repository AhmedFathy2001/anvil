// The clip video's own copy in object storage: remux, put, and take away. No database here (callers in
// lib/clipStorage record the result on the clip row), and storage comes in as `deps`, so tests run it
// against a fake store. Keys and limits are lib/clipStorageRules.

import { randomBytes } from 'node:crypto';

import { CLIP_STORE_MAX_BYTES, clipObjectKeys } from './clipStorageRules.ts';
import type { StorableClip } from './clipFit.ts';

/** What storing needs: a remuxer (lib/clipFit storableClip) and the object store (lib/storage). */
export interface ClipVideoDeps {
  remux: (bytes: ArrayBuffer, maxBytes: number) => Promise<StorableClip | null>;
  put: (key: string, body: Buffer, contentType: string, opts: { timeoutMs: number; cacheControl: string }) => Promise<unknown>;
  del: (keys: string[]) => Promise<void>;
  random?: () => string;
}

/** The row fields for a stored video. */
export interface StoredVideo {
  videoKey: string;
  posterKey: string | null;
  videoBytes: number;
}

/**
 * Clips are served only through short-lived signed links (lib/clipFeed storedClipMedia), never the
 * public media host: a browser may keep its copy as long as the link lives, nothing shared may keep it.
 */
export const CLIP_CACHE_CONTROL = 'private, max-age=600';
/** A 100 MB PUT needs longer than a screenshot's 15 s. */
const VIDEO_PUT_TIMEOUT_MS = 120_000;

/**
 * Remux the upload to MP4, cut a poster, and put both under the owner's folder. Null when it can't be
 * kept (not a video we take, over CLIP_STORE_MAX_BYTES, or the store said no); nothing is left behind
 * then. The bytes counted are the video's plus the poster's.
 */
export async function storeClipVideo(deps: ClipVideoDeps, userId: number, upload: ArrayBuffer): Promise<StoredVideo | null> {
  const made = await deps.remux(upload, CLIP_STORE_MAX_BYTES);
  if (!made || made.video.byteLength === 0 || made.video.byteLength > CLIP_STORE_MAX_BYTES) return null;
  const keys = clipObjectKeys(userId, (deps.random ?? (() => randomBytes(18).toString('base64url')))());
  const opts = { timeoutMs: VIDEO_PUT_TIMEOUT_MS, cacheControl: CLIP_CACHE_CONTROL };
  try {
    await deps.put(keys.video, made.video, 'video/mp4', opts);
  } catch {
    await deps.del([keys.video]).catch(() => undefined);
    return null;
  }
  let posterKey: string | null = null;
  if (made.poster) {
    // A poster is a nicety: a failed one leaves the video kept and the card falls back to its first frame.
    posterKey = await deps
      .put(keys.poster, made.poster, 'image/jpeg', opts)
      .then(() => keys.poster)
      .catch(() => null);
  }
  return { videoKey: keys.video, posterKey, videoBytes: made.video.byteLength + (posterKey && made.poster ? made.poster.byteLength : 0) };
}

/** The object keys a clip holds (video and poster), for deleting. */
export function clipVideoKeys(clip: { videoKey: string | null; posterKey: string | null }): string[] {
  return [clip.videoKey, clip.posterKey].filter((k): k is string => !!k);
}
