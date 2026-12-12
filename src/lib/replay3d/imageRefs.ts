/**
 * Info box images held once instead of in every chunk (lib/replayImages pulls them out on ingest).
 * A stored tape's `ibi` value is either the PNG in base64 as the plugin sent it (every tape from
 * before, and any image that couldn't be stored) or a reference `{"$img": "<sha256 of the PNG>"}`,
 * served from /api/replays/img/<sha256>. Client-safe: no Node imports here.
 */

export const IMAGE_REF = '$img';

/** A content hash as images are stored under: sha256, lower-case hex. */
export function isImageHash(s: unknown): s is string {
  return typeof s === 'string' && /^[0-9a-f]{64}$/.test(s);
}

/** The hash a reference names, or null when `v` is not exactly a reference. */
export function imageRef(v: unknown): string | null {
  if (!v || typeof v !== 'object' || Array.isArray(v)) return null;
  const keys = Object.keys(v);
  if (keys.length !== 1 || keys[0] !== IMAGE_REF) return null;
  const h = (v as Record<string, unknown>)[IMAGE_REF];
  return isImageHash(h) ? h : null;
}

/** Where a stored image is served (immutable: its address is its content). */
export function imageUrl(hash: string): string {
  return `/api/replays/img/${hash}`;
}

const MAX_INLINE = 64_000;

/** An `ibi` value as an image source: inline base64 as a data URI, a reference as its URL; null when neither. */
export function imageSrc(v: unknown): string | null {
  if (typeof v === 'string') return v.length <= MAX_INLINE && /^[A-Za-z0-9+/]+=*$/.test(v) ? `data:image/png;base64,${v}` : null;
  const h = imageRef(v);
  return h ? imageUrl(h) : null;
}
