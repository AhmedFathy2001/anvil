/**
 * A clip's poster: the rules (lib/clipPoster keeps). Anvil Reel takes one frame of the game view at the
 * clip's moment (chat cut off, private messages and the world switcher painted over, none while hidden or with
 * World Hider on) and sends it under the clip's replay token. The site re-encodes it and keeps it in the
 * private clips bucket; a clip with no OBS video posts to Discord with it and a "Watch replay" link.
 *
 * Pure: no database, no `@/` imports, so tests need neither.
 */

/** The most an upload may be: Reel sends ~50-120 KB; anything past this is refused unread. */
export const POSTER_UPLOAD_MAX_BYTES = 256 * 1024;
/** The kept still: at most this wide (and tall), re-encoded by the site whatever came in. */
export const POSTER_WIDTH = 640;
/** The kept still's own cap (what counts in its owner's storage). */
export const POSTER_MAX_BYTES = 150 * 1024;
/** Decoding stops past this many pixels (a 4K frame), so a tiny file can't unpack into a huge image. */
export const POSTER_MAX_INPUT_PIXELS = 3840 * 2160;
/** A poster is taken for this long after its clip was ordered (the replay token's own life, lib/clipReplay). */
export const POSTER_TOKEN_TTL_MS = 10 * 60_000;
/** Posters per person per minute: one per clip, and clips are a few a minute at most. */
export const POSTER_PER_MIN = 10;
/** The file name it goes to Discord under (the embed's image points at it). */
export const POSTER_FILENAME = 'poster.jpg';

/** The clip statuses a poster is still taken for (ordered, and not thrown away as a repeat or a failure). */
const LIVE_STATUSES = new Set(['pending', 'posting', 'posted', 'kept', 'local', 'replay']);

export interface PosterTarget {
  /** The clip's owner and character. */
  userId: number;
  accountId: number;
  status: string;
  removed: boolean;
  /** When its replay token was issued (with the clip's order). */
  issuedAt: number;
  /** A poster is already kept for it. */
  hasPoster: boolean;
}

export type PosterRefusal = 'unknown' | 'expired' | 'used';

/**
 * May this upload be kept for the clip its token names: only the person (and character, when the plugin
 * named one) the site ordered it from, while the token is young, once per clip, for a clip still there.
 * Unknown and not-yours answer alike.
 */
export function posterRefusal(t: PosterTarget | null, who: { userId: number; accountId: number | null }, now: number): PosterRefusal | null {
  if (!t || t.userId !== who.userId || (who.accountId != null && t.accountId !== who.accountId)) return 'unknown';
  if (t.removed || !LIVE_STATUSES.has(t.status)) return 'unknown';
  if (now - t.issuedAt > POSTER_TOKEN_TTL_MS) return 'expired';
  return t.hasPoster ? 'used' : null;
}

/** A JPEG's first bytes (SOI then a marker): nothing else is decoded. */
export function looksLikeJpeg(b: Uint8Array): boolean {
  return b.length > 3 && b[0] === 0xff && b[1] === 0xd8 && b[2] === 0xff;
}

/** The kept still's object key: under its owner's folder, unguessable, marked as a poster. */
export function posterObjectKey(userId: number, random: string): string {
  return `clips/${Math.trunc(userId)}/p-${random.replace(/[^A-Za-z0-9_-]/g, '')}.jpg`;
}

/** The link button a clip's Discord post carries to its replay (a webhook may send link buttons only). */
export function watchReplayButton(origin: string, clipId: number): { type: 1; components: { type: 2; style: 5; label: string; url: string }[] }[] {
  return [{ type: 1, components: [{ type: 2, style: 5, label: 'Watch replay', url: `${origin.replace(/\/$/, '')}/replay/${Math.trunc(clipId)}` }] }];
}
