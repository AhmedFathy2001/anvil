import { NextResponse } from 'next/server';
import { and, eq } from 'drizzle-orm';

import { db } from '@/db';
import { clanPolls } from '@/db/schema';
import { verifyUser } from '@/lib/auth';
import { requireClanFromRequest } from '@/lib/clanContext';
import { isClanMemberPlayer, pollView, setPicks, setSiteVote } from '@/lib/clanPollsDb';

// POST /api/polls/<id>
//   { options: string[] }                      vote (replaces the caller's site vote; [] takes it back)
//   { picks: { type, metric }[] }              a winner's pick
// Members of this clan only: a seat on its roster.
export async function POST(request: Request, { params }: { params: Promise<{ pollId: string }> }) {
  const session = await verifyUser();
  if (!session?.userId || session.playerId == null) return NextResponse.json({ error: 'Sign in to vote.' }, { status: 401 });
  const clan = await requireClanFromRequest(request).catch(() => null);
  const pollId = Number((await params).pollId);
  if (!clan || !Number.isInteger(pollId)) return NextResponse.json({ error: 'Not found' }, { status: 404 });
  const poll = await db.query.clanPolls.findFirst({ where: and(eq(clanPolls.id, pollId), eq(clanPolls.clanId, clan.id)) });
  if (!poll) return NextResponse.json({ error: 'Not found' }, { status: 404 });
  if (!(await isClanMemberPlayer(clan.id, session.playerId))) {
    return NextResponse.json({ error: `Only ${clan.name} members can vote.` }, { status: 403 });
  }
  const body = await request.json().catch(() => null);

  if (Array.isArray(body?.picks)) {
    const r = await setPicks(poll, session.playerId, body.picks);
    if (!r.ok) return NextResponse.json({ error: r.error }, { status: 400 });
    return NextResponse.json({ ok: true });
  }
  if (!Array.isArray(body?.options) || !body.options.every((o: unknown) => typeof o === 'string')) {
    return NextResponse.json({ error: 'options is required' }, { status: 400 });
  }
  if (poll.status !== 'open' || (poll.closesAt && Date.parse(poll.closesAt) <= Date.now())) {
    return NextResponse.json({ error: 'This poll has closed.' }, { status: 409 });
  }
  if (!(await setSiteVote(poll, session.playerId, body.options))) return NextResponse.json({ error: 'This poll has closed.' }, { status: 409 });
  return NextResponse.json({ ok: true, poll: await pollView(poll, session.playerId) });
}
