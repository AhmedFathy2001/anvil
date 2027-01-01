// Who a player hands their entry fee to.
//
// On an event several clans run, that depends on who holds the cash (events.cash_policy). Where the
// host does, it is the host's staff for everybody. Where each clan collects its own, it is the staff
// of the clan whose TEAM the player is on or joining, which is also whose fee it is in the settlement
// (lib/coHostSettlement) and who can mark it paid (api/team/[teamId]/fees).

import { and, desc, eq, inArray, isNotNull } from 'drizzle-orm';

import { db } from '@/db';
import { accounts, clanMemberships, clanStaff, eventParticipants, hosts, teams, users } from '@/db/schema';
import { teamCollectsOwnFees } from '@/lib/accountChangeRules';
import { signupSeatsFor } from '@/lib/eventSeats';
import { heldInviteTeamId } from '@/lib/heldEntries';
import { clanSidesFor, onTheBoard } from '@/lib/perClanTeams';

const COLLECTS = ['admin', 'owner', 'treasurer'];

interface FeeEvent {
  id: number;
  clanId: number;
  cashPolicy: string | null;
  teamFormation: string | null;
}

interface FeeSignup {
  id: number;
  status: string;
  clanMemberId: number | null;
  requestedTeamId: number | null;
}

/** The clan that holds a team's fees. No team, or a team no clan owns, is the host's. */
export function feeClanFor(event: { clanId: number; cashPolicy: string | null }, team: { clanId: number | null } | null): number {
  return teamCollectsOwnFees(event.cashPolicy) ? (team?.clanId ?? event.clanId) : event.clanId;
}

/**
 * The clan this person pays. Their place on a team settles it, then the team they are heading for:
 * their own clan's, the one whose link they came through, or the one they asked for. `joiningTeamId`
 * is what the form says before there is a sign-up to read, and only counts then.
 */
export async function feeClanOf(opts: {
  event: FeeEvent;
  playerId: number | null;
  signup: FeeSignup | null;
  joiningTeamId?: number | null;
}): Promise<number> {
  const { event, playerId } = opts;
  if (!teamCollectsOwnFees(event.cashPolicy)) return event.clanId;
  const signup = opts.signup && opts.signup.status !== 'withdrawn' && opts.signup.status !== 'rejected' ? opts.signup : null;

  // A co-host that left before the start can leave its team and sign-ups behind. They pay the host.
  const stillHere = async (clanId: number) => (clanId === event.clanId || (await onTheBoard(event.id, clanId)) ? clanId : event.clanId);
  const clanOfTeam = async (teamId: number | null | undefined): Promise<number | null> => {
    if (teamId == null) return null;
    const [team] = await db
      .select({ clanId: teams.clanId })
      .from(teams)
      .where(and(eq(teams.id, teamId), eq(teams.eventId, event.id)));
    return team ? stillHere(feeClanFor(event, team)) : null;
  };

  if (!signup) {
    const joining = await clanOfTeam(opts.joiningTeamId);
    if (joining != null) return joining;
  }

  if (playerId != null) {
    const [seated] = await db
      .select({ teamId: eventParticipants.teamId })
      .from(eventParticipants)
      .innerJoin(accounts, eq(accounts.id, eventParticipants.accountId))
      .where(and(eq(eventParticipants.eventId, event.id), eq(accounts.playerId, playerId), isNotNull(eventParticipants.teamId)))
      .limit(1);
    const clan = await clanOfTeam(seated?.teamId);
    if (clan != null) return clan;
  }

  // The character they entered, or the one the form offers first.
  const [seat] =
    signup?.clanMemberId != null
      ? await db
          .select({ accountId: clanMemberships.accountId, clanId: clanMemberships.clanId })
          .from(clanMemberships)
          .where(eq(clanMemberships.id, signup.clanMemberId))
      : playerId != null
        ? await signupSeatsFor(event, playerId)
        : [];
  if (event.teamFormation === 'per_clan') {
    if (signup) {
      const invited = await clanOfTeam(await heldInviteTeamId(signup.id, signup.clanMemberId));
      if (invited != null) return invited;
    }
    if (seat) {
      const side = (await clanSidesFor(event.id, [seat.accountId])).own.get(seat.accountId);
      const clan = await clanOfTeam(side?.id);
      if (clan != null) return clan;
    }
  }
  const asked = await clanOfTeam(signup?.requestedTeamId);
  // Not on a team yet: the clan they entered from, the same reading as the settlement.
  return asked ?? (seat ? stillHere(seat.clanId) : event.clanId);
}

/** That clan's people who can take the money, treasurers first: collecting is their job. */
export async function feeCollectors(clanId: number) {
  const [[clan], staff] = await Promise.all([
    db.select({ name: hosts.name }).from(hosts).where(eq(hosts.id, clanId)),
    db
      .select({ id: users.id, displayName: users.displayName, discordUsername: users.discordUsername, role: clanStaff.role })
      .from(users)
      .innerJoin(clanStaff, eq(clanStaff.userId, users.id))
      .where(and(eq(clanStaff.clanId, clanId), inArray(clanStaff.role, COLLECTS)))
      .orderBy(desc(eq(clanStaff.role, 'treasurer')), users.displayName),
  ]);
  return { clanName: clan?.name ?? null, collectors: staff };
}
