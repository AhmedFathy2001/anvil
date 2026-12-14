import { and, asc, eq, inArray } from 'drizzle-orm';
import { db } from '@/db';
import { clanStaff, eventEditors, users } from '@/db/schema';
import { runsBoard, type BoardViewer, type OwnedBoard } from '@/lib/boardOwnerRules';

export { mayChangeOwner, runsBoard, type BoardViewer, type OwnedBoard } from '@/lib/boardOwnerRules';

/**
 * WHO RUNS A BOARD (migration 0381).
 *
 * A board has one owner: whoever made it, unless it was handed over. A board made before owners
 * existed has none, and the clan's owner stands in. The clan's owner can see everything on every
 * board and take any of them over; the board's owner can hand it to another of the clan's admins.
 *
 * The point is fairness. Clan staff often play on the boards their clan runs, so a board can be set
 * to "only the people running it" (events.owner_only). Then the staff who don't run it see it the way
 * a member does: no Manage, no Edit, no tiles hidden from staff, and the board's admin APIs refuse
 * them (refuseKeptOff). The people running it are its owner, the clan's owner, and anyone named on
 * this board as a tile editor or treasurer.
 */


/**
 * Staff kept off this board by its fairness switch. False when the switch is off, for whoever runs it,
 * and for anyone named on this board (a tile editor or treasurer here is helping run it).
 */
export async function keptOffBoard(user: BoardViewer | null | undefined, event: OwnedBoard): Promise<boolean> {
  if (!user || !event.ownerOnly) return false;
  if (runsBoard(user, event)) return false;
  const grant = await db.query.eventEditors.findFirst({
    where: and(eq(eventEditors.eventId, event.id), eq(eventEditors.userId, user.userId)),
    columns: { id: true },
  });
  return !grant;
}

export const KEPT_OFF_ERROR = 'Only the people running this board can change it. You see it the way members do.';

/** The board's owner for display: the named one, or the clan's owner standing in. */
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

/** The clan's admins (and its owner): who a board can be handed to. */
export async function boardOwnerCandidates(clanId: number): Promise<{ userId: number; name: string }[]> {
  const rows = await db
    .select({ userId: users.id, displayName: users.displayName, discordUsername: users.discordUsername })
    .from(clanStaff)
    .innerJoin(users, eq(users.id, clanStaff.userId))
    .where(and(eq(clanStaff.clanId, clanId), inArray(clanStaff.role, ['owner', 'admin'])))
    .orderBy(asc(users.displayName));
  return rows.map((r) => ({ userId: r.userId, name: r.displayName || r.discordUsername || `User ${r.userId}` }));
}
