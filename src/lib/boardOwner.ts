import { and, asc, eq, inArray } from 'drizzle-orm';
import { db } from '@/db';
import { clanStaff, eventEditors, events, users } from '@/db/schema';
import { runsBoard, type BoardViewer, type OwnedBoard } from '@/lib/boardOwnerRules';

export { mayChangeOwner, runsBoard, type BoardViewer, type OwnedBoard } from '@/lib/boardOwnerRules';

/**
 * A BOARD'S ORGANIZER (migration 0381; the columns say owner, the screens say organizer).
 *
 * The clan owns every board. The organizer is the person putting this one together: whoever made it,
 * unless it was handed over, and the clan's owner on boards made before organizers existed. It is a
 * credit ("Organized by" on the board) and a say over the tile work, nothing more: every other staff
 * power on the board stays with the clan's roles.
 *
 * The say is a fairness switch (events.owner_only, "Hide the tiles from other staff"). Staff often
 * play on the boards their clan runs, so while it is on, staff who aren't the organizer, the clan's
 * owner or one of this board's own tile editors see the tiles the way members do: no tiles before the
 * reveal, no unannounced missions, no race tiles past what some team has reached, and no tile editor.
 * Teams, sign-ups, fees, proofs and the rest of Manage work as usual.
 */


/**
 * Staff kept off this board's tile work by its switch. False when the switch is off, for the organizer
 * and the clan's owner, and for anyone this board names as a tile editor (they're helping build it).
 */
export async function keptOffBoard(user: BoardViewer | null | undefined, event: OwnedBoard): Promise<boolean> {
  if (!user || !event.ownerOnly) return false;
  if (runsBoard(user, event)) return false;
  const grant = await db.query.eventEditors.findFirst({
    where: and(eq(eventEditors.eventId, event.id), eq(eventEditors.userId, user.userId), eq(eventEditors.role, 'editor')),
    columns: { id: true },
  });
  return !grant;
}

/** keptOffBoard for the signed-in caller, by board id (loads the switch; a board without it costs one read). */
export async function tileWorkKeptOff(eventId: number): Promise<boolean> {
  // clan-scope: global -- callers have already scoped the id to their clan.
  const event = await db.query.events.findFirst({
    where: eq(events.id, eventId),
    columns: { id: true, clanId: true, ownerUserId: true, ownerOnly: true },
  });
  if (!event?.ownerOnly) return false;
  const { verifyUser } = await import('@/lib/auth');
  return keptOffBoard(await verifyUser(), event);
}

export const KEPT_OFF_ERROR = "This board's organizer is keeping the tiles from other staff. You see them the way members do.";

/** The organizer's name, for the "Organized by" credit. Null when they're gone. */
export async function organizerName(userId: number): Promise<string | null> {
  // clan-scope: global -- a person's own display name.
  const u = await db.query.users.findFirst({ where: eq(users.id, userId), columns: { displayName: true, discordUsername: true } });
  return u ? u.displayName || u.discordUsername || null : null;
}

/** The board's organizer for display: the named one, or the clan's owner standing in. */
export async function boardOwnerFor(event: OwnedBoard): Promise<{ userId: number; name: string; standIn: boolean } | null> {
  if (event.ownerUserId != null) {
    const u = await db.query.users.findFirst({ where: eq(users.id, event.ownerUserId), columns: { id: true, displayName: true, discordUsername: true } });
    if (u) return { userId: u.id, name: u.displayName || u.discordUsername || 'Someone', standIn: false };
  }
  const [o] = await db
    .select({ userId: users.id, displayName: users.displayName, discordUsername: users.discordUsername })
    .from(clanStaff)
    .innerJoin(users, eq(users.id, clanStaff.userId))
    .where(and(eq(clanStaff.clanId, event.clanId), eq(clanStaff.role, 'owner')))
    .limit(1);
  return o ? { userId: o.userId, name: o.displayName || o.discordUsername || 'The clan owner', standIn: true } : null;
}

/** The clan's admins (and its owner): who a board's organizing can be handed to. */
export async function boardOwnerCandidates(clanId: number): Promise<{ userId: number; name: string }[]> {
  const rows = await db
    .select({ userId: users.id, displayName: users.displayName, discordUsername: users.discordUsername })
    .from(clanStaff)
    .innerJoin(users, eq(users.id, clanStaff.userId))
    .where(and(eq(clanStaff.clanId, clanId), inArray(clanStaff.role, ['owner', 'admin'])))
    .orderBy(asc(users.displayName));
  return rows.map((r) => ({ userId: r.userId, name: r.displayName || r.discordUsername || `User ${r.userId}` }));
}
