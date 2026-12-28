// Guests, the database half (rules: lib/guestRules).
//
//   leftInGame / decideLeaver — "Left in game": seats the in-game roster dropped while the clan's
//     leaver setting is 'ask' (clan-sync marks the departure `{"waiting":true}` in the audit row),
//     waiting for staff to keep them as a guest or remove them.
//   eventOnlyGuests / endGuestSpot — guests who only ever came for an event, from before outsiders
//     got event seats: ending one turns it into an event player of their latest event (lib/eventPlayers
//     makeEventPlayer), so they show in Past viewers / Event players with Make guest.

import { and, desc, eq, gte, isNotNull, isNull, sql } from 'drizzle-orm';

import { db } from '@/db';
import { clanAuditLog, clanMemberships, clanRoster, eventSignups, events } from '@/db/schema';
import { getSetting } from '@/lib/settings';
import { isBannedFromClan } from '@/lib/clanBans';
import { makeEventPlayer } from '@/lib/eventPlayers';
import { notPractice } from '@/lib/practiceScope';
import { LEAVER_KEY, LEFT_IN_GAME_DAYS, OUTSIDERS_KEY, parseLeaverPolicy, parseOutsiders, type LeaverPolicy, type OutsidersMode } from '@/lib/guestRules';

export async function outsidersModeOf(clanId: number): Promise<OutsidersMode> {
  return parseOutsiders(await getSetting(clanId, OUTSIDERS_KEY));
}

export async function leaverPolicyOf(clanId: number): Promise<LeaverPolicy> {
  return parseLeaverPolicy(await getSetting(clanId, LEAVER_KEY));
}

export interface LeftInGame {
  seatId: number;
  rsn: string;
  rank: string | null;
  leftAt: string;
  joinedAt: string | null;
  playerId: number | null;
}

/** Seats waiting under "Left in game", most recent first. */
export async function leftInGame(clanId: number): Promise<LeftInGame[]> {
  const since = new Date(Date.now() - LEFT_IN_GAME_DAYS * 86_400_000).toISOString();
  // clan-scope: this clan -- its own departed roster seats.
  const rows = await db
    .select({ seatId: clanRoster.id, rsn: clanRoster.rsn, rank: clanRoster.rank, leftAt: clanRoster.leftAt, joinedAt: clanRoster.joinedAt, playerId: clanRoster.playerId })
    .from(clanRoster)
    .where(
      and(
        eq(clanRoster.clanId, clanId),
        eq(clanRoster.kind, 'member'),
        // Still the roster's: Keep turns it into a live guest, Remove marks it `manual`.
        eq(clanRoster.source, 'roster'),
        isNotNull(clanRoster.claimedAt),
        isNotNull(clanRoster.leftAt),
        gte(clanRoster.leftAt, since),
        // This departure, not an older one: the waiting mark written when the sync ended the seat.
        sql`exists (select 1 from ${clanAuditLog} a where a.clan_member_id = ${clanRoster.id} and a.event_type = 'left'
              and a.new_value like '%"waiting":true%' and a.occurred_at >= left(${clanRoster.leftAt}, 10))`,
      ),
    )
    .orderBy(desc(clanRoster.leftAt));
  return rows.map((r) => ({ seatId: r.seatId, rsn: r.rsn, rank: r.rank, leftAt: r.leftAt!, joinedAt: r.joinedAt, playerId: r.playerId ?? null }));
}

export async function leftInGameCount(clanId: number): Promise<number> {
  return (await leftInGame(clanId)).length;
}

/**
 * Staff answer one: 'keep' brings the seat back as a guest; 'remove' leaves it ended and marks it
 * `manual`, which no plugin play, link or sync sweep undoes. Rejoining in game still makes them a
 * member again either way.
 */
export async function decideLeaver(
  clanId: number,
  seatId: number,
  decision: 'keep' | 'remove',
  byUserId: number | null,
): Promise<{ ok: true } | { ok: false; error: string }> {
  const waiting = (await leftInGame(clanId)).find((l) => l.seatId === seatId);
  if (!waiting) return { ok: false, error: 'Already decided, or not waiting any more.' };
  if (decision === 'keep') {
    // A ban outranks Keep: banning ends every seat, and keeping one would let the person back in.
    if (await isBannedFromClan(clanId, waiting.playerId)) return { ok: false, error: 'They are banned from the clan. Lift the ban first.' };
    await db.update(clanMemberships).set({ kind: 'guest', leftAt: null }).where(and(eq(clanMemberships.id, seatId), eq(clanMemberships.clanId, clanId)));
  } else {
    await db.update(clanMemberships).set({ source: 'manual' }).where(and(eq(clanMemberships.id, seatId), eq(clanMemberships.clanId, clanId)));
  }
  await db
    .insert(clanAuditLog)
    .values({
      clanId,
      clanMemberId: seatId,
      eventType: decision === 'keep' ? 'leaver_kept' : 'leaver_removed',
      actorUserId: byUserId,
      oldValue: JSON.stringify({ rsn: waiting.rsn }),
    })
    .catch(() => {});
  return { ok: true };
}

export interface EventOnlyGuest {
  seatId: number;
  rsn: string;
  /** The last of the clan's events they signed up for, which ending makes them a player of. */
  eventId: number | null;
  eventName: string | null;
}

/**
 * Live guests who came in through an event and were never anything else here: their seat was made by
 * an event entry (audit `entered_event_as_guest`), it never held a rank from the in-game list, and
 * the seat never left the roster as a member. Staff are never listed.
 */
export async function eventOnlyGuests(clanId: number): Promise<EventOnlyGuest[]> {
  // clan-scope: this clan -- its own live guest seats.
  const rows = await db
    .select({ seatId: clanRoster.id, rsn: clanRoster.rsn })
    .from(clanRoster)
    .where(
      and(
        eq(clanRoster.clanId, clanId),
        eq(clanRoster.kind, 'guest'),
        isNull(clanRoster.leftAt),
        isNull(clanRoster.rank),
        sql`exists (select 1 from ${clanAuditLog} a where a.clan_member_id = ${clanRoster.id} and a.event_type = 'entered_event_as_guest')`,
        sql`not exists (select 1 from ${clanAuditLog} a where a.clan_member_id = ${clanRoster.id} and a.event_type in ('left', 'returned', 'joined', 'viewer_made_guest', 'leaver_kept'))`,
        sql`not exists (select 1 from clan_staff cs join users u on u.id = cs.user_id where cs.clan_id = ${clanId} and u.player_id = ${clanRoster.playerId})`,
      ),
    )
    .orderBy(clanRoster.rsn);
  if (rows.length === 0) return [];
  // Their latest event here, by sign-up.
  const out: EventOnlyGuest[] = [];
  for (const r of rows) {
    const [last] = await db
      .select({ id: events.id, name: events.name })
      .from(eventSignups)
      .innerJoin(events, eq(events.id, eventSignups.eventId))
      .where(and(eq(eventSignups.clanMemberId, r.seatId), eq(events.clanId, clanId), notPractice()))
      .orderBy(desc(events.id))
      .limit(1);
    out.push({ seatId: r.seatId, rsn: r.rsn, eventId: last?.id ?? null, eventName: last?.name ?? null });
  }
  return out;
}

/** End one of those guest spots (see eventOnlyGuests). */
export async function endGuestSpot(clanId: number, seatId: number, byUserId: number | null): Promise<{ ok: true } | { ok: false; error: string }> {
  const guest = (await eventOnlyGuests(clanId)).find((g) => g.seatId === seatId);
  if (!guest) return { ok: false, error: 'Not one of the guests who only came for events.' };
  if (guest.eventId != null) {
    const r = await makeEventPlayer(clanId, seatId, guest.eventId, byUserId);
    if (!r.ok) return r;
  } else {
    // No sign-up to hang an event seat on: just end the guest spot, as a decision.
    await db
      .update(clanMemberships)
      .set({ leftAt: new Date().toISOString(), source: 'manual' })
      .where(and(eq(clanMemberships.id, seatId), eq(clanMemberships.clanId, clanId)));
  }
  await db
    .insert(clanAuditLog)
    .values({
      clanId,
      clanMemberId: seatId,
      eventType: 'guest_spot_ended',
      actorUserId: byUserId,
      newValue: JSON.stringify({ rsn: guest.rsn, eventId: guest.eventId }),
    })
    .catch(() => {});
  return { ok: true };
}
