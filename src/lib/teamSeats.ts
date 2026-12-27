import { and, count, eq, inArray, isNull, sql } from 'drizzle-orm';

import { db } from '@/db';
import { clanRoster, completions, eventParticipants, events, teams, teamStaff, tiles, users } from '@/db/schema';
import { rosterSeatOpensEventSql } from '@/lib/seatScope';

/**
 * One viewer's place on one team of an event. The event page is the same page for everyone; what a
 * seat adds to it is worked out here, and only here:
 *
 * - a PLAYER files and removes their own proof, and calls tiles;
 * - a CAPTAIN also files and removes for teammates, marks tiles, and picks in the draft;
 * - TEAM STAFF (`team_staff`: a visiting clan's moderator, say) check proof and run the roster
 *   without playing or picking;
 * - on a co-host's team (`delegated`) the captain and staff also run their own clan's people.
 *
 * The event's own staff are not here: they run the board from its staff tabs (lib/eventStaffTabs) and
 * see this page as a member does, with the seats they hold as a member. Every flag mirrors a check the
 * API makes for itself (lib/auth resolveTeamMembership, lib/teamStaff resolveTeamManagement).
 */
export interface EventSeat {
  teamId: number;
  name: string;
  color: string;
  isCaptain: boolean;
  isStaff: boolean;
  /** Captain or team staff: may remove anyone's proof on the team and correct an amount. */
  canManage: boolean;
  /** Captain or player: may file proof. */
  canSubmit: boolean;
  /** This team is a co-host clan, run by that clan's own people. */
  delegated: boolean;
  /** Their own row on the team, when they play. */
  playerId: number | null;
  /** How many are on the team. */
  members: number;
}

/**
 * Every seat this person holds on the event: captain first, then player, then team staff. Playing on
 * several teams (their accounts on a players board), the one doing best comes first: it is the one
 * every "your team" on the page opens on.
 */
export async function eventSeatsFor(
  eventId: number,
  viewer: { userId: number; playerId: number | null } | null,
): Promise<EventSeat[]> {
  if (!viewer) return [];
  // clan-scope: global -- the subject is a PERSON, whose seats span clans by design; scoped to their own.
  const memberIds = viewer.playerId == null
    ? []
    : (
        await db
          .select({ id: clanRoster.id })
          .from(clanRoster)
          .where(and(eq(clanRoster.playerId, viewer.playerId), isNull(clanRoster.leftAt), rosterSeatOpensEventSql(eventId)))
      ).map((m) => m.id);
  const [captained, staffed, played] = await Promise.all([
    db.select({ id: teams.id }).from(teams).where(and(eq(teams.eventId, eventId), eq(teams.captainUserId, viewer.userId))),
    db
      .select({ id: teams.id })
      .from(teamStaff)
      .innerJoin(teams, eq(teams.id, teamStaff.teamId))
      .where(and(eq(teams.eventId, eventId), eq(teamStaff.userId, viewer.userId))),
    memberIds.length === 0
      ? Promise.resolve([] as { id: number; teamId: number | null }[])
      : db
          .select({ id: eventParticipants.id, teamId: eventParticipants.teamId })
          .from(eventParticipants)
          .where(and(eq(eventParticipants.eventId, eventId), inArray(eventParticipants.clanMemberId, memberIds)))
          .orderBy(eventParticipants.id),
  ]);
  const captainOf = new Set(captained.map((t) => t.id));
  const staffOf = new Set(staffed.map((t) => t.id));
  const playerOn = new Map<number, number>();
  for (const p of played) if (p.teamId != null && !playerOn.has(p.teamId)) playerOn.set(p.teamId, p.id);
  const ids = [...new Set([...captainOf, ...(await bestFirst([...playerOn.keys()])), ...staffOf])];
  if (ids.length === 0) return [];

  const [rows, sizes] = await Promise.all([
    db.select({ id: teams.id, name: teams.name, color: teams.color, clanId: teams.clanId }).from(teams).where(inArray(teams.id, ids)),
    db.select({ teamId: eventParticipants.teamId, n: count() }).from(eventParticipants).where(inArray(eventParticipants.teamId, ids)).groupBy(eventParticipants.teamId),
  ]);
  const byId = new Map(rows.map((r) => [r.id, r]));
  const sizeOf = new Map(sizes.map((s) => [s.teamId, s.n]));
  return ids.flatMap((id) => {
    const team = byId.get(id);
    if (!team) return [];
    const isCaptain = captainOf.has(id);
    const isStaff = staffOf.has(id);
    const playerId = playerOn.get(id) ?? null;
    return [{
      teamId: id,
      name: team.name,
      color: team.color,
      isCaptain,
      isStaff,
      canManage: isCaptain || isStaff,
      canSubmit: isCaptain || playerId != null,
      delegated: (isCaptain || isStaff) && team.clanId != null,
      playerId,
      members: sizeOf.get(id) ?? 0,
    }];
  });
}

/** The same, for callers that only hold the login. */
export async function seatsForLogin(eventId: number, userId: number | null): Promise<EventSeat[]> {
  if (userId == null) return [];
  // clan-scope: global -- the viewer's own login.
  const row = await db.query.users.findFirst({ where: eq(users.id, userId), columns: { playerId: true } });
  return eventSeatsFor(eventId, { userId, playerId: row?.playerId ?? null });
}

/** Teams by points on a points board, else tiles finished; level teams by who got there first, then as given. */
async function bestFirst(teamIds: number[]): Promise<number[]> {
  if (teamIds.length < 2) return teamIds;
  // clan-scope: global -- by the viewer's own team ids.
  const rows = await db
    .select({
      teamId: completions.teamId,
      score: sql<number>`sum(case when ${events.scoringMode} = 'points' then coalesce(${completions.awardedPoints}, ${tiles.points}, 0) else 1 end)::int`,
      last: sql<string>`max(replace(${completions.completedAt}, 'T', ' '))`,
    })
    .from(completions)
    .innerJoin(tiles, eq(tiles.id, completions.tileId))
    .innerJoin(events, eq(events.id, tiles.eventId))
    // A combo's part is not a tile of its own.
    .where(and(inArray(completions.teamId, teamIds), isNull(tiles.parentTileId)))
    .groupBy(completions.teamId);
  const by = new Map(rows.map((r) => [r.teamId, r]));
  return [...teamIds].sort((a, b) => {
    const [x, y] = [by.get(a), by.get(b)];
    return (y?.score ?? 0) - (x?.score ?? 0) || (x?.last ?? '').localeCompare(y?.last ?? '');
  });
}
