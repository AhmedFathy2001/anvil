import { NextResponse } from 'next/server';

import { verifyUser } from '@/lib/auth';
import { freshClipUrl, publicClipFor } from '@/lib/clipFeed';
import { rateLimit } from '@/lib/rate-limit';

export const dynamic = 'force-dynamic';

/** Plays per viewer per minute: a feed page holds a few dozen clips, and only a press loads one. */
const PER_IP = { limit: 60, windowMs: 60_000 };

/**
 * GET /api/clips/:id — a clip posted to a clan's clips channel, as a redirect to its video.
 *
 * Who may play it is who may see it (lib/clipFeed publicClipFor, rules in lib/clipFeedRules): the
 * clan feed and the member's profile list it under the same answer. A clip that went to a personal
 * webhook never plays here (its owner's own route is /api/profile/clips/:id). Not allowed and not
 * there answer alike, so the route says nothing about which clips exist.
 */
export async function GET(request: Request, { params }: { params: Promise<{ id: string }> }) {
  if (!(await rateLimit(request, 'clips-play', PER_IP)).ok) {
    return NextResponse.json({ error: 'Too many requests' }, { status: 429, headers: { 'Retry-After': '60' } });
  }
  const id = Number((await params).id);
  if (!Number.isInteger(id) || id <= 0) return notFound();

  const session = await verifyUser();
  const clip = await publicClipFor(id, session ? { playerId: session.playerId, userId: session.userId } : null);
  if (!clip) return notFound();

  const url = await freshClipUrl(clip);
  if (!url) return NextResponse.json({ error: 'That clip is no longer on Discord.' }, { status: 410 });
  // private: the answer depends on who is asking, so no shared cache may keep it.
  return NextResponse.redirect(url, { status: 302, headers: { 'Cache-Control': 'private, max-age=300' } });
}

function notFound() {
  return NextResponse.json({ error: 'Not found' }, { status: 404, headers: { 'Cache-Control': 'private, no-store' } });
}
