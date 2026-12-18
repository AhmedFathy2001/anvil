import { NextResponse } from 'next/server';

import { requireClan } from '@/lib/clanContext';
import { verifyAdminOrModerator } from '@/lib/auth';
import { refuseForCreatorSpace } from '@/lib/creatorGuard';
import { decideLeaver, leftInGame } from '@/lib/guestRulesDb';

// "Left in game" (lib/guestRulesDb): people the in-game list dropped while the clan asks about each
// leaver. GET lists them; POST { seatId, decision: 'keep' | 'remove' } answers one.
//
// Moderator tier, like the roster and Needs review: keeping or removing a leaver is roster work.
// Clan-scoped by requireClan, and decideLeaver only answers a seat on this clan's own waiting list.

export async function GET() {
  const notForCreators = await refuseForCreatorSpace();
  if (notForCreators) return notForCreators;
  const clan = await requireClan();
  if (!(await verifyAdminOrModerator())) return NextResponse.json({ error: 'Unauthorized' }, { status: 401 });
  return NextResponse.json({ leavers: await leftInGame(clan.id) });
}

export async function POST(request: Request) {
  const notForCreators = await refuseForCreatorSpace();
  if (notForCreators) return notForCreators;
  const clan = await requireClan();
  const session = await verifyAdminOrModerator();
  if (!session) return NextResponse.json({ error: 'Unauthorized' }, { status: 401 });
  const body = (await request.json().catch(() => null)) as { seatId?: unknown; decision?: unknown } | null;
  const seatId = Number(body?.seatId);
  if (!Number.isInteger(seatId) || seatId <= 0) return NextResponse.json({ error: 'Bad request' }, { status: 400 });
  if (body?.decision !== 'keep' && body?.decision !== 'remove') return NextResponse.json({ error: "decision must be 'keep' or 'remove'" }, { status: 400 });
  const r = await decideLeaver(clan.id, seatId, body.decision, session.userId);
  return r.ok ? NextResponse.json({ ok: true }) : NextResponse.json({ error: r.error }, { status: 400 });
}
