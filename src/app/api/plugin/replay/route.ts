import { NextResponse } from 'next/server';

import { verifyPluginTokenUser } from '@/lib/auth';
import { REPLAY_MAX_BYTES, storeReplay } from '@/lib/clipReplay';
import { resolvePluginCharacter } from '@/lib/pluginAccount';
import { refuseForeignCharacter } from '@/lib/pluginForeign';
import { rateLimit, rateLimitHeaders } from '@/lib/rate-limit';

/**
 * POST /api/plugin/replay: a clip's scene replay (lib/clipReplay), the body its gzipped JSON and the
 * one-use token from the moments reply in X-Replay-Token. 200 { id } stored, 410 token unknown,
 * used or expired, 413 too large, 400 not a replay.
 */
export async function POST(request: Request) {
  const auth = await verifyPluginTokenUser(request);
  if (!auth) return NextResponse.json({ error: 'Unauthorized' }, { status: 401 });
  const foreign = await refuseForeignCharacter(request);
  if (foreign) return foreign;
  const limit = await rateLimit(request, `plugin-replay:${auth.userId}`, { limit: 10, windowMs: 60_000 });
  if (!limit.ok) return NextResponse.json({ error: 'Too many replays' }, { status: 429, headers: rateLimitHeaders(limit) });
  const token = request.headers.get('x-replay-token');
  if (!token) return NextResponse.json({ error: 'No replay token' }, { status: 400 });
  if (Number(request.headers.get('content-length') || 0) > REPLAY_MAX_BYTES) return NextResponse.json({ error: 'Replay too large' }, { status: 413 });
  // Counted as it arrives: a body with no (or a false) length stops at the cap, never read whole.
  const body = await readCapped(request, REPLAY_MAX_BYTES);
  if (!body) return NextResponse.json({ error: 'Replay too large' }, { status: 413 });
  const character = await resolvePluginCharacter(request);
  const r = await storeReplay(token, auth.userId, character?.accountId ?? null, body);
  return r.ok ? NextResponse.json({ id: r.clipId, ticks: r.ticks }) : NextResponse.json({ error: r.error }, { status: r.status });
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
