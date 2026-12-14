import { NextResponse } from 'next/server';
import { and, eq } from 'drizzle-orm';
import { db } from '@/db';
import { clanAuditLog, events } from '@/db/schema';
import { verifyUser } from '@/lib/auth';
import { eventForRequest } from '@/lib/eventScope';
import { boardOwnerCandidates, mayChangeOwner } from '@/lib/boardOwner';
import { atLeast } from '@/lib/clanRoles';

/**
 * A board's organizer (lib/boardOwner).
 *
 * POST { take: true }          the clan's owner becomes the organizer
 * POST { give: userId }        the organizer hands it to another of the clan's admins
 * POST { ownerOnly: boolean }  the organizer hides the tiles from other staff, or stops
 *
 * Every change goes in the clan's log, so a takeover is never quiet.
 */
export async function POST(request: Request, { params }: { params: Promise<{ eventId: string }> }) {
  const session = await verifyUser();
  if (!session) return NextResponse.json({ error: 'Unauthorized' }, { status: 401 });
  const eId = parseInt((await params).eventId, 10);
  if (!Number.isFinite(eId)) return NextResponse.json({ error: 'Invalid event id' }, { status: 400 });
  // Whose event is this? Ids are global and this one came from the URL.
  const scoped = await eventForRequest(request, eId);
  if (!scoped) return NextResponse.json({ error: 'Not found' }, { status: 404 });

  const body = (await request.json().catch(() => ({}))) as { take?: unknown; give?: unknown; ownerOnly?: unknown };
  const actor = session.userId > 0 ? session.userId : null;
  const log = (eventType: string, oldValue: unknown, newValue: unknown) =>
    db
      .insert(clanAuditLog)
      .values({ eventType, clanId: scoped.clanId, oldValue: JSON.stringify(oldValue), newValue: JSON.stringify(newValue), actorUserId: actor })
      .catch(() => {});

  if (body.take === true) {
    if (!(session.isOwner || atLeast(session.role, 'owner'))) {
      return NextResponse.json({ error: 'Only the clan owner can make themselves a board’s organizer.' }, { status: 403 });
    }
    await db.update(events).set({ ownerUserId: session.userId }).where(and(eq(events.id, eId), eq(events.clanId, scoped.clanId)));
    await log('board_taken_over', { eventId: eId, ownerUserId: scoped.ownerUserId }, { eventId: eId, ownerUserId: session.userId });
    return NextResponse.json({ ok: true, ownerUserId: session.userId });
  }

  if (!mayChangeOwner(session, scoped)) {
    return NextResponse.json({ error: 'Only the board’s organizer, or the clan owner, can change this.' }, { status: 403 });
  }

  if (body.give !== undefined) {
    const userId = body.give;
    if (typeof userId !== 'number' || !Number.isInteger(userId)) return NextResponse.json({ error: 'give must be a user id' }, { status: 400 });
    // Running a board takes an admin's reach (settings, teams, money), so it goes to one of the clan's admins.
    if (!(await boardOwnerCandidates(scoped.clanId)).some((c) => c.userId === userId)) {
      return NextResponse.json({ error: 'Only one of the clan’s admins can organize a board.' }, { status: 400 });
    }
    await db.update(events).set({ ownerUserId: userId }).where(and(eq(events.id, eId), eq(events.clanId, scoped.clanId)));
    await log('board_owner_changed', { eventId: eId, ownerUserId: scoped.ownerUserId }, { eventId: eId, ownerUserId: userId });
    return NextResponse.json({ ok: true, ownerUserId: userId });
  }

  if (typeof body.ownerOnly === 'boolean') {
    await db.update(events).set({ ownerOnly: body.ownerOnly }).where(and(eq(events.id, eId), eq(events.clanId, scoped.clanId)));
    await log('board_owner_only', { eventId: eId, ownerOnly: scoped.ownerOnly }, { eventId: eId, ownerOnly: body.ownerOnly });
    return NextResponse.json({ ok: true, ownerOnly: body.ownerOnly });
  }

  return NextResponse.json({ error: 'Nothing to change.' }, { status: 400 });
}
