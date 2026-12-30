// Who is on a board, and the one rule that says they are on it once.
//
// `event_participants.clan_member_id` is a SEAT — (clan, account) — and for as long as one
// deployment served one clan it was a faithful stand-in for the person: an account had exactly one
// seat, so "this seat" and "this player" were the same fact wearing two names. Putting clans on one
// platform pulls them apart. An account keeps a member seat in its own clan and picks up a guest
// seat in whichever clan is hosting, so the two doors onto a co-hosted board — a player entering it
// themselves, and a co-host's staff rostering their own members — hand out two DIFFERENT seat ids
// for one human.
//
// Nine call sites insert into that table, and every one of them de-duplicated on the seat. So the
// same person could come through both doors and be seated twice: their stat gains counted for their
// team twice, two rows on the roster, two fees owed. Nothing errored, because nothing was wrong from
// where any single call site was standing.
//
// AND THE HOLE PREDATES CROSS-CLAN PLAY. The first real database migration 0079 ran against held a
// duplicate on ONE seat in ONE clan — two rows, same event, same clan_member_id — because there was
// no unique constraint on that pair either. The nine seat-keyed checks were all that stood between a
// race and a duplicate player, and at least once they lost. Cross-clan play widened the hole; it did
// not open it.
//
// THE ACCOUNT IS THE UNIT. This module is the only place that needs to know that, so a tenth call
// site added later cannot get it wrong by not knowing. The partial unique index on
// (event_id, account_id) backs it in the database, which is what makes `enrolParticipant` safe to
// call concurrently: the conflict clause turns a race into the same answer both callers wanted.

import { and, eq, inArray, isNotNull, notInArray, sql } from 'drizzle-orm';
import { captureStartingStatsSoon } from '@/lib/startingStats';

import { db } from '@/db';
import { clanRoster, eventParticipants, eventSignups, signupFees } from '@/db/schema';

export type Participant = typeof eventParticipants.$inferSelect;

/**
 * How to name the unique index in an ON CONFLICT clause.
 *
 * The index is PARTIAL — it only covers rows that have an account — and Postgres will not infer a
 * partial index unless the conflict target repeats its predicate word for word. Without the
 * `targetWhere` the insert fails with "there is no unique or exclusion constraint matching the ON
 * CONFLICT specification", which reads like the index is missing rather than like it was described
 * incompletely. Written once here so the two cannot drift apart.
 */
export const onAccountConflict = {
  target: [eventParticipants.eventId, eventParticipants.accountId],
  // `where`, NOT `targetWhere`. On `onConflictDoNothing` Drizzle renders this key straight into the
  // conflict-target position — `(event_id, account_id) where account_id is not null do nothing` —
  // which is where the predicate has to sit. `targetWhere` belongs to `onConflictDoUpdate` and is
  // silently dropped here: the object is passed as a variable, so TypeScript's excess-property check
  // never runs on it, and the only symptom is the 42P10 above at runtime.
  where: sql`account_id is not null`,
};

/** The account behind one roster seat, or null when the seat has gone. */
export async function accountOfSeat(seatId: number | null | undefined): Promise<number | null> {
  if (seatId == null) return null;
  // clan-scope: global -- asking which ACCOUNT a seat belongs to is clan-agnostic by definition; the
  // seat id already names exactly one clan, and the answer is the same from whichever clan asks.
  const [row] = await db
    .select({ accountId: clanRoster.accountId })
    .from(clanRoster)
    .where(eq(clanRoster.id, seatId))
    .limit(1);
  return row?.accountId ?? null;
}

/** Seat → account for many seats at once, for the paths that enrol in bulk. */
export async function accountsOfSeats(seatIds: (number | null | undefined)[]): Promise<Map<number, number>> {
  const ids = [...new Set(seatIds.filter((s): s is number => s != null))];
  if (ids.length === 0) return new Map();
  // clan-scope: global -- as above, in bulk: seat ids each name their own clan already.
  const rows = await db
    .select({ id: clanRoster.id, accountId: clanRoster.accountId })
    .from(clanRoster)
    .where(inArray(clanRoster.id, ids));
  return new Map(rows.map((r) => [r.id, r.accountId]));
}

/**
 * The row this board already holds for the human behind `seatId`, if any.
 *
 * Asks by ACCOUNT, which is the whole point: a co-host's own seat and a guest seat in the host clan
 * are two seats and one player, and this finds the row whichever of them the caller is holding. The
 * seat lookup is kept as a fallback purely for rows whose account could not be resolved — a seat
 * deleted after the participant was made — so a caller never silently creates a second row for
 * somebody the board already knows.
 */
export async function participantForSeat(eventId: number, seatId: number | null | undefined): Promise<Participant | undefined> {
  const accountId = await accountOfSeat(seatId);
  if (accountId != null) {
    const byAccount = await db.query.eventParticipants.findFirst({
      where: and(eq(eventParticipants.eventId, eventId), eq(eventParticipants.accountId, accountId)),
    });
    if (byAccount) return byAccount;
  }
  if (seatId == null) return undefined;
  return db.query.eventParticipants.findFirst({
    where: and(eq(eventParticipants.eventId, eventId), eq(eventParticipants.clanMemberId, seatId)),
  });
}

/**
 * Remove the participant behind a withdrawn seat, unless the same account still has another active
 * sign-up on this event. Cross-clan boards can legitimately hold two seats for one account; one
 * stale/withdrawn seat must not eject the active one.
 */
export async function removeParticipantForWithdrawnSeat(
  eventId: number,
  seatId: number | null | undefined,
): Promise<boolean> {
  const accountId = await accountOfSeat(seatId);
  if (accountId != null) {
    // clan-scope: global -- an account can hold seats in both host and co-host clans; finding any
    // active sign-up for that same account is deliberately cross-clan and prevents ejecting it.
    const [active] = await db
      .select({ id: eventSignups.id })
      .from(eventSignups)
      .innerJoin(clanRoster, eq(clanRoster.id, eventSignups.clanMemberId))
      .where(
        and(
          eq(eventSignups.eventId, eventId),
          eq(clanRoster.accountId, accountId),
          notInArray(eventSignups.status, ['withdrawn', 'rejected']),
        ),
      )
      .limit(1);
    if (active) return false;
  }

  const participant = await participantForSeat(eventId, seatId);
  if (!participant) return false;
  await db.delete(eventParticipants).where(eq(eventParticipants.id, participant.id));
  return true;
}

/**
 * Close the sign-up behind a player staff are taking off the board, and say which ones closed.
 *
 * A player and their sign-up are two rows. Deleting only the player left an approved sign-up behind,
 * so somebody just removed was still listed as in, still owed the entry fee, and had nothing left on
 * their panel to remove. Closed the way "withdraw" closes one: an untouched fee goes, one with any
 * payment activity stays for the refund.
 *
 * Call it with the player's row, before or after deleting it. Every live sign-up of the SAME CHARACTER
 * closes (a co-hosted board can hold one per clan). When there is none, the board was following another
 * of their characters (lib/signupPlayer), so the person's own sign-up closes, unless that character is
 * on the board in its own right.
 */
export async function withdrawSignupsOfPlayer(
  player: Pick<Participant, 'id' | 'eventId' | 'clanMemberId' | 'accountId'>,
): Promise<{ id: number; clanMemberId: number }[]> {
  // clan-scope: global -- one event's sign-ups, each through the seat it was made on; co-host seats included.
  const live = await db
    .select({ id: eventSignups.id, seatId: eventSignups.clanMemberId, accountId: clanRoster.accountId, personId: clanRoster.playerId })
    .from(eventSignups)
    .innerJoin(clanRoster, eq(clanRoster.id, eventSignups.clanMemberId))
    .where(and(eq(eventSignups.eventId, player.eventId), notInArray(eventSignups.status, ['withdrawn', 'rejected'])));

  let closing = live.filter((s) => s.seatId === player.clanMemberId || (player.accountId != null && s.accountId === player.accountId));
  if (closing.length === 0 && player.clanMemberId != null) {
    // clan-scope: global -- the seat id names its own clan already.
    const [me] = await db.select({ personId: clanRoster.playerId }).from(clanRoster).where(eq(clanRoster.id, player.clanMemberId)).limit(1);
    const theirs = me?.personId != null ? live.filter((s) => s.personId === me.personId) : [];
    if (theirs.length > 0) {
      const onBoard = await db
        .select({ id: eventParticipants.id, accountId: eventParticipants.accountId, seatId: eventParticipants.clanMemberId })
        .from(eventParticipants)
        .where(eq(eventParticipants.eventId, player.eventId));
      closing = theirs.filter((s) => !onBoard.some((p) => p.id !== player.id && (p.accountId === s.accountId || p.seatId === s.seatId)));
    }
  }
  if (closing.length === 0) return [];
  const ids = closing.map((s) => s.id);
  await db.update(eventSignups).set({ status: 'withdrawn', updatedAt: new Date().toISOString() }).where(inArray(eventSignups.id, ids));
  await db.delete(signupFees).where(and(inArray(signupFees.signupId, ids), eq(signupFees.status, 'pending')));
  return closing.map((s) => ({ id: s.id, clanMemberId: s.seatId }));
}

/** Every account already on this board — for bulk enrolment deciding what is new. */
export async function accountsOnBoard(eventId: number): Promise<Map<number, Participant>> {
  const rows = await db
    .select()
    .from(eventParticipants)
    .where(and(eq(eventParticipants.eventId, eventId), isNotNull(eventParticipants.accountId)));
  const out = new Map<number, Participant>();
  for (const r of rows) if (r.accountId != null) out.set(r.accountId, r);
  return out;
}

export type NewParticipant = Omit<typeof eventParticipants.$inferInsert, 'accountId'> & {
  /** Optional: resolved from `clanMemberId` when the caller does not already hold it. */
  accountId?: number | null;
};

/**
 * Put somebody on a board, once.
 *
 * Returns the row that ended up there and whether this call is what created it, so a caller can tell
 * "enrolled" from "was already here" without asking again. `created: false` with no insert of your
 * own is the normal outcome of two admins pressing the same button, and of a player entering through
 * one door after their clan's staff already brought them through the other.
 */
export async function enrolParticipant(values: NewParticipant): Promise<{ row: Participant; created: boolean }> {
  const accountId = values.accountId ?? (await accountOfSeat(values.clanMemberId));

  // No account to key on — a participant with no seat behind it. Nothing can be de-duplicated, so
  // this is a plain insert, exactly as it was before.
  if (accountId == null) {
    const [row] = await db.insert(eventParticipants).values({ ...values, accountId: null }).returning();
    captureStartingStatsSoon(row.eventId, [row.id]);
    return { row, created: true };
  }

  const [row] = await db
    .insert(eventParticipants)
    .values({ ...values, accountId })
    .onConflictDoNothing(onAccountConflict)
    .returning();
  if (row) {
    // On a team of a running event → starting stats now. A pool row is a no-op until it's placed.
    captureStartingStatsSoon(row.eventId, [row.id]);
    return { row, created: true };
  }

  // The index refused it: this account is already on this board. Hand back the row that won, so the
  // caller carries on with the player who is actually there.
  const existing = await db.query.eventParticipants.findFirst({
    where: and(eq(eventParticipants.eventId, values.eventId), eq(eventParticipants.accountId, accountId)),
  });
  if (!existing) throw new Error('event_participants conflict with no conflicting row');
  return { row: existing, created: false };
}
