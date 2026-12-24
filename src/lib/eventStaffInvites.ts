import crypto from 'crypto';
import { and, desc, eq, gt, isNull } from 'drizzle-orm';

import { db } from '@/db';
import { eventStaffInvites } from '@/db/schema';
import { isBannedFromClan } from '@/lib/clanBans';
import { grantEventEditor, type BoardRole } from '@/lib/eventEditors';
import { inviteState, STAFF_INVITE_DAYS } from '@/lib/eventStaffInviteRules';
import { personOf } from '@/lib/roster';
import { generateInviteToken, isWellFormedToken } from '@/lib/teamInvites';

/**
 * Handing a board job to somebody outside the clan.
 *
 * The admin makes a link for one job, sends it to that person themselves, and whoever opens it signs in
 * and takes the job. One use, a week to use it, and it can be turned off until then. It grants exactly
 * what adding somebody by name does (lib/eventEditors grantEventEditor): one job on one board.
 */

export interface OpenStaffInvite {
  id: number;
  role: BoardRole;
  path: string;
  expiresAt: string;
}

export const staffInvitePath = (eventId: number, token: string) => `/events/${eventId}/staff-invite/${token}`;

/** The links on this event somebody could still use, newest first. */
export async function openStaffInvites(eventId: number, now = new Date()): Promise<OpenStaffInvite[]> {
  const rows = await db
    .select()
    .from(eventStaffInvites)
    .where(and(
      eq(eventStaffInvites.eventId, eventId),
      isNull(eventStaffInvites.usedAt),
      isNull(eventStaffInvites.revokedAt),
      gt(eventStaffInvites.expiresAt, now.toISOString()),
    ))
    .orderBy(desc(eventStaffInvites.id));
  return rows.map((r) => ({ id: r.id, role: r.role as BoardRole, path: staffInvitePath(eventId, r.token), expiresAt: r.expiresAt }));
}

export async function createStaffInvite(eventId: number, role: BoardRole, byUserId: number | null): Promise<void> {
  const now = Date.now();
  await db.insert(eventStaffInvites).values({
    token: generateInviteToken((n) => crypto.randomBytes(n)),
    eventId,
    role,
    expiresAt: new Date(now + STAFF_INVITE_DAYS * 86_400_000).toISOString(),
    createdByUserId: byUserId,
    createdAt: new Date(now).toISOString(),
  });
}

/** Turn a link off. False when it is not this event's, or is already used or off. */
export async function revokeStaffInvite(eventId: number, id: number): Promise<boolean> {
  const done = await db
    .update(eventStaffInvites)
    .set({ revokedAt: new Date().toISOString() })
    .where(and(eq(eventStaffInvites.id, id), eq(eventStaffInvites.eventId, eventId), isNull(eventStaffInvites.usedAt), isNull(eventStaffInvites.revokedAt)))
    .returning({ id: eventStaffInvites.id });
  return done.length > 0;
}

export async function staffInviteByToken(eventId: number, token: string) {
  if (!isWellFormedToken(token)) return null;
  const row = await db.query.eventStaffInvites.findFirst({ where: and(eq(eventStaffInvites.token, token), eq(eventStaffInvites.eventId, eventId)) });
  return row ?? null;
}

export type AcceptResult = { ok: true; role: BoardRole } | { ok: false; error: string; status: number };

/** Take the job. The link is spent in one step, so two people opening it together cannot both get in. */
export async function acceptStaffInvite(event: { id: number; clanId: number }, token: string, userId: number): Promise<AcceptResult> {
  const invite = await staffInviteByToken(event.id, token);
  const state = inviteState(invite, Date.now());
  if (!invite || !state.ok) return { ok: false, error: state.ok ? 'Not found' : state.message, status: 410 };
  if (await isBannedFromClan(event.clanId, await personOf(userId))) {
    return { ok: false, error: 'This clan has barred you.', status: 403 };
  }
  const now = new Date().toISOString();
  const spent = await db
    .update(eventStaffInvites)
    .set({ usedAt: now, usedByUserId: userId })
    .where(and(eq(eventStaffInvites.id, invite.id), isNull(eventStaffInvites.usedAt), isNull(eventStaffInvites.revokedAt), gt(eventStaffInvites.expiresAt, now)))
    .returning({ id: eventStaffInvites.id });
  if (spent.length === 0) return { ok: false, error: 'This link was just used. Ask for a new one.', status: 410 };
  const role: BoardRole = invite.role === 'treasurer' ? 'treasurer' : 'editor';
  await grantEventEditor(event.id, userId, invite.createdByUserId, role);
  return { ok: true, role };
}
