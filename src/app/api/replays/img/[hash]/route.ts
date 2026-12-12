import { NextResponse } from 'next/server';

import { log } from '@/lib/logger';
import { rateLimit } from '@/lib/rate-limit';
import { isImageHash } from '@/lib/replay3d/imageRefs';
import { imageKey, servableImage } from '@/lib/replayImages';
import { imageStore } from '@/lib/replayImageStore';

export const dynamic = 'force-dynamic';

/**
 * GET /api/replays/img/<sha256>: one shared info box image a replay names instead of carrying
 * (lib/replayImages, replay3d/imageRefs). Public and immutable, no sign-in:
 *  - live streams and cut clips are watched signed out too, and every viewer needs these;
 *  - the address is the sha256 of the bytes: it can't be guessed or walked, only read off a tape the
 *    asker already holds, and it tells nothing the tape didn't;
 *  - only RuneLite's small icon PNGs are ever stored here (64 x 64 at most, lib/replayImages), never
 *    anything of a person's, and this checks the bytes again before sending them: a PNG that small
 *    whose sha256 is the address, else 404 (nothing else in the bucket can come out of this route).
 * A year's cache: an address never changes what it serves, so the CDN and the browser keep it.
 */
export async function GET(request: Request, ctx: { params: Promise<{ hash: string }> }) {
  const { hash } = await ctx.params;
  if (!isImageHash(hash)) return notFound();
  if (!(await rateLimit(request, 'replay-img', { limit: 1200, windowMs: 60_000 })).ok) {
    return NextResponse.json({ error: 'Too many requests' }, { status: 429, headers: { 'Retry-After': '60', 'Cache-Control': 'no-store' } });
  }
  const etag = `"${hash}"`;
  const headers: Record<string, string> = {
    'Content-Type': 'image/png',
    'Cache-Control': 'public, max-age=31536000, immutable',
    ETag: etag,
    'X-Content-Type-Options': 'nosniff',
    'Content-Security-Policy': "default-src 'none'; sandbox",
  };
  if (request.headers.get('if-none-match') === etag) return new NextResponse(null, { status: 304, headers });
  const store = imageStore();
  if (!store) return notFound();
  let bytes: Buffer | null;
  try {
    bytes = await store.get(imageKey(hash));
  } catch (err) {
    log.warn('replay-image.get-fail', { hash }, err);
    return NextResponse.json({ error: 'Unavailable' }, { status: 503, headers: { 'Cache-Control': 'no-store' } });
  }
  if (!servableImage(hash, bytes)) return notFound();
  return new NextResponse(new Uint8Array(bytes), { headers: { ...headers, 'Content-Length': String(bytes.length) } });
}

function notFound() {
  return NextResponse.json({ error: 'Not found' }, { status: 404, headers: { 'Cache-Control': 'no-store' } });
}
