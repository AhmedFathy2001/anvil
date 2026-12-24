import { NextResponse } from 'next/server';
import { pathOf } from '@/lib/characterState';
import { handleFor } from '@/lib/staffSight';
import { eventForRequest } from '@/lib/eventScope';
import { resolvePlayers } from '@/lib/signupPlayer';
import { db } from '@/db';
import { clanAuditLog, clanRoster, events, eventSignups, eventParticipants, signupFees, teams, users } from '@/db/schema';
import { and, eq } from 'drizzle-orm';
import { cohostSignupClanFor } from '@/lib/eventEditors';
import { generatePlayerToken, verifyAdminOrModerator, verifyEventTreasurer, verifyUser } from '@/lib/auth';
import { parseProfile } from '@/lib/signup';
import { parseConfirmations } from '@/lib/feeConfirmations';
import { atLeast } from '@/lib/clanRoles';
import { signUpOnBehalf } from '@/lib/signupOnBehalf';
import { assertEventEditable } from '@/lib/eventLock';
import { memberAccounts } from '@/lib/entryFee';
import { refusePractice } from '@/lib/practiceGuard';

export async function GET(
  request: Request,
  { params }: { params: Promise<{ eventId: string }> },
) {
  // A practice board (lib/practice) has none of this (lib/practiceGuard).
  const practiceRefused = await refusePractice(params);
  if (practiceRefused) return practiceRefused;
  const { eventId } = await params;
  const id = parseInt(eventId, 10);
  // Whose event is this? Ids are global and this one came from the URL.
  if (!(await eventForRequest(request, id))) {
    return NextResponse.json({ error: 'Not found' }, { status: 404 });
  }
  if (!Number.isFinite(id)) {
    return NextResponse.json({ error: 'Invalid event id' }, { status: 400 });
  }

  // Clan staff, or this board's own treasurer — the fee rows they're here to work through hang off
  // these sign-ups, so refusing the list would leave them a tab with nothing on it.
  const session = (await verifyAdminOrModerator()) ?? (await verifyEventTreasurer(id));
  // …or a CO-HOST's staff, who see only the sign-ups held through their own clan's seats.
  const viewer = session ? null : await verifyUser();
  const cohostClanId = !session && viewer ? await cohostSignupClanFor(id, viewer.userId) : null;
  if (!session && cohostClanId == null) {
    return NextResponse.json({ error: 'Unauthorized' }, { status: 401 });
  }

  // clan-scope: global -- joined onto a driving query that is already scoped; this clause adds columns, not rows.
  const rows = await db
    .select({
      signup: eventSignups,
      fee: signupFees,
      user: {
        id: users.id,
        displayName: users.displayName,
        discordUsername: users.discordUsername,
      },
      account: {
        id: clanRoster.id,
        rsn: clanRoster.rsn,
      },
      // The human behind the seat that signed up. Needed because a board can end up tracking a
      // DIFFERENT character of theirs — see the participant lookup below.
      personId: clanRoster.playerId,
      accountId: clanRoster.accountId,
      verifiedAt: clanRoster.verifiedAt,
      provisional: clanRoster.provisional,
      verificationMethod: clanRoster.verificationMethod,
    })
    .from(eventSignups)
    // LEFT join so guest sign-ups (no linked user) still list — they show by RSN from `account`.
    .leftJoin(users, eq(eventSignups.userId, users.id))
    .innerJoin(clanRoster, eq(eventSignups.clanMemberId, clanRoster.id))
    .leftJoin(signupFees, eq(signupFees.signupId, eventSignups.id))
    .where(
      cohostClanId == null
        ? eq(eventSignups.eventId, id)
        : and(eq(eventSignups.eventId, id), eq(clanRoster.clanId, cohostClanId)),
    );

  // Look up which signup users captain a team in this event so the UI can render
  // captain-only actions (demote) without an extra round-trip.
  const eventTeams = await db
    .select({ id: teams.id, name: teams.name, color: teams.color, captainUserId: teams.captainUserId })
    .from(teams)
    .where(eq(teams.eventId, id));
  const captainTeamByUser = new Map<number, { id: number; name: string; color: string }>();
  const teamById = new Map<number, { id: number; name: string; color: string }>();
  for (const t of eventTeams) {
    teamById.set(t.id, { id: t.id, name: t.name, color: t.color });
    if (t.captainUserId !== null) {
      captainTeamByUser.set(t.captainUserId, { id: t.id, name: t.name, color: t.color });
    }
  }

  // Where each sign-up ended up. The draft writes teams onto `players`, not onto the sign-up, so
  // "show me everyone on the Red team" was a question the Sign-ups tab couldn't answer at all —
  // you had to hold the roster in your head while reading a flat list of 40 names.
  //
  // BY SEAT, THEN BY PERSON. An admin can change which character a board follows (Teams → a player
  // → Edit → Tracked account), and that re-points the PARTICIPANT's seat while the sign-up keeps
  // the seat it was made on — they are different records of different things. Keyed on the seat
  // alone, the sign-up then matched nothing: a drafted player's row lost its team chip and fell
  // back to the dashed "wants …", as though they were still in the pool. Nothing was actually
  // wrong with the draft; the two halves had simply stopped being able to find each other.
  //
  // The person is what survives a swap, because swapping a character does not change who is
  // playing. The seat is still tried first, so an ordinary board — where the two agree — resolves
  // exactly as it did, and two people sharing nothing cannot be confused for one.
  const eventPlayers = await db
    .select({
      clanMemberId: eventParticipants.clanMemberId,
      teamId: eventParticipants.teamId,
      name: eventParticipants.name,
      personId: clanRoster.playerId,
    })
    .from(eventParticipants)
    // clan-scope: this clan -- the driving query is already narrowed to this event's participants.
    .leftJoin(clanRoster, eq(eventParticipants.clanMemberId, clanRoster.id))
    .where(eq(eventParticipants.eventId, id));

  // The rule lives in lib/signupPlayer so it can be tested without a database — this is the fourth
  // place a seat has been mistaken for a person, and the first three were all found in production.
  const resolver = resolvePlayers(
    eventPlayers.map((p) => ({
      seatId: p.clanMemberId,
      personId: p.personId,
      value: { team: p.teamId != null ? teamById.get(p.teamId) ?? null : null, tracked: p.name },
    })),
  );

  // Who entered as a guest — only asked when guests pay differently, so a one-fee board pays nothing for it.
  // clan-scope: global -- reads the event this handler already scoped (eventForRequest) by its id.
  const feeEvent = await db.query.events.findFirst({ where: eq(events.id, id) });
  const members =
    feeEvent?.guestSignupFee != null ? await memberAccounts(feeEvent, [...new Set(rows.map((r) => r.accountId))]) : null;

  const signups = rows.map((r) => ({
    id: r.signup.id,
    status: r.signup.status,
    excludeFromPrizePool: r.signup.excludeFromPrizePool,
    signedUpAt: r.signup.signedUpAt,
    updatedAt: r.signup.updatedAt,
    profile: parseProfile(r.signup.profileData),
    // Guest sign-ups have no user row (left join → null fields); surface user as null.
    // The Discord handle is for admins (lib/staffSight): a moderator, a board's treasurer, a board
    // builder or a co-host's staff work this list by display name and RSN. The site role was never
    // read by the panel, so it no longer travels.
    user:
      r.user && r.user.id != null
        ? { id: r.user.id, displayName: r.user.displayName, discordUsername: handleFor(session?.role, r.user.discordUsername) }
        : null,
    account: r.account,
    /** The character itself. `account.id` is its SEAT in the clan, a different number. */
    accountId: r.accountId,
    /** How this character came in: plugin, xp (flagged for a check), manual (awaiting this clan's staff) or vouched (staff confirmed it). */
    path: pathOf(r),
    /** No member seat in a clan running the board (lib/entryFee). Null when guests pay the same. */
    guest: members ? !members.has(r.accountId) : null,
    captainTeam: r.user && r.user.id != null ? captainTeamByUser.get(r.user.id) ?? null : null,
    // The team they actually play on — a captain's own team for a captain, the drafted team for
    // everyone else, null while they're still in the pool.
    team: resolver.forSignup({ seatId: r.signup.clanMemberId, personId: r.personId })?.team ?? null,
    // Set only when the board is following a DIFFERENT character than the one that signed up. The
    // sign-up records what they entered on and stays as it is; this says what is actually being
    // scored, which is otherwise invisible from this tab.
    trackedAs: (() => {
      const tracked = resolver.forSignup({ seatId: r.signup.clanMemberId, personId: r.personId })?.tracked;
      return tracked && tracked !== r.account.rsn ? tracked : null;
    })(),
    // The team they ASKED for on a team-choice event, until someone answers the request.
    requestedTeam: r.signup.requestedTeamId != null ? teamById.get(r.signup.requestedTeamId) ?? null : null,
    fee: r.fee
      ? {
          id: r.fee.id,
          amount: r.fee.amount,
          customAmount: r.fee.customAmount,
          status: r.fee.status,
          collectedByUserId: r.fee.collectedByUserId,
          reportedCollectorUserId: r.fee.reportedCollectorUserId,
          proofBlobUrl: r.fee.proofBlobUrl,
          confirmedAt: r.fee.confirmedAt,
          // Number of distinct staff confirmations so far (for the "x/N" pill).
          confirmationsCount: parseConfirmations(r.fee.confirmations).length,
          notes: r.fee.notes,
        }
      : null,
  }));

  // Every team on the board, including empty ones. The panel's team FILTER deliberately lists only
  // teams somebody is on (an empty option there reads like a bug), but the team PICKER has to offer
  // them all — moving somebody onto a team nobody is on yet is a normal thing to want.
  return NextResponse.json({ signups, teams: eventTeams.map((t) => ({ id: t.id, name: t.name, color: t.color })) });
}

// Admin-only: sign a member up on their behalf and fill in their answers. This route decides who
// may and on which board; what the sign-up says is lib/signupOnBehalf. Defaults straight to
// 'approved' — the admin adding them IS the approval.
export async function POST(
  request: Request,
  { params }: { params: Promise<{ eventId: string }> },
) {
  // A practice board (lib/practice) has none of this (lib/practiceGuard).
  const practiceRefused = await refusePractice(params);
  if (practiceRefused) return practiceRefused;
  const session = await verifyUser();
  if (!session || !atLeast(session.role, 'admin')) {
    return NextResponse.json({ error: 'Admin only' }, { status: 401 });
  }

  const { eventId } = await params;
  const id = parseInt(eventId, 10);
  // Whose event is this? Ids are global and this one came from the URL.
  if (!(await eventForRequest(request, id))) {
    return NextResponse.json({ error: 'Not found' }, { status: 404 });
  }

  // A finished event's roster is part of its recorded result. Adding a player to one changes team
  // composition after the fact — and `settlementForEvent` derives each clan's fees from participant
  // counts, so on a co-hosted board it moves money. The lock's own docs list "players" as covered;
  // these three routes create them and were never asked.
  const locked = await assertEventEditable(id);
  if (locked) return locked;
  if (!Number.isFinite(id)) {
    return NextResponse.json({ error: 'Invalid event id' }, { status: 400 });
  }

  const body = (await request.json().catch(() => null)) as {
    clanMemberId?: number;
    profile?: Record<string, unknown>;
    status?: 'pending' | 'approved';
    // Optional: seat them on a team straight away instead of leaving them in the draft pool.
    teamId?: number | null;
  } | null;
  if (!body || typeof body.clanMemberId !== 'number') {
    return NextResponse.json({ error: 'clanMemberId is required' }, { status: 400 });
  }
  if (body.teamId != null && !Number.isInteger(body.teamId)) {
    return NextResponse.json({ error: 'teamId must be a number' }, { status: 400 });
  }

  const event = await db.query.events.findFirst({ where: eq(events.id, id) });
  if (!event) {
    return NextResponse.json({ error: 'Event not found' }, { status: 404 });
  }

  const result = await signUpOnBehalf({
    event,
    clanMemberId: body.clanMemberId,
    profile: (body.profile ?? {}) as Record<string, unknown>,
    status: body.status === 'pending' ? 'pending' : 'approved',
    teamId: body.teamId ?? null,
    playerToken: generatePlayerToken(),
  });
  if (!result.ok) return NextResponse.json({ error: result.error }, { status: result.status });
  const signupRow = result.signup;
  const status = signupRow.status;

  db.insert(clanAuditLog)
    .values({
      clanMemberId: body.clanMemberId,
      eventType: 'signup_admin_added',
      newValue: JSON.stringify({ eventId: id, signupId: signupRow.id, status }),
      actorUserId: session.userId > 0 ? session.userId : null,
    })
    .catch(() => {});

  return NextResponse.json({
    signup: { ...signupRow, profile: parseProfile(signupRow.profileData) },
  });
}
