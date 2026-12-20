import { NextResponse } from 'next/server';

import { verifyUser } from '@/lib/auth';
import { clipMedia, publicClipFor } from '@/lib/clipFeed';
import { clipPosterUrl } from '@/lib/clipPoster';
import { viewerIsClanInsider } from '@/lib/clanInsider';
import { rightsFor, streamClipById } from '@/lib/liveClips';
import { recordingOn } from '@/lib/recordingSwitch';
import { rateLimit } from '@/lib/rate-limit';

export const dynamic = 'force-dynamic';

/** Stills per viewer per minute: a page of the Clips tab asks for a dozen at once. */
const PER_IP = { limit: 120, windowMs: 60_000 };

/**
 * GET /api/clips/:id/poster — a still of a public clip, as a redirect to Discord's media proxy frame
 * (lib/clipFeedRules clipPosterUrl), the site's own copy's, or the poster Anvil Reel took (lib/clipPoster). The same gate as playing it (/api/clips/:id). 404 when there is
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
  if (!clip) return streamClipPoster(id, session?.userId ?? null);
  const media = await clipMedia(clip);
  // 410 tells the card the clip itself is gone (it shows "no longer available"); 404 is just no still.
  if (media.state === 'gone') return NextResponse.json({ error: 'Gone' }, { status: 410, headers: { 'Cache-Control': 'private, no-store' } });
  // No OBS still: the poster Reel took at the moment (lib/clipPoster), for viewers with the recording module on.
  const still = media.state === 'ok' && media.media.poster ? media.media.poster : (await recordingOn(session?.userId ?? null)) ? await clipPosterUrl(id) : null;
  if (!still) return notFound();
  return NextResponse.redirect(still, { status: 302, headers: { 'Cache-Control': 'private, max-age=300' } });
}

/**
 * A clip cut from a live stream (Watch's trending clips): its poster, when its own rights let this viewer
 * watch it by id (lib/liveViewerRules clipRights; a link clip stays closed without its code) and the
 * recording module is on for them.
 */
async function streamClipPoster(id: number, userId: number | null) {
  const live = await streamClipById(id).catch(() => null);
  if (!live || !(await recordingOn(userId))) return notFound();
  if (!(await rightsFor(live, userId, null, viewerIsClanInsider)).watch) return notFound();
  const still = await clipPosterUrl(id);
  if (!still) return notFound();
  return NextResponse.redirect(still, { status: 302, headers: { 'Cache-Control': 'private, max-age=300' } });
}

function notFound() {
  return NextResponse.json({ error: 'Not found' }, { status: 404, headers: { 'Cache-Control': 'private, no-store' } });
}
