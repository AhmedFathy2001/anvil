import { NextResponse } from 'next/server';

import { verifyUser } from '@/lib/auth';
import { freshClipMedia, publicClipFor } from '@/lib/clipFeed';
import { rateLimit } from '@/lib/rate-limit';

export const dynamic = 'force-dynamic';

/** Stills per viewer per minute: a page of the Clips tab asks for a dozen at once. */
const PER_IP = { limit: 120, windowMs: 60_000 };

/**
 * GET /api/clips/:id/poster — a still of a public clip, as a redirect to Discord's media proxy frame
 * (lib/clipFeedRules clipPosterUrl). The same gate as playing it (/api/clips/:id). 404 when there is
 * no still to give; the card then shows the video's own first frame instead.
 */
export async function GET(request: Request, { params }: { params: Promise<{ id: string }> }) {
  if (!(await rateLimit(request, 'clips-poster', PER_IP)).ok) {
    return NextResponse.json({ error: 'Too many requests' }, { status: 429, headers: { 'Retry-After': '60' } });
  }
  const id = Number((await params).id);
  if (!Number.isInteger(id) || id <= 0) return notFound();
  const session = await verifyUser();
  const clip = await publicClipFor(id, session ? { playerId: session.playerId, userId: session.userId } : null);
  if (!clip) return notFound();
  const media = await freshClipMedia(clip);
  if (!media?.poster) return notFound();
  return NextResponse.redirect(media.poster, { status: 302, headers: { 'Cache-Control': 'private, max-age=300' } });
}

function notFound() {
  return NextResponse.json({ error: 'Not found' }, { status: 404, headers: { 'Cache-Control': 'private, no-store' } });
}
