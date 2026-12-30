// Co-hosts — one clan helping run another's event, as a first-class object.
//
// Wiring a visiting clan into an event used to be four manual steps: invite them, make a team, tag it
// with their clan, hand their mods staff seats. This bundles that. The host invites a clan (pending);
// an admin of that clan accepts; accepting provisions their team (tagged with their clanId) and grants
// team_staff to their staff. The host keeps final authority — a co-host runs only its own team, which
// is exactly what team_staff already scopes (lib/teamStaff.resolveTeamManagement).
//
// Idempotent throughout: provisioning reuses an existing team for the (event, clan) pair and never
// double-grants a staff seat, so a retried accept is safe.

import { parseBoardAccess, staffCanEditFrom, type BoardAccess } from '@/lib/cohostBoardAccess';
import { blockClan, inviteGate, reinvitedAt } from '@/lib/clanBlocks';
import { CREATOR_NOT_AVAILABLE, clanKindOf } from '@/lib/creatorSpaces';
import { and, eq, gt, inArray, isNull, like, or } from 'drizzle-orm';
import { alias } from 'drizzle-orm/pg-core';

import { db } from '@/db';
import { clanStaff, hosts, eventCohosts, eventParticipants, events, teamInvites, teams, teamStaff, userNotices } from '@/db/schema';
import { atLeast } from '@/lib/clanRoles';
import { clanPathOf } from '@/lib/clanScopedPaths';
import { log } from '@/lib/logger';
import { ensureClanTeam, setUpHostTeam } from '@/lib/perClanTeams';
import { cohostBoardEventIds, grantedCohostedEventIds } from '@/lib/eventEditors';

export interface CohostRow {
  id: number;
  eventId: number;
  clanId: number;
  status: string;
  teamId: number | null;
  clanName: string;
  clanSlug: string;
  clanKind?: string | null;
  /** The co-host's own image, or null for the generated crest. */
  clanLogoUrl: string | null;
  eventName: string;
  hostClanId: number;
  /**
   * WHO IS ASKING, and what they are asking you to join.
   *
   * `clanName` above is the INVITED clan — you — which is the one thing the person deciding already
   * knows. The panel could only say "A clan invited you to co-host X", because the host was a bare
   * id and the event was a bare name. Accepting commits your staff and your players to somebody
   * else's board, and it was a decision made blind.
   */
  hostClanName: string;
  hostClanSlug: string;
  /** The host's kind: a space is addressed at /s/, not /c/. */
  hostClanKind?: string | null;
  eventStartDate: string | null;
  eventEndDate: string | null;
  eventSignupFee: number | null;
  /** The host lets this clan's staff author the board with them. */
  staffCanEditBoard: boolean;
  /** The host lets this clan's owner, admins and moderators change the event's settings (lib/eventSettingsAccess). */
  staffCanEditSettings: boolean;
  /** What this clan may do with the tiles, per action (lib/cohostBoardAccess parseBoardAccess). */
  boardAccess: Record<string, unknown>;
}

const hostClan = alias(hosts, 'host_clan');

/** The columns every co-host read returns — one shape, so the two callers cannot drift. */
const COHOST_COLUMNS = {
  id: eventCohosts.id,
  eventId: eventCohosts.eventId,
  clanId: eventCohosts.clanId,
  status: eventCohosts.status,
  teamId: eventCohosts.teamId,
  clanName: hosts.name,
  clanSlug: hosts.slug,
  clanKind: hosts.kind,
  clanLogoUrl: hosts.logoUrl,
  eventName: events.name,
  hostClanId: events.clanId,
  hostClanName: hostClan.name,
  hostClanSlug: hostClan.slug,
  hostClanKind: hostClan.kind,
  eventStartDate: events.startDate,
  eventEndDate: events.endDate,
  eventSignupFee: events.signupFee,
  staffCanEditBoard: eventCohosts.staffCanEditBoard,
  staffCanEditSettings: eventCohosts.staffCanEditSettings,
  boardAccess: eventCohosts.boardAccess,
};

/**
 * Co-hosting is between in-game clans: a creator space (lib/creatorSpaces) neither hosts a co-hosted
 * board nor co-hosts one. The refusal to show, or null when both sides are clans.
 */
export async function coHostKindRefusal(eventId: number, clanId: number): Promise<string | null> {
  const [host, guest] = await Promise.all([
    db
      .select({ kind: hosts.kind })
      .from(events)
      .innerJoin(hosts, eq(hosts.id, events.clanId))
      // clan-scope: global -- reads only the host's kind for an event id the caller already scoped.
      .where(eq(events.id, eventId))
      .then((r) => r[0]),
    // clan-scope: global -- the invited clan is another clan by definition; only its kind is read.
    db.query.hosts.findFirst({ where: eq(hosts.id, clanId), columns: { kind: true } }),
  ]);
  // Nor a friends host (lib/friendEventRules): its boards are private to the people it invited.
  return clanKindOf(host?.kind) !== 'clan' || clanKindOf(guest?.kind) !== 'clan' ? CREATOR_NOT_AVAILABLE : null;
}

/** user_notices kind of a co-host invite; `refId` is the event_cohosts row (lib/notices links it). */
export const COHOST_INVITE_NOTICE_KIND = 'cohost-invite';

/** Where an owner or admin answers the invites, inside their clan. */
export const COHOST_INVITES_PATH = '/admin/events#cohost-invites';

/** The Discord message, swappable in tests. */
export const coHostDeps = {
  dm: async (userId: number, msg: { title: string; description: string }, path: string, clanId: number): Promise<boolean> => {
    const { discordDm } = await import('@/lib/ownershipClaims');
    return discordDm(userId, msg, path, clanId);
  },
};

/** Tell the invited clan's owner and admins in their bell and by Discord message: they are the ones who can answer. */
async function tellInvitedStaff(inviteId: number, eventId: number, clanId: number): Promise<void> {
  const [ev] = await db
    .select({ event: events.name, host: hosts.name })
    .from(events)
    .innerJoin(hosts, eq(hosts.id, events.clanId))
    // clan-scope: global -- names the event and its host for the clan being invited to it.
    .where(eq(events.id, eventId));
  const staff = await db
    .selectDistinct({ userId: clanStaff.userId })
    .from(clanStaff)
    .where(and(eq(clanStaff.clanId, clanId), inArray(clanStaff.role, ['owner', 'admin'])));
  const to = staff.flatMap((s) => (s.userId == null ? [] : [s.userId]));
  if (!ev || to.length === 0) return;
  const createdAt = new Date().toISOString();
  const title = `${ev.host} invited you to co-host ${ev.event}`;
  const body = 'Accepting gives your clan its own team on their board, run by your staff. You can look at the board first.';
  // One Discord message a day per inviting clan: withdrawing and inviting again would otherwise message
  // them every time. The bell still gets every invite.
  const dayAgo = new Date(Date.now() - 24 * 60 * 60_000).toISOString();
  const messaged = new Set(
    (
      await db
        .select({ userId: userNotices.userId, title: userNotices.title })
        .from(userNotices)
        .where(and(inArray(userNotices.userId, to), eq(userNotices.kind, COHOST_INVITE_NOTICE_KIND), gt(userNotices.createdAt, dayAgo)))
    ).flatMap((n) => (n.title.startsWith(`${ev.host} invited you`) ? [n.userId] : [])),
  );
  await db.insert(userNotices).values(
    to.map((userId) => ({
      userId,
      kind: COHOST_INVITE_NOTICE_KIND,
      refId: inviteId,
      title,
      body,
      createdAt,
    })),
  );
  const [clan] = await db.select({ slug: hosts.slug, kind: hosts.kind }).from(hosts).where(eq(hosts.id, clanId));
  if (!clan) return;
  // Best effort: the bot may not share a server with them.
  for (const userId of to.filter((id) => !messaged.has(id))) void coHostDeps.dm(userId, { title, description: body }, clanPathOf(clan, COHOST_INVITES_PATH), clanId).catch(() => false);
}

/** Invite a clan to co-host an event. Returns the (possibly pre-existing) co-host row's id. */
export async function inviteCoHost(
  eventId: number,
  clanId: number,
  byUserId: number | null,
): Promise<{ id: number; created: boolean; refused?: { error: string; status: number } }> {
  const existing = await db
    .select({ id: eventCohosts.id, status: eventCohosts.status })
    .from(eventCohosts)
    .where(and(eq(eventCohosts.eventId, eventId), eq(eventCohosts.clanId, clanId)))
    .then((r) => r[0]);

  // Blocks + the invite rate limit (lib/clanBlocks), before any NEW question is asked — a fresh row
  // or a re-opened decline. A clan that blocked the host is refused silently: the row reads
  // declined to the host and never reaches the blocker.
  if (!existing || existing.status === 'declined') {
    // clan-scope: this clan -- the event's own host clan, read to name the sender.
    const ev = await db.select({ clanId: events.clanId }).from(events).where(eq(events.id, eventId)).then((r) => r[0]);
    const gate = ev ? await inviteGate(ev.clanId, clanId) : ({ kind: 'ok' } as const);
    if (gate.kind === 'refused') return { id: existing?.id ?? 0, created: false, refused: { error: gate.error, status: gate.status } };
    if (gate.kind === 'silent') {
      if (existing) return { id: existing.id, created: false };
      const [row] = await db
        .insert(eventCohosts)
        .values({ eventId, clanId, status: 'declined', invitedByUserId: byUserId, decidedAt: new Date().toISOString() })
        .returning({ id: eventCohosts.id });
      return { id: row.id, created: true };
    }
  }

  if (existing) {
    // A DECLINE IS NOT PERMANENT. This used to hand the existing row straight back, so re-inviting a
    // clan that had said no did nothing at all: the API answered `ok`, the host's input cleared, the
    // row still read "declined", and the invited clan never saw it again — `pendingCoHostInvites`
    // only lists pending ones. A misclick was unrecoverable and looked like success from both ends.
    //
    // Asking again is a normal thing to do, so asking again re-opens the question. An ACCEPTED row is
    // left alone: they are already in, and there is nothing to ask.
    if (existing.status === 'declined') {
      await db
        .update(eventCohosts)
        .set({ status: 'pending', decidedAt: null, invitedByUserId: byUserId, createdAt: reinvitedAt() })
        .where(eq(eventCohosts.id, existing.id));
      await tellInvitedStaff(existing.id, eventId, clanId).catch(() => {});
      return { id: existing.id, created: true };
    }
    return { id: existing.id, created: false };
  }
  const [row] = await db
    .insert(eventCohosts)
    .values({ eventId, clanId, status: 'pending', invitedByUserId: byUserId })
    .returning({ id: eventCohosts.id });
  await tellInvitedStaff(row.id, eventId, clanId).catch(() => {});
  return { id: row.id, created: true };
}

/**
 * Pending co-host invites addressed to a clan — what its staff see and decide on. Never one with a
 * creator space on either side (coHostKindRefusal): an invite left from before that rule is not
 * offered, since accepting it would only be refused.
 */
export async function pendingCoHostInvites(clanId: number): Promise<CohostRow[]> {
  return db
    .select(COHOST_COLUMNS)
    .from(eventCohosts)
    .innerJoin(events, eq(events.id, eventCohosts.eventId))
    .innerJoin(hosts, eq(hosts.id, eventCohosts.clanId))
    .innerJoin(hostClan, eq(hostClan.id, events.clanId))
    .where(
      and(
        eq(eventCohosts.clanId, clanId),
        eq(eventCohosts.status, 'pending'),
        eq(hosts.kind, 'clan'),
        eq(hostClan.kind, 'clan'),
      ),
    );
}

/** Every co-host on an event (any status) — the host's roll-up. */
export async function cohostsForEvent(eventId: number): Promise<CohostRow[]> {
  return db
    .select(COHOST_COLUMNS)
    .from(eventCohosts)
    .innerJoin(events, eq(events.id, eventCohosts.eventId))
    .innerJoin(hosts, eq(hosts.id, eventCohosts.clanId))
    .innerJoin(hostClan, eq(hostClan.id, events.clanId))
    .where(eq(eventCohosts.eventId, eventId));
}

/** True when a co-host clan has accepted — the access grant a co-host's members ride in on. */
export async function isAcceptedCohost(eventId: number, clanId: number): Promise<boolean> {
  const row = await db
    .select({ id: eventCohosts.id })
    .from(eventCohosts)
    .where(and(eq(eventCohosts.eventId, eventId), eq(eventCohosts.clanId, clanId), eq(eventCohosts.status, 'accepted')))
    .then((r) => r[0]);
  return !!row;
}

/** Clan ids of every clan that has ACCEPTED a co-host seat on this event. */
export async function acceptedCohostClanIds(eventId: number): Promise<number[]> {
  const rows = await db
    .select({ clanId: eventCohosts.clanId })
    .from(eventCohosts)
    .where(and(eq(eventCohosts.eventId, eventId), eq(eventCohosts.status, 'accepted')));
  return rows.map((r) => r.clanId);
}

/**
 * Every clan each of these events is RUNNING IN: its host, plus every clan that accepted a co-host
 * seat on it. Bulk, for the paths that hold a handful of events and ask the question about all of them.
 *
 * The question matters because a cross-clan event seats its visitors on the HOST clan's roster: a
 * co-host's own member holds their enrollment over there, so anything attributing a board by the
 * seat alone decides the co-host is idle and the board belongs only to the host.
 *
 * Pending and declined invitations are not co-hosting anything — a clan that was asked and said no
 * is not running it.
 */
export async function clansRunningEvents(eventIds: number[]): Promise<Map<number, Set<number>>> {
  const out = new Map<number, Set<number>>();
  if (eventIds.length === 0) return out;
  const add = (eventId: number, clanId: number) => {
    const set = out.get(eventId) ?? new Set<number>();
    set.add(clanId);
    out.set(eventId, set);
  };
  // clan-scope: global -- answers WHICH clans own these events, so a clan filter would beg the question; the ids come from rows the caller already scoped.
  const [owners, cohosts] = await Promise.all([
    db.select({ id: events.id, clanId: events.clanId }).from(events).where(inArray(events.id, eventIds)),
    db
      .select({ eventId: eventCohosts.eventId, clanId: eventCohosts.clanId })
      .from(eventCohosts)
      .where(and(inArray(eventCohosts.eventId, eventIds), eq(eventCohosts.status, 'accepted'))),
  ]);
  for (const r of owners) add(r.id, r.clanId);
  for (const r of cohosts) add(r.eventId, r.clanId);
  return out;
}

/** Ends the note on a staff seat that co-hosting handed out. */
const COHOST_SEAT_NOTE = 'staff (co-host)';

/**
 * Hand a clan's staff (moderator and up — the people who run its side) the team_staff seats to run a
 * team. Idempotent: a seat only where one isn't already held, so a retry never duplicates. Shared by
 * provisionCoHostTeam (new team) and adoptTeamAsCoHost (existing team).
 */
async function grantTeamStaffToClan(teamId: number, clanId: number, byUserId: number | null): Promise<void> {
  const clan = await db.query.hosts.findFirst({ where: eq(hosts.id, clanId), columns: { name: true } });
  const clanStaffRows = await db
    .select({ userId: clanStaff.userId, role: clanStaff.role })
    .from(clanStaff)
    .where(eq(clanStaff.clanId, clanId));
  const wanted = clanStaffRows.filter((r) => atLeast(r.role, 'moderator')).map((r) => r.userId);
  if (wanted.length === 0) return;
  const already = new Set(
    (
      await db
        .select({ userId: teamStaff.userId })
        .from(teamStaff)
        .where(and(eq(teamStaff.teamId, teamId), inArray(teamStaff.userId, wanted)))
    ).map((r) => r.userId),
  );
  const toGrant = wanted.filter((u) => !already.has(u));
  if (toGrant.length > 0) {
    await db.insert(teamStaff).values(
      toGrant.map((userId) => ({ teamId, userId, grantedByUserId: byUserId, note: `${clan?.name ?? 'Co-host'} ${COHOST_SEAT_NOTE}` })),
    );
  }
}

/**
 * Create (or reuse) the team a co-host clan fields on an event, and hand its staff the seats to run
 * it. Idempotent: one team per (event, clan), and a staff seat only where one isn't already held.
 */
export async function provisionCoHostTeam(eventId: number, clanId: number, byUserId: number | null): Promise<number> {
  // Reuses a team already tagged to this clan on this event (a re-run, or a hand-made one).
  const teamId = await ensureClanTeam(eventId, clanId);
  await grantTeamStaffToClan(teamId, clanId, byUserId);
  return teamId;
}

/**
 * Adopt an EXISTING team as a co-host's, keeping every player already on it.
 *
 * This is the cutover shape, not the fresh-invite shape. An old clan-vs-clan event is one clan's event
 * with a team per clan drawn by hand — the players are already there, on teams that just aren't tagged.
 * provisionCoHostTeam would make a NEW empty team and strand them; this tags the team they're on.
 *
 * Idempotent, and it refuses the two ways the (event, clan) unique tag could be violated: a team that
 * already belongs to a DIFFERENT clan, and another team on the event already standing in for THIS clan.
 */
export async function adoptTeamAsCoHost(
  eventId: number,
  teamId: number,
  coHostClanId: number,
  byUserId: number | null,
): Promise<{ ok: true; cohostId: number } | { ok: false; error: string }> {
  const team = await db.query.teams.findFirst({
    where: eq(teams.id, teamId),
    columns: { id: true, eventId: true, clanId: true },
  });
  if (!team || team.eventId !== eventId) return { ok: false, error: 'That team is not on this event' };
  if (team.clanId != null && team.clanId !== coHostClanId) return { ok: false, error: 'That team already belongs to another clan' };

  const clan = await db.query.hosts.findFirst({ where: eq(hosts.id, coHostClanId), columns: { id: true } });
  if (!clan) return { ok: false, error: 'No such clan' };

  // Another team already standing in for this clan would collide on teams_event_clan_unique.
  const clash = await db
    .select({ id: teams.id })
    .from(teams)
    .where(and(eq(teams.eventId, eventId), eq(teams.clanId, coHostClanId)))
    .then((r) => r[0]);
  if (clash && clash.id !== teamId) return { ok: false, error: 'Another team on this event is already this clan’s' };

  if (team.clanId == null) {
    await db.update(teams).set({ clanId: coHostClanId }).where(eq(teams.id, teamId));
  }
  await grantTeamStaffToClan(teamId, coHostClanId, byUserId);

  // Record the accepted co-host, pointing at the adopted team. Upsert on the (event, clan) pair.
  const existing = await db
    .select({ id: eventCohosts.id, status: eventCohosts.status })
    .from(eventCohosts)
    .where(and(eq(eventCohosts.eventId, eventId), eq(eventCohosts.clanId, coHostClanId)))
    .then((r) => r[0]);

  let cohostId: number;
  if (existing) {
    cohostId = existing.id;
    await db
      .update(eventCohosts)
      .set({ status: 'accepted', teamId, acceptedByUserId: byUserId, decidedAt: new Date().toISOString() })
      .where(eq(eventCohosts.id, cohostId));
  } else {
    const [row] = await db
      .insert(eventCohosts)
      .values({
        eventId,
        clanId: coHostClanId,
        status: 'accepted',
        teamId,
        invitedByUserId: byUserId,
        acceptedByUserId: byUserId,
        decidedAt: new Date().toISOString(),
      })
      .returning({ id: eventCohosts.id });
    cohostId = row.id;
  }

  return { ok: true, cohostId };
}

/**
 * Accept a co-host invite: mark it accepted and provision the team + staff. Only an admin (or owner)
 * of the INVITED clan may accept — the same bar as any decision that speaks for the clan. Idempotent:
 * an already-accepted invite just returns its team.
 */
export async function acceptCoHostInvite(
  cohostId: number,
  byUserId: number,
): Promise<{ ok: true; teamId: number } | { ok: false; error: string }> {
  const row = await db.query.eventCohosts.findFirst({ where: eq(eventCohosts.id, cohostId) });
  if (!row) return { ok: false, error: 'Invite not found' };
  if (row.status === 'declined') return { ok: false, error: 'This invite was declined' };

  // Authority: an admin+ of the invited clan.
  const staff = await db
    .select({ role: clanStaff.role })
    .from(clanStaff)
    .where(and(eq(clanStaff.clanId, row.clanId), eq(clanStaff.userId, byUserId)))
    .then((r) => r[0]);
  if (!staff || !atLeast(staff.role, 'admin')) return { ok: false, error: 'Only an admin of the invited clan can accept' };
  // An invite left over from before creator spaces were kept out of co-hosting cannot be accepted.
  const refusal = await coHostKindRefusal(row.eventId, row.clanId);
  if (refusal) return { ok: false, error: refusal };

  const teamId = await provisionCoHostTeam(row.eventId, row.clanId, byUserId);

  if (row.status !== 'accepted') {
    await db
      .update(eventCohosts)
      .set({ status: 'accepted', teamId, acceptedByUserId: byUserId, decidedAt: new Date().toISOString() })
      .where(eq(eventCohosts.id, cohostId));
  } else if (row.teamId == null) {
    await db.update(eventCohosts).set({ teamId }).where(eq(eventCohosts.id, cohostId));
  }
  // The host's own team. The yes stands even if this part fails: the host can still make it from the
  // co-host settings.
  if (row.status !== 'accepted') {
    await setUpHostTeam(row.eventId).catch((err) => log.error('cohost.clan-teams', { eventId: row.eventId }, err));
  }

  return { ok: true, teamId };
}

/** Decline a co-host invite AND block the host clan (lib/clanBlocks). Same authority as declining. */
export async function declineAndBlockCoHost(cohostId: number, byUserId: number): Promise<{ ok: boolean; error?: string }> {
  const row = await db.query.eventCohosts.findFirst({ where: eq(eventCohosts.id, cohostId) });
  if (!row) return { ok: false, error: 'Invite not found' };
  const r = await declineCoHostInvite(cohostId, byUserId);
  if (!r.ok) return r;
  // clan-scope: this clan -- the event's host, read to name whom to block.
  const ev = await db.select({ clanId: events.clanId }).from(events).where(eq(events.id, row.eventId)).then((x) => x[0]);
  if (ev) await blockClan(row.clanId, ev.clanId, byUserId);
  return { ok: true };
}

/** Decline a co-host invite. Only an admin+ of the invited clan may. */
export async function declineCoHostInvite(cohostId: number, byUserId: number): Promise<{ ok: boolean; error?: string }> {
  const row = await db.query.eventCohosts.findFirst({ where: eq(eventCohosts.id, cohostId) });
  if (!row) return { ok: false, error: 'Invite not found' };
  if (row.status === 'accepted') return { ok: false, error: 'Already accepted — leave the event instead' };

  const staff = await db
    .select({ role: clanStaff.role })
    .from(clanStaff)
    .where(and(eq(clanStaff.clanId, row.clanId), eq(clanStaff.userId, byUserId)))
    .then((r) => r[0]);
  if (!staff || !atLeast(staff.role, 'admin')) return { ok: false, error: 'Only an admin of the invited clan can decline' };

  await db.update(eventCohosts).set({ status: 'declined', decidedAt: new Date().toISOString() }).where(eq(eventCohosts.id, cohostId));
  return { ok: true };
}

/**
 * Call a co-host arrangement off — the host withdrawing an invite, or the co-host leaving.
 *
 * `declineCoHostInvite` has always told an accepted co-host to "leave the event instead", and there
 * was nowhere to do it: no endpoint, no button, on either side. An accepted co-host was permanent
 * for both parties, which is a strange property for an arrangement whose whole point is that two
 * clans agreed to it.
 *
 * AUTHORITY IS EITHER END. An admin of the host clan may withdraw, and an admin of the invited clan
 * may leave; both are decisions about their own clan's involvement.
 *
 * REFUSED ONCE THE EVENT HAS STARTED. The co-host's team is on the board by then, with players,
 * submissions and possibly a payout attached — unwinding that is a scoring decision, not a
 * membership one, and it belongs to the host with the sub-out tools rather than to this.
 */
export async function endCoHosting(
  cohostId: number,
  byUserId: number,
): Promise<{ ok: true; removedTeam: boolean } | { ok: false; error: string }> {
  const row = await db.query.eventCohosts.findFirst({ where: eq(eventCohosts.id, cohostId) });
  if (!row) return { ok: false, error: 'Not found' };

  // clan-scope: global -- takes an entity id whose caller has already settled the clan — the 'one hop, never a copy' rule in lib/eventScope. Every route and page that reaches this is verified scoped.
  const event = await db.query.events.findFirst({ where: eq(events.id, row.eventId) });
  if (!event) return { ok: false, error: 'Not found' };

  const canAct = async (clanId: number) => {
    const staff = await db
      .select({ role: clanStaff.role })
      .from(clanStaff)
      .where(and(eq(clanStaff.clanId, clanId), eq(clanStaff.userId, byUserId)))
      .then((r) => r[0]);
    return !!staff && atLeast(staff.role, 'admin');
  };
  if (!(await canAct(event.clanId)) && !(await canAct(row.clanId))) {
    return { ok: false, error: 'Only an admin of either clan can do that' };
  }

  if (event.startDate && event.startDate <= new Date().toISOString()) {
    return { ok: false, error: 'The event has started — the host has to sub the team out instead.' };
  }

  // Take the team away only when nobody is on it. A team with players is somebody's roster work, and
  // deleting it silently would be a worse outcome than leaving a tagged team behind for the host to
  // deal with deliberately.
  const teamId = row.teamId;
  const removedTeam = await db.transaction(async (tx) => {
    await tx.delete(eventCohosts).where(eq(eventCohosts.id, cohostId));
    if (teamId == null) return false;
    const [player] = await tx.select({ id: eventParticipants.id }).from(eventParticipants).where(eq(eventParticipants.teamId, teamId)).limit(1);
    if (!player) {
      await tx.delete(teamStaff).where(eq(teamStaff.teamId, teamId));
      await tx.delete(teams).where(eq(teams.id, teamId));
      return true;
    }
    // The team stays for its players, but the leaving clan stops running it: its staff lose their seats
    // on it (today's staff, and anyone seated by the co-hosting itself), and its links stop working.
    await tx
      .delete(teamStaff)
      .where(
        and(
          eq(teamStaff.teamId, teamId),
          or(
            inArray(teamStaff.userId, tx.select({ id: clanStaff.userId }).from(clanStaff).where(eq(clanStaff.clanId, row.clanId))),
            like(teamStaff.note, `%${COHOST_SEAT_NOTE}`),
          ),
        ),
      );
    // A captain who is one of that clan's staff steps down with them. A plain player who captains stays:
    // the players are still here, and the host can name somebody else.
    await tx
      .update(teams)
      .set({ captainUserId: null })
      .where(
        and(
          eq(teams.id, teamId),
          inArray(teams.captainUserId, tx.select({ id: clanStaff.userId }).from(clanStaff).where(eq(clanStaff.clanId, row.clanId))),
        ),
      );
    await tx
      .update(teamInvites)
      .set({ revokedAt: new Date().toISOString() })
      .where(and(eq(teamInvites.teamId, teamId), isNull(teamInvites.revokedAt)));
    return false;
  });
  return { ok: true, removedTeam };
}

/** A board on another clan that this clan co-hosts — what its own admin lists under "Co-hosted". */
export interface CoHostedBoard {
  eventId: number;
  name: string;
  hostSlug: string;
  hostName: string;
  startDate: string | null;
  endDate: string | null;
  /** The host has let this clan's staff author the board. */
  staffCanEditBoard: boolean;
}

/**
 * Boards this clan has ACCEPTED a co-host seat on and that have not finished.
 *
 * A co-hosted board lives at the host's address — its admin pages resolve the event against the
 * host clan — so the co-host's own admin had no trace of it: the clan running half the event could
 * not find it from its own side. This is the list that links across.
 */
export async function coHostedBoardsForClan(clanId: number, now: Date = new Date()): Promise<CoHostedBoard[]> {
  const nowIso = now.toISOString();
  const rows = await db
    .select({
      eventId: events.id,
      name: events.name,
      hostSlug: hostClan.slug,
      hostName: hostClan.name,
      startDate: events.startDate,
      endDate: events.endDate,
      forceEndedAt: events.forceEndedAt,
      staffCanEditBoard: eventCohosts.staffCanEditBoard,
    })
    .from(eventCohosts)
    .innerJoin(events, eq(events.id, eventCohosts.eventId))
    .innerJoin(hostClan, eq(hostClan.id, events.clanId))
    .innerJoin(hosts, eq(hosts.id, eventCohosts.clanId))
    // No creator space on either side (coHostKindRefusal): a creator's admin lists no co-hosted boards.
    .where(
      and(
        eq(eventCohosts.clanId, clanId),
        eq(eventCohosts.status, 'accepted'),
        eq(hosts.kind, 'clan'),
        eq(hostClan.kind, 'clan'),
      ),
    );
  return rows
    .filter((r) => !r.forceEndedAt && !(r.endDate && r.endDate < nowIso))
    .map(({ eventId, name, hostSlug, hostName, startDate, endDate, staffCanEditBoard }) => ({
      eventId, name, hostSlug, hostName, startDate, endDate, staffCanEditBoard,
    }))
    .sort((a, b) => (a.startDate ?? '9999').localeCompare(b.startDate ?? '9999'));
}

/** Host-admin: let (or stop) a co-host clan's staff authoring the board. */
export async function setCohostStaffCanEditBoard(eventId: number, cohostId: number, allowed: boolean): Promise<boolean> {
  const res = await db
    .update(eventCohosts)
    // Clearing the per-action access makes it read from this switch again (lib/cohostBoardAccess).
    .set({ staffCanEditBoard: allowed, boardAccess: {} })
    .where(and(eq(eventCohosts.id, cohostId), eq(eventCohosts.eventId, eventId)))
    .returning({ id: eventCohosts.id });
  return res.length > 0;
}

/** Host-admin: let a co-host clan's owner, admins and moderators change this event's settings, or stop. */
export async function setCohostStaffCanEditSettings(eventId: number, cohostId: number, allowed: boolean): Promise<boolean> {
  const res = await db
    .update(eventCohosts)
    .set({ staffCanEditSettings: allowed })
    .where(and(eq(eventCohosts.id, cohostId), eq(eventCohosts.eventId, eventId)))
    .returning({ id: eventCohosts.id });
  return res.length > 0;
}

/** Host-admin: what a co-host clan may do with the tiles, action by action. */
export async function setCohostBoardAccess(eventId: number, cohostId: number, raw: unknown): Promise<BoardAccess | null> {
  const access = parseBoardAccess(raw, false);
  const res = await db
    .update(eventCohosts)
    .set({ boardAccess: access, staffCanEditBoard: staffCanEditFrom(access) })
    .where(and(eq(eventCohosts.id, cohostId), eq(eventCohosts.eventId, eventId)))
    .returning({ id: eventCohosts.id });
  return res.length > 0 ? access : null;
}

/** A co-hosted board, with where this viewer should be sent for it. */
export interface CoHostedBoardLink extends CoHostedBoard {
  /** They may author it: the host let this clan's staff in, or granted them the board by name. */
  canAuthor: boolean;
  /** This clan's co-host page for the board, or (a board-grant holder) the host's Tiles tab. */
  href: string;
}

/**
 * The co-hosted boards a viewer in this clan's admin should see. A board-scoped editor here sees
 * only the ones they may author; anyone else with admin here sees them all, linking to the board
 * itself when they can't author it.
 */
export async function coHostedBoardLinks(
  clanId: number,
  userId: number,
  scopedEditor: boolean,
): Promise<CoHostedBoardLink[]> {
  const boards = await coHostedBoardsForClan(clanId);
  if (boards.length === 0) return [];
  const [asStaff, byName] = await Promise.all([
    cohostBoardEventIds(userId),
    grantedCohostedEventIds(userId, clanId),
  ]);
  const authorable = new Set([...asStaff, ...byName]);
  return boards
    .map((b) => {
      const canAuthor = authorable.has(b.eventId);
      return {
        ...b,
        canAuthor,
        // Staff of this clan get their own corner of the board, at their own address (sign-ups,
        // team, Discord, and a link to the tiles when allowed). Someone who only holds a board grant
        // goes straight to the tiles they were given, at the host's.
        href: scopedEditor
          ? // Co-hosting is clan-to-clan only (the query above), so the host is always a /c/ clan.
            clanPathOf({ slug: b.hostSlug, kind: 'clan' }, `/admin/events/${b.eventId}/tiles`)
          : `/admin/cohosted/${b.eventId}`,
      };
    })
    .filter((b) => !scopedEditor || b.canAuthor);
}
