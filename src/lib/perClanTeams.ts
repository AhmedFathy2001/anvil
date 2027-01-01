import crypto from 'crypto';
import { and, asc, count, desc, eq, inArray, isNotNull, isNull, or } from 'drizzle-orm';

import { db } from '@/db';
import {
  clanMemberships,
  eventCohosts,
  eventInvites,
  eventParticipants,
  events,
  eventSignups,
  hosts,
  teamInvites,
  teams,
} from '@/db/schema';
import { eventHasStarted } from '@/lib/completionGate';
import { captureStartingStatsSoon } from '@/lib/startingStats';
import { generateInviteToken, invitePath } from '@/lib/teamInvites';
import { clanTeamColour } from '@/lib/teamPlacement';

type Tx = Parameters<Parameters<typeof db.transaction>[0]>[0];
type Exec = typeof db | Tx;

/** Every clan with a side on this board: its host, the co-hosts who said yes, and clans it invited. */
export async function onTheBoard(eventId: number, clanId: number, exec: Exec = db): Promise<boolean> {
  // clan-scope: global -- answers whether one clan has a side on an event the caller already resolved.
  const [[ev], [cohost], [invited]] = await Promise.all([
    exec.select({ clanId: events.clanId }).from(events).where(eq(events.id, eventId)),
    exec
      .select({ id: eventCohosts.id })
      .from(eventCohosts)
      .where(and(eq(eventCohosts.eventId, eventId), eq(eventCohosts.clanId, clanId), eq(eventCohosts.status, 'accepted'))),
    exec
      .select({ id: eventInvites.id })
      .from(eventInvites)
      .where(and(eq(eventInvites.eventId, eventId), eq(eventInvites.clanId, clanId))),
  ]);
  return ev?.clanId === clanId || !!cohost || !!invited;
}

/** The team this clan plays as on this event, made if it isn't there yet. One per clan (unique index). */
export async function ensureClanTeam(eventId: number, clanId: number, exec: Exec = db): Promise<number> {
  const find = () =>
    exec
      .select({ id: teams.id })
      .from(teams)
      .where(and(eq(teams.eventId, eventId), eq(teams.clanId, clanId)))
      .then((r) => r[0]?.id);
  const existing = await find();
  if (existing != null) return existing;
  const [clan] = await exec.select({ name: hosts.name, slug: hosts.slug }).from(hosts).where(eq(hosts.id, clanId));
  if (!clan) throw new Error('No such clan');
  const used = await exec.select({ color: teams.color }).from(teams).where(eq(teams.eventId, eventId));
  const [made] = await exec
    .insert(teams)
    .values({ eventId, clanId, name: clan.name, color: clanTeamColour(clan.slug, used.map((t) => t.color)) })
    .onConflictDoNothing()
    .returning({ id: teams.id });
  const id = made?.id ?? (await find());
  if (id == null) throw new Error('Could not make the clan a team');
  return id;
}

/**
 * The team somebody plays for on a board where each clan is a team, or null when their clan has no
 * side on it (or they have no clan).
 *
 * WHICH CLAN IS "THEIRS": the clan their account holds a MEMBER seat in, not the host of the event.
 * An account has at most one member seat (the partial unique index in 0017 enforces it), so this has
 * exactly one answer or none. None is never parked on the host's team, because silently playing for
 * the host would distort the very thing the board is measuring: they wait in the pool instead.
 */
export async function clanTeamForAccount(eventId: number, accountId: number, exec: Exec = db): Promise<number | null> {
  const [home] = await exec
    .select({ clanId: clanMemberships.clanId })
    .from(clanMemberships)
    .where(and(eq(clanMemberships.accountId, accountId), eq(clanMemberships.kind, 'member'), isNull(clanMemberships.leftAt)))
    .limit(1);
  if (!home || !(await onTheBoard(eventId, home.clanId, exec))) return null;
  return ensureClanTeam(eventId, home.clanId, exec);
}

export interface ClanSide {
  id: number;
  name: string;
  color: string;
}

/**
 * For a sign-up form on a board where each clan is a team: every clan's team, and the one each of
 * these accounts plays for because it is a member of that clan. An account missing from `own` is a
 * guest here, so it may ask for a team (event_signups.requested_team_id) and staff answer. Read only.
 */
export async function clanSidesFor(eventId: number, accountIds: number[]): Promise<{ teams: ClanSide[]; own: Map<number, ClanSide>; byClan: Map<number, ClanSide> }> {
  const rows = (
    await db
      .select({ id: teams.id, name: teams.name, color: teams.color, clanId: teams.clanId })
      .from(teams)
      .where(and(eq(teams.eventId, eventId), isNotNull(teams.clanId)))
      .orderBy(asc(teams.name))
  ).map((t) => ({ clanId: t.clanId!, side: { id: t.id, name: t.name, color: t.color } }));
  const byClan = new Map(rows.map((r) => [r.clanId, r.side]));
  const homes = accountIds.length
    ? await db
        .select({ accountId: clanMemberships.accountId, clanId: clanMemberships.clanId })
        .from(clanMemberships)
        .where(and(inArray(clanMemberships.accountId, accountIds), eq(clanMemberships.kind, 'member'), isNull(clanMemberships.leftAt)))
    : [];
  const own = new Map<number, ClanSide>();
  for (const h of homes) {
    const side = byClan.get(h.clanId);
    if (side) own.set(h.accountId, side);
  }
  return { teams: rows.map((r) => r.side), own, byClan };
}

/** Put a player already on the board onto their own clan's team. */
export async function seatOnClanTeam(opts: {
  eventId: number;
  accountId: number;
  participantId: number;
}): Promise<{ ok: true; teamId: number } | { ok: false; reason: 'no-clan' }> {
  const teamId = await clanTeamForAccount(opts.eventId, opts.accountId);
  if (teamId == null) return { ok: false, reason: 'no-clan' };
  await db.update(eventParticipants).set({ teamId }).where(eq(eventParticipants.id, opts.participantId));
  captureStartingStatsSoon(opts.eventId, [opts.participantId]);
  return { ok: true, teamId };
}

/** The team's working link with no limits on it, if it has one. */
async function openLink(teamId: number): Promise<string | null> {
  const [row] = await db
    .select({ token: teamInvites.token })
    .from(teamInvites)
    .where(and(eq(teamInvites.teamId, teamId), isNull(teamInvites.revokedAt), isNull(teamInvites.expiresAt), isNull(teamInvites.maxUses)))
    .orderBy(desc(teamInvites.id))
    .limit(1);
  return row?.token ?? null;
}

/** The link that puts whoever opens it on this team, made if it has none. Its path at the host's address. */
export async function ensureTeamLink(eventId: number, teamId: number, byUserId: number | null): Promise<string> {
  const have = await openLink(teamId);
  if (have) return invitePath(eventId, have);
  const token = generateInviteToken((n) => crypto.randomBytes(n));
  await db.insert(teamInvites).values({ token, teamId, eventId, createdByUserId: byUserId });
  return invitePath(eventId, token);
}

/** A first link for a new clan team. One whose links were all turned off on purpose is left alone. */
async function firstLink(eventId: number, teamId: number, byUserId: number | null): Promise<void> {
  const [any] = await db.select({ id: teamInvites.id }).from(teamInvites).where(eq(teamInvites.teamId, teamId)).limit(1);
  if (!any) await ensureTeamLink(eventId, teamId, byUserId);
}

/**
 * A clan just said yes to co-hosting: the host plays as a team too, unless it already built teams of
 * its own (a draft against co-hosts). No links here: one skips the host's OK, and a team's staff can
 * see it, so it is only ever made by the host (clanTeamLink, setClanTeams), never by the other clan's yes.
 */
export async function setUpHostTeam(eventId: number): Promise<void> {
  // clan-scope: global -- the event an accepted invite names; its host is who gets the team.
  const [ev] = await db.select({ clanId: events.clanId }).from(events).where(eq(events.id, eventId));
  if (!ev) return;
  const [ownBuilt] = await db.select({ id: teams.id }).from(teams).where(and(eq(teams.eventId, eventId), isNull(teams.clanId))).limit(1);
  if (!ownBuilt) await ensureClanTeam(eventId, ev.clanId);
}

export interface ClanTeamRow {
  clanId: number;
  name: string;
  isHost: boolean;
  teamId: number | null;
  players: number;
  /** The team's open link, as a path at the host's address. */
  link: string | null;
}

export interface ClanTeams {
  /** Players land on their own clan's team when they get in. */
  on: boolean;
  /** Why `on` can't change right now, or null. */
  lockedWhy: string | null;
  clans: ClanTeamRow[];
}

type FormationEvent = Pick<typeof events.$inferSelect, 'id' | 'clanId' | 'teamFormation' | 'teamPlacement' | 'draftStatus' | 'forceEndedAt' | 'startDate' | 'endDate'>;

function clanTeamsLock(event: FormationEvent): string | null {
  if (eventHasStarted(event) || event.forceEndedAt) return 'The event has started, so teams stay as they are.';
  if (event.draftStatus !== 'none') return 'A draft is under way. Finish or reset it to change this.';
  if (event.teamPlacement === 'solo' && event.teamFormation !== 'per_clan') return 'Everyone plays solo on this board, so it has no teams.';
  return null;
}

/** The host's view of its clans' teams: the switch, and each clan's team and link. Host first. */
export async function clanTeamsOf(event: FormationEvent): Promise<ClanTeams> {
  const running = await db
    .select({ clanId: hosts.id, name: hosts.name })
    .from(hosts)
    .where(
      or(
        eq(hosts.id, event.clanId),
        inArray(
          hosts.id,
          db
            .select({ id: eventCohosts.clanId })
            .from(eventCohosts)
            .where(and(eq(eventCohosts.eventId, event.id), eq(eventCohosts.status, 'accepted'))),
        ),
      ),
    )
    .orderBy(asc(hosts.name));
  const made = await db
    .select({ id: teams.id, clanId: teams.clanId, players: count(eventParticipants.id) })
    .from(teams)
    .leftJoin(eventParticipants, eq(eventParticipants.teamId, teams.id))
    .where(and(eq(teams.eventId, event.id), isNotNull(teams.clanId)))
    .groupBy(teams.id);
  const byClan = new Map(made.map((t) => [t.clanId, t]));
  const clans = await Promise.all(
    running.map(async (c): Promise<ClanTeamRow> => {
      const team = byClan.get(c.clanId);
      const token = team ? await openLink(team.id) : null;
      return {
        clanId: c.clanId,
        name: c.name,
        isHost: c.clanId === event.clanId,
        teamId: team?.id ?? null,
        players: Number(team?.players ?? 0),
        link: token ? invitePath(event.id, token) : null,
      };
    }),
  );
  clans.sort((a, b) => Number(b.isHost) - Number(a.isHost));
  return { on: event.teamFormation === 'per_clan', lockedWhy: clanTeamsLock(event), clans };
}

/** One clan's link, making its team and the link as needed. Null for a clan not running this event. */
export async function clanTeamLink(event: FormationEvent, clanId: number, byUserId: number | null): Promise<string | null> {
  const row = (await clanTeamsOf(event)).clans.find((c) => c.clanId === clanId);
  if (!row) return null;
  return row.link ?? ensureTeamLink(event.id, row.teamId ?? (await ensureClanTeam(event.id, clanId)), byUserId);
}

/**
 * Turn "players go on their own clan's team" on or off, before the event starts.
 *
 * On: every clan running it has a team and a link, and whoever is already in and waiting for a team
 * goes onto their clan's. Nobody already on a team moves, and a sign-up still waiting for the host's
 * yes waits on. Off: teams and the people on them stay; the next sign-up lands where the board's team
 * placement says.
 */
export async function setClanTeams(
  event: FormationEvent,
  on: boolean,
  byUserId: number | null,
): Promise<{ ok: true; placed: number } | { ok: false; error: string }> {
  if (on === (event.teamFormation === 'per_clan')) return { ok: true, placed: 0 };
  const why = clanTeamsLock(event);
  if (why) return { ok: false, error: why };
  await db.update(events).set({ teamFormation: on ? 'per_clan' : 'draft' }).where(eq(events.id, event.id));
  if (!on) return { ok: true, placed: 0 };

  for (const c of (await clanTeamsOf(event)).clans) {
    await firstLink(event.id, await ensureClanTeam(event.id, c.clanId), byUserId);
  }
  const pool = await db
    .select({ id: eventParticipants.id, accountId: eventParticipants.accountId, seatId: eventParticipants.clanMemberId })
    .from(eventParticipants)
    .where(and(eq(eventParticipants.eventId, event.id), isNull(eventParticipants.teamId)));
  const undecided = new Set(
    (
      await db
        .select({ seatId: eventSignups.clanMemberId })
        .from(eventSignups)
        .where(and(eq(eventSignups.eventId, event.id), inArray(eventSignups.status, ['pending', 'rejected', 'withdrawn'])))
    ).map((r) => r.seatId),
  );
  let placed = 0;
  for (const p of pool) {
    if (p.accountId == null || (p.seatId != null && undecided.has(p.seatId))) continue;
    if ((await seatOnClanTeam({ eventId: event.id, accountId: p.accountId, participantId: p.id })).ok) placed++;
  }
  return { ok: true, placed };
}

/**
 * The clans currently fielding a team on this board, in join order.
 *
 * For the board's own header — "three clans, 41 players" is the fact that makes a multi-clan event
 * legible at a glance, and it cannot be derived from the team list alone once drafted teams are also
 * possible.
 */
export async function clansOnBoard(eventId: number): Promise<{ clanId: number; name: string; teamId: number }[]> {
  const rows = await db
    .select({ teamId: teams.id, clanId: teams.clanId, name: hosts.name })
    .from(teams)
    .innerJoin(hosts, eq(hosts.id, teams.clanId))
    .where(eq(teams.eventId, eventId))
    .orderBy(teams.id);
  return rows.filter((r): r is { teamId: number; clanId: number; name: string } => r.clanId != null);
}

/** Accounts that entered but hold no member seat anywhere — the case per_clan cannot place. */
export async function unplaceable(eventId: number): Promise<number> {
  const rows = await db
    .select({ id: eventParticipants.id })
    .from(eventParticipants)
    .where(and(eq(eventParticipants.eventId, eventId), isNull(eventParticipants.teamId)));
  return rows.length;
}
