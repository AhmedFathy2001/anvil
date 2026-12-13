import { NextResponse } from 'next/server';

import { verifyPluginTokenUser } from '@/lib/auth';
import { myLiveStream } from '@/lib/liveStream';
import { acceptPluginClients, REEL_ONLY } from '@/lib/pluginClient';
import { rateLimit, rateLimitHeaders } from '@/lib/rate-limit';
import { recordingOn } from '@/lib/recordingSwitch';

export const dynamic = 'force-dynamic';

/**
 * GET /api/reel/me/live — the person's own stream running now, for Reel's "Open my live" and
 * "Copy link": { live: { key, url, startedAtMs, viewers } } or { live: null }. Reel tokens only.
 */
export async function GET(request: Request) {
  acceptPluginClients(request, REEL_ONLY);
  const user = await verifyPluginTokenUser(request);
  if (!user) return NextResponse.json({ error: 'Unauthorized' }, { status: 401 });
  const rl = await rateLimit(request, `reel-me-live:${user.userId}`, { limit: 30, windowMs: 60_000 });
  if (!rl.ok) return NextResponse.json({ error: 'Too many requests' }, { status: 429, headers: rateLimitHeaders(rl) });
  // Recording off for this person (lib/recordingSwitch): no live.
  if (!(await recordingOn(user.userId))) return NextResponse.json({ live: null }, { headers: { 'Cache-Control': 'private, no-store' } });
  const s = await myLiveStream(user.userId);
  return NextResponse.json({ live: s ? { key: s.key, url: `/live/${s.key}`, startedAtMs: s.startedAtMs, viewers: s.viewers } : null }, { headers: { 'Cache-Control': 'private, no-store' } });
}
