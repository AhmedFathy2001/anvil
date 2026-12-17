/**
 * A clip's poster, the database half (rules: lib/clipPosterRules). Anvil Reel sends one frame of the game view
 * at the clip's moment under the clip's replay token; it is re-encoded here (never kept as sent), weighed
 * against its owner's clip storage and kept in the PRIVATE clips bucket on the clip's replay row. A clip with
 * no OBS video posts to Discord with it (lib/clipRenders dispatchClipPost).
 */
import { createHash, randomBytes } from 'node:crypto';
import { and, eq, isNull } from 'drizzle-orm';

import { db } from '@/db';
import { clipReplays, clips } from '@/db/schema';
import { CLIP_CACHE_CONTROL } from '@/lib/clipVideo';
import { clipStorageGate, refreshClipStorage } from '@/lib/clipStorage';
import { log } from '@/lib/logger';
import { clipsBucket, delKeys, getObject, presignedGet, put } from '@/lib/storage';
import { reencodePoster } from '@/lib/clipPosterImage';
import { posterObjectKey, posterRefusal } from '@/lib/clipPosterRules';

const hash = (token: string) => createHash('sha256').update(token).digest('hex');

export type PosterStore = { ok: true; clipId: number } | { ok: false; status: number; error: string };

/**
 * Keep a clip's poster sent under its replay token by this user (and character). 200-able once per clip;
 * 410 unknown, not theirs, expired or already kept; 415 not a JPEG we take; 507 their storage is full; 503 no
 * clip storage here.
 */
export async function storeClipPoster(token: string, userId: number, accountId: number | null, input: Buffer, now = Date.now()): Promise<PosterStore> {
  const bucket = clipsBucket();
  if (!bucket) return { ok: false, status: 503, error: 'No clip storage' };
  const [row] = await db
    .select({ clipId: clipReplays.clipId, createdAt: clipReplays.createdAt, posterKey: clipReplays.posterKey, userId: clips.userId, accountId: clips.accountId, status: clips.status, removedAt: clips.removedAt })
    .from(clipReplays)
    .innerJoin(clips, eq(clips.id, clipReplays.clipId))
    .where(eq(clipReplays.tokenHash, hash(token)))
    .limit(1);
  const refusal = posterRefusal(
    row ? { userId: row.userId, accountId: row.accountId, status: row.status, removed: row.removedAt != null, issuedAt: row.createdAt.getTime(), hasPoster: row.posterKey != null } : null,
    { userId, accountId },
    now,
  );
  if (refusal || !row) return { ok: false, status: 410, error: refusal === 'used' ? 'Poster already saved' : refusal === 'expired' ? 'Poster token expired' : 'Unknown clip' };
  const jpeg = await reencodePoster(input);
  if (!jpeg) return { ok: false, status: 415, error: 'Not a poster' };
  const gate = await clipStorageGate(userId, jpeg.byteLength);
  if (!gate.ok) return { ok: false, status: 507, error: gate.error };
  const key = posterObjectKey(row.userId, randomBytes(18).toString('base64url'));
  try {
    await put(key, jpeg, 'image/jpeg', { bucket, timeoutMs: 15_000, cacheControl: CLIP_CACHE_CONTROL });
  } catch (e) {
    await delKeys([key], bucket).catch(() => undefined);
    log.warn('clip-poster.put-failed', { clipId: row.clipId, error: (e as Error).message });
    return { ok: false, status: 502, error: 'Could not keep the poster' };
  }
  // Once per clip: of two uploads landing together, the one that loses keeps nothing.
  const kept = await db
    .update(clipReplays)
    .set({ posterKey: key, posterBytes: jpeg.byteLength })
    .where(and(eq(clipReplays.clipId, row.clipId), isNull(clipReplays.posterKey)))
    .returning({ clipId: clipReplays.clipId });
  if (!kept.length) {
    await delKeys([key], bucket).catch(() => undefined);
    return { ok: false, status: 410, error: 'Poster already saved' };
  }
  await refreshClipStorage(userId).catch((e) => log.warn('clip-poster.storage-refresh-failed', { userId, error: (e as Error).message }));
  return { ok: true, clipId: row.clipId };
}

/** A clip's kept poster key, or null. */
export async function clipPosterKey(clipId: number): Promise<string | null> {
  const row = await db.query.clipReplays.findFirst({ where: eq(clipReplays.clipId, clipId), columns: { posterKey: true } });
  return row?.posterKey ?? null;
}

/** The poster's bytes from the bucket (for Discord), or null. */
export async function clipPosterBytes(key: string): Promise<Buffer | null> {
  const bucket = clipsBucket();
  if (!bucket) return null;
  const got = await getObject(key, { bucket, timeoutMs: 15_000 }).catch(() => null);
  return got?.bytes.byteLength ? got.bytes : null;
}

/** A short-lived signed link to a clip's poster (the private bucket), or null. Ask only after the viewer's check. */
export async function clipPosterUrl(clipId: number): Promise<string | null> {
  const bucket = clipsBucket();
  const key = bucket ? await clipPosterKey(clipId) : null;
  return key && bucket ? presignedGet(key, 600, bucket) : null;
}
