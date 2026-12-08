import { NextResponse } from 'next/server';

import { verifyUser } from '@/lib/auth';
import { publicClipFor } from '@/lib/clipFeed';
import { replayOf } from '@/lib/clipReplay';
import { rateLimit } from '@/lib/rate-limit';

export const dynamic = 'force-dynamic';

/**
 * GET /api/replays/:id — a clip's scene replay as JSON (stored gzipped, sent as is). Its owner may
 * always load it; anyone else only when they may see the clip itself (lib/clipFeed publicClipFor).
 * Not allowed and not there answer alike.
 */
export async function GET(request: Request, { params }: { params: Promise<{ id: string }> }) {
  if (!(await rateLimit(request, 'replays-load', { limit: 60, windowMs: 60_000 })).ok) {
    return NextResponse.json({ error: 'Too many requests' }, { status: 429, headers: { 'Retry-After': '60' } });
  }
  const id = Number((await params).id);
  if (!Number.isInteger(id) || id <= 0) return notFound();
  const [session, replay] = await Promise.all([verifyUser(), replayOf(id)]);
  if (!replay) return notFound();
  const mine = session?.userId === replay.userId;
  if (!mine && !(await publicClipFor(id, session ? { playerId: session.playerId, userId: session.userId } : null))) return notFound();
  return new NextResponse(new Uint8Array(replay.data), {
    headers: { 'Content-Type': 'application/json', 'Content-Encoding': 'gzip', 'Cache-Control': 'private, max-age=3600' },
  });
}

function notFound() {
  return NextResponse.json({ error: 'Not found' }, { status: 404, headers: { 'Cache-Control': 'private, no-store' } });
}
