// Platform staff correcting a clan's board from /staff/boards/<id> — the reads and writes (the rules
// are lib/staffBoardEditRules).
//
// NOT A NEW WAY TO CHANGE A BOARD. Every change goes through the very function the clan's own admin
// screens use: a credit's amount through lib/submissionAmount, a removal through lib/submissionRemoval,
// a done/not-done through lib/completionToggle, a tile through the tiles PUT route (which takes the
// operator through `staffBoardEditor` below). What this file adds is WHO (a live platform role, on the
// apex, never on a clan's address) and the TRAIL: each change is one row in the staff access log and
// one entry in the clan's own audit log, so a clan's admins always see that Anvil staff changed their
// board, what, and why. Nothing here is silent.

import { eq } from 'drizzle-orm';
import { NextResponse } from 'next/server';

import { db } from '@/db';
import { clanAuditLog, events, users } from '@/db/schema';
import type { UserPayload } from '@/lib/auth';
import { eventEditLocked } from '@/lib/eventLock';
import { isLabClan } from '@/lib/lab';
import { log } from '@/lib/logger';
import { CAN_WRITE, platformActor, type PlatformActor } from '@/lib/platformAccess';
import { logStaffAccess } from '@/lib/staffAccess';
import { STAFF_LOCK_ERROR, staffLockDecision, staffSignature, type StaffLockDecision } from '@/lib/staffBoardEditRules';

export interface StaffBoardEditor {
  actor: PlatformActor;
  event: typeof events.$inferSelect;
  /** How the clan reads them: "Name (Anvil staff)". */
  signature: string;
  /**
   * The operator in the shape the clan's tile routes take an editor in: admin for the length of the
   * request on this one board, so the admin-only parts of a tile save (live-event override, reveal)
   * behave as they do for the clan's own admin. Never stored, never in a cookie.
   */
  editor: UserPayload;
}

/**
 * The caller as platform staff who may change this event's board, or null.
 *
 * Null for support (read-only), for anyone on a clan's address (platformActor is apex-only: on a clan
 * host the clan's own rules answer), for an unknown event, and for the lab's boards (the lab has its
 * own controls, /staff/lab).
 */
export async function staffBoardEditor(eventId: number): Promise<StaffBoardEditor | null> {
  if (!Number.isInteger(eventId) || eventId <= 0) return null;
  const actor = await platformActor(CAN_WRITE);
  if (!actor) return null;
  // clan-scope: global -- platform staff, reaching any clan's board; the event row names its clan.
  const event = await db.query.events.findFirst({ where: eq(events.id, eventId) });
  if (!event || (await isLabClan(event.clanId))) return null;
  const row = await db.query.users.findFirst({ where: eq(users.id, actor.user.userId), columns: { displayName: true } });
  return {
    actor,
    event,
    signature: staffSignature(row?.displayName || actor.user.username),
    editor: { ...actor.user, role: 'admin', canEditTiles: true, editorScope: 'all' },
  };
}

/**
 * The finished-event lock, for staff: refused unless the request confirms the override, in which
 * case it goes ahead and the caller writes "lock overridden" into both trails.
 */
export function staffLockGate(
  event: Parameters<typeof eventEditLocked>[0],
  override: unknown,
): { decision: StaffLockDecision; response: NextResponse | null } {
  const decision = staffLockDecision(eventEditLocked(event), override);
  return {
    decision,
    response: decision === 'blocked' ? NextResponse.json({ error: STAFF_LOCK_ERROR, locked: true, staffOverride: true }, { status: 409 }) : null,
  };
}

/**
 * Write one staff change into both trails: the staff access log (/staff/audit) and the clan's own
 * audit log (/admin/clan/audit), which is how the clan's admins see it. The clan entry is awaited:
 * a change the clan cannot see is the thing this whole path exists to avoid. A failure is logged
 * loudly rather than thrown, because the board change it describes has already been made.
 */
export async function recordStaffBoardEdit(opts: {
  editor: Pick<StaffBoardEditor, 'actor' | 'event' | 'signature'>;
  /** The change in words (describeStaffChange). */
  line: string;
  /** What changed, structured, for the clan's audit row. */
  detail: Record<string, unknown>;
}): Promise<void> {
  const { actor, event, signature } = opts.editor;
  await logStaffAccess(actor.user.userId, { kind: 'clan_board_edit', clanId: event.clanId, term: `#${event.id} ${event.name}: ${opts.line}` });
  try {
    await db.insert(clanAuditLog).values({
      clanId: event.clanId,
      eventType: 'platform_board_edit',
      actorUserId: actor.user.userId,
      newValue: JSON.stringify({ subject: event.name, eventId: event.id, by: signature, ...opts.detail }),
      notes: `${signature}: ${opts.line}`.slice(0, 1000),
    });
  } catch (err) {
    log.error('staff-board-edit.clan-audit-failed', { eventId: event.id, clanId: event.clanId }, err);
  }
}
