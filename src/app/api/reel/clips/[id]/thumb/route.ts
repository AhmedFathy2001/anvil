import { NextResponse } from 'next/server';
import sharp from 'sharp';

import { publicClipFor } from '@/lib/clipFeed';
import { clipPosterKey } from '@/lib/clipPoster';
import { acceptPluginClients, REEL_ONLY } from '@/lib/pluginClient';
import { rateLimit } from '@/lib/rate-limit';
import { recordingOn } from '@/lib/recordingSwitch';
import { reelViewer } from '@/lib/reelBrowse';
import { reelOwnPosterKey } from '@/lib/reelClips';
import { thumbWidth } from '@/lib/reelBrowseRules';
import { clipsBucket, getObject } from '@/lib/storage';

export const dynamic = 'force-dynamic';

/** Least recently used first; small JPEGs, a few KB each. */
const CACHE_MAX = 400;
const cache = new Map<string, Buffer>();

/**
 * GET /api/reel/clips/:id/thumb?w=128 — a small JPEG still of a clip for Reel's Clips rows, cut from
 * the poster kept in our own (private) clips bucket. The same gate as playing it (publicClipFor, else your own
 * clip or a stream clip you may watch), asked
 * on every request, for a Reel token only; only the resized bytes are cached. 404 when there is no still (Reel draws a tile).
 */
export async function GET(request: Request, { params }: { params: Promise<{ id: string }> }) {
  acceptPluginClients(request, REEL_ONLY);
  if (!(await rateLimit(request, 'reel-thumb', { limit: 240, windowMs: 60_000 })).ok) return NextResponse.json({ error: 'Too many requests' }, { status: 429, headers: { 'Retry-After': '60' } });
  const id = Number((await params).id);
  if (!Number.isInteger(id) || id <= 0) return notFound();
  const viewer = await reelViewer(request);
  if (!viewer) return NextResponse.json({ error: 'Sign in to Anvil Reel' }, { status: 401 });
  // Recording off for this person (lib/recordingSwitch): no still, as for a clip with none.
  if (!(await recordingOn(viewer.userId))) return notFound();
  const clip = await publicClipFor(id, { playerId: viewer.playerId, userId: viewer.userId });
  // Not a posted clip: the viewer's own, or a stream clip they may watch (lib/reelClips).
  // A posted clip with no OBS video: the poster still Reel took at the moment (lib/clipPoster).
  const posterKey = clip ? (clip.posterKey ?? (await clipPosterKey(id))) : await reelOwnPosterKey(id, viewer);
  const bucket = clipsBucket();
  if (!posterKey || !bucket) return notFound();
  const w = thumbWidth(new URL(request.url).searchParams.get('w'));
  const key = `${id}:${w}:${posterKey}`;
  let jpeg = cache.get(key);
  if (jpeg) cache.delete(key);
  else {
    const src = await getObject(posterKey, { bucket }).catch(() => null);
    if (!src) return notFound();
    jpeg = await sharp(src.bytes).resize({ width: w, height: Math.round((w * 9) / 16), fit: 'cover' }).jpeg({ quality: 72, mozjpeg: true }).toBuffer();
    if (cache.size >= CACHE_MAX) cache.delete(cache.keys().next().value!);
  }
  cache.set(key, jpeg);
  return new NextResponse(new Uint8Array(jpeg), { headers: { 'Content-Type': 'image/jpeg', 'Cache-Control': 'private, max-age=600' } });
}

function notFound() {
  return NextResponse.json({ error: 'Not found' }, { status: 404, headers: { 'Cache-Control': 'private, no-store' } });
}
