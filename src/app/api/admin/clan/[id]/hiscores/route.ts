import { NextResponse } from 'next/server';

import { db } from '@/db';
import { clanAuditLog } from '@/db/schema';
import { verifyUser } from '@/lib/auth';
import { atLeast } from '@/lib/clanRoles';
import { refuseForCreatorSpace } from '@/lib/creatorGuard';
import { setHiscoresOptOut } from '@/lib/hiscoresMembersDb';
import { seatForRequest } from '@/lib/roster';
import { isEventSeat } from '@/lib/seatKinds';

// PUT /api/admin/clan/[id]/hiscores { leaveOut: boolean }
//
// A roster name not on Anvil asked to be left out of hiscores reading (lib/hiscoresMembers): they have
// no login to ask with, so the clan's staff do it for them. Leaving out drops their readings at once
// and takes them out of running Skill and Boss of the Week; reading them again starts from scratch.
// Refused for a character on Anvil: that person decides for themselves.
export async function PUT(request: Request, { params }: { params: Promise<{ id: string }> }) {
  const notForCreators = await refuseForCreatorSpace();
  if (notForCreators) return notForCreators;
  const session = await verifyUser();
  if (!session || !atLeast(session.role, 'moderator')) return NextResponse.json({ error: 'Unauthorized' }, { status: 401 });

  const seatId = Number((await params).id);
  if (!Number.isInteger(seatId) || seatId <= 0) return NextResponse.json({ error: 'Invalid id' }, { status: 400 });
  const body = (await request.json().catch(() => null)) as { leaveOut?: unknown } | null;
  if (!body || typeof body.leaveOut !== 'boolean') return NextResponse.json({ error: 'leaveOut must be true or false' }, { status: 400 });

  const seat = await seatForRequest(request, seatId);
  if (!seat || isEventSeat(seat)) return NextResponse.json({ error: 'Member not found' }, { status: 404 });

  const result = await setHiscoresOptOut(seat.accountId, seat.clanId, body.leaveOut);
  if (result === 'missing') return NextResponse.json({ error: 'Member not found' }, { status: 404 });
  if (result === 'shared') return NextResponse.json({ error: 'Another clan also has them on its roster. Ask Anvil staff on Discord to leave them out.' }, { status: 409 });
  if (result === 'claimed') return NextResponse.json({ error: 'They are on Anvil now and choose this themselves.' }, { status: 409 });

  db.insert(clanAuditLog)
    .values({
      clanMemberId: seatId,
      eventType: body.leaveOut ? 'hiscores_left_out' : 'hiscores_read_again',
      clanId: seat.clanId,
      newValue: JSON.stringify({ leaveOut: body.leaveOut }),
      actorUserId: session.userId > 0 ? session.userId : null,
    })
    .catch(() => {});

  return NextResponse.json({ ok: true, leftOut: body.leaveOut });
}
