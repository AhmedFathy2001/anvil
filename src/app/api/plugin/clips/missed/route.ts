import { NextResponse } from 'next/server';

import { verifyPluginTokenUser } from '@/lib/auth';
import { missedClipOrders } from '@/lib/clipStore';
import { resolvePluginCharacter } from '@/lib/pluginAccount';
import { acceptPluginClients, REEL_ONLY } from '@/lib/pluginClient';
import { rateLimit, rateLimitHeaders } from '@/lib/rate-limit';
import { recordingOn } from '@/lib/recordingSwitch';

export const dynamic = 'force-dynamic';

/**
 * GET /api/plugin/clips/missed?ms=5000 — Anvil Reel back on its push socket: the clip orders it may have
 * missed for the played character, those still waiting for a file from the last `ms` (at most 30 s;
 * lib/clipStore missedClipOrders). Each with a new token. 200 { clips: ClipOrder[] }. Reel tokens only.
 */
export async function GET(request: Request) {
  acceptPluginClients(request, REEL_ONLY);
  const user = await verifyPluginTokenUser(request);
  if (!user) return NextResponse.json({ error: 'Unauthorized' }, { status: 401 });
  const rl = await rateLimit(request, `reel-missed:${user.userId}`, { limit: 12, windowMs: 60_000 });
  if (!rl.ok) return NextResponse.json({ error: 'Too many requests' }, { status: 429, headers: rateLimitHeaders(rl) });
  const character = await resolvePluginCharacter(request).catch(() => null);
  // Recording off for this person (lib/recordingSwitch): nothing was ordered, so nothing was missed.
  if (!character || character.userId !== user.userId || !(await recordingOn(user.userId))) return NextResponse.json({ clips: [] }, { headers: { 'Cache-Control': 'no-store' } });
  const ms = Number(new URL(request.url).searchParams.get('ms') ?? 5000);
  const clips = await missedClipOrders(user.userId, character.accountId, Number.isFinite(ms) ? ms : 5000);
  return NextResponse.json({ clips }, { headers: { 'Cache-Control': 'no-store' } });
}
