import { NextResponse } from 'next/server';

import { verifyUser } from '@/lib/auth';
import { viewerIsClanInsider } from '@/lib/clanInsider';
import { groupByKey, groupFeed } from '@/lib/liveGroup';
import { isGroupKey, readGroupCursors } from '@/lib/liveGroupRules';
import { rateLimit } from '@/lib/rate-limit';
import { recordingApiGate } from '@/lib/recordingSwitch';

export const dynamic = 'force-dynamic';

const noStore = { 'Cache-Control': 'private, no-store' };

/**
 * GET /api/live/group/:key/feed?c=<stream>.<seq>.<after>~… — the group page's feed, asked about every 1.5 s:
 * for each member stream this viewer may watch, the join (no cursor for it) or the ticks since its cursor,
 * every one held to the group's LONGEST delay, and every member this viewer may not watch taken out of the
 * others' tapes. The cut and the strip are made here, before anything is sent.
 */
export async function GET(request: Request, { params }: { params: Promise<{ key: string }> }) {
  // The recording module is off for this caller (lib/recordingSwitch): 403 { error: 'recording_off' }.
  const recordingOff = await recordingApiGate();
  if (recordingOff) return recordingOff;
  if (!(await rateLimit(request, 'live-group-feed', { limit: 150, windowMs: 60_000 })).ok) {
    return NextResponse.json({ error: 'Too many requests' }, { status: 429, headers: { 'Retry-After': '60', ...noStore } });
  }
  const key = (await params).key;
  if (!isGroupKey(key)) return NextResponse.json({ error: 'Not found' }, { status: 404, headers: noStore });
  const g = await groupByKey(key);
  if (!g || g.endedAt) return NextResponse.json({ error: 'Not found' }, { status: 404, headers: noStore });
  const session = await verifyUser().catch(() => null);
  const cursors = readGroupCursors(new URL(request.url).searchParams.get('c'));
  return NextResponse.json(await groupFeed(g, session?.userId ?? null, viewerIsClanInsider, cursors), { headers: noStore });
}
