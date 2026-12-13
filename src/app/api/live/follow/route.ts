import { NextResponse } from 'next/server';

import { verifyUser } from '@/lib/auth';
import { viewerIsClanInsider } from '@/lib/clanInsider';
import { watchableStreamerByName } from '@/lib/liveFollow';
import { rateLimit } from '@/lib/rate-limit';

import { followWrite } from '../followWrite';
import { recordingApiGate } from '@/lib/recordingSwitch';

export const dynamic = 'force-dynamic';

/**
 * POST /api/live/follow {name, follow?: boolean, alerts?: boolean} — follow a streamer from their page
 * when they aren't live (/live/<name>): a verified character with a stream this viewer may watch
 * (public, or their clan's). The same answers as /api/live/:key/follow; any other name is 404.
 */
export async function POST(request: Request) {
  // The recording module is off for this caller (lib/recordingSwitch): 403 { error: 'recording_off' }.
  const recordingOff = await recordingApiGate();
  if (recordingOff) return recordingOff;
  if (!(await rateLimit(request, 'live-follow-name', { limit: 30, windowMs: 60_000 })).ok) {
    return NextResponse.json({ error: 'Too many requests' }, { status: 429, headers: { 'Retry-After': '60' } });
  }
  const body = (await request.clone().json().catch(() => null)) as { name?: unknown } | null;
  const name = typeof body?.name === 'string' ? body.name.slice(0, 40) : '';
  const session = await verifyUser().catch(() => null);
  const userId = session?.userId ?? null;
  // Only a streamer this viewer may watch (a public stream, or their clan's): anyone else is the same 404.
  const streamer = name ? await watchableStreamerByName(name, userId, viewerIsClanInsider) : null;
  if (!streamer) return NextResponse.json({ error: 'Not found' }, { status: 404, headers: { 'Cache-Control': 'private, no-store' } });
  return followWrite(request, userId, streamer.userId);
}
