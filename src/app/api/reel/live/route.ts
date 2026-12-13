import { NextResponse } from 'next/server';

import { acceptPluginClients, REEL_ONLY } from '@/lib/pluginClient';
import { rateLimit, rateLimitHeaders } from '@/lib/rate-limit';
import { recordingOn } from '@/lib/recordingSwitch';
import { followedStreamerIds } from '@/lib/liveFollow';
import { LIVE_FOLLOW_SCOPE } from '@/lib/liveFollowRules';
import { browseLive, reelViewer } from '@/lib/reelBrowse';
import { browseQuery, liveScope, pageSize, readCursor } from '@/lib/reelBrowseRules';

export const dynamic = 'force-dynamic';

/**
 * GET /api/reel/live?scope=everyone|clan|following&q=&cursor=&limit= — Anvil Reel's Live tab: who is live now
 * (lib/reelBrowse browseLive). Every scope needs a Reel token (Reel asks nothing
 * before sign-in); clan lists the clans of the character being played;
 * following lists the people this login follows, by the same listing rules. Read only.
 */
export async function GET(request: Request) {
  acceptPluginClients(request, REEL_ONLY);
  const url = new URL(request.url);
  const scope = liveScope(url.searchParams.get('scope'));
  if (!scope) return NextResponse.json({ error: 'Unknown scope' }, { status: 400 });
  const viewer = await reelViewer(request);
  if (!viewer) return NextResponse.json({ error: 'Sign in to Anvil Reel' }, { status: 401 });
  const rl = await rateLimit(request, `reel-browse:${viewer.userId}`, { limit: 60, windowMs: 60_000 });
  if (!rl.ok) return NextResponse.json({ error: 'Too many requests' }, { status: 429, headers: rateLimitHeaders(rl) });
  // Recording off for this person (lib/recordingSwitch): an empty list, so Reel shows nothing and backs off quietly.
  if (!(await recordingOn(viewer.userId))) return NextResponse.json({ items: [], next: null }, { headers: { 'Cache-Control': 'private, no-store' } });
  const page = await browseLive({
    scope,
    clanIds: viewer.clanIds,
    followIds: scope === LIVE_FOLLOW_SCOPE ? await followedStreamerIds(viewer.userId) : [],
    q: browseQuery(url.searchParams.get('q')),
    cursor: readCursor(url.searchParams.get('cursor')),
    limit: pageSize(url.searchParams.get('limit')),
  });
  return NextResponse.json(page, { headers: { 'Cache-Control': 'private, no-store' } });
}
