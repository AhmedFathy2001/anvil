import { NextResponse } from 'next/server';

import { verifyPluginTokenUser } from '@/lib/auth';
import { storeClipPoster } from '@/lib/clipPoster';
import { POSTER_PER_MIN, POSTER_UPLOAD_MAX_BYTES } from '@/lib/clipPosterRules';
import { afterPosterStored } from '@/lib/clipRenders';
import { resolvePluginCharacter } from '@/lib/pluginAccount';
import { acceptPluginClients, REEL_ONLY } from '@/lib/pluginClient';
import { refuseForeignCharacter } from '@/lib/pluginForeign';
import { rateLimit, rateLimitHeaders } from '@/lib/rate-limit';
import { recordingOn } from '@/lib/recordingSwitch';
import { recordingPluginRefusal } from '@/lib/recordingPlugin';

export const dynamic = 'force-dynamic';

/**
 * POST /api/plugin/replay/poster: a clip's poster still (lib/clipPoster), one frame of the game view Anvil Reel
 * took at the moment. The body a JPEG (at most POSTER_UPLOAD_MAX_BYTES), the clip's replay token from the moments
 * reply in X-Replay-Token: only the person (and character) the site ordered that clip from, within the token's
 * life, once per clip. Never kept as sent: decoded as a JPEG only, re-encoded small, counted in their clip storage.
 * 200 { id } kept (and edited into the clip's Discord post when that went out without it), 400 no token, 410
 * unknown, not theirs, expired or already kept, 413 too large, 415 not a JPEG, 429 too many, 503 no clip storage,
 * 507 their storage is full.
 */
export async function POST(request: Request) {
  acceptPluginClients(request, REEL_ONLY);
  const auth = await verifyPluginTokenUser(request);
  if (!auth) return NextResponse.json({ error: 'Unauthorized' }, { status: 401 });
  const foreign = await refuseForeignCharacter(request);
  if (foreign) return foreign;
  if (!(await recordingOn(auth.userId))) return recordingPluginRefusal(request);
  const limit = await rateLimit(request, `plugin-poster:${auth.userId}`, { limit: POSTER_PER_MIN, windowMs: 60_000 });
  if (!limit.ok) return NextResponse.json({ error: 'Too many posters' }, { status: 429, headers: rateLimitHeaders(limit) });
  const token = request.headers.get('x-replay-token');
  // A clip's replay token only (base64url, as lib/clipReplay issues): never a session's or a live stream's.
  if (!token || !/^[A-Za-z0-9_-]{16,64}$/.test(token)) return NextResponse.json({ error: 'No replay token' }, { status: 400 });
  if (Number(request.headers.get('content-length') || 0) > POSTER_UPLOAD_MAX_BYTES) return NextResponse.json({ error: 'Poster too large' }, { status: 413 });
  const body = await readCapped(request, POSTER_UPLOAD_MAX_BYTES);
  if (!body) return NextResponse.json({ error: 'Poster too large' }, { status: 413 });
  const character = await resolvePluginCharacter(request);
  // The character the plugin names must be this login's own: the clip is checked against it.
  if (character && character.userId !== auth.userId) return NextResponse.json({ error: 'Unknown clip' }, { status: 410 });
  const r = await storeClipPoster(token, auth.userId, character?.accountId ?? null, body);
  if (!r.ok) return NextResponse.json({ error: r.error }, { status: r.status });
  afterPosterStored(r.clipId);
  return NextResponse.json({ id: r.clipId });
}

/** The body, or null once it passes `max` bytes (reading stops there). */
async function readCapped(request: Request, max: number): Promise<Buffer | null> {
  const reader = request.body?.getReader();
  if (!reader) return Buffer.alloc(0);
  const parts: Uint8Array[] = [];
  let size = 0;
  for (;;) {
    const { done, value } = await reader.read();
    if (done) return Buffer.concat(parts);
    size += value.byteLength;
    if (size > max) {
      await reader.cancel().catch(() => undefined);
      return null;
    }
    parts.push(value);
  }
}
