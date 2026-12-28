import { NextResponse } from 'next/server';

import { verifyUser } from '@/lib/auth';
import { resolveClanBySlug } from '@/lib/clanContext';
import { trialCharacters, trialGateFor } from '@/lib/clanTrialsDb';
import { sayOnline } from '@/lib/joining';
import { rateLimitByKey } from '@/lib/rate-limit';

/** "I am online now" from someone waiting for the in-game invite (lib/joining). Their own characters only. */
export async function POST(request: Request, { params }: { params: Promise<{ slug: string }> }) {
  if (request.headers.get('sec-fetch-site') === 'cross-site') return NextResponse.json({ error: 'Not allowed from another site.' }, { status: 403 });
  const session = await verifyUser();
  if (!session?.userId || session.playerId == null) return NextResponse.json({ error: 'Sign in first.' }, { status: 401 });
  const clan = await resolveClanBySlug((await params).slug);
  if (!clan || clan.platformHidden) return NextResponse.json({ error: 'Not found' }, { status: 404 });
  const limit = await rateLimitByKey('clan-join', String(session.userId), { limit: 20, windowMs: 60_000 });
  if (!limit.ok) return NextResponse.json({ error: 'Slow down a little.' }, { status: 429 });
  // The same gate as the page and the trial route: a ban closes this door too.
  const gate = await trialGateFor(clan, { playerId: session.playerId, userId: session.userId });
  if (gate === 'hidden') return NextResponse.json({ error: 'Not found' }, { status: 404 });
  if (gate === 'closed') return NextResponse.json({ error: 'This clan isn’t taking you on right now.' }, { status: 403 });
  const own = (await trialCharacters(session.playerId)).filter((a) => !a.unproven).map((a) => a.id);
  return (await sayOnline(clan, own)) ? NextResponse.json({ ok: true }) : NextResponse.json({ error: 'You are not waiting for an invite.' }, { status: 409 });
}
