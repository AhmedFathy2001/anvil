// Who may see an event, and who may enter it.
//
// Every event was its clan's alone, which was the only thing one-clan-per-deployment could express.
// Clan-versus-clan is the point of putting clans on one platform, and it needs both questions
// answered separately — a public board with approval entry is the ordinary cross-clan case, where
// anyone may look and the host decides who plays.
//
// THE STRUCTURAL PROBLEM this has to solve: `event_signups.clan_member_id` is NOT NULL and names a
// seat in the EVENT'S clan, so somebody from another clan has nowhere to sit. Entry therefore
// creates a guest seat in the host clan, through the same admission path everything else uses. A
// visitor to your event becomes a guest of your clan, which is exactly what they are.

import { and, eq, inArray, isNotNull, isNull, ne, or } from 'drizzle-orm';

import { db } from '@/db';
import { accounts, clanMemberships, clanStaff, hosts, eventCohosts, eventInvites, eventParticipants, events, teams, teamStaff, users } from '@/db/schema';
import { atLeast } from '@/lib/clanRoles';
import { isBannedFromClan } from '@/lib/clanBans';
import { clanVisibilityOf } from '@/lib/clanVisibility';
import { entryOf, visibilityOf } from '@/lib/eventVisibility';
import { clanKindOf, outsiderNeedsApproval, streamedEvent } from '@/lib/creatorSpaces';

export { isEntry, isVisibility, type EventEntry, type EventVisibility } from '@/lib/eventVisibility';

/**
 * May this person look at this event?
 *
 * The host clan's own people always can — visibility is about outsiders. Staff of the host clan are
 * covered by that too, since they hold a seat or a grant there.
 */
export async function canSeeEvent(opts: {
  eventId: number;
  /** Null for a signed-out visitor. */
  playerId: number | null;
}): Promise<boolean> {
  // clan-scope: global -- reads the very event being access-checked, by its own id; its clanId is the subject of the check below.
  const event = await db.query.events.findFirst({ where: eq(events.id, opts.eventId) });
  if (!event) return false;

  // A PRACTICE board (lib/practice) is seen by the people on it and the clan's admins, and by no one
  // else — not the clan's other members, not a signed-out visitor, whatever the clan's setting says.
  if (event.practice) {
    if (opts.playerId == null) return false;
    return (await practiceAdminIn(event.clanId, opts.playerId)) || (await personOnPracticeBoard(event.id, opts.playerId));
  }

  const visibility = visibilityOf(event.visibility);
  if (visibility === 'public') return true;

  // 'clan' MEANS "THIS CLAN'S EVENT", NOT "LOGGED-IN MEMBERS ONLY". Whether a stranger may read
  // this clan is the clan's own setting, and it is `public` unless somebody turned it off — which
  // is what every clan has always done, since the habit is to paste the board link into Discord.
  //
  // Reading 'clan' as "holds a seat" is the bug this replaces: it 404'd every board for anyone
  // signed out, including the clan's own members before they log in, and including the front page's
  // own "See a live event" button.
  if (visibility === 'clan' && (await clanIsPublic(event.clanId))) return true;

  if (opts.playerId == null) return false;

  // In the host clan? Then it is theirs to see, whatever the setting says. A SEAT or a GRANT —
  // staff are frequently people with authority and no roster row, and an admin who cannot open
  // their own clan's event would be a strange way to enforce privacy.
  if (await hasSeatIn(event.clanId, opts.playerId, event.id)) return true;
  if (await hasGrantIn(event.clanId, opts.playerId)) return true;

  // A member of a clan that ACCEPTED a co-host seat on this event may see it (and enter it) — they're
  // running a team here, whatever the visibility says.
  if (await inAcceptedCohostClan(opts.eventId, opts.playerId)) return true;

  // Captains a team here, or holds a staff seat on one: their team lives on this event's pages, so
  // the event has to open for them whatever clan they come from.
  if (await runsTeamOn(opts.eventId, opts.playerId)) return true;

  if (visibility === 'clan') return false;

  // invited — by name, or by belonging to an invited clan.
  return invitedToEvent(opts.eventId, opts.playerId);
}

/** Captain of a team on this event, or holding a staff seat on one (lib/teamStaff). */
async function runsTeamOn(eventId: number, playerId: number): Promise<boolean> {
  const logins = (await db.select({ id: users.id }).from(users).where(eq(users.playerId, playerId))).map((u) => u.id);
  if (logins.length === 0) return false;
  const [row] = await db
    .select({ id: teams.id })
    .from(teams)
    .leftJoin(teamStaff, and(eq(teamStaff.teamId, teams.id), inArray(teamStaff.userId, logins)))
    .where(and(eq(teams.eventId, eventId), or(inArray(teams.captainUserId, logins), isNotNull(teamStaff.id))))
    .limit(1);
  return !!row;
}

/** Does this clan let strangers read it? `public` unless an admin has said otherwise. */
/** Exported so the plugin schedule asks the same question rather than keeping a second answer. */
export async function clanIsPublic(clanId: number): Promise<boolean> {
  const row = await db.query.hosts.findFirst({
    where: eq(hosts.id, clanId),
    columns: { visibility: true },
  });
  // Unknown values read as PRIVATE, the closed answer — the same rule the event vocabulary uses.
  return clanVisibilityOf(row?.visibility) === 'public';
}

/**
 * True when this is a creator space's `approval` event and the person has neither a staff grant in
 * the space nor this event's own invitation — the per-event yes a seat in the space does not give.
 * Always false for an ordinary clan, whose events keep the clan-wide rule.
 */
export async function needsOwnEventYes(event: { id: number; clanId: number; entry: string | null }, playerId: number): Promise<boolean> {
  if (entryOf(event.entry) !== 'approval') return false;
  const host = await db.query.hosts.findFirst({ where: eq(hosts.id, event.clanId), columns: { kind: true } });
  if (clanKindOf(host?.kind) !== 'creator') return false;
  if (await hasGrantIn(event.clanId, playerId)) return false;
  return !(await invitedToEvent(event.id, playerId));
}

/** Does this person hold a staff grant in this clan? */
export async function staffOfClan(clanId: number, playerId: number): Promise<boolean> {
  return hasGrantIn(clanId, playerId);
}

/**
 * The live seat this person holds in this clan that bears on this event: 'clan' for a member or guest
 * seat, 'event' for an event player's seat naming THIS event (lib/eventPlayers), null for neither. An
 * event seat for some other event is nothing here — it opens its own event and no other.
 */
async function seatFor(clanId: number, playerId: number, eventId: number): Promise<'clan' | 'event' | null> {
  const rows = await db
    .select({ kind: clanMemberships.kind })
    .from(clanMemberships)
    .innerJoin(accounts, eq(accounts.id, clanMemberships.accountId))
    .where(
      and(
        eq(clanMemberships.clanId, clanId),
        eq(accounts.playerId, playerId),
        isNull(clanMemberships.leftAt),
        or(ne(clanMemberships.kind, 'event'), eq(clanMemberships.eventId, eventId)),
      ),
    );
  if (rows.some((r) => r.kind !== 'event')) return 'clan';
  return rows.length > 0 ? 'event' : null;
}

/** A live seat that opens this event: a member/guest seat, or an event seat naming it. */
async function hasSeatIn(clanId: number, playerId: number, eventId: number): Promise<boolean> {
  return (await seatFor(clanId, playerId, eventId)) != null;
}

/** Does this person hold a seat in a clan that has accepted a co-host seat on this event? */
export async function inAcceptedCohostClan(eventId: number, playerId: number): Promise<boolean> {
  const row = await db
    .select({ id: eventCohosts.id })
    .from(eventCohosts)
    .innerJoin(clanMemberships, eq(clanMemberships.clanId, eventCohosts.clanId))
    .innerJoin(accounts, eq(accounts.id, clanMemberships.accountId))
    .where(
      and(
        eq(eventCohosts.eventId, eventId),
        eq(eventCohosts.status, 'accepted'),
        eq(accounts.playerId, playerId),
        isNull(clanMemberships.leftAt),
        // A viewer's event seat in the co-host is not a place in that clan.
        ne(clanMemberships.kind, 'event'),
      ),
    )
    .limit(1);
  return row.length > 0;
}

/**
 * A MEMBER seat (not a guest one) in a clan that has accepted a co-host seat on this event — the bar
 * for playing it from that clan's roster, which is higher than the bar for looking at it.
 */
export async function memberOfAcceptedCohostClan(eventId: number, playerId: number): Promise<boolean> {
  const row = await db
    .select({ id: eventCohosts.id })
    .from(eventCohosts)
    .innerJoin(clanMemberships, eq(clanMemberships.clanId, eventCohosts.clanId))
    .innerJoin(accounts, eq(accounts.id, clanMemberships.accountId))
    .where(
      and(
        eq(eventCohosts.eventId, eventId),
        eq(eventCohosts.status, 'accepted'),
        eq(accounts.playerId, playerId),
        eq(clanMemberships.kind, 'member'),
        isNull(clanMemberships.leftAt),
      ),
    )
    .limit(1);
  return row.length > 0;
}

/** An admin (or the owner) of this clan — who may manage its practice boards. */
async function practiceAdminIn(clanId: number, playerId: number): Promise<boolean> {
  const rows = await db
    .select({ role: clanStaff.role })
    .from(clanStaff)
    .innerJoin(users, eq(users.id, clanStaff.userId))
    .where(and(eq(clanStaff.clanId, clanId), eq(users.playerId, playerId)));
  return rows.some((r) => atLeast(r.role, 'admin'));
}

/** Is one of this person's characters entered in this (practice) board? */
async function personOnPracticeBoard(eventId: number, playerId: number): Promise<boolean> {
  const [row] = await db
    .select({ id: eventParticipants.id })
    .from(eventParticipants)
    .innerJoin(accounts, eq(accounts.id, eventParticipants.accountId))
    .where(and(eq(eventParticipants.eventId, eventId), eq(accounts.playerId, playerId)))
    .limit(1);
  return !!row;
}

/** A staff grant in this clan, which is authority without necessarily a roster seat. */
async function hasGrantIn(clanId: number, playerId: number): Promise<boolean> {
  const row = await db
    .select({ id: clanStaff.id })
    .from(clanStaff)
    .innerJoin(users, eq(users.id, clanStaff.userId))
    .where(and(eq(clanStaff.clanId, clanId), eq(users.playerId, playerId)))
    .limit(1);
  return row.length > 0;
}

/** The host's yes to this very person for this event: an invitation by name, or a request they approved. */
export async function invitedByName(eventId: number, playerId: number): Promise<boolean> {
  const row = await db.query.eventInvites.findFirst({
    where: and(eq(eventInvites.eventId, eventId), eq(eventInvites.playerId, playerId)),
    columns: { id: true },
  });
  return !!row;
}

/** Invited personally, or as part of a clan they are in. */
export async function invitedToEvent(eventId: number, playerId: number): Promise<boolean> {
  if (await invitedByName(eventId, playerId)) return true;

  // Any clan they hold a seat in, that has been invited. A member or guest seat: an event player's
  // seat in a clan (lib/eventPlayers) does not make them part of it, so it carries no clan invite.
  const rows = await db
    .select({ id: eventInvites.id })
    .from(eventInvites)
    .innerJoin(clanMemberships, eq(clanMemberships.clanId, eventInvites.clanId))
    .innerJoin(accounts, eq(accounts.id, clanMemberships.accountId))
    .where(
      and(
        eq(eventInvites.eventId, eventId),
        eq(accounts.playerId, playerId),
        isNull(clanMemberships.leftAt),
        ne(clanMemberships.kind, 'event'),
      ),
    )
    .limit(1);
  return rows.length > 0;
}

export type EntryVerdict =
  /** They are already in the host clan; the ordinary sign-up path applies. */
  | { outcome: 'insider' }
  /** An outsider who may enter, and whether the host has to say yes. */
  | { outcome: 'outsider'; needsApproval: boolean }
  | { outcome: 'refused'; reason: 'not-visible' | 'banned' | 'signed-out' };

/**
 * May this person ENTER this event, and what has to happen first?
 *
 * Separate from `canSeeEvent` because seeing and entering diverge on purpose: a public event is
 * readable by anyone and enterable by whoever the host allows.
 */
export async function canEnterEvent(opts: {
  eventId: number;
  playerId: number | null;
}): Promise<EntryVerdict> {
  if (opts.playerId == null) return { outcome: 'refused', reason: 'signed-out' };

  // clan-scope: global -- reads the very event being access-checked, by its own id; its clanId is the subject of the check below.
  const event = await db.query.events.findFirst({ where: eq(events.id, opts.eventId) });
  if (!event) return { outcome: 'refused', reason: 'not-visible' };

  // A clan ban stops entry even when the event is public — the host clan has said no to this person,
  // and an event is that clan's.
  if (await isBannedFromClan(event.clanId, opts.playerId)) {
    return { outcome: 'refused', reason: 'banned' };
  }

  // AN EVENT PLAYER'S SEAT opens its one event (lib/eventPlayers): for THIS event they are in; for
  // any other it is as if they had no seat at all, and they enter it — or ask — like anybody else.
  //
  // A member or guest seat is the clan-wide rule, with one exception kept for the guest seats a
  // creator space handed out before event seats existed (drizzle/0205 kept those whose holder had
  // played several events): on an `approval` event such a seat is not enough — it takes this event's
  // own yes (an invitation, which approving their request creates) or being the space's staff.
  const seat = await seatFor(event.clanId, opts.playerId, event.id);
  if (seat === 'event') return { outcome: 'insider' };
  if (seat === 'clan') {
    if (!(await needsOwnEventYes(event, opts.playerId))) return { outcome: 'insider' };
    return { outcome: 'outsider', needsApproval: true };
  }

  // A MEMBER of an accepted co-host clan signs up with their OWN clan's seat (lib/eventSeats) — the
  // host said yes to that clan's members by accepting it as a co-host. Sending them through entry
  // would put them in the host's guest queue and onto the host's roster, a clan they share nothing
  // with. Members only: a guest seat there can be had for the asking under an `open` policy, and the
  // host said yes to a roster, not to whoever that clan lets visit.
  if (await memberOfAcceptedCohostClan(opts.eventId, opts.playerId)) return { outcome: 'insider' };

  if (!(await canSeeEvent({ eventId: opts.eventId, playerId: opts.playerId }))) {
    return { outcome: 'refused', reason: 'not-visible' };
  }

  // ENTRY IS A RELATIONSHIP, NOT A SWITCH.
  //
  // `entry: 'open'` used to mean "anybody who can see this board gets a seat by pressing a button" —
  // and a seat is a row on somebody's clan roster. On one global site that is a stranger with no
  // shared Discord, no messaging, and nothing about them the host could judge, writing themselves
  // onto a roster. There is no setting worth having that does that, so there is no longer one.
  //
  // What replaces it is the question that was always the real one: has this clan already said yes to
  // this person, in some form?
  //
  //   - their clan is co-hosting, or was invited to the event  → yes, at the clan level
  //   - they were invited by name                              → yes, personally
  //   - anybody else                                           → they may ASK, and a human answers
  //
  // So `open` now means "open to the people I have already said yes to", and `approval` means "ask me
  // about every one of them, invited or not" — which is a real thing a host might want when they
  // invited a whole clan but still want to see the names.
  const vouched =
    (await invitedToEvent(opts.eventId, opts.playerId)) ||
    (await inAcceptedCohostClan(opts.eventId, opts.playerId));

  //
  // A CREATOR SPACE is the exception, and the reason is the roster this whole comment protects: a
  // creator space has none. Its seats are only ever event guests, there is no in-game clan whose
  // member list a stranger could write themselves onto, and a streamer's viewers are exactly the
  // strangers it exists for. So there `open` means open, and `approval` still asks about everyone.
  // The rule itself is lib/creatorSpaces outsiderNeedsApproval, shared with its tests.
  // A STREAMING clan's event that lets viewers in (lib/creatorSpaces streamedEvent) is the same case:
  // the people joining it get an event seat, never a row on the clan's roster or guest list.
  const host = await db.query.hosts.findFirst({ where: eq(hosts.id, event.clanId), columns: { kind: true, streaming: true } });
  return {
    outcome: 'outsider',
    needsApproval: outsiderNeedsApproval({
      clanKind: clanKindOf(host?.kind),
      entry: entryOf(event.entry),
      vouched,
      streamed: streamedEvent(host, event),
    }),
  };
}

/**
 * Is this event one of THIS person's — not merely one they may look at? A member seat (a guest seat
 * is a past visit, not belonging) or a staff grant in the host clan, a member seat in a co-host clan
 * that accepted, or an invitation. The bar for nudging someone to sign up: a public event in a clan
 * they've never joined is visible to them, but it isn't theirs.
 */
export async function involvedInEvent(opts: { eventId: number; clanId: number; playerId: number }): Promise<boolean> {
  const seat = await db
    .select({ id: clanMemberships.id })
    .from(clanMemberships)
    .innerJoin(accounts, eq(accounts.id, clanMemberships.accountId))
    .where(
      and(
        eq(clanMemberships.clanId, opts.clanId),
        eq(accounts.playerId, opts.playerId),
        eq(clanMemberships.kind, 'member'),
        isNull(clanMemberships.leftAt),
      ),
    )
    .limit(1);
  if (seat.length > 0) return true;
  if (await hasGrantIn(opts.clanId, opts.playerId)) return true;
  // Their event seat for THIS event (lib/eventPlayers): a viewer who joined it is in it.
  if ((await seatFor(opts.clanId, opts.playerId, opts.eventId)) === 'event') return true;
  if (await memberOfAcceptedCohostClan(opts.eventId, opts.playerId)) return true;
  return invitedToEvent(opts.eventId, opts.playerId);
}

/** Every event a person may see across the platform — for a cross-clan "what can I enter" list. */
export async function visibleEventIds(playerId: number | null): Promise<number[]> {
  // clan-scope: global -- "what may this person see anywhere" is the question, and it spans clans by
  // definition. Visibility is applied per row below rather than skipped.
  const all = await db
    .select({ id: events.id, clanId: events.clanId, visibility: events.visibility })
    .from(events)
    .where(or(eq(events.visibility, 'public'), eq(events.visibility, 'invited')));

  const out: number[] = [];
  for (const e of all) {
    if (e.visibility === 'public') {
      out.push(e.id);
      continue;
    }
    if (playerId != null && (await invitedToEvent(e.id, playerId))) out.push(e.id);
  }
  return out;
}
