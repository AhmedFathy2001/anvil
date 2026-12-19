import { NextResponse } from 'next/server';

import { verifyUser } from '@/lib/auth';
import { getClientIp } from '@/lib/clientIp';
import { readViewToken, viewCounts, viewDay, viewerKey, VIEW_POSTS_PER_MIN } from '@/lib/contentViewRules';
import { recordView, viewSecret } from '@/lib/contentViews';
import { rateLimit } from '@/lib/rate-limit';
import { recordingOn } from '@/lib/recordingSwitch';

export const dynamic = 'force-dynamic';

const done = () =>
  new NextResponse(null, {
    status: 204,
    headers: { 'Cache-Control': 'private, no-store' },
  });

/**
 * POST /api/views {t, ms} — a watch page's view, sent once by its browser after the page has been in
 * view a few seconds (components/ViewCounter). `t` is the ticket the page was drawn with (lib/contentViews
 * viewTicket: the item, its owner, signed), `ms` how long it was watched. Counted once per viewer per item
 * per day (lib/contentViewRules); the owner's own views, bots and quick bounces are not. Always 204, so
 * the answer says nothing about whether it counted.
 */
export async function POST(request: Request) {
  if (
    !(
      await rateLimit(request, 'content-views', {
        limit: VIEW_POSTS_PER_MIN,
        windowMs: 60_000,
      })
    ).ok
  )
    return done();
  const body = (await request.json().catch(() => null)) as {
    t?: unknown;
    ms?: unknown;
  } | null;
  const now = Date.now();
  const secret = viewSecret();
  const ticket = readViewToken(secret, body?.t, now);
  if (!ticket) return done();
  const session = await verifyUser().catch(() => null);
  const userId = session?.userId ?? null;
  // Live, replays and clips are the recording module's: nothing is counted while it is off for this viewer.
  if (!(await recordingOn(userId).catch(() => false))) return done();
  const ua = request.headers.get('user-agent');
  const watchedMs = typeof body?.ms === 'number' ? body.ms : 0;
  if (!viewCounts({ ticket, userId, ua, watchedMs })) return done();
  const viewer = viewerKey({
    userId,
    ip: getClientIp(request),
    ua: ua ?? '',
    day: viewDay(now),
    secret,
  });
  await recordView(ticket.kind, ticket.id, viewer, now).catch((e: unknown) => console.error('[views] record', e));
  return done();
}
