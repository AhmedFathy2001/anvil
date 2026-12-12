import { notPractice } from '@/lib/practiceScope';
import { notGoalsEvent } from '@/lib/friendEventsSql';
import { db } from '@/db';
import { seatsOwnedByAnywhere } from '@/lib/roster';
import { clanRoster, eventSignups, events, eventParticipants, teams, teamStaff } from '@/db/schema';
import { and, eq, inArray, isNull, isNotNull, or, gt } from 'drizzle-orm';

/**
 * How many team-shaped things this user still has going: a team on an event that hasn't ended, a
 * captain seat, or a sign-up that's still live.
 *
 * The "My Team" nav item used to show for anyone signed in, which between events is every member,
 * most of the time — a permanent link to a page whose only content is "you're not on a team for any
 * active event". Hiding it needs this count, and it runs on every page load for a signed-in user,
 * so it's deliberately three narrow indexed reads and no joins beyond the ones needed to date-filter.
 *
 * It counts INVOLVEMENTS, not distinct teams: a captain who also plays on that team is one. Past
 * teams are excluded on purpose — they stay reachable from the locker, which is where a finished
 * event belongs.
 *
 * ACROSS EVERY CLAN, and it takes no clan for that reason. It used to take one and apply it to a
 * single query out of four, so a captain seat on an unrelated clan's board counted toward the badge
 * on THIS clan's header — the nav said 3 while the page listed 2. Filtering all four would have been
 * the other repair, and it is the wrong one: a team is the PERSON's, like their characters and their
 * profile, so the honest page is every team they are on with the clan named on each. See app/team.
 */
export async function countLiveTeamInvolvements(
  userId: number,
  now: Date = new Date(),
  /**
   * Only events this space hosts. A CREATOR SPACE's nav passes its own id: a viewer there has a
   * team in that streamer's event or nothing, and a clan team elsewhere is not a link to put in a
   * streamer's header. Clans leave it out and keep the person-wide count described above.
   */
  onlyClanId?: number,
): Promise<number> {
  const nowIso = now.toISOString();
  const live = and(
    or(isNull(events.endDate), gt(events.endDate, nowIso)),
    onlyClanId != null ? eq(events.clanId, onlyClanId) : undefined,
  );
  // Never a practice board (lib/practice): it has its own page, reached from the clan's Events.
  // Nor a goals board (lib/goalBoards): its one-player team is how it tracks, not a team you are on.
  const notForceEnded = and(isNull(events.forceEndedAt), notPractice(), notGoalsEvent(events.clanId))!;

  const [captainRows, staffRows, playerRows, signupRows] = await Promise.all([
    // clan-scope: global -- this nav count follows the signed-in person across every clan by design.
    db
      .select({ teamId: teams.id })
      .from(teams)
      .innerJoin(events, eq(teams.eventId, events.id))
      .where(and(eq(teams.captainUserId, userId), notForceEnded, live)),
    // A staff seat is a reason to reach a team even when you neither captain nor play on it —
    // which is exactly the visiting-clan moderator case the seat exists for.
    // clan-scope: global -- this nav count follows the signed-in person across every clan by design.
    db
      .select({ teamId: teamStaff.teamId })
      .from(teamStaff)
      .innerJoin(teams, eq(teamStaff.teamId, teams.id))
      .innerJoin(events, eq(teams.eventId, events.id))
      .where(and(eq(teamStaff.userId, userId), notForceEnded, live)),
    // clan-scope: global -- the person owns these seats and the nav intentionally combines clans.
    db
      .select({ teamId: eventParticipants.teamId })
      .from(eventParticipants)
      .innerJoin(events, eq(eventParticipants.eventId, events.id))
      .innerJoin(clanRoster, eq(eventParticipants.clanMemberId, clanRoster.id))
      .where(
        and(
          await seatsOwnedByAnywhere(userId),
          isNull(clanRoster.leftAt),
          isNotNull(eventParticipants.teamId),
          notForceEnded,
          live,
        ),
      ),
    // clan-scope: global -- sign-ups from every clan contribute to this person-level nav badge.
    db
      .select({ id: eventSignups.id })
      .from(eventSignups)
      .innerJoin(events, eq(eventSignups.eventId, events.id))
      .where(
        and(
          eq(eventSignups.userId, userId),
          inArray(eventSignups.status, ['pending', 'approved']),
          notForceEnded,
          live,
        ),
      ),
  ]);

  const teamIds = new Set<number>();
  for (const r of captainRows) teamIds.add(r.teamId);
  for (const r of staffRows) teamIds.add(r.teamId);
  for (const r of playerRows) if (r.teamId != null) teamIds.add(r.teamId);

  // A sign-up for an event you're already on a team for is the same involvement, but a sign-up
  // with no team yet (pre-draft) is one of its own — and that's exactly when a member most needs
  // the link, so count those.
  const signupOnly = signupRows.length > 0 && teamIds.size === 0 ? 1 : 0;
  return teamIds.size + signupOnly;
}
