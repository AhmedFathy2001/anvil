import { NextResponse } from 'next/server';

import { browseClips } from '@/lib/clipFeed';
import { acceptPluginClients, REEL_ONLY } from '@/lib/pluginClient';
import { rateLimit, rateLimitHeaders } from '@/lib/rate-limit';
import { reelViewer } from '@/lib/reelBrowse';
import { browseQuery, clipScope, likeAny, pageSize, PUBLIC_CLIPS, readCursor } from '@/lib/reelBrowseRules';

export const dynamic = 'force-dynamic';

/**
 * GET /api/reel/clips?scope=mine|clan|explore&q=&cursor=&limit= — Anvil Reel's Clips tab (lib/clipFeed
 * browseClips). Explore (public clips only) is open signed out; mine and clan need a Reel token. A
 * search reads owners' names and clip titles only. Read only.
 */
export async function GET(request: Request) {
  acceptPluginClients(request, REEL_ONLY);
  const url = new URL(request.url);
  const scope = clipScope(url.searchParams.get('scope'));
  if (!scope) return NextResponse.json({ error: 'Unknown scope' }, { status: 400 });
  const viewer = await reelViewer(request);
  if (!viewer && !PUBLIC_CLIPS.includes(scope)) return NextResponse.json({ error: 'Sign in to Anvil Reel' }, { status: 401 });
  const rl = await rateLimit(request, viewer ? `reel-browse:${viewer.userId}` : 'reel-browse', { limit: 60, windowMs: 60_000 });
  if (!rl.ok) return NextResponse.json({ error: 'Too many requests' }, { status: 429, headers: rateLimitHeaders(rl) });
  const q = browseQuery(url.searchParams.get('q'));
  const page = await browseClips(scope, viewer, { q, like: likeAny(q), before: readCursor(url.searchParams.get('cursor')), limit: pageSize(url.searchParams.get('limit')) });
  return NextResponse.json(page, { headers: { 'Cache-Control': 'private, no-store' } });
}
