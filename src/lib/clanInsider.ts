// The reads behind lib/rosterVisibility: is this viewer inside the clan, and which of its seated
// characters belong to someone banned from the platform?

import { and, eq, isNull, not } from 'drizzle-orm';

import { db } from '@/db';
import { accounts, clanMemberships, players, users } from '@/db/schema';
import { verifyUser } from '@/lib/auth';
import { ownerNotBanned } from '@/lib/bannedPeople';
import { clanGrant } from '@/lib/clanGrants';
import { viewerMemberIds } from '@/lib/competitionView';
import type { Viewer } from '@/lib/memberRoster';
import { hiddenNameSet } from '@/lib/rosterVisibility';
import { isErasedStandIn } from '@/lib/erasedCharacters';
import { outsiderMayName } from '@/lib/hiscoresMembers';
import { unclaimedRosterNames } from '@/lib/hiscoresMembersDb';
import { clanSeat } from '@/lib/seatScope';

/**
 * Is the signed-in viewer inside this clan: a live member or guest seat, a staff grant here, or
 * platform staff? Signed out is always outside.
 */
export async function viewerIsClanInsider(clanId: number): Promise<boolean> {
  return isClanInsider(clanId, await verifyUser());
}

/** The same question for a viewer the caller already knows (null = signed out). */
export async function isClanInsider(clanId: number, viewer: { playerId: number | null; userId: number | null } | null): Promise<boolean> {
  if (!viewer) return false;
  if (viewer.playerId != null && (await viewerMemberIds(clanId, { playerId: viewer.playerId })).length > 0) return true;
  if (viewer.userId == null) return false;
  if (await clanGrant(clanId, viewer.userId)) return true;
  // clan-scope: global -- a platform role is not a clan's.
  const row = await db.query.users.findFirst({ where: eq(users.id, viewer.userId), columns: { platformRole: true } });
  return !!row?.platformRole && row.platformRole !== 'none';
}

/**
 * The same viewer, told apart: a member (or the clan's or the platform's staff), a guest, or anybody
 * else. Everyone but an outsider is an insider by isClanInsider's rule.
 */
export async function clanViewer(clanId: number, viewer: { playerId: number | null; userId: number | null } | null): Promise<Viewer> {
  if (!(await isClanInsider(clanId, viewer))) return 'outsider';
  const kinds =
    viewer!.playerId == null
      ? []
      : await db
          .select({ kind: clanMemberships.kind })
          .from(clanMemberships)
          .innerJoin(accounts, eq(accounts.id, clanMemberships.accountId))
          .where(and(eq(clanMemberships.clanId, clanId), eq(accounts.playerId, viewer!.playerId), isNull(clanMemberships.leftAt), clanSeat()));
  if (kinds.length === 0 || kinds.some((k) => k.kind === 'member')) return 'member';
  // Only guest seats: still a member's view for someone who helps run the clan.
  return (await isClanInsider(clanId, { playerId: null, userId: viewer!.userId })) ? 'member' : 'guest';
}

/** Every live-seated character of this clan whose owner is banned from the platform, as name keys. */
export async function bannedRosterNames(clanId: number): Promise<Set<string>> {
  const rows = await db
    .select({ rsn: accounts.rsn })
    .from(clanMemberships)
    .innerJoin(accounts, eq(accounts.id, clanMemberships.accountId))
    .where(and(eq(clanMemberships.clanId, clanId), isNull(clanMemberships.leftAt), clanSeat(), not(ownerNotBanned)));
  return hiddenNameSet(rows.map((r) => r.rsn));
}

/**
 * The names this viewer must not be shown on this clan's public pages: none for an insider, the
 * banned owners' characters for everyone else. `insider` may be passed when the caller already knows (an
 * image or card rendered for nobody in particular is always an outsider's view).
 */
export async function hiddenNamesForViewer(clanId: number, insider?: boolean): Promise<Set<string>> {
  if (insider ?? (await viewerIsClanInsider(clanId))) return new Set();
  // Roster names not on Anvil yet are the clan's to see (lib/hiscoresMembers "Not public"): nobody
  // outside it is shown them until they join.
  const [banned, notOnAnvil] = await Promise.all([bannedRosterNames(clanId), unclaimedRosterNames(clanId)]);
  for (const k of notOnAnvil) banned.add(k);
  return banned;
}

/**
 * Is this one character's page in this clan closed to the viewer? True when its owner was banned
 * from the platform, it was left behind by an account deletion (lib/erasedCharacters), or nobody has
 * claimed it yet (a roster name read from the hiscores, lib/hiscoresMembers), and the viewer is
 * outside the clan. (Covers a departed seat too, which the
 * roster list above does not carry.)
 */
export async function characterHiddenFromViewer(clanId: number, accountId: number, insider?: boolean): Promise<boolean> {
  // clan-scope: global -- one account's owner's platform ban, read by its id.
  const [row] = await db
    .select({ banned: players.banned, erasedAt: accounts.erasedAt, claimedAt: accounts.claimedAt })
    .from(accounts)
    .innerJoin(players, eq(players.id, accounts.playerId))
    .where(eq(accounts.id, accountId))
    .limit(1);
  if (!row) return false;
  // Not on Anvil yet: seen inside the clan only (lib/hiscoresMembers outsiderMayName).
  const closed = row.banned || isErasedStandIn(row) || !outsiderMayName({ claimed: row.claimedAt != null });
  if (!closed) return false;
  return !(insider ?? (await viewerIsClanInsider(clanId)));
}
