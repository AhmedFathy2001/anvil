import { NextResponse } from 'next/server';

import { verifyUser } from '@/lib/auth';
import { rateLimit, rateLimitHeaders } from '@/lib/rate-limit';
import { verifiedCharactersOf } from '@/lib/goalBoards';
import { joinVersusBoard } from '@/lib/goalVersus';

// Head to head (lib/goalVersus). POST { token, accountId } joins a waiting head-to-head goals board
// with one of the viewer's own verified characters, and starts the race.

export const dynamic = 'force-dynamic';

export async function POST(request: Request) {
  const session = await verifyUser();
  if (!session) return NextResponse.json({ error: 'Sign in first.' }, { status: 401 });
  const rl = await rateLimit(request, 'goal-join', { limit: 10, windowMs: 60_000 });
  if (!rl.ok) return NextResponse.json({ error: 'Too many at once.' }, { status: 429, headers: rateLimitHeaders(rl) });
  const body = (await request.json().catch(() => null)) as Record<string, unknown> | null;
  const token = typeof body?.token === 'string' ? body.token : '';
  const accountId = Number(body?.accountId);
  const mine = session.playerId ? await verifiedCharactersOf(session.playerId) : [];
  if (!mine.some((c) => c.id === accountId)) return NextResponse.json({ error: 'Pick one of your verified characters.' }, { status: 400 });
  const joined = await joinVersusBoard(token, accountId);
  if (!joined.ok) return NextResponse.json({ error: joined.error }, { status: 400 });
  return NextResponse.json({ ok: true, eventId: joined.eventId });
}
