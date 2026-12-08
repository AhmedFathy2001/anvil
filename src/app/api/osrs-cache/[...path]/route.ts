// GET /api/osrs-cache/<cacheId>/<index>/<group>.dat
// GET /api/osrs-cache/<cacheId>/batch/<index>:<ranges>/....bin   many groups in one body (lib/replay3d/cacheBatch)
// Groups of the pinned OSRS cache (as scripts/osrs-cache/fetch.ts split it), for the 3D replay
// viewer (lib/replay3d), which fetches only the groups a replay needs. Only paths of those shapes are
// looked up (lib/replay3d/cachePaths, cacheBatch); anything else is a 404. A cache id is a fixed
// snapshot, so a complete answer never changes and is cached for a year; lib/replay3d/cacheServe
// decides what may be cached, and for how long.

import { access, readFile } from 'node:fs/promises';

import type { NextRequest } from 'next/server';

import { OSRS_CACHE_ROUTE } from '@/lib/replay3d/cachePaths';
import { type CacheFs, serveCache } from '@/lib/replay3d/cacheServe';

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

export async function GET(request: NextRequest): Promise<Response> {
  // The RAW path, so nothing is decoded on the way: an encoded dot or slash simply fails to parse.
  const { pathname } = request.nextUrl;
  const prefix = `${OSRS_CACHE_ROUTE}/`;
  const answer = pathname.startsWith(prefix)
    ? await serveCache(pathname.slice(prefix.length).split('/'), process.env.OSRS_CACHE_DIR ?? '.osrs-cache', fs)
    : await serveCache([], '.', fs);
  const body = typeof answer.body === 'string' ? answer.body : (answer.body as Uint8Array<ArrayBuffer>);
  return new Response(body, { status: answer.status, headers: answer.headers });
}
