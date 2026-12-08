// GET /api/osrs-cache/<cacheId>/<index>/<group>.dat
// One group of the pinned OSRS cache (as scripts/osrs-cache/fetch.ts split it), for the 3D replay
// viewer (lib/replay3d), which fetches only the groups a replay needs. Only paths of that shape are looked up (lib/replay3d/cachePaths); anything else is a 404. A cache id is a
// fixed snapshot, so a found file never changes and is cached for a year.

import { readFile } from 'node:fs/promises';
import path from 'node:path';

import type { NextRequest } from 'next/server';

import { cacheFileRelPath, OSRS_CACHE_ROUTE, parseCacheFilePath } from '@/lib/replay3d/cachePaths';

export const runtime = 'nodejs';
export const dynamic = 'force-dynamic';

const IMMUTABLE = 'public, max-age=31536000, immutable';

export async function GET(request: NextRequest): Promise<Response> {
  // The RAW path, so nothing is decoded on the way: an encoded dot or slash simply fails to parse.
  const { pathname } = request.nextUrl;
  const prefix = `${OSRS_CACHE_ROUTE}/`;
  if (!pathname.startsWith(prefix)) return notFound();
  const req = parseCacheFilePath(pathname.slice(prefix.length).split('/'));
  if (!req) return notFound();
  const root = path.resolve(process.env.OSRS_CACHE_DIR ?? '.osrs-cache');
  const file = path.resolve(root, cacheFileRelPath(req));
  // Belt and braces: the parser only lets digits through, but the file must still sit under the root.
  if (!file.startsWith(root + path.sep)) return notFound();
  let body: Buffer;
  try {
    body = await readFile(file);
  } catch {
    return notFound();
  }
  return new Response(new Uint8Array(body), {
    headers: {
      'Content-Type': 'application/octet-stream',
      'Content-Length': String(body.length),
      'Cache-Control': IMMUTABLE,
    },
  });
}

function notFound(): Response {
  return new Response('Not found', { status: 404, headers: { 'Cache-Control': 'public, max-age=300' } });
}
