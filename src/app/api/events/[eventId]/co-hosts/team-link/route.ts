import { NextResponse } from 'next/server';

import { verifyUser } from '@/lib/auth';
import { atLeast } from '@/lib/clanRoles';
import { refuseForCreatorSpace } from '@/lib/creatorGuard';
import { eventForRequest } from '@/lib/eventScope';
import { clanTeamLink } from '@/lib/perClanTeams';
import { refusePractice } from '@/lib/practiceGuard';

/** The host's admin asks for one clan's team link: its team and the link are made if missing. */
export async function POST(request: Request, { params }: { params: Promise<{ eventId: string }> }) {
  const practiceRefused = await refusePractice(params);
  if (practiceRefused) return practiceRefused;
  const session = await verifyUser();
  if (!session || !atLeast(session.role, 'admin')) return NextResponse.json({ error: 'Admin only' }, { status: 403 });
  const refused = await refuseForCreatorSpace();
  if (refused) return refused;

  const event = await eventForRequest(request, Number((await params).eventId));
  if (!event) return NextResponse.json({ error: 'Not found' }, { status: 404 });
  const clanId = Number((await request.json().catch(() => null))?.clanId);
  if (!Number.isInteger(clanId)) return NextResponse.json({ error: 'Which clan?' }, { status: 400 });

  const url = await clanTeamLink(event, clanId, session.userId);
  if (!url) return NextResponse.json({ error: 'That clan isn’t running this event.' }, { status: 404 });
  return NextResponse.json({ ok: true, url });
}
