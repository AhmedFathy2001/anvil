/**
 * The cache a replay is drawn with, in the browser: the builds the server holds (versions.json,
 * fetched once a page and kept ten minutes), the chain for the replay's stamp (cacheVersions
 * pickCacheChain: its own build, then newer ones for groups it lacks), and, when the replay played
 * music, that build's music table. Without a builds list (an old server, a network error) it is the
 * pinned build, as before builds were versioned.
 */
import { buildingModeSeen, recordedVarKeys } from './vars';
import { parseMusicRows } from './audio/musicRows';
import { ReplayCache } from './cache';
import { MUSIC_FILE, OSRS_CACHE_ID, OSRS_CACHE_REVISION, OSRS_CACHE_ROUTE, OSRS_CACHE_TIMESTAMP, VERSIONS_FILE } from './cachePaths';
import { parseVersions, pickCacheChain, replayStamp, singleVersion, type CacheChain, type CacheVersions } from './cacheVersions';
import type { FlatStore, FlatStoreOptions } from './flatStore';

const LIST_TTL_MS = 10 * 60_000;
let listed: { at: number; base: string; set: Promise<CacheVersions | null> } | null = null;

export const pinnedVersions = (): CacheVersions => singleVersion(OSRS_CACHE_ID, OSRS_CACHE_REVISION, OSRS_CACHE_TIMESTAMP);

/** The server's builds list (null when it has none or can't be reached). */
export function fetchCacheVersions(base = OSRS_CACHE_ROUTE, fetchImpl: typeof fetch = (...a) => fetch(...a), now = Date.now()): Promise<CacheVersions | null> {
  if (listed && listed.base === base && now - listed.at < LIST_TTL_MS) return listed.set;
  const set = fetchImpl(`${base}/${VERSIONS_FILE}`)
    .then((r) => (r.ok ? r.json() : null))
    .then((j) => (j ? parseVersions(j) : null))
    .catch(() => null);
  listed = { at: now, base, set };
  // A failure isn't kept: the next replay asks again.
  void set.then((s) => {
    if (!s && listed?.set === set) listed = null;
  });
  return set;
}

type FramesOf = { frames: readonly (readonly unknown[])[] };

/** Whether any tick recorded the music playing (the HUD's `mus`). */
const playsMusic = (frames: FramesOf['frames']): boolean => frames.some((f) => !!f[5] && typeof f[5] === 'object' && 'mus' in (f[5] as object));

/** The builds a replay is drawn with (exported for the studio and tests). */
export async function chainForReplay(replay: FramesOf, opts: { baseUrl?: string; fetchImpl?: typeof fetch } = {}): Promise<CacheChain> {
  const set = (await fetchCacheVersions(opts.baseUrl, opts.fetchImpl)) ?? pinnedVersions();
  return pickCacheChain(set, replayStamp(replay.frames));
}

/**
 * A ReplayCache over the replay's own build (and newer ones to fall back on), with its music table.
 * `musicLater`: the table is not waited for; `cache.musicLoaded` settles when it is in (the page loads
 * the game data meanwhile).
 */
export async function cacheForReplay(
  replay: FramesOf,
  signal?: AbortSignal,
  opts: FlatStoreOptions & { store?: FlatStore; musicLater?: boolean } = {},
): Promise<ReplayCache & { musicLoaded: Promise<void> }> {
  const base = opts.baseUrl ?? OSRS_CACHE_ROUTE;
  const chain = await chainForReplay(replay, { baseUrl: base, fetchImpl: opts.fetchImpl });
  // A store already filled is reused only for the same build (a session spanning a game update gets a new one).
  const { store: given, musicLater, ...rest } = opts;
  const store = given && given.cacheId === chain.ids[0] ? given : undefined;
  const cache = Object.assign(new ReplayCache({ ...rest, store, cacheId: chain.ids[0], fallbackIds: chain.ids.slice(1), revision: chain.revision }), {
    musicLoaded: Promise.resolve(),
  });
  // The vars it records (multilocs resolved by them) and whether the house it visits is in building mode.
  cache.recordedVars = recordedVarKeys(replay.frames);
  cache.showBuildSpots = buildingModeSeen(replay.frames);
  if (playsMusic(replay.frames)) {
    const f = opts.fetchImpl ?? ((...a: Parameters<typeof fetch>) => fetch(...a));
    cache.musicLoaded = f(`${base}/${chain.ids[0]}/${MUSIC_FILE}`, { signal })
      .then((r) => (r.ok ? r.json() : null))
      .then((j) => {
        cache.musicRows = parseMusicRows(j);
      })
      .catch(() => undefined);
    if (!musicLater) {
      await cache.musicLoaded;
      signal?.throwIfAborted();
    }
  }
  return cache;
}
