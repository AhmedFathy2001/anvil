/**
 * What a v2 tape names instead of carrying (lib/reelTape): an info box image `{"$img": "<sha256>"}`,
 * served from /api/replays/img/<sha256>, and the RuneLite plugin settings `{"$rl": "<sha256>"}`, the
 * value fetched by the session player (lib/studio/sessionLoader) or put in by the site. Client-safe.
 */

export const IMAGE_REF = '$img';
export const SETTINGS_REF = '$rl';

/** A content hash as tapes name things by: sha256, lower-case hex. */
export function isImageHash(s: unknown): s is string {
  return typeof s === 'string' && /^[0-9a-f]{64}$/.test(s);
}

/** The hash `v` names under `key` when it is exactly such a reference, else null. */
function refOf(v: unknown, key: string): string | null {
  if (!v || typeof v !== 'object' || Array.isArray(v)) return null;
  const keys = Object.keys(v);
  if (keys.length !== 1 || keys[0] !== key) return null;
  const h = (v as Record<string, unknown>)[key];
  return isImageHash(h) ? h : null;
}

/** The image hash a reference names, or null. */
export const imageRef = (v: unknown): string | null => refOf(v, IMAGE_REF);

/** The settings hash an `rl` reference names, or null. */
export const settingsRef = (v: unknown): string | null => refOf(v, SETTINGS_REF);

/** Where a stored image is served (immutable: its address is its content). */
export function imageUrl(hash: string): string {
  return `/api/replays/img/${hash}`;
}

/** An `ibi` value as an image source: its URL when it is a reference, else null (tapes carry no inline images). */
export function imageSrc(v: unknown): string | null {
  const h = imageRef(v);
  return h ? imageUrl(h) : null;
}
