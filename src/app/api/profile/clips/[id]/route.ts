import { NextResponse } from 'next/server';
import { and, eq, inArray, isNull } from 'drizzle-orm';

import { db } from '@/db';
import { clips } from '@/db/schema';
import { verifyUser } from '@/lib/auth';
import { freshClipUrl } from '@/lib/clipFeed';

export const dynamic = 'force-dynamic';

/**
 * GET /api/profile/clips/:id — one of the caller's own clips (posted, or kept on the site with nowhere to
 * post), as a redirect to its video.
 *
 * The site's own copy (lib/clipStorage) when it kept one. Older clips live only in Discord, whose
 * attachment links expire after about a day. So each
 * play re-reads the message through the webhook that posted it, which hands back a fresh link. That
 * link is kept for a few minutes (lib/clipFeed freshClipUrl, shared with the public /api/clips/:id),
 * so a page of clips doesn't read the same message again on every seek.
 */

export async function GET(_request: Request, { params }: { params: Promise<{ id: string }> }) {
  const session = await verifyUser();
  if (!session?.userId) return NextResponse.json({ error: 'Sign in first.' }, { status: 401 });
  const id = Number((await params).id);
  if (!Number.isInteger(id) || id <= 0) return NextResponse.json({ error: 'Not found' }, { status: 404 });

  const clip = await db.query.clips.findFirst({ where: and(eq(clips.id, id), eq(clips.userId, session.userId), inArray(clips.status, ['posted', 'kept']), isNull(clips.removedAt)) });
  // A kept clip has no Discord message: only the site's own copy.
  if (!clip || (!clip.messageId && !clip.videoKey && !clip.videoExpiredAt)) return NextResponse.json({ error: 'Not found' }, { status: 404 });

  if (clip.videoExpiredAt && !clip.videoKey) return NextResponse.json({ error: 'This clip’s video has expired.', expired: true }, { status: 404 });
  const url = await freshClipUrl(clip);
  if (!url) return NextResponse.json({ error: 'That clip is no longer on Discord.' }, { status: 410 });
  return NextResponse.redirect(url, { status: 302, headers: { 'Cache-Control': 'private, max-age=300' } });
}
