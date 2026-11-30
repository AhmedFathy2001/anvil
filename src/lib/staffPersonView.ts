// The rest of a person's page for platform staff (/staff/people/[id]), on top of lib/platformView
// personDetail (logins, characters, clans, Supporter history). Read-only; the page logs the view.
//
//   events     boards and weeklies their characters were entered in
//   clips      how many, by status, with the latest few
//   reports    character reports about their characters, and the ones they filed
//   bans       clan bans (current and lifted); the platform ban is on personDetail
//   actions    what platform staff did to them (the operator log rows that name this person)

import { and, desc, eq, inArray, or, sql } from 'drizzle-orm';

import { db } from '@/db';
import {
  accounts,
  characterReports,
  clanAuditLog,
  clanBans,
  clanMemberships,
  clans,
  clips,
  eventParticipants,
  events,
  users,
  weeklyCompetitions,
  weeklyParticipants,
} from '@/db/schema';

export interface StaffPersonExtras {
  events: { kind: 'board' | 'weekly'; id: number; name: string; clanId: number; clanName: string; rsn: string; at: string | null }[];
  clips: { total: number; byStatus: Record<string, number>; latest: { id: number; status: string; at: Date; clanName: string | null; removed: boolean }[] };
  reportsAbout: { id: number; rsn: string; kind: string; status: string; createdAt: string; clanName: string | null }[];
  reportsFiled: { id: number; rsn: string; kind: string; status: string; createdAt: string }[];
  bans: { clanId: number; clanName: string; reason: string | null; bannedAt: string; liftedAt: string | null; by: string | null }[];
  actions: { id: number; at: string; eventType: string; actor: string | null; notes: string | null }[];
}

export async function staffPersonExtras(playerId: number, userId: number | null): Promise<StaffPersonExtras> {
  // clan-scope: global -- one person across every clan is the subject of this page.
  const accts = await db.select({ id: accounts.id, rsn: accounts.rsn, norm: accounts.rsnNormalized }).from(accounts).where(eq(accounts.playerId, playerId));
  const accountIds = accts.map((a) => a.id);
  const rsnOf = new Map(accts.map((a) => [a.id, a.rsn]));
  const none = <T,>(): Promise<T[]> => Promise.resolve([]);

  // clan-scope: global -- one person's seats in every clan.
  const seatIds = accountIds.length
    ? (await db.select({ id: clanMemberships.id, accountId: clanMemberships.accountId }).from(clanMemberships).where(inArray(clanMemberships.accountId, accountIds)))
    : [];
  const seatAccount = new Map(seatIds.map((s) => [s.id, s.accountId]));

  // The operator log names a person in its JSON: `"playerId":12` (bans, roles) or `"userId":7`.
  const pidRe = `"playerId":\\s*${playerId}([^0-9]|$)`;
  const uidRe = userId != null ? `"userId":\\s*${userId}([^0-9]|$)` : null;

  const [boards, weeklies, clipRows, about, filed, bans, actions] = await Promise.all([
    accountIds.length
      ? db
          .select({ id: events.id, name: events.name, clanId: clans.id, clanName: clans.name, accountId: eventParticipants.accountId, at: events.startDate })
          .from(eventParticipants)
          .innerJoin(events, eq(events.id, eventParticipants.eventId))
          .innerJoin(clans, eq(clans.id, events.clanId))
          .where(inArray(eventParticipants.accountId, accountIds))
          .orderBy(desc(events.id))
          .limit(100)
      : none<{ id: number; name: string; clanId: number; clanName: string; accountId: number | null; at: string | null }>(),
    seatIds.length || accts.length
      ? db
          .select({ id: weeklyCompetitions.id, name: weeklyCompetitions.title, clanId: clans.id, clanName: clans.name, seatId: weeklyParticipants.clanMemberId, rsn: weeklyParticipants.rsn, at: weeklyCompetitions.startDate })
          .from(weeklyParticipants)
          .innerJoin(weeklyCompetitions, eq(weeklyCompetitions.id, weeklyParticipants.competitionId))
          .innerJoin(clans, eq(clans.id, weeklyCompetitions.clanId))
          .where(
            or(
              seatIds.length ? inArray(weeklyParticipants.clanMemberId, seatIds.map((s) => s.id)) : sql`false`,
              accts.length ? inArray(weeklyParticipants.rsnNormalized, accts.map((a) => a.norm)) : sql`false`,
            ),
          )
          .orderBy(desc(weeklyCompetitions.id))
          .limit(100)
      : none<{ id: number; name: string; clanId: number; clanName: string; seatId: number | null; rsn: string; at: string }>(),
    accountIds.length
      ? db
          .select({ id: clips.id, status: clips.status, at: clips.createdAt, clanName: clans.name, removedAt: clips.removedAt })
          .from(clips)
          .leftJoin(clans, eq(clans.id, clips.clanId))
          .where(inArray(clips.accountId, accountIds))
          .orderBy(desc(clips.createdAt))
          .limit(500)
      : none<{ id: number; status: string; at: Date; clanName: string | null; removedAt: Date | null }>(),
    accountIds.length
      ? db
          .select({ id: characterReports.id, accountId: characterReports.accountId, kind: characterReports.kind, status: characterReports.status, createdAt: characterReports.createdAt, clanName: clans.name })
          .from(characterReports)
          .leftJoin(clans, eq(clans.id, characterReports.clanId))
          .where(inArray(characterReports.accountId, accountIds))
          .orderBy(desc(characterReports.id))
          .limit(50)
      : none<{ id: number; accountId: number; kind: string; status: string; createdAt: string; clanName: string | null }>(),
    userId != null
      ? db
          .select({ id: characterReports.id, rsn: accounts.rsn, kind: characterReports.kind, status: characterReports.status, createdAt: characterReports.createdAt })
          .from(characterReports)
          .innerJoin(accounts, eq(accounts.id, characterReports.accountId))
          .where(eq(characterReports.reportedByUserId, userId))
          .orderBy(desc(characterReports.id))
          .limit(50)
      : none<{ id: number; rsn: string; kind: string; status: string; createdAt: string }>(),
    db
      .select({ clanId: clans.id, clanName: clans.name, reason: clanBans.reason, bannedAt: clanBans.bannedAt, liftedAt: clanBans.liftedAt, by: users.displayName })
      .from(clanBans)
      .innerJoin(clans, eq(clans.id, clanBans.clanId))
      .leftJoin(users, eq(users.id, clanBans.bannedByUserId))
      .where(eq(clanBans.playerId, playerId))
      .orderBy(desc(clanBans.bannedAt)),
    db
      .select({ id: clanAuditLog.id, at: clanAuditLog.occurredAt, eventType: clanAuditLog.eventType, actor: users.displayName, notes: clanAuditLog.notes })
      .from(clanAuditLog)
      .leftJoin(users, eq(users.id, clanAuditLog.actorUserId))
      .where(
        and(
          sql`(${clanAuditLog.eventType} like 'platform\\_%' or ${clanAuditLog.eventType} in ('supporter_gift_granted', 'supporter_gift_ended'))`,
          or(
            sql`coalesce(${clanAuditLog.newValue}, '') ~ ${pidRe}`,
            sql`coalesce(${clanAuditLog.oldValue}, '') ~ ${pidRe}`,
            uidRe ? sql`coalesce(${clanAuditLog.newValue}, '') ~ ${uidRe}` : sql`false`,
          ),
        ),
      )
      .orderBy(desc(clanAuditLog.id))
      .limit(50),
  ]);

  const byStatus: Record<string, number> = {};
  for (const c of clipRows) {
    const k = c.removedAt ? 'removed' : c.status;
    byStatus[k] = (byStatus[k] ?? 0) + 1;
  }
  const seen = new Set<string>();
  const evs: StaffPersonExtras['events'] = [];
  for (const b of boards) {
    const key = `b${b.id}`;
    if (seen.has(key)) continue;
    seen.add(key);
    evs.push({ kind: 'board', id: b.id, name: b.name, clanId: b.clanId, clanName: b.clanName, rsn: b.accountId != null ? (rsnOf.get(b.accountId) ?? '') : '', at: b.at });
  }
  for (const w of weeklies) {
    const key = `w${w.id}`;
    if (seen.has(key)) continue;
    seen.add(key);
    const acc = w.seatId != null ? seatAccount.get(w.seatId) : undefined;
    evs.push({ kind: 'weekly', id: w.id, name: w.name, clanId: w.clanId, clanName: w.clanName, rsn: acc != null ? (rsnOf.get(acc) ?? w.rsn) : w.rsn, at: w.at });
  }

  return {
    events: evs,
    clips: {
      total: clipRows.length,
      byStatus,
      latest: clipRows.slice(0, 10).map((c) => ({ id: c.id, status: c.status, at: c.at, clanName: c.clanName, removed: c.removedAt != null })),
    },
    reportsAbout: about.map((r) => ({ id: r.id, rsn: rsnOf.get(r.accountId) ?? '', kind: r.kind, status: r.status, createdAt: r.createdAt, clanName: r.clanName })),
    reportsFiled: filed,
    bans,
    actions,
  };
}
