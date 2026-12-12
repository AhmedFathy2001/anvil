/**
 * Shared info box images (lib/replayImages), in the PRIVATE clips bucket at replays/img/<sha256>.png,
 * served by /api/replays/img/<sha256>. One store for everybody: the images are RuneLite's own icons
 * (small PNGs only, lib/replayImages sharedPng), not anyone's, and an address is the sha256 of the
 * bytes, so only someone already holding a tape that names an image can ask for it.
 *
 * Shared images are never charged to anyone's storage (lib/clipStorage counts each chunk's stored
 * bytes, now without them) and are never deleted with a tape: other tapes name them too.
 */
import { log } from '@/lib/logger';
import { imageKey, planImages } from '@/lib/replayImages';
import { clipsBucket, getObject, headObject, put } from '@/lib/storage';

export interface ImageStore {
  /** Throws when the store can't be reached. */
  has(key: string): Promise<boolean>;
  put(key: string, png: Buffer): Promise<void>;
  /** Null when there is no such object. */
  get(key: string): Promise<Buffer | null>;
}

let override: ImageStore | null | undefined;

/** Tests swap the store (null: none configured); undefined puts the real one back. */
export function setImageStoreForTests(store: ImageStore | null | undefined): void {
  override = store;
  known.clear();
}

/** The private bucket's image store, or null when there is none (then images stay inline). */
export function imageStore(): ImageStore | null {
  if (override !== undefined) return override;
  let bucket: string | null = null;
  try {
    bucket = clipsBucket();
  } catch {
    // No object storage configured at all (a bare dev or test setup): images stay inline.
  }
  if (!bucket) return null;
  return {
    has: (key) => headObject(key, { bucket, timeoutMs: 5_000 }),
    put: async (key, png) => {
      await put(key, png, 'image/png', { bucket, timeoutMs: 10_000, cacheControl: 'public, max-age=31536000, immutable' });
    },
    get: async (key) => (await getObject(key, { bucket, timeoutMs: 5_000 }))?.bytes ?? null,
  };
}

/** Hashes this process has seen stored: a repeat image costs nothing (most chunks carry only these). */
const known = new Set<string>();
const KNOWN_MAX = 20_000;

/**
 * Stores a tape's shareable images (lib/replayImages planImages) and answers how to swap them for
 * references: `swap(frames)` changes the frames in place and counts the images swapped. An image that
 * can't be stored stays inline, so the tape is whole either way. Split in two so the live path can
 * upload outside its transaction and swap after its privacy scrub.
 */
export async function prepareImages(frames: readonly unknown[], given?: ImageStore | null): Promise<{ swap(frames: readonly unknown[]): number }> {
  const none = { swap: () => 0 };
  const plan = planImages(frames);
  if (plan.images.size === 0) return none;
  const store = given === undefined ? imageStore() : given;
  if (!store) return none;
  const stored = new Set<string>();
  const todo = [...plan.images].filter(([h]) => (known.has(h) ? (stored.add(h), false) : true));
  let next = 0;
  // One failure and the rest stay inline this time: a store that is down never holds an upload up for long.
  let down = false;
  const worker = async () => {
    while (!down && next < todo.length) {
      const [h, png] = todo[next++];
      const key = imageKey(h);
      try {
        if (!(await store.has(key))) await store.put(key, png);
        stored.add(h);
        if (known.size >= KNOWN_MAX) known.clear();
        known.add(h);
      } catch (err) {
        down = true;
        log.warn('replay-image.put-fail', { key }, err);
      }
    }
  };
  await Promise.all(Array.from({ length: Math.min(8, todo.length) }, worker));
  return { swap: (into) => plan.swap(stored, into) };
}

/**
 * Takes a tape's images out into the shared store and puts references in their place (the frames are
 * changed). Run AFTER the privacy scrub, on what is about to be kept. The count swapped.
 */
export async function shareImages(frames: unknown[], store?: ImageStore | null): Promise<number> {
  return (await prepareImages(frames, store)).swap(frames);
}
