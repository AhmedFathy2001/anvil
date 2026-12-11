/**
 * Where the split OSRS cache lives and how it is addressed. Shared by the fetch script
 * (scripts/osrs-cache/fetch.ts), the file route (app/api/osrs-cache/[...path]) and the browser
 * loader (lib/replay3d/flatStore), so the three agree on one layout:
 *
 *   <OSRS_CACHE_DIR>/<cacheId>/<index>/<group>.dat   one cache container (as stored: compressed)
 *   <OSRS_CACHE_DIR>/<cacheId>/255/<index>.dat       an index's reference table
 *   <OSRS_CACHE_DIR>/<cacheId>/manifest.json         what was fetched (not served)
 *   <OSRS_CACHE_DIR>/versions.json                   the complete builds (cacheVersions), served
 *
 * One `<cacheId>` folder per game build (scripts/osrs-cache/update.ts), unchanged files hard-linked
 * to the build before's, so a build's files never change and every URL carries its build.
 *
 * Every container is gzip or uncompressed (the fetch script re-encodes bzip2 ones) and none is
 * encrypted (it decrypts map groups with their XTEA keys, when the cache has any), so the browser
 * needs neither a bzip2 decoder nor any keys.
 *
 * Pure: no fs, no fetch, so tests import it freely.
 */

/**
 * The default build: OpenRS2 cache 2778, oldschool live, build 243, 2026-12-01. The cache is kept per
 * game build (cacheVersions.ts, versions.json); this is the one used where no versions list is
 * served (a box with only the pinned cache) and the one bundled tables (audio/musicTracks) come from.
 */
export const OSRS_CACHE_ID = 2778;
export const OSRS_CACHE_REVISION = 243;
export const OSRS_CACHE_TIMESTAMP = '2026-12-01T10:15:04.855284Z';
/** The list of complete builds in the cache root (cacheVersions), served at `<route>/versions.json`. */
export const VERSIONS_FILE = 'versions.json';
/** A build's music table, answered per build at `<route>/<cacheId>/music.json` (audio/musicRows). */
export const MUSIC_FILE = 'music.json';

/** The URL prefix the browser loads groups from. */
export const OSRS_CACHE_ROUTE = '/api/osrs-cache';

/**
 * The cache indexes the viewer reads (and the fetch script keeps): 0 frames, 1 skeletons (bases),
 * 2 configs, 3 interfaces, 4 synth sound effects, 5 maps, 6 music tracks, 7 models, 8 sprites, 9 textures,
 * 13 font metrics, 22 skeletal keyframes, 255 reference tables.
 */
export const SERVED_INDEXES: readonly number[] = [0, 1, 2, 3, 4, 5, 6, 7, 8, 9, 13, 22, 255];
/** The interfaces the replay HUD lays out (index 3): orbs, chatbox, resizable modern, and the side tabs. */
export const HUD_INTERFACES: readonly number[] = [149, 160, 162, 164, 218, 320, 387, 541, 593];
/**
 * Read only by a replay that shows the bank PIN (drawn empty from its layout, hud/pinScreen.ts): the PIN
 * interface and the two top levels whose main modal it sits in (fixed, resizable classic; modern is above).
 */
export const PIN_INTERFACES: readonly number[] = [213, 548, 161];
/** Font metrics groups (index 13, same ids as the fonts' glyph sprites): p11, p12, b12, q8. */
export const HUD_FONT_METRICS: readonly number[] = [494, 495, 496, 497];
/** Group ids are non-negative and well under 2^31; anything longer is refused before parsing. */
const INT_RE = /^(0|[1-9][0-9]{0,8})$/;

export type CacheFileRequest = { cacheId: number; index: number; group: number };

/**
 * A request path, as its segments after /api/osrs-cache/, read strictly: `<cacheId>/<index>/<group>.dat`,
 * every number a plain decimal. Anything else (dots, slashes, encodings, other names, out-of-range
 * numbers) is null, so the route never touches a path a caller made up.
 */
export function parseCacheFilePath(segments: readonly string[]): CacheFileRequest | null {
  if (segments.length !== 3) return null;
  const [c, a, b] = segments;
  if (!INT_RE.test(c) || !INT_RE.test(a)) return null;
  const cacheId = Number(c);
  const index = Number(a);
  if (!SERVED_INDEXES.includes(index)) return null;
  const m = /^(0|[1-9][0-9]{0,8})\.dat$/.exec(b);
  if (!m) return null;
  return { cacheId, index, group: Number(m[1]) };
}

/** The file a parsed request maps to, relative to the cache root (always forward slashes). */
export function cacheFileRelPath(req: CacheFileRequest): string {
  return `${req.cacheId}/${req.index}/${req.group}.dat`;
}

export function groupUrl(index: number, group: number, cacheId = OSRS_CACHE_ID, base = OSRS_CACHE_ROUTE): string {
  return `${base}/${cacheId}/${index}/${group}.dat`;
}
