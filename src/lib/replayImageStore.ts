/**
 * Shared info box images (lib/replayAssets), in the PRIVATE clips bucket at replays/img/<hash>.png,
 * served by /api/replays/img/<hash>. One store for everybody: only small icons the site itself encoded
 * (lib/replayAssetRules canonicalImage). Never charged to anyone's storage; the daily sweep removes an
 * image no tape has named for longer than a session is kept.
 */
import { clipsBucket, delKeys, getObject, put } from '@/lib/storage';

export interface ImageStore {
  put(key: string, png: Buffer): Promise<void>;
  /** Null when there is no such object. Throws when the store can't be reached. */
  get(key: string): Promise<Buffer | null>;
  /** Best effort. */
  del(keys: string[]): Promise<void>;
}

let override: ImageStore | null | undefined;

/** Tests swap the store (null: none configured); undefined puts the real one back. */
export function setImageStoreForTests(store: ImageStore | null | undefined): void {
  override = store;
}

/** The private bucket's image store, or null when there is none (then no image is asked for). */
export function imageStore(): ImageStore | null {
  if (override !== undefined) return override;
  let bucket: string | null = null;
  try {
    bucket = clipsBucket();
  } catch {
    // No object storage configured at all (a bare dev or test setup).
  }
  if (!bucket) return null;
  const b = bucket;
  return {
    put: async (key, png) => {
      await put(key, png, 'image/png', { bucket: b, timeoutMs: 10_000, cacheControl: 'public, max-age=31536000, immutable' });
    },
    get: async (key) => (await getObject(key, { bucket: b, timeoutMs: 5_000 }))?.bytes ?? null,
    del: (keys) => delKeys(keys, b),
  };
}
