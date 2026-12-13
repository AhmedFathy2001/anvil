// GET /api/osrs-cache/<cacheId>/<index>/<group>.dat
// GET /api/osrs-cache/<cacheId>/batch/<index>:<ranges>/....bin   many groups in one body (lib/replay3d/cacheBatch)
// GET /api/osrs-cache/versions.json                               the game builds held (lib/replay3d/cacheVersions)
// GET /api/osrs-cache/<cacheId>/music.json                        a build's music table (lib/replay3d/audio/musicRows)
// Groups of the OSRS cache, one folder per game build (scripts/osrs-cache/update.ts keeps them), for
// the 3D replay viewer (lib/replay3d), which fetches only the groups a replay needs, from the build
// it was recorded on. Only paths of those shapes are looked up (lib/replay3d/cachePaths, cacheBatch);
// anything else is a 404. A build's files never change, so a complete answer is cached for a year;
// lib/replay3d/cacheServe decides what may be cached, and for how long.

import { access, readFile } from 'node:fs/promises';
import path from 'node:path';

import type { NextRequest } from 'next/server';

import { musicRowsOf, DBROW_GROUP } from '@/lib/replay3d/audio/musicRows';
import { ReplayCache } from '@/lib/replay3d/cache';
import { OSRS_CACHE_ROUTE } from '@/lib/replay3d/cachePaths';
import { type CacheFs, serveCache } from '@/lib/replay3d/cacheServe';
import { serverVersions } from '@/lib/replay3d/cacheVersionsFs';
import { recordingApiGate } from '@/lib/recordingSwitch';

export const runtime = 'nodejs';
export const dynamic = 'force-dynamic';

const fs: CacheFs = {
  read: async (file) => {
    const b = await readFile(file);
    return new Uint8Array(b.buffer, b.byteOffset, b.byteLength);
  },
  exists: (file) =>
    access(file).then(
      () => true,
      () => false,
    ),
};

const root = () => process.env.OSRS_CACHE_DIR ?? '.osrs-cache';

/** Music tables read so far, by build (a few KB each; builds are few). */
const music = new Map<number, Promise<number[]>>();

function musicOf(cacheId: number): Promise<number[]> {
  let p = music.get(cacheId);
  if (!p) {
    p = (async () => {
      const dir = path.join(root(), String(cacheId));
      const cache = new ReplayCache({ cacheId });
      const bytes = async (rel: string) => Int8Array.from(await readFile(path.join(dir, rel)));
      cache.store.put(255, 2, await bytes(path.join('255', '2.dat')));
      cache.store.put(2, DBROW_GROUP, await bytes(path.join('2', `${DBROW_GROUP}.dat`)));
      return musicRowsOf(cache);
    })();
    // A failed read is tried again next time.
    p.catch(() => music.delete(cacheId));
    music.set(cacheId, p);
  }
  return p;
}

export async function GET(request: NextRequest): Promise<Response> {
  // The recording module is off for this caller (lib/recordingSwitch): 403 { error: 'recording_off' }.
  const recordingOff = await recordingApiGate();
  if (recordingOff) return recordingOff;
  // The RAW path, so nothing is decoded on the way: an encoded dot or slash simply fails to parse.
  const { pathname } = request.nextUrl;
  const prefix = `${OSRS_CACHE_ROUTE}/`;
  const answer = pathname.startsWith(prefix)
    ? await serveCache(pathname.slice(prefix.length).split('/'), root(), fs, { versions: () => serverVersions(path.resolve(root())), music: musicOf })
    : await serveCache([], '.', fs);
  const body = typeof answer.body === 'string' ? answer.body : (answer.body as Uint8Array<ArrayBuffer>);
  return new Response(body, { status: answer.status, headers: answer.headers });
}
