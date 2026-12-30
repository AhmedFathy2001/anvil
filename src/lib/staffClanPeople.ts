// Anvil staff changing who runs ONE clan, and barring someone from it (/staff/clans/[id], People).
//
// Normally a clan's own business. This is for when the clan cannot do it itself (a vanished owner, an
// admin gone wrong), so every change needs a reason, is in the clan's own log, and the clan's owner is
// told with that reason. Three things it will not do:
//   - touch the owner: ownership only moves through lib/ownershipTransfers;
//   - give the acting staff member a role: borrowed access is lib/actAs, which expires;
//   - reach someone who is neither on the clan's roster nor its staff.

import { and, eq, inArray, ne } from 'drizzle-orm';

import { db } from '@/db';
import { clanAuditLog, clanStaff, eventEditors, events, hosts, players, userNotices, users } from '@/db/schema';
import { banFromClan, isBannedFromClan, liftClanBan } from '@/lib/clanBans';
import { hasClanPresence } from '@/lib/clanGrants';
import { clanPathOf } from '@/lib/clanScopedPaths';
import { log } from '@/lib/logger';

export const STAFF_SETTABLE_ROLES = ['admin', 'treasurer', 'moderator', 'member'] as const;
export type StaffSettableRole = (typeof STAFF_SETTABLE_ROLES)[number];

const NOTICE_KIND = 'staff_clan_change';
const REASON_MAX = 500;

/** Swappable so a test can see what would be DMed, without Discord. */
export const staffClanDeps = {
  dm: async (userId: number, msg: { title: string; description: string }, path: string, clanId: number): Promise<boolean> => {
    const { discordDm } = await import('@/lib/ownershipClaims');
    // Names a person and why: only Anvil's bot or this clan's own may carry it, never another clan's.
    return discordDm(userId, msg, path, clanId);
  },
};

export type StaffClanResult = { ok: true; ownerTold: boolean } | { ok: false; error: string; status: 400 | 403 | 404 | 409 };

const fail = (error: string, status: 400 | 403 | 404 | 409): StaffClanResult => ({ ok: false, error, status });

async function clanRow(clanId: number) {
  return db.query.hosts.findFirst({ where: eq(hosts.id, clanId), columns: { id: true, name: true, slug: true, kind: true } });
}

/**
 * An in-site notice to the clan's owner, plus a best-effort DM. False when there is nobody to tell: no
 * owner, or the owner is the one acting. Never throws: the change it reports has already been made.
 */
async function tellOwner(clan: { id: number; slug: string; kind: string }, actorUserId: number, msg: { title: string; description: string }): Promise<boolean> {
  try {
    const owner = await db.query.clanStaff.findFirst({ where: and(eq(clanStaff.clanId, clan.id), eq(clanStaff.role, 'owner')), columns: { userId: true } });
    if (!owner || owner.userId === actorUserId) return false;
    await db.insert(userNotices).values({ userId: owner.userId, kind: NOTICE_KIND, refId: clan.id, title: msg.title, body: msg.description, createdAt: new Date().toISOString() });
    staffClanDeps.dm(owner.userId, msg, clanPathOf(clan, '/admin/people/staff'), clan.id).catch(() => false);
    return true;
  } catch (err) {
    log.warn('staff-clan.tell-owner-failed', { clanId: clan.id }, err);
    return false;
  }
}

const aRole = (role: string) => (role === 'member' ? 'an ordinary member' : role === 'admin' ? 'an admin' : `a ${role}`);

/** Set someone's role in one clan, with a reason. The clan's owner is told. */
export async function staffSetClanRole(input: { clanId: number; userId: number; role: string; reason: string; actorUserId: number }): Promise<StaffClanResult> {
  const { clanId, userId, actorUserId } = input;
  const role = STAFF_SETTABLE_ROLES.find((r) => r === input.role);
  if (!role) return fail('Pick admin, treasurer, moderator or member.', 400);
  const reason = input.reason.trim().slice(0, REASON_MAX);
  if (!reason) return fail('Say why. The clan sees it.', 400);

  const clan = await clanRow(clanId);
  if (!clan) return fail('Not found', 404);
  const target = await db.query.users.findFirst({ where: eq(users.id, userId), columns: { id: true, displayName: true, playerId: true } });
  // Yourself is the PERSON, not the login: a second login of the actor's is the actor.
  const actor = await db.query.users.findFirst({ where: eq(users.id, actorUserId), columns: { playerId: true } });
  if (userId === actorUserId || (target?.playerId != null && target.playerId === actor?.playerId)) {
    return fail('You cannot set your own role. Step in as admin instead: that access ends by itself.', 403);
  }
  if (!target || !(await hasClanPresence(clanId, userId))) return fail('They are not in this clan.', 404);
  if (role !== 'member') {
    if (await isBannedFromClan(clanId, target.playerId)) return fail('They are banned from this clan. Lift the ban first.', 409);
    const person = target.playerId != null ? await db.query.players.findFirst({ where: eq(players.id, target.playerId), columns: { banned: true } }) : null;
    if (person?.banned) return fail('They are banned from Anvil.', 409);
  }

  const name = target.displayName ?? `login ${userId}`;
  const done = await db.transaction(async (tx) => {
    const [before] = await tx.select().from(clanStaff).where(and(eq(clanStaff.clanId, clanId), eq(clanStaff.userId, userId))).for('update');
    const was = before?.role ?? 'member';
    if (was === 'owner') return fail('They own this clan. Change the owner first.', 409);
    if (was === role) return fail(`They are already ${aRole(role)} here.`, 409);
    // Down to member means no staff access at all, so the board and guide permissions go too.
    const set = { role, editorScope: 'all', treasurerScope: 'all', ...(role === 'member' ? { canEditTiles: false, canEditGuides: false, canCreateEvents: false, canEditSettings: false, canPayPlan: false } : {}) };
    const [row] = await tx
      .insert(clanStaff)
      .values({ clanId, userId, ...set })
      // The owner's row never moves here, even if ownership landed on them a moment ago.
      .onConflictDoUpdate({ target: [clanStaff.clanId, clanStaff.userId], set, setWhere: ne(clanStaff.role, 'owner') })
      .returning({ id: clanStaff.id });
    if (!row) return fail('They own this clan. Change the owner first.', 409);
    // As the clan's own role change does: single-board grants here end with the role they came with.
    await tx
      .delete(eventEditors)
      .where(and(eq(eventEditors.userId, userId), inArray(eventEditors.eventId, tx.select({ id: events.id }).from(events).where(eq(events.clanId, clanId)))));
    // Not best-effort: the clan being able to see it is what makes this allowed at all.
    await tx.insert(clanAuditLog).values({
      clanId,
      eventType: 'platform_clan_role_set',
      actorUserId,
      oldValue: JSON.stringify({ userId, playerId: target.playerId, role: was }),
      newValue: JSON.stringify({ userId, playerId: target.playerId, role }),
      notes: `${name}: ${was} to ${role}. ${reason}`,
    });
    return null;
  });
  if (done) return done;

  const ownerTold = await tellOwner(clan, actorUserId, {
    title: `Anvil staff changed a role in ${clan.name}`,
    description: `${name} is now ${aRole(role)} of ${clan.name}. Reason: ${reason}`,
  });
  return { ok: true, ownerTold };
}

/** Bar a person from one clan, or lift it, with a reason. The clan's owner is told. */
export async function staffClanBan(input: { clanId: number; playerId: number; banned: boolean; reason: string; actorUserId: number }): Promise<StaffClanResult> {
  const { clanId, playerId, actorUserId } = input;
  const reason = input.reason.trim().slice(0, REASON_MAX);
  if (!reason) return fail('Say why. The clan sees it.', 400);
  const clan = await clanRow(clanId);
  if (!clan) return fail('Not found', 404);
  // clan_bans belongs to the clan half (clan_details), which a creator space does not have.
  if (clan.kind === 'creator') return fail('A creator space has no roster to ban from.', 400);
  const person = await db.query.players.findFirst({ where: eq(players.id, playerId), columns: { displayName: true } });
  if (!person) return fail('Not found', 404);
  const name = person.displayName ?? `person ${playerId}`;

  if (input.banned) {
    const logins = await db.select({ id: users.id }).from(users).where(eq(users.playerId, playerId));
    if (logins.some((l) => l.id === actorUserId)) return fail('You cannot ban yourself.', 403);
    const res = await banFromClan({ clanId, playerId, reason, byUserId: actorUserId });
    if (!res.ok) return fail(res.error, 409);
  } else if (!(await liftClanBan(clanId, playerId, actorUserId))) {
    return fail('They are not banned from this clan.', 409);
  }

  await db.insert(clanAuditLog).values({
    clanId,
    eventType: input.banned ? 'platform_clan_banned' : 'platform_clan_unbanned',
    actorUserId,
    newValue: JSON.stringify({ playerId }),
    notes: `${name}. ${reason}`,
  });
  const ownerTold = await tellOwner(clan, actorUserId, {
    title: input.banned ? `Anvil staff banned someone from ${clan.name}` : `Anvil staff lifted a ban in ${clan.name}`,
    description: `${name} ${input.banned ? `is banned from ${clan.name}` : `can join ${clan.name} again`}. Reason: ${reason}`,
  });
  return { ok: true, ownerTold };
}
