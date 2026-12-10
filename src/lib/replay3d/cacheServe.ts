/**
 * What the cache route (app/api/osrs-cache/[...path]) answers, with the file system passed in so
 * tests can drive it. The edge (Cloudflare) keeps whatever is marked immutable for a year, so only
 * an answer that can never change is: every group asked for was read. A group is "absent" only when
 * its file is missing (ENOENT) from a cache id that is really there; an unknown cache id is a plain
 * 404 and any other read error a 503 that nobody stores, so a passing disk hiccup is never cached
 * as "not in this cache".
 *
 * Builds (cacheVersions): every URL carries its build's id and a build's files never change, so
 * browser and edge caching key on the build by themselves. Besides the files: `versions.json`, the
 * list of builds (short-lived: a new build shows up within minutes), and `<id>/music.json`, a build's
 * music table (forever, like its files). An id this server doesn't hold (yet: a copy that hasn't
 * got a new build) is a 404 nobody stores.
 */
import path from 'node:path';

import { BATCH_MAX_BYTES, encodeBatchBody, parseBatchPath } from './cacheBatch';
import { cacheFileRelPath, MUSIC_FILE, parseCacheFilePath, VERSIONS_FILE } from './cachePaths';
import type { CacheVersions } from './cacheVersions';

export interface CacheFs {
  read(file: string): Promise<Uint8Array>;
  /** Whether a file exists (the cache id's manifest.json). */
  exists(file: string): Promise<boolean>;
}

/** What the route answers besides files: the builds list, and a build's music table. */
export interface CacheExtras {
  versions?: () => Promise<CacheVersions | null>;
  /** [row, track] pairs of a build the server holds (its folder is checked first). */
  music?: (cacheId: number) => Promise<number[]>;
}

export interface CacheAnswer {
  status: number;
  headers: Record<string, string>;
  body: Uint8Array | string;
}

const YEAR = 'public, max-age=31536000, immutable';
const SHORT = 'public, max-age=300';
/** The browser and the CDN in front both told, whatever the CDN's own defaults. */
const cacheHeaders = (v: string): Record<string, string> => ({ 'Cache-Control': v, 'CDN-Cache-Control': v, 'Cloudflare-CDN-Cache-Control': v });
const NO_STORE = { 'Cache-Control': 'no-store' };

const notFound = (): CacheAnswer => ({ status: 404, headers: cacheHeaders(SHORT), body: 'Not found' });
/** An id this server doesn't hold: maybe not yet, so not stored anywhere. */
const unknownBuild = (): CacheAnswer => ({ status: 404, headers: NO_STORE, body: 'Not found' });
/** The builds list: a minute in the browser and at the edge. */
const LISTING = 'public, max-age=60, stale-while-revalidate=300';
const json = (body: unknown, cache: Record<string, string>): CacheAnswer => {
  const text = JSON.stringify(body);
  return { status: 200, headers: { 'Content-Type': 'application/json', ...cache }, body: text };
};
const failed = (): CacheAnswer => ({ status: 503, headers: NO_STORE, body: 'Cache read failed' });
const bytes = (body: Uint8Array, cache: Record<string, string>): CacheAnswer => ({
  status: 200,
  headers: { 'Content-Type': 'application/octet-stream', 'Content-Length': String(body.length), ...cache },
  body,
});

const isMissing = (e: unknown) => (e as { code?: string } | null)?.code === 'ENOENT';

/** Cache ids found on disk (only found ones are remembered: a cache put in place later still counts). */
const knownIds = new Map<string, true>();

async function cacheIdExists(fs: CacheFs, root: string, cacheId: number): Promise<boolean> {
  const k = `${root}\0${cacheId}`;
  if (knownIds.has(k)) return true;
  let ok = false;
  try {
    ok = await fs.exists(path.join(root, String(cacheId), 'manifest.json'));
  } catch {
    ok = false;
  }
  if (ok) knownIds.set(k, true);
  return ok;
}

/** Reads files a few at a time, so one batch doesn't open hundreds of files at once. */
const READ_CONCURRENCY = 16;

/** The answer for the path segments after /api/osrs-cache/ (raw, undecoded). */
export async function serveCache(segments: readonly string[], root: string, fs: CacheFs, extras: CacheExtras = {}): Promise<CacheAnswer> {
  root = path.resolve(root);
  if (segments.length === 1 && segments[0] === VERSIONS_FILE) {
    if (!extras.versions) return notFound();
    try {
      const set = await extras.versions();
      return set ? json(set, cacheHeaders(LISTING)) : unknownBuild();
    } catch {
      return failed();
    }
  }
  if (segments.length === 2 && segments[1] === MUSIC_FILE && /^(0|[1-9][0-9]{0,8})$/.test(segments[0])) {
    const cacheId = Number(segments[0]);
    if (!extras.music) return notFound();
    if (!(await cacheIdExists(fs, root, cacheId))) return unknownBuild();
    try {
      return json(await extras.music(cacheId), cacheHeaders(YEAR));
    } catch (e) {
      return isMissing(e) ? notFound() : failed();
    }
  }
  if (segments[1] === 'batch') return serveBatch(segments, root, fs);
  const req = parseCacheFilePath(segments);
  if (!req) return notFound();
  const file = path.resolve(root, cacheFileRelPath(req));
  // Belt and braces: the parser only lets digits through, but the file must still sit under the root.
  if (!file.startsWith(root + path.sep)) return notFound();
  if (!(await cacheIdExists(fs, root, req.cacheId))) return unknownBuild();
  try {
    return bytes(await fs.read(file), cacheHeaders(YEAR));
  } catch (e) {
    return isMissing(e) ? notFound() : failed();
  }
}

async function serveBatch(segments: readonly string[], root: string, fs: CacheFs): Promise<CacheAnswer> {
  const req = parseBatchPath(segments);
  if (!req) return notFound();
  const files = req.refs.map(([index, group]) => path.resolve(root, cacheFileRelPath({ cacheId: req.cacheId, index, group })));
  if (files.some((f) => !f.startsWith(root + path.sep))) return notFound();
  if (!(await cacheIdExists(fs, root, req.cacheId))) return unknownBuild();
  const parts: (Uint8Array | null | undefined)[] = new Array(files.length).fill(undefined);
  let next = 0;
  let total = 0;
  let full = false;
  let broken = false;
  const worker = async () => {
    while (next < files.length && !full && !broken) {
      const i = next++;
      try {
        const body = await fs.read(files[i]);
        // Past the cap the rest stay undefined (-2) and the client asks for them again.
        if (total + body.length > BATCH_MAX_BYTES && total > 0) {
          full = true;
          return;
        }
        total += body.length;
        parts[i] = body;
      } catch (e) {
        if (isMissing(e)) parts[i] = null;
        else broken = true;
      }
    }
  };
  await Promise.all(Array.from({ length: Math.min(READ_CONCURRENCY, files.length) }, worker));
  if (broken) return failed();
  // Complete and all found: forever. Some absent: only briefly (a cache fixed in place shows up).
  // Some left out: depends on read order, so not stored at all.
  const cache = parts.includes(undefined) ? NO_STORE : parts.includes(null) ? cacheHeaders(SHORT) : cacheHeaders(YEAR);
  return bytes(encodeBatchBody(parts), cache);
}
