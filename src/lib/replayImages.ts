import { createHash } from 'node:crypto';

import { IMAGE_REF, imageRef } from '@/lib/replay3d/imageRefs';

/**
 * Info box images pulled out of a tape on ingest (session chunks, lib/replaySession; live batches,
 * lib/liveStream). The plugin sends every info box image seen so far (`ibi`, PNG in base64) in each
 * chunk's first frame, as each chunk stands alone: the same ~200 KB of hardly compressible base64 in
 * every 45 s chunk, about 60% of all tape stored. Each image is stored once, by the sha256 of its PNG
 * (lib/replayImageStore), and the frame keeps `{"$img": "<sha256>"}` (replay3d/imageRefs).
 *
 * Only the `ibi` map holds images (the plugin's SceneTape writes no other base64 image field). Only
 * a small PNG is shared: info box images are RuneLite's item and sprite icons (32 x 32 or so). One
 * bigger than MAX_SIDE, or that isn't a PNG, stays inline in the tape as before, so nothing a plugin
 * could draw large (a picture) ever leaves the person's own tape. Pure.
 */

/** The largest side a shared image may have (info box icons are ~36 x 32). */
export const MAX_SIDE = 64;
/** The longest base64 kept, as the viewer reads (replay3d/imageRefs). */
const MAX_B64 = 64_000;
/** The most images taken out of one tape (the viewer reads at most 400). */
const MAX_IMAGES = 400;

const PNG_SIG = Buffer.from([0x89, 0x50, 0x4e, 0x47, 0x0d, 0x0a, 0x1a, 0x0a]);

/** A PNG's width and height from its IHDR, or null when `b` is not a PNG. */
export function pngSize(b: Buffer): [number, number] | null {
  if (b.length < 33 || !b.subarray(0, 8).equals(PNG_SIG) || b.toString('latin1', 12, 16) !== 'IHDR') return null;
  return [b.readUInt32BE(16), b.readUInt32BE(20)];
}

/** The PNG an `ibi` value holds when it may be shared (small, a real PNG), else null. */
export function sharedPng(v: unknown): Buffer | null {
  if (typeof v !== 'string' || v.length === 0 || v.length > MAX_B64 || !/^[A-Za-z0-9+/]+=*$/.test(v)) return null;
  const b = Buffer.from(v, 'base64');
  const size = pngSize(b);
  if (!size || size[0] < 1 || size[1] < 1 || size[0] > MAX_SIDE || size[1] > MAX_SIDE) return null;
  return b;
}

export const imageHash = (png: Buffer) => createHash('sha256').update(png).digest('hex');

/** The object key a shared image is stored under, in the private clips bucket. */
export const imageKey = (hash: string) => `replays/img/${hash}.png`;

const ibiOf = (f: unknown): Record<string, unknown> | null => {
  if (!Array.isArray(f)) return null;
  const ui = f[5];
  if (!ui || typeof ui !== 'object' || Array.isArray(ui)) return null;
  const ibi = (ui as Record<string, unknown>).ibi;
  return ibi && typeof ibi === 'object' && !Array.isArray(ibi) ? (ibi as Record<string, unknown>) : null;
};

export interface ImagePlan {
  /** The images to store, by hash. */
  images: Map<string, Buffer>;
  /**
   * Puts the references in place in `frames` (changed in place; by default the frames planned from, or
   * the same tape after a scrub): only for the hashes in `stored`. The count swapped.
   */
  swap(stored: ReadonlySet<string>, frames?: readonly unknown[]): number;
}

/** The images a tape's frames carry inline that may be stored once. */
export function planImages(frames: readonly unknown[]): ImagePlan {
  const images = new Map<string, Buffer>();
  const hashOf = new Map<string, string>();
  for (const f of frames) {
    const ibi = ibiOf(f);
    if (!ibi) continue;
    for (const v of Object.values(ibi)) {
      if (typeof v !== 'string' || hashOf.has(v) || images.size >= MAX_IMAGES) continue;
      const png = sharedPng(v);
      if (!png) continue;
      const h = imageHash(png);
      hashOf.set(v, h);
      images.set(h, png);
    }
  }
  return {
    images,
    swap(stored, into = frames) {
      let n = 0;
      for (const f of into) {
        const ibi = ibiOf(f);
        if (!ibi) continue;
        for (const [k, v] of Object.entries(ibi)) {
          const h = typeof v === 'string' ? hashOf.get(v) : undefined;
          if (h && stored.has(h)) {
            ibi[k] = { [IMAGE_REF]: h };
            n++;
          }
        }
      }
      return n;
    },
  };
}

/** The hashes a tape's frames refer to (for a check, and tests). */
export function referencedImages(frames: readonly unknown[]): Set<string> {
  const out = new Set<string>();
  for (const f of frames) {
    const ibi = ibiOf(f);
    if (!ibi) continue;
    for (const v of Object.values(ibi)) {
      const h = imageRef(v);
      if (h) out.add(h);
    }
  }
  return out;
}

/** Whether stored `bytes` may be served as image `hash`: exactly those bytes, a small PNG (the route checks again what it reads). */
export function servableImage(hash: string, bytes: Buffer | null): bytes is Buffer {
  if (!bytes || !/^[0-9a-f]{64}$/.test(hash) || imageHash(bytes) !== hash) return false;
  const size = pngSize(bytes);
  return !!size && size[0] >= 1 && size[1] >= 1 && size[0] <= MAX_SIDE && size[1] <= MAX_SIDE;
}
