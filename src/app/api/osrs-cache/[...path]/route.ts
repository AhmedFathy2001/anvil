// GET /api/osrs-cache/<cacheId>/<index>/<group>.dat
// GET /api/osrs-cache/<cacheId>/batch/<index>:<ranges>/....bin   many groups in one body (lib/replay3d/cacheBatch)
// One group of the pinned OSRS cache (as scripts/osrs-cache/fetch.ts split it), for the 3D replay
// viewer (lib/replay3d), which fetches only the groups a replay needs. Only paths of that shape are looked up (lib/replay3d/cachePaths); anything else is a 404. A cache id is a
// fixed snapshot, so a found file never changes and is cached for a year.

import { readFile } from 'node:fs/promises';
import path from 'node:path';

import type { NextRequest } from 'next/server';

import { BATCH_MAX_BYTES, encodeBatchBody, parseBatchPath } from '@/lib/replay3d/cacheBatch';
import { cacheFileRelPath, OSRS_CACHE_ROUTE, parseCacheFilePath } from '@/lib/replay3d/cachePaths';

export const runtime = 'nodejs';
export const dynamic = 'force-dynamic';

const IMMUTABLE = 'public, max-age=31536000, immutable';
/** Batches also tell the CDN in front (Cloudflare) to keep them, whatever its own defaults. */
const EDGE_IMMUTABLE = {
  'Cache-Control': IMMUTABLE,
  'CDN-Cache-Control': IMMUTABLE,
  'Cloudflare-CDN-Cache-Control': IMMUTABLE,
};

export async function GET(request: NextRequest): Promise<Response> {
  // The RAW path, so nothing is decoded on the way: an encoded dot or slash simply fails to parse.
  const { pathname } = request.nextUrl;
  const prefix = `${OSRS_CACHE_ROUTE}/`;
  if (!pathname.startsWith(prefix)) return notFound();
  const segments = pathname.slice(prefix.length).split('/');
  const root = path.resolve(process.env.OSRS_CACHE_DIR ?? '.osrs-cache');
  if (segments[1] === 'batch') return batch(root, segments);
  const req = parseCacheFilePath(segments);
  if (!req) return notFound();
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

/** Reads files a few at a time, so one batch doesn't open hundreds of files at once. */
const READ_CONCURRENCY = 16;

async function batch(root: string, segments: string[]): Promise<Response> {
  const req = parseBatchPath(segments);
  if (!req) return notFound();
  const files = req.refs.map(([index, group]) => path.resolve(root, cacheFileRelPath({ cacheId: req.cacheId, index, group })));
  if (files.some((f) => !f.startsWith(root + path.sep))) return notFound();
  const parts: (Uint8Array | null | undefined)[] = new Array(files.length).fill(undefined);
  let next = 0;
  let bytes = 0;
  let full = false;
  const worker = async () => {
    while (next < files.length && !full) {
      const i = next++;
      try {
        const body = await readFile(files[i]);
        // Past the cap the rest stay undefined (-2) and the client asks for them again.
        if (bytes + body.length > BATCH_MAX_BYTES && bytes > 0) {
          full = true;
          return;
        }
        bytes += body.length;
        parts[i] = new Uint8Array(body.buffer, body.byteOffset, body.byteLength);
      } catch {
        parts[i] = null;
      }
    }
  };
  await Promise.all(Array.from({ length: Math.min(READ_CONCURRENCY, files.length) }, worker));
  const body = encodeBatchBody(parts);
  return new Response(body as Uint8Array<ArrayBuffer>, {
    headers: {
      'Content-Type': 'application/octet-stream',
      'Content-Length': String(body.length),
      // A left-out group makes the answer depend on read order, so only a complete one is immutable.
      ...(parts.includes(undefined) ? { 'Cache-Control': 'no-store' } : EDGE_IMMUTABLE),
    },
  });
}

function notFound(): Response {
  return new Response('Not found', {
    status: 404,
    headers: { 'Cache-Control': 'public, max-age=300' },
  });
}
