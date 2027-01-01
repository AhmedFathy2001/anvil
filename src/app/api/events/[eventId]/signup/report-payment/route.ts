import { track } from '@/lib/analytics';
import { NextResponse } from 'next/server';
import { eventForRequest, readableEventForRequest } from '@/lib/eventScope';
import { db } from '@/db';
import { eventSignups, signupFees, teamInvites, users } from '@/db/schema';
import { and, eq } from 'drizzle-orm';
import { verifyUser } from '@/lib/auth';
import { feeClanOf, feeCollectors } from '@/lib/feeCollectors';
import { checkInvite, isWellFormedToken } from '@/lib/teamInvites';
import { refusePractice } from '@/lib/practiceGuard';

/** The team a link leads to, while it still works for this event, or null. */
async function invitedTeamId(eventId: number, token: string | null): Promise<number | null> {
  if (!isWellFormedToken(token)) return null;
  const invite = await db.query.teamInvites.findFirst({ where: eq(teamInvites.token, token!) });
  return invite && checkInvite(invite, { now: Date.now(), eventId, signupsOpen: true }).ok ? invite.teamId : null;
}

// Returns the list of staff who can collect fees, plus the authenticated user's
// own existing payment report (if any) so the form can pre-populate.
//
// The picker intentionally surfaces all staff who *could* collect — admins and
// treasurers — so a player who handed off gp to whoever happened to be online
// can pick that person without guessing the role.
export async function GET(
  request: Request,
  { params }: { params: Promise<{ eventId: string }> },
) {
  // A practice board (lib/practice) has none of this (lib/practiceGuard).
  const practiceRefused = await refusePractice(params);
  if (practiceRefused) return practiceRefused;
  const session = await verifyUser();
  if (!session) {
    return NextResponse.json({ error: 'Unauthorized' }, { status: 401 });
  }

  const { eventId } = await params;
  const id = parseInt(eventId, 10);
  // Whose event is this? Ids are global and this one came from the URL.
  const event = await eventForRequest(request, id);
  if (!event) {
    return NextResponse.json({ error: 'Not found' }, { status: 404 });
  }
  if (!Number.isFinite(id)) {
    return NextResponse.json({ error: 'Invalid event id' }, { status: 400 });
  }

  const signup = await db.query.eventSignups.findFirst({
    where: and(eq(eventSignups.eventId, id), eq(eventSignups.userId, session.userId)),
  });

  const fee = signup
    ? await db.query.signupFees.findFirst({ where: eq(signupFees.signupId, signup.id) })
    : null;

  // The form names the team being joined while there is no sign-up to read it from.
  let joining: number | null = null;
  if (!signup) {
    const query = new URL(request.url).searchParams;
    const team = Number(query.get('team'));
    joining = Number.isInteger(team) && team > 0 ? team : null;
    // No sign-up yet: they have to be able to see the event, or hold a team's link, which answers for
    // that team alone. Otherwise the same 404 as an event that isn't there.
    if (!(await readableEventForRequest(request, id))) {
      joining = await invitedTeamId(id, query.get('invite'));
      if (joining == null) return NextResponse.json({ error: 'Not found' }, { status: 404 });
    }
  }
  const clanId = await feeClanOf({
    event,
    playerId: session.playerId ?? null,
    signup: signup ?? null,
    joiningTeamId: joining,
  });
  const { clanName, collectors } = await feeCollectors(clanId);

  // Somebody already named who is not on the list (they changed team, or that person left the staff):
  // keep showing who they said they paid.
  const named = fee?.reportedCollectorUserId;
  if (named != null && !collectors.some((c) => c.id === named)) {
    const [past] = await db
      .select({ id: users.id, displayName: users.displayName, discordUsername: users.discordUsername })
      .from(users)
      .where(eq(users.id, named));
    if (past) collectors.push({ ...past, role: 'not in this clan’s staff' });
  }

  return NextResponse.json({
    // Their Discord names are for somebody who has signed up and owes them gp.
    collectors: signup ? collectors : collectors.map((c) => ({ ...c, discordUsername: null })),
    clanName,
    fee,
  });
}

export async function POST(
  request: Request,
  { params }: { params: Promise<{ eventId: string }> },
) {
  // A practice board (lib/practice) has none of this (lib/practiceGuard).
  const practiceRefused = await refusePractice(params);
  if (practiceRefused) return practiceRefused;
  const session = await verifyUser();
  if (!session) {
    return NextResponse.json({ error: 'Unauthorized' }, { status: 401 });
  }

  const { eventId } = await params;
  const id = parseInt(eventId, 10);
  // Whose event is this? Ids are global and this one came from the URL.
  const event = await eventForRequest(request, id);
  if (!event) {
    return NextResponse.json({ error: 'Not found' }, { status: 404 });
  }
  if (!Number.isFinite(id)) {
    return NextResponse.json({ error: 'Invalid event id' }, { status: 400 });
  }

  // body.collectorUserId === null clears a previous report (player retracts the claim).
  const body = (await request.json().catch(() => null)) as {
    collectorUserId: number | null;
  } | null;
  if (!body || (body.collectorUserId !== null && typeof body.collectorUserId !== 'number')) {
    return NextResponse.json(
      { error: 'collectorUserId must be a number or null' },
      { status: 400 },
    );
  }

  const signup = await db.query.eventSignups.findFirst({
    where: and(eq(eventSignups.eventId, id), eq(eventSignups.userId, session.userId)),
  });
  if (!signup) {
    return NextResponse.json({ error: 'Sign up first before reporting a payment' }, { status: 404 });
  }

  const fee = await db.query.signupFees.findFirst({ where: eq(signupFees.signupId, signup.id) });
  if (!fee) {
    return NextResponse.json({ error: 'No fee on this sign-up' }, { status: 404 });
  }

  if (body.collectorUserId !== null) {
    // The same set the picker above lists: staff of the clan that holds this player's fee.
    const clanId = await feeClanOf({ event, playerId: session.playerId ?? null, signup });
    const collector = (await feeCollectors(clanId)).collectors.some((c) => c.id === body.collectorUserId);
    if (!collector) {
      return NextResponse.json(
        { error: 'Selected user is not authorized to collect fees' },
        { status: 400 },
      );
    }
  }

  const now = new Date().toISOString();
  // Status transitions for player reports:
  //   pending → reported           (no collector claim yet)
  //   collected → disputed         (collector already claimed; player report disagrees)
  //   collected → collected        (player confirms the same collector — clears any dispute)
  //   confirmed → confirmed        (admin already finalized; report is informational)
  //   any → reported (cleared)     (player retracts: only allowed when not collected/confirmed)
  let nextStatus = fee.status;
  if (body.collectorUserId === null) {
    if (fee.status === 'reported') nextStatus = 'pending';
  } else if (fee.status === 'pending' || fee.status === 'reported') {
    nextStatus = 'reported';
  } else if (fee.status === 'collected' || fee.status === 'disputed') {
    nextStatus =
      fee.collectedByUserId !== null && fee.collectedByUserId === body.collectorUserId
        ? 'collected'
        : 'disputed';
  }

  const [updated] = await db
    .update(signupFees)
    .set({
      reportedCollectorUserId: body.collectorUserId,
      reportedAt: body.collectorUserId === null ? null : now,
      status: nextStatus,
    })
    // From the status this was worked out from: a collector marking it paid in the meantime must not
    // be turned back into a bare "reported".
    .where(and(eq(signupFees.id, fee.id), eq(signupFees.status, fee.status)))
    .returning();
  if (!updated) return NextResponse.json({ error: 'That fee just changed — refresh and try again.' }, { status: 409 });

  if (body.collectorUserId !== null) track('fee.paid', { clanId: event.clanId, userId: session.userId });
  return NextResponse.json({ fee: updated });
}
