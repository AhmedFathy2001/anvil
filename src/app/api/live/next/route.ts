import { NextResponse } from 'next/server';

import { verifyUser } from '@/lib/auth';
import { viewerIsClanInsider } from '@/lib/clanInsider';
import { mayWatch, streamByKey, streamByName } from '@/lib/liveStream';
import { isStreamKey, streamLive } from '@/lib/liveStreamRules';
import { isNameRef, nextStreamPick } from '@/lib/liveViewerRules';
import { rateLimit } from '@/lib/rate-limit';
import { recordingApiGate } from '@/lib/recordingSwitch';

export const dynamic = 'force-dynamic';

const noStore = { 'Cache-Control': 'private, no-store' };

/**
 * GET /api/live/next?name=<name>&after=<key> — a page on /live/<name> asks whether the streamer is live again
 * in a new stream (its stream ended, or the offline page): asked when the push socket says one opened
 * (lib/push/liveRoom next) and every LIVE_NEXT_POLL_MS while the ended card shows. 200 {key} only for a newer
 * running stream of the same character that this viewer may watch (the stream's own gate); 204 otherwise.
 * By name only, so only what /live/<name> itself would show (a public stream); a link-only key never follows.
 */
export async function GET(request: Request) {
  const recordingOff = await recordingApiGate();
  if (recordingOff) return recordingOff;
  if (!(await rateLimit(request, 'live-next', { limit: 30, windowMs: 60_000 })).ok) {
    return NextResponse.json({ error: 'Too many requests' }, { status: 429, headers: { 'Retry-After': '60', ...noStore } });
  }
  const q = new URL(request.url).searchParams;
  const name = q.get('name') ?? '';
  const after = q.get('after') ?? '';
  if (!isNameRef(name) || (after && !isStreamKey(after))) return new NextResponse(null, { status: 204, headers: noStore });
  const now = Date.now();
  const cand = await streamByName(name, now);
  if (!cand) return new NextResponse(null, { status: 204, headers: noStore });
  const cur = after ? await streamByKey(after) : null;
  const pick = nextStreamPick(
    cur && { key: cur.key, accountId: cur.accountId, startedAt: cur.startedAt.getTime() },
    { key: cand.key, accountId: cand.accountId, startedAt: cand.startedAt.getTime(), live: streamLive(cand.endedAt?.getTime() ?? null, cand.lastSeenAt.getTime(), now) },
  );
  if (!pick) return new NextResponse(null, { status: 204, headers: noStore });
  const session = await verifyUser().catch(() => null);
  if (!(await mayWatch(cand, session?.userId ?? null, viewerIsClanInsider))) return new NextResponse(null, { status: 204, headers: noStore });
  return NextResponse.json({ key: cand.key }, { headers: noStore });
}
