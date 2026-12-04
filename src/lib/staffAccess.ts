// Platform staff views, written down (rules in lib/staffAccessRules).
//
// Every staff look at a clan roster, a person's page or an RSN search is one row in staff_access_log:
// who, what, when. Read back on /staff/audit and, for root, on the person page ("who looked").

import { and, desc, eq, gte, isNull, sql, type SQL } from 'drizzle-orm';

import { db } from '@/db';
import { clans, players, staffAccessLog, users } from '@/db/schema';
import { log } from '@/lib/logger';
import { ACCESS_DEDUPE_MS, isStaffWriteKind, shouldLogAccess, storedTerm, type AccessTarget, type StaffAccessKind } from '@/lib/staffAccessRules';

/**
 * Write one staff view, unless the same staff member logged the same target within the window. Never
 * throws: a failed write is logged, and the page still renders (the read is not worth losing over it,
 * but the failure is visible in the logs).
 */
export async function logStaffAccess(actorUserId: number, target: AccessTarget, nowMs: number = Date.now()): Promise<void> {
  const term = storedTerm(target.kind, target.term);
  try {
    // A change (STAFF_WRITE_KINDS) is always its own row: two edits are two edits, not one look.
    if (!isStaffWriteKind(target.kind)) {
      const since = new Date(nowMs - ACCESS_DEDUPE_MS);
      const [last] = await db
        .select({ at: staffAccessLog.at })
        .from(staffAccessLog)
        .where(
          and(
            eq(staffAccessLog.actorUserId, actorUserId),
            eq(staffAccessLog.kind, target.kind),
            target.clanId != null ? eq(staffAccessLog.clanId, target.clanId) : isNull(staffAccessLog.clanId),
            target.playerId != null ? eq(staffAccessLog.playerId, target.playerId) : isNull(staffAccessLog.playerId),
            term != null ? eq(staffAccessLog.term, term) : isNull(staffAccessLog.term),
            gte(staffAccessLog.at, since),
          ),
        )
        .orderBy(desc(staffAccessLog.at))
        .limit(1);
      if (!shouldLogAccess(last ? last.at.getTime() : null, nowMs)) return;
    }
    await db.insert(staffAccessLog).values({
      actorUserId,
      kind: target.kind,
      clanId: target.clanId ?? null,
      playerId: target.playerId ?? null,
      term,
      at: new Date(nowMs),
    });
  } catch (err) {
    log.warn('staff-access.log-failed', { kind: target.kind, clanId: target.clanId ?? null, playerId: target.playerId ?? null }, err);
  }
}

export interface StaffAccessRow {
  id: number;
  at: Date;
  kind: StaffAccessKind;
  actorUserId: number | null;
  actor: string | null;
  clan: { id: number; name: string } | null;
  person: { id: number; name: string | null } | null;
  term: string | null;
}

export interface StaffAccessFilters {
  actorUserId?: number | null;
  kind?: StaffAccessKind | null;
  clanId?: number | null;
  playerId?: number | null;
}

/** Staff views, newest first, optionally narrowed to one staff member, kind or target. */
export async function staffAccessRows(limit = 200, f: StaffAccessFilters = {}): Promise<StaffAccessRow[]> {
  const where: SQL[] = [];
  if (f.actorUserId) where.push(eq(staffAccessLog.actorUserId, f.actorUserId));
  if (f.kind) where.push(eq(staffAccessLog.kind, f.kind));
  if (f.clanId) where.push(eq(staffAccessLog.clanId, f.clanId));
  if (f.playerId) where.push(eq(staffAccessLog.playerId, f.playerId));
  // clan-scope: global -- the platform's own record of staff looking across every clan.
  const rows = await db
    .select({
      id: staffAccessLog.id,
      at: staffAccessLog.at,
      kind: staffAccessLog.kind,
      actorUserId: staffAccessLog.actorUserId,
      actor: users.displayName,
      clanId: clans.id,
      clanName: clans.name,
      playerId: players.id,
      playerName: players.displayName,
      term: staffAccessLog.term,
    })
    .from(staffAccessLog)
    .leftJoin(users, eq(users.id, staffAccessLog.actorUserId))
    .leftJoin(clans, eq(clans.id, staffAccessLog.clanId))
    .leftJoin(players, eq(players.id, staffAccessLog.playerId))
    .where(where.length ? and(...where) : sql`true`)
    .orderBy(desc(staffAccessLog.at), desc(staffAccessLog.id))
    .limit(Math.min(Math.max(limit, 1), 500));
  return rows.map((r) => ({
    id: r.id,
    at: r.at,
    kind: r.kind as StaffAccessKind,
    actorUserId: r.actorUserId,
    actor: r.actor,
    clan: r.clanId != null ? { id: r.clanId, name: r.clanName ?? '' } : null,
    person: r.playerId != null ? { id: r.playerId, name: r.playerName } : null,
    term: r.term,
  }));
}

/** The staff members who have logged views, for the audit filter. */
export async function staffAccessActors(): Promise<{ userId: number; name: string }[]> {
  const rows = await db
    .selectDistinct({ userId: staffAccessLog.actorUserId, name: users.displayName })
    .from(staffAccessLog)
    .innerJoin(users, eq(users.id, staffAccessLog.actorUserId));
  return rows
    .filter((r): r is { userId: number; name: string } => r.userId != null)
    .sort((a, b) => a.name.localeCompare(b.name));
}
