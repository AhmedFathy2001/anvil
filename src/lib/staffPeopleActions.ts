// What Anvil staff do to one person beyond a ban, a merge or a platform role (/staff/people/[id]):
// end their sessions, and ask Discord for their name now.

import { eq, sql } from 'drizzle-orm';

import { db } from '@/db';
import { clanAuditLog, users } from '@/db/schema';
import { hasPlatformRole, type PlatformRole } from '@/lib/clanRoles';
import { refreshOneDiscordIdentity } from '@/lib/discordIdentityRefresh';
import { CAN_GRANT } from '@/lib/platformAccess';

export type PersonActionResult<T> = ({ ok: true } & T) | { ok: false; error: string; status: number };

/** End every website session of a person's logins. Their plugin link is separate and stays. */
export async function signOutEverywhere(input: { playerId: number; reason: string; actor: { userId: number; role: PlatformRole } }): Promise<PersonActionResult<{ logins: number }>> {
  const reason = input.reason.trim().slice(0, 500);
  if (!reason) return { ok: false, error: 'Say why. It is kept in the operator log.', status: 400 };
  const logins = await db.select({ id: users.id, platformRole: users.platformRole }).from(users).where(eq(users.playerId, input.playerId));
  if (!logins.length) return { ok: false, error: 'They have never signed in.', status: 409 };
  // As with a ban: only root acts on another operator.
  const operator = logins.some((l) => (l.platformRole ?? 'none') !== 'none' && l.id !== input.actor.userId);
  if (operator && !hasPlatformRole(input.actor.role, CAN_GRANT)) return { ok: false, error: 'Only root can sign out a member of platform staff.', status: 403 };
  await db.update(users).set({ sessionVersion: sql`${users.sessionVersion} + 1` }).where(eq(users.playerId, input.playerId));
  await db.insert(clanAuditLog).values({ clanId: null, eventType: 'platform_signed_out', actorUserId: input.actor.userId, newValue: JSON.stringify({ playerId: input.playerId }), notes: reason });
  return { ok: true, logins: logins.length };
}

/** Ask Discord what each of their logins is called now, and store it. */
export async function checkDiscordName(playerId: number): Promise<PersonActionResult<{ name: string; renamed: boolean }>> {
  const logins = await db.select({ id: users.id }).from(users).where(eq(users.playerId, playerId)).orderBy(users.id);
  if (!logins.length) return { ok: false, error: 'They have never signed in, so there is no Discord name to check.', status: 409 };
  const answers: { name: string; renamed: boolean }[] = [];
  for (const l of logins) {
    const r = await refreshOneDiscordIdentity(l.id);
    if (r) answers.push(r);
  }
  return answers.length ? { ok: true, name: answers.map((a) => a.name).join(', '), renamed: answers.some((a) => a.renamed) } : { ok: false, error: 'Discord gave no answer. Try again in a minute.', status: 502 };
}
