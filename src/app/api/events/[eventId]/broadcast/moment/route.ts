import { NextResponse } from 'next/server';

import { verifyUser } from '@/lib/auth';
import { eventMoment } from '@/lib/broadcast';
import { viewerIsClanInsider } from '@/lib/clanInsider';
import { readableEventForRequest } from '@/lib/eventScope';
import { rateLimit } from '@/lib/rate-limit';
import { recordingApiGate } from '@/lib/recordingSwitch';
import { standingsScopeForRequest } from '@/lib/standingsAccess';

export const dynamic = 'force-dynamic';

const noStore = { 'Cache-Control': 'private, no-store' };

/**
 * GET /api/events/:id/broadcast/moment?c=<completion id> — where to watch the moment a tile was done
 * (lib/broadcast eventMoment): a stretch of the stream's live buffer while it holds it, else of a
 * recording this viewer may watch. 404 when there is no picture of it for them, or the result isn't
 * theirs to see yet (its team's hold), so the answer never says more than the board does.
 */
export async function GET(request: Request, { params }: { params: Promise<{ eventId: string }> }) {
  const off = await recordingApiGate();
  if (off) return off;
  if (!(await rateLimit(request, 'broadcast-moment', { limit: 30, windowMs: 60_000 })).ok) {
    return NextResponse.json({ error: 'Too many requests' }, { status: 429, headers: { 'Retry-After': '60', ...noStore } });
  }
  const id = Number((await params).eventId);
  const event = Number.isInteger(id) ? await readableEventForRequest(request, id) : null;
  if (!event) return NextResponse.json({ error: 'Not found' }, { status: 404, headers: noStore });
  const c = Number(new URL(request.url).searchParams.get('c'));
  const session = await verifyUser().catch(() => null);
  const scope = await standingsScopeForRequest(request, event);
  const moment = await eventMoment(event, c, { userId: session?.userId ?? null, insider: viewerIsClanInsider }, scope);
  if (!moment) return NextResponse.json({ error: 'No picture of that moment for you.' }, { status: 404, headers: noStore });
  return NextResponse.json(moment, { headers: noStore });
}
