// Our own addresses for the game art we used to hotlink.
//
// PURE — no `@/db`, no Node APIs — so a client component, a server module and a test can all import
// it. Browsers (and Discord, and the link cards) never load an image straight from the OSRS wiki or
// RuneLite's static host any more: they load `/img/wiki/<file>` and `/img/item/<id>.png`, which the
// read-through cache in lib/assetCache serves from our bucket. One flaky wiki file used to blank an
// icon everywhere at once, and every visitor was a request to someone else's server.
//
// Exactly two upstreams, and no generic `?url=` proxy: the routes can only ever name a wiki
// `/images/` file or a numeric RuneLite item id, which is what the validation below enforces.
//
// Nothing a request sends can mint a new cache key or a new upstream variant: the storage key is the
// file alone, the only thumbnail shape is the one the app emits, and the wiki's cache-buster is
// looked up server-side from our own dataset — a `?<hex>` on the request is ignored.

import bossHiscoreIcons from '@/data/bossHiscoreIcons.json';
import bossImages from '@/data/bossImages.json';
import { SKILLS } from '@/lib/constants';

export const WIKI_IMAGES_ORIGIN = 'https://oldschool.runescape.wiki/images/';
export const RUNELITE_ITEM_ICON_ORIGIN = 'https://static.runelite.net/cache/item/icon/';

export const WIKI_ASSET_PREFIX = '/img/wiki/';
export const ITEM_ASSET_PREFIX = '/img/item/';

/** Raster formats only. SVG is deliberately absent: served from OUR origin it could carry script. */
export const WIKI_IMAGE_EXTENSIONS = ['png', 'jpg', 'jpeg', 'gif', 'webp'] as const;

/**
 * The pixel-perfect upscales `/img/wiki/<file>?x=N` and `/img/item/<id>.png?x=N` may ask for
 * (nearest-neighbour, PNG out). For the ~25-36px game sprites (boss hiscores icons, skill icons, item
 * sprites) that Discord would otherwise draw thumb-sized: at 4× a 25px Nex head is a crisp 100px one. A fixed short list, so a request cannot fan one file
 * out into arbitrarily many cached variants.
 */
export const ASSET_SCALES: readonly number[] = [2, 3, 4];

/** Only sources this small are upscaled (a sprite, not a 320px render): bounds the output at 512px. */
export const MAX_SCALE_SOURCE_PX = 128;

/**
 * The `x` query of a wiki asset request: 1 when absent, the scale when it is one of ASSET_SCALES,
 * null for anything else (`x=5`, `x=2.0`, `x=`, `x=04`) — the route refuses those outright.
 */
export function parseAssetScale(raw: string | null | undefined): number | null {
  if (raw == null) return 1;
  if (!/^[1-9]$/.test(raw)) return null;
  const n = Number(raw);
  return ASSET_SCALES.includes(n) ? n : null;
}

const MAX_SEGMENT = 200;
const MAX_FILE = 400;
const MAX_ITEM_ID = 999_999;

/** The thumbnail widths the app actually emits (data/bossImages.json is all 320px). Anything else is
 *  refused, so a client cannot fan one file out into arbitrarily many cached sizes. */
export const WIKI_THUMB_WIDTHS: readonly number[] = [320];

/**
 * The few big pictures the app shows at a larger thumbnail size, each with the one width it uses:
 * territory war's map is the wiki's world map at 1920px. Named files only, so the larger size cannot
 * be asked for any other image. The cache stores these as webp (see lib/assetCache), since the
 * wiki's PNG at this size is a few MB.
 */
export const WIKI_LARGE_THUMBS: Readonly<Record<string, number>> = {
  'Old_School_RuneScape_world_map.png': 1920,
};

/** Whether a normalised wiki path is one of WIKI_LARGE_THUMBS at its width. */
export function isLargeWikiThumb(file: string): boolean {
  const parts = file.split('/');
  const w = parts.length === 3 && parts[0] === 'thumb' ? WIKI_LARGE_THUMBS[parts[1]] : undefined;
  return w != null && parts[2] === `${w}px-${parts[1]}`;
}

/** The world map behind territory war, through our cache: 1920px wide, the whole world (9216 x 6528 at full size). */
export const WORLD_MAP_URL = `${WIKI_ASSET_PREFIX}thumb/Old_School_RuneScape_world_map.png/1920px-Old_School_RuneScape_world_map.png`;

function decodeSegment(seg: string): string | null {
  try {
    return decodeURIComponent(seg);
  } catch {
    return null;
  }
}

/**
 * A wiki `/images/` path, normalised and checked. Accepts the decoded or percent-encoded form, with
 * spaces or underscores, and drops a `?cachebuster`. Two shapes only — `File.png` and the thumbnail
 * `thumb/File.png/320px-File.png` — each segment free of traversal, separators and control
 * characters, ending in a raster extension. Returns the DECODED path (`Skull_(status)_icon.png`), or
 * null for anything else.
 */
export function normalizeWikiFile(raw: string | null | undefined): string | null {
  if (!raw || typeof raw !== 'string') return null;
  let s = raw.split(/[?#]/)[0].replace(/^\/+/, '');
  if (!s || s.length > MAX_FILE * 3) return null;
  const parts: string[] = [];
  for (const enc of s.split('/')) {
    const seg = decodeSegment(enc);
    if (seg == null) return null;
    const clean = seg.replace(/ /g, '_');
    if (!clean || clean === '.' || clean === '..' || clean.length > MAX_SEGMENT) return null;
    if (/[\\/?#%\u0000-\u001f\u007f]/.test(clean)) return null;
    parts.push(clean);
  }
  // `File.png`, or exactly `thumb/File.png/<N>px-File.png` for an allowlisted N.
  const shapeOk =
    parts.length === 1 ||
    (parts.length === 3 && parts[0] === 'thumb' &&
      (WIKI_THUMB_WIDTHS.some((w) => parts[2] === `${w}px-${parts[1]}`) || isLargeWikiThumb(parts.join('/'))));
  if (!shapeOk) return null;
  const last = parts[parts.length - 1];
  const ext = last.includes('.') ? last.split('.').pop()!.toLowerCase() : '';
  if (!(WIKI_IMAGE_EXTENSIONS as readonly string[]).includes(ext)) return null;
  s = parts.join('/');
  return s.length > MAX_FILE ? null : s;
}

/** The decoded wiki path, percent-encoded per segment — how it goes into a URL. `strict` also
 *  encodes `( ) ' ! *`, the form the wiki's API hands out (see upstreamUrl). */
export function encodeWikiFile(file: string, strict = false): string {
  const enc = (seg: string) => {
    const e = encodeURIComponent(seg);
    return strict ? e.replace(/[()'!*]/g, (c) => `%${c.charCodeAt(0).toString(16).toUpperCase()}`) : e;
  };
  return file.split('/').map(enc).join('/');
}


/**
 * Our address for a wiki `/images/` file: `wikiImageUrl('Stats_icon.png')` → `/img/wiki/Stats_icon.png`.
 * Relative (same origin) — wrap in `absoluteAssetUrl` (lib/seo) for Discord, the plugin, link cards.
 * An unservable name still gets a URL (it answers with the placeholder) so a caller never breaks.
 */
export function wikiImageUrl(file: string, scale = 1): string {
  const norm = normalizeWikiFile(file);
  const path = norm ? encodeWikiFile(norm) : encodeURIComponent(file.split(/[?#]/)[0].replace(/ /g, '_'));
  return `${WIKI_ASSET_PREFIX}${path}${scale !== 1 && ASSET_SCALES.includes(scale) ? `?x=${scale}` : ''}`;
}

/**
 * A stored wiki URL (`https://oldschool.runescape.wiki/images/…`, e.g. from data/bossImages.json or a
 * scrape) mapped onto our cache. Anything else passes through untouched.
 */
export function proxyWikiUrl(url: string): string;
export function proxyWikiUrl(url: string | null | undefined): string | null;
export function proxyWikiUrl(url: string | null | undefined): string | null {
  if (!url) return url ?? null;
  if (url.startsWith(WIKI_IMAGES_ORIGIN)) return wikiImageUrl(url.slice(WIKI_IMAGES_ORIGIN.length));
  if (url.startsWith(RUNELITE_ITEM_ICON_ORIGIN)) {
    const id = parseItemId(url.slice(RUNELITE_ITEM_ICON_ORIGIN.length).replace(/\.png$/i, ''));
    if (id != null) return itemAssetUrl(id);
  }
  return url;
}

/** A RuneLite item id from a route segment: plain digits (optionally `.png`), 0 < id ≤ 999999. */
export function parseItemId(raw: string | null | undefined): number | null {
  if (!raw) return null;
  const m = /^(\d{1,6})(?:\.png)?$/i.exec(raw);
  if (!m) return null;
  const id = Number(m[1]);
  return Number.isSafeInteger(id) && id > 0 && id <= MAX_ITEM_ID ? id : null;
}

/**
 * Our address for a RuneLite item sprite: `/img/item/4151.png`.
 *
 * With the extension, because Cloudflare decides what to edge-cache by it: the bare `/img/item/4151`
 * came back DYNAMIC on every request while the `.png` wiki paths beside it were HITs. The route
 * still answers the bare form (parseItemId accepts both), so URLs already stored or posted keep working.
 */
export function itemAssetUrl(itemId: number, scale = 1): string {
  return `${ITEM_ASSET_PREFIX}${Math.trunc(itemId)}.png${scale !== 1 && ASSET_SCALES.includes(scale) ? `?x=${scale}` : ''}`;
}

/**
 * The scale Discord embed thumbnails ask sprites for: a 25-36px sprite → a crisp 50-72px one. At 4x
 * every sprite filled Discord's 80px thumbnail box and towered over the post's text.
 */
export const DISCORD_SPRITE_SCALE = 2;

/** Wiki files known to be small sprites (≤ MAX_SCALE_SOURCE_PX), so safe to ask an upscale of. */
const SMALL_WIKI_SPRITES: ReadonlySet<string> = new Set([
  ...Object.values(bossHiscoreIcons as Record<string, string>),
  ...SKILLS.filter((k) => k !== 'overall').map((k) => `${k.charAt(0).toUpperCase()}${k.slice(1)}_icon.png`),
  'Stats_icon.png',
  'Combat_icon.png',
  'Skull_(status)_icon.png',
  'Achievement_Diaries_icon.png',
  'Combat_Achievements_icon.png',
]);

/**
 * One of our sprite paths with a `?x=<scale>` upscale added — an item sprite, or a wiki file known to
 * be a small sprite. Anything else (a 320px boss render, an uploaded image, a path that already has a
 * query, a full URL) passes through untouched, so the caller can hand it any icon it derived.
 */
export function scaledSpritePath(url: string, scale?: number): string;
export function scaledSpritePath(url: string | null | undefined, scale?: number): string | null;
export function scaledSpritePath(url: string | null | undefined, scale = DISCORD_SPRITE_SCALE): string | null {
  if (!url) return url ?? null;
  if (url.includes('?') || url.includes('#') || !ASSET_SCALES.includes(scale)) return url;
  const ref = parseAssetPath(url);
  if (!ref) return url;
  if (ref.kind === 'wiki' && !SMALL_WIKI_SPRITES.has(ref.file)) return url;
  return `${url}?x=${scale}`;
}

/** Is this one of our cached-asset paths (relative)? */
export function isAssetPath(url: string | null | undefined): url is string {
  return !!url && (url.startsWith(WIKI_ASSET_PREFIX) || url.startsWith(ITEM_ASSET_PREFIX));
}

/** A wiki file or a RuneLite item id. */
export type AssetRef = { kind: 'wiki'; file: string } | { kind: 'item'; id: number };

/** Parse a `/img/wiki/…` or `/img/item/…` path (any query ignored) back into what it names, or null. */
export function parseAssetPath(path: string): AssetRef | null {
  const p = path.split(/[?#]/)[0];
  if (p.startsWith(WIKI_ASSET_PREFIX)) {
    const file = normalizeWikiFile(p.slice(WIKI_ASSET_PREFIX.length));
    return file ? { kind: 'wiki', file } : null;
  }
  if (p.startsWith(ITEM_ASSET_PREFIX)) {
    const id = parseItemId(p.slice(ITEM_ASSET_PREFIX.length));
    return id != null ? { kind: 'item', id } : null;
  }
  return null;
}

/**
 * file → the wiki's cache-buster (`?0db8f`), for the files our own dataset names. Built here, from
 * data we ship, never from a request.
 */
const WIKI_BUSTERS: ReadonlyMap<string, string> = (() => {
  const m = new Map<string, string>();
  for (const url of Object.values(bossImages as Record<string, string>)) {
    if (!url.startsWith(WIKI_IMAGES_ORIGIN)) continue;
    const rest = url.slice(WIKI_IMAGES_ORIGIN.length);
    const file = normalizeWikiFile(rest);
    const v = /\?([0-9a-f]{1,12})$/.exec(rest)?.[1];
    if (file && v) m.set(file, v);
  }
  return m;
})();

/** Every wiki file the bundled dataset names (for the known-asset set in lib/assetKnown). */
export function datasetWikiFiles(): Iterable<string> {
  return WIKI_BUSTERS.keys();
}

/** The server-known cache-buster for a wiki file, or null. */
export function wikiBusterFor(file: string): string | null {
  return WIKI_BUSTERS.get(file) ?? null;
}

/**
 * Where the bytes really come from — spelled exactly as the URL we used to hotlink, because the
 * wiki's edge cache keys on the literal string (an uncached spelling falls through to an origin that
 * is not always up). A dataset file is spelled the way the wiki's API hands it out (`( ) '` encoded,
 * plus its buster); any other file is the plain hand-written spelling.
 */
export function upstreamUrl(ref: AssetRef): string {
  if (ref.kind === 'item') return `${RUNELITE_ITEM_ICON_ORIGIN}${ref.id}.png`;
  const v = wikiBusterFor(ref.file);
  return v
    ? `${WIKI_IMAGES_ORIGIN}${encodeWikiFile(ref.file, true)}?${v}`
    : `${WIKI_IMAGES_ORIGIN}${encodeWikiFile(ref.file)}`;
}

/** The hosts an upstream fetch (and any redirect it follows) may touch. */
export const UPSTREAM_HOSTS: ReadonlySet<string> = new Set(['oldschool.runescape.wiki', 'static.runelite.net']);

/** One path segment in a bucket/disk-safe alphabet: anything outside [A-Za-z0-9._-] becomes `~HH`
 *  per UTF-8 byte (`~` itself included, so the mapping is one-to-one). */
function safeSegment(seg: string): string {
  let out = '';
  for (const ch of seg) {
    if (/[A-Za-z0-9._-]/.test(ch)) out += ch;
    else for (const b of new TextEncoder().encode(ch)) out += `~${b.toString(16).toUpperCase().padStart(2, '0')}`;
  }
  return out;
}

/** The storage key a cached asset lives under: `asset-cache/wiki/…` or `asset-cache/item/<id>.png`. */
export function assetCacheKey(ref: AssetRef, scale = 1): string {
  // A validated upscale (ASSET_SCALES) lives beside the original under its own fixed prefix.
  const x = scale !== 1 && ASSET_SCALES.includes(scale) ? `-x${scale}` : '';
  if (ref.kind === 'item') return `asset-cache/item${x}/${ref.id}.png`;
  if (x) return `asset-cache/wiki${x}/${ref.file.split('/').map(safeSegment).join('/')}`;
  // Keyed by the file alone: no request-controlled part ever reaches the key.
  return `asset-cache/wiki/${ref.file.split('/').map(safeSegment).join('/')}`;
}
