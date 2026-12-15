import { NextResponse } from 'next/server';

import { acceptPluginClients, REEL_ONLY } from '@/lib/pluginClient';
import { rateLimit, rateLimitHeaders } from '@/lib/rate-limit';
import { recordingOn } from '@/lib/recordingSwitch';
import { reelViewer } from '@/lib/reelBrowse';
import { browseReelClips } from '@/lib/reelClips';
import { browseQuery, clipScope, likeAny, pageSize, readCursor } from '@/lib/reelBrowseRules';

export const dynamic = 'force-dynamic';

/**
 * GET /api/reel/clips?scope=mine|clan|explore&q=&cursor=&limit= — Anvil Reel's Clips tab (lib/reelClips
 * browseReelClips): clips posted to a clan and scene-replay clips in one list, newest first. Every scope
 * needs a Reel token (Reel asks nothing before sign-in); explore is public clips only. A search reads
 * owners' names and clip titles (and, in mine, what your own clips are named by). Read only.
 */
export async function GET(request: Request) {
  acceptPluginClients(request, REEL_ONLY);
  const url = new URL(request.url);
  const scope = clipScope(url.searchParams.get('scope'));
  if (!scope) return NextResponse.json({ error: 'Unknown scope' }, { status: 400 });
  const viewer = await reelViewer(request);
  if (!viewer) return NextResponse.json({ error: 'Sign in to Anvil Reel' }, { status: 401 });
  const rl = await rateLimit(request, `reel-browse:${viewer.userId}`, { limit: 60, windowMs: 60_000 });
  if (!rl.ok) return NextResponse.json({ error: 'Too many requests' }, { status: 429, headers: rateLimitHeaders(rl) });
  // Recording off for this person (lib/recordingSwitch): an empty list, so Reel shows nothing and backs off quietly.
  if (!(await recordingOn(viewer.userId))) return NextResponse.json({ items: [], next: null }, { headers: { 'Cache-Control': 'private, no-store' } });
  const q = browseQuery(url.searchParams.get('q'));
  const page = await browseReelClips(scope, viewer, { q, like: likeAny(q), before: readCursor(url.searchParams.get('cursor')), limit: pageSize(url.searchParams.get('limit')) });
  return NextResponse.json(page, { headers: { 'Cache-Control': 'private, no-store' } });
}
