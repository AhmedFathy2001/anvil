import { NextResponse } from 'next/server';

import { log } from '@/lib/logger';
import { rateLimit } from '@/lib/rate-limit';
import { isImageHash } from '@/lib/replay3d/imageRefs';
import { imageKey, servableImage } from '@/lib/replayAssetRules';
import { imageStore } from '@/lib/replayImageStore';
import { recordingApiGate } from '@/lib/recordingSwitch';

export const dynamic = 'force-dynamic';

/**
 * GET /api/replays/img/<hash>: one shared info box or plugin sprite image a tape names (lib/reelTape, lib/replayAssets).
 * Public and immutable, no sign-in:
 *  - live streams and cut clips are watched signed out too, and every viewer needs these;
 *  - the address is a sha256 (of the pixels): it can't be guessed or walked, only read off a tape the asker
 *    already holds, and it tells nothing the tape didn't;
 *  - only images the site itself encoded are stored here (at most 800 x 600, re-encoded from decoded pixels,
 *    only uploads the site asked for, capped per person a day), never anything of a person's; this checks
 *    again that what it reads is a PNG within that before sending it, else 404.
 * A year's cache: an address never changes what it serves, so the CDN and the browser keep it.
 */
export async function GET(request: Request, ctx: { params: Promise<{ hash: string }> }) {
  // The recording module is off for this caller (lib/recordingSwitch): 403 { error: 'recording_off' }.
  const recordingOff = await recordingApiGate();
  if (recordingOff) return recordingOff;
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
  if (!servableImage(bytes)) return notFound();
  return new NextResponse(new Uint8Array(bytes), { headers: { ...headers, 'Content-Length': String(bytes.length) } });
}

function notFound() {
  return NextResponse.json({ error: 'Not found' }, { status: 404, headers: { 'Cache-Control': 'no-store' } });
}
