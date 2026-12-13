import { NextResponse } from 'next/server';

import { verifyPluginTokenUser, verifyUser } from '@/lib/auth';
import { acceptPluginClients, REEL_ONLY } from '@/lib/pluginClient';
import { rateLimit, rateLimitHeaders } from '@/lib/rate-limit';
import { isObsState } from '@/lib/reelObs';
import { getObsView, putObsStatus } from '@/lib/reelObsStore';
import { recordingApiGate, recordingOn } from '@/lib/recordingSwitch';

export const dynamic = 'force-dynamic';

/**
 * POST /api/reel/status { obs, bufferSec? } — Anvil Reel says where the person's OBS stands
 * (lib/reelObs OBS_STATES), on each change and once a minute while RuneLite runs. Reel tokens only.
 *
 * GET /api/reel/status — the signed-in person's setup steps for /reel/obs (lib/reelObs obsView).
 */
export async function POST(request: Request) {
  acceptPluginClients(request, REEL_ONLY);
  const user = await verifyPluginTokenUser(request);
  if (!user) return NextResponse.json({ error: 'Unauthorized' }, { status: 401 });
  const rl = await rateLimit(request, `reel-status:${user.userId}`, { limit: 20, windowMs: 60_000 });
  if (!rl.ok) return NextResponse.json({ error: 'Too many requests' }, { status: 429, headers: rateLimitHeaders(rl) });
  // Recording off for this person (lib/recordingSwitch): taken and dropped, so Reel stays quiet.
  if (!(await recordingOn(user.userId))) return new NextResponse(null, { status: 204 });
  const body = (await request.json().catch(() => null)) as { obs?: unknown; bufferSec?: unknown } | null;
  if (!body || !isObsState(body.obs)) return NextResponse.json({ error: 'obs required' }, { status: 400 });
  const sec = Number(body.bufferSec);
  await putObsStatus(user.userId, body.obs, Number.isInteger(sec) && sec > 0 && sec <= 21_600 ? sec : null);
  return new NextResponse(null, { status: 204 });
}

export async function GET() {
  const recordingOff = await recordingApiGate();
  if (recordingOff) return recordingOff;
  const user = await verifyUser();
  if (!user || user.userId <= 0) return NextResponse.json({ error: 'Sign in first' }, { status: 401 });
  return NextResponse.json(await getObsView(user.userId), { headers: { 'Cache-Control': 'no-store' } });
}
