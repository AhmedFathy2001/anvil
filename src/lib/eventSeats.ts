// Which of a person's roster seats may sign up for an event.
//
// A sign-up names a seat (`event_signups.clan_member_id`). For a clan's own event that is a seat in
// that clan. For a CO-HOSTED event it may also be a seat in any clan that accepted a co-host seat on
// it: the host said yes to that whole clan, and its members play from their own roster rather than
// becoming guests of a clan they share nothing with. That is the same rule the co-host team roster
// already follows (api/team/[teamId]/roster adds a co-host's own seats to its team), and the board
// side was built for it — participants are matched by ACCOUNT (lib/participants), never by seat.
//
// An EVENT player's seat (lib/eventPlayers) counts for its own event only.

import { and, desc, eq, inArray, isNotNull, isNull } from 'drizzle-orm';

import { db } from '@/db';
import { accounts, clanRoster, eventCohosts, events, hosts } from '@/db/schema';
import { isBannedFromClan } from '@/lib/clanBans';
import { characterState } from '@/lib/characterState';
import { clanKindOf, seatsEventPlayers } from '@/lib/creatorSpaces';
import { needsOwnEventYes } from '@/lib/eventAccess';
import { seatEventPlayer } from '@/lib/eventPlayers';
import { rosterSeatOpensEventSql } from '@/lib/seatScope';

/** The host, then every clan that accepted a co-host seat on this event. */
export async function signupClanIds(event: { id: number; clanId: number }): Promise<number[]> {
  const rows = await db
    .select({ clanId: eventCohosts.clanId })
    .from(eventCohosts)
    .where(and(eq(eventCohosts.eventId, event.id), eq(eventCohosts.status, 'accepted')));
  return [event.clanId, ...rows.map((r) => r.clanId).filter((c) => c !== event.clanId)];
}

/**
 * This person's live seats that may enter this event — ONE per account.
 *
 * Someone can sit in both clans with the same character (a member of the co-host, and a guest of the
 * host from before co-hosting existed). Listing both would offer "Playing as Zezima, Zezima" and let
 * them enter one character twice. The HOST's seat wins, so an earlier sign-up made on it still
 * matches the seat offered now.
 */
export async function signupSeatsFor(event: { id: number; clanId: number }, playerId: number) {
  // A co-host seat is the host's yes to that clan's MEMBERS — so it never outranks the host's no. A
  // host ban empties the person's seats in the host clan; without this their co-host seat would walk
  // them straight back onto the board.
  const clanIds = (await isBannedFromClan(event.clanId, playerId)) ? [] : await signupClanIds(event);
  if (clanIds.length === 0) return [];
  const cohostIds = clanIds.filter((c) => c !== event.clanId);
  const seats = (
    await db
      .select()
      .from(clanRoster)
      .where(
        and(
          inArray(clanRoster.clanId, clanIds),
          eq(clanRoster.playerId, playerId),
          isNull(clanRoster.leftAt),
          // An event player's seat signs up for its own event and no other (lib/eventPlayers).
          rosterSeatOpensEventSql(event.id),
        ),
      )
      .orderBy(desc(clanRoster.isPrimary), desc(clanRoster.verifiedAt))
  )
    // Any seat in the host clan (its own guests and this event's players included — the host admitted
    // them); only MEMBER seats in a co-host. A guest seat there can be had for the asking under an
    // `open` policy, and the host agreed to that clan's roster, not to whoever it lets visit.
    .filter((s) => s.clanId === event.clanId || (cohostIds.includes(s.clanId) && s.kind === 'member'));

  // A creator space's `approval` event needs THIS event's yes (lib/eventAccess needsOwnEventYes): a
  // guest seat from one of the space's other events offers nothing to sign up with here until then.
  // An event seat for this very event IS that yes — it is only ever made by entering this event.
  if (!seats.some((s) => s.clanId === event.clanId && s.kind === 'event')) {
    // clan-scope: global -- the event being signed up for, by its own id.
    const row = await db.query.events.findFirst({ where: eq(events.id, event.id), columns: { id: true, clanId: true, entry: true } });
    if (row && (await needsOwnEventYes(row, playerId))) return [];
  }

  // One per account. The host's event seat for this event first (a viewer made a guest since still
  // has their sign-up on it), then any host seat, then a co-host member seat.
  const rank = (s: (typeof seats)[number]) => (s.clanId !== event.clanId ? 0 : s.kind === 'event' ? 2 : 1);
  const byAccount = new Map<number, (typeof seats)[number]>();
  for (const seat of seats) {
    const held = byAccount.get(seat.accountId);
    if (!held || rank(seat) > rank(held)) byAccount.set(seat.accountId, seat);
  }
  // Keep the query's order (primary first, then most recently verified).
  return seats.filter((s) => byAccount.get(s.accountId) === s);
}

export interface OtherCharacter {
  /** Minus the account id: a character with no seat to name yet, told apart from the seats beside it. */
  id: number;
  accountId: number;
  rsn: string;
  isPrimary: number;
  verifiedAt: string | null;
  verificationMethod: string | null;
  provisional: number;
}

/**
 * The rest of this person's characters, for somebody who already has a seat that may enter: an alt in
 * another clan, or in none. The clans running the event said yes to the person, and a ban would have
 * left them no seats at all; picking one of these seats it for this event alone (`seatOtherCharacter`).
 *
 * Only proven characters, and only on a clan's own event that takes guests. A creator space, a streamed
 * event and a friends host ask about each character themselves (lib/eventEntry).
 */
export async function otherCharactersFor(
  event: { id: number; clanId: number },
  playerId: number,
  seats: { accountId: number }[],
): Promise<OtherCharacter[]> {
  if (seats.length === 0) return [];
  const [row, host] = await Promise.all([
    // clan-scope: global -- the event being signed up for, by its own id.
    db.query.events.findFirst({ where: eq(events.id, event.id) }),
    db.query.hosts.findFirst({ where: eq(hosts.id, event.clanId), columns: { kind: true, streaming: true, guestPolicy: true } }),
  ]);
  if (!row || row.practice || !host || clanKindOf(host.kind) !== 'clan' || host.guestPolicy === 'closed' || seatsEventPlayers(host, row)) return [];
  const seated = new Set(seats.map((s) => s.accountId));
  // Staff's no to one character stands: a clan seat they ended, or a place in this event that was closed.
  const ended = new Set(
    (
      await db
        .select({ accountId: clanRoster.accountId, kind: clanRoster.kind, eventId: clanRoster.eventId, source: clanRoster.source })
        .from(clanRoster)
        .where(and(eq(clanRoster.clanId, event.clanId), eq(clanRoster.playerId, playerId), isNotNull(clanRoster.leftAt)))
    )
      .filter((s) => (s.kind === 'event' ? s.eventId === event.id : s.source === 'manual' || s.source === 'admin'))
      .map((s) => s.accountId),
  );
  // clan-scope: global -- the subject is a PERSON, whose characters span clans by design; scoped to their own.
  const mine = await db.select().from(accounts).where(eq(accounts.playerId, playerId)).orderBy(desc(accounts.isPrimary), accounts.rsn);
  return mine
    .filter((a) => !seated.has(a.id) && !ended.has(a.id) && ['verified', 'passed-awaiting-review'].includes(characterState(a) ?? ''))
    .map((a) => ({
      id: -a.id,
      accountId: a.id,
      rsn: a.rsn,
      isPrimary: a.isPrimary,
      verifiedAt: a.verifiedAt,
      verificationMethod: a.verificationMethod,
      provisional: a.provisional,
    }));
}

/**
 * Turn picks from the sign-up form into seats: a seat id stays as it is, and one of the person's other
 * characters gets a seat for this event alone, never a place on the clan's member or guest list. Null
 * when a pick is neither.
 */
export async function seatPicks(event: { id: number; clanId: number }, playerId: number, picks: number[]): Promise<number[] | null> {
  if (picks.every((id) => id > 0)) return picks;
  const seats = await signupSeatsFor(event, playerId);
  const others = await otherCharactersFor(event, playerId, seats);
  const seatOf = (id: number) => seats.find((s) => s.accountId === -id)?.id;
  if (picks.some((id) => id <= 0 && seatOf(id) == null && !others.some((o) => o.id === id))) return null;
  const out: number[] = [];
  for (const id of picks) out.push(id > 0 ? id : (seatOf(id) ?? (await seatEventPlayer({ clanId: event.clanId, eventId: event.id, accountId: -id }))));
  return [...new Set(out)];
}
