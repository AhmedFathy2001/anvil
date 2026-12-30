// Reading who holds what, in which clan.
//
// Separated from lib/clanRoles so the comparators there stay free of a database import: `atLeast` is
// string arithmetic and should not need a connection, least of all in a test.

import { and, eq } from 'drizzle-orm';

import { db } from '@/db';
import { accounts, clanMemberships, clanStaff, users } from '@/db/schema';
import { atLeast, type ClanRole, type PlatformRole } from '@/lib/clanRoles';
import { clanSeat } from '@/lib/seatScope';

export interface ClanGrant {
  clanId: number;
  userId: number;
  role: ClanRole;
  canEditTiles: boolean;
  /** Guide authoring (lib/guideAccess). Admins hold it implicitly; any other seat by the flag. */
  canEditGuides: boolean;
  /** May start a new event. Admins hold it implicitly; others by the flag, and only beside clan-wide tile editing. */
  canCreateEvents: boolean;
  /** May change every event's settings here (lib/eventSettingsAccess). Admins hold it implicitly. */
  canEditSettings: boolean;
  editorScope: 'all' | 'assigned';
  // Per clan, like every other authority field — see the note on clan_staff.treasurer_scope.
  treasurerScope: 'all' | 'assigned';
  isOwner: boolean;
}

/**
 * What this person may do in this clan. Null when they hold no grant here — which is the common
 * case and is not an error: most people are members of one clan and strangers to every other.
 */
export async function clanGrant(clanId: number, userId: number): Promise<ClanGrant | null> {
  const row = await db.query.clanStaff.findFirst({
    where: and(eq(clanStaff.clanId, clanId), eq(clanStaff.userId, userId)),
  });
  if (!row) return null;
  const role = (row.role as ClanRole) ?? 'member';
  return {
    clanId,
    userId,
    role,
    // An admin authors tiles implicitly; the flag is for granting it to lower tiers.
    //
    // So does an 'editor'. That role is only ever written by a board grant (lib/eventEditors), and
    // authoring is the whole of it — but the grant leaves the flag false, and read from the flag alone
    // a board editor held nothing: the /admin shell sent them home before they reached the board.
    // Their SCOPE still comes from editorScope, so this widens nothing past the boards they hold.
    // Read off the row, not `role`: ClanRole ranks tiers, and 'editor' is not one.
    canEditTiles: row.canEditTiles || atLeast(role, 'admin') || row.role === 'editor',
    // Any tier, a plain member included — "our Wintertodt writer" needs no moderator powers.
    canEditGuides: atLeast(role, 'admin') || row.canEditGuides,
    canCreateEvents: atLeast(role, 'admin') || (row.canCreateEvents && row.canEditTiles && row.editorScope !== 'assigned'),
    canEditSettings: atLeast(role, 'admin') || row.canEditSettings,
    editorScope: (row.editorScope as 'all' | 'assigned') ?? 'all',
    treasurerScope: (row.treasurerScope as 'all' | 'assigned') ?? 'all',
    isOwner: role === 'owner',
  };
}

/** True when the person holds at least `min` in this clan. */
export async function hasClanRole(clanId: number, userId: number, min: ClanRole): Promise<boolean> {
  const grant = await clanGrant(clanId, userId);
  return grant != null && atLeast(grant.role, min);
}

/**
 * Whether this person has a presence in this clan: a staff grant, or a roster seat (current or past)
 * on one of their characters. The same test lib/identity uses to scope the people list — a clan
 * admin may only act on people that list could show them, never on an arbitrary user id.
 */
export async function hasClanPresence(clanId: number, userId: number): Promise<boolean> {
  if (await clanGrant(clanId, userId)) return true;
  const [seat] = await db
    .select({ id: clanMemberships.id })
    .from(users)
    .innerJoin(accounts, eq(accounts.playerId, users.playerId))
    // A member or guest seat; an event player's seat is no presence in the clan (lib/identity agrees).
    .innerJoin(clanMemberships, and(eq(clanMemberships.accountId, accounts.id), eq(clanMemberships.clanId, clanId), clanSeat()))
    .where(eq(users.id, userId))
    .limit(1);
  return seat != null;
}

/** The caller's platform role, read live from the row rather than trusted from a session. */
export async function platformRoleOf(userId: number): Promise<PlatformRole> {
  const row = await db.query.users.findFirst({ where: eq(users.id, userId) });
  return ((row?.platformRole as PlatformRole) ?? 'none');
}
