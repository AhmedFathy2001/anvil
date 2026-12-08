import { NextResponse } from 'next/server';

import { verifyUser } from '@/lib/auth';
import { rateLimit, rateLimitHeaders } from '@/lib/rate-limit';
import { joinGoalHelpers } from '@/lib/goalHelpers';

// Join a goals board as a helper through the link its owner sent: POST { token }. Anyone signed in.

export const dynamic = 'force-dynamic';

export async function POST(request: Request) {
  const session = await verifyUser();
  if (!session) return NextResponse.json({ error: 'Sign in first.' }, { status: 401 });
  const rl = await rateLimit(request, 'goal-help-join', { limit: 10, windowMs: 60_000 });
  if (!rl.ok) return NextResponse.json({ error: 'Too many at once.' }, { status: 429, headers: rateLimitHeaders(rl) });
  const body = (await request.json().catch(() => null)) as { token?: unknown } | null;
  if (typeof body?.token !== 'string') return NextResponse.json({ error: 'That link is broken.' }, { status: 400 });
  const out = await joinGoalHelpers(body.token, session.userId);
  if ('error' in out) return NextResponse.json({ error: out.error }, { status: 400 });
  return NextResponse.json({ ok: true, eventId: out.eventId });
}
