// The rest of a person's page for platform staff (/staff/people/[id]), on top of lib/platformView
// personDetail (logins, characters, clans, Supporter history). Read-only; the page logs the view.
//
//   events     boards and weeklies their characters were entered in
//   clips      how many, by status, with the latest few
//   reports    character reports about their characters, and the ones they filed
//   bans       clan bans (current and lifted); the platform ban is on personDetail
//   actions    what platform staff did to them (the operator log rows that name this person)

import { and, asc, desc, eq, inArray, or, sql } from 'drizzle-orm';

import { db } from '@/db';
import {
  accounts,
  characterReports,
  clanAuditLog,
  clanBans,
  clanMemberships,
  clanStaff,
  hosts,
  clips,
  eventParticipants,
  events,
  players,
  users,
  weeklyCompetitions,
  weeklyParticipants,
} from '@/db/schema';
import { clanPathOf } from '@/lib/clanScopedPaths';
import { GOALS_KIND, goalBoardPath } from '@/lib/goalBoardRules';
import { rowActivity } from '@/lib/rosterActivity';
import { pastNames } from '@/lib/staffAccessRules';

export interface StaffPersonExtras {
  events: { kind: 'board' | 'weekly'; id: number; name: string; clanId: number; clanName: string; rsn: string; at: string | null; href: string }[];
  clips: { total: number; byStatus: Record<string, number>; latest: { id: number; status: string; at: Date; clanName: string | null; removed: boolean }[] };
  reportsAbout: { id: number; rsn: string; kind: string; status: string; createdAt: string; clanName: string | null }[];
  reportsFiled: { id: number; rsn: string; kind: string; status: string; createdAt: string }[];
  bans: { clanId: number; clanName: string; reason: string | null; bannedAt: string; liftedAt: string | null; by: string | null }[];
  actions: { id: number; at: string; eventType: string; actor: string | null; notes: string | null; before: string | null; after: string | null }[];
  /** Their characters with what the staff page acts on: past names, whether anyone holds it, last played. */
  characters: { id: number; rsn: string; past: string[]; claimed: boolean; verified: boolean; status: string; lastPlayed: number | null }[];
  /** The login behind each clan role: a second login can hold it, and a role change must go to that one. */
  roles: { clanId: number; userId: number; role: string }[];
  logins: { id: number; name: string | null; discordUsername: string | null; discordId: string | null; email: string | null; lastLoginAt: string | null; checkedAt: string | null }[];
  firstSeen: string | null;
}

export async function staffPersonExtras(playerId: number, userId: number | null): Promise<StaffPersonExtras> {
  // clan-scope: global -- one person across every clan is the subject of this page.
  const accts = await db
    .select({ id: accounts.id, rsn: accounts.rsn, norm: accounts.rsnNormalized, previousRsns: accounts.previousRsns, claimedAt: accounts.claimedAt, verifiedAt: accounts.verifiedAt, status: accounts.status, liveStatsAt: accounts.liveStatsAt, statsChangedAt: accounts.statsChangedAt, unseenPlayAt: accounts.unseenPlayAt })
    .from(accounts)
    .where(eq(accounts.playerId, playerId))
    .orderBy(desc(accounts.isPrimary), asc(accounts.rsn));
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
  const toRe = `"toPlayerId":\\s*${playerId}([^0-9]|$)`;
  const uidRe = userId != null ? `"userId":\\s*${userId}([^0-9]|$)` : null;

  const [boards, weeklies, clipRows, about, filed, bans, actions, roles, logins, person] = await Promise.all([
    accountIds.length
      ? db
          .select({ id: events.id, name: events.name, clanId: hosts.id, clanName: hosts.name, hostKind: hosts.kind, accountId: eventParticipants.accountId, at: events.startDate })
          .from(eventParticipants)
          .innerJoin(events, eq(events.id, eventParticipants.eventId))
          .innerJoin(hosts, eq(hosts.id, events.clanId))
          .where(inArray(eventParticipants.accountId, accountIds))
          .orderBy(desc(events.id))
          .limit(100)
      : none<{ id: number; name: string; clanId: number; clanName: string; hostKind: string; accountId: number | null; at: string | null }>(),
    seatIds.length || accts.length
      ? db
          .select({ id: weeklyCompetitions.id, name: weeklyCompetitions.title, clanId: hosts.id, clanName: hosts.name, slug: hosts.slug, hostKind: hosts.kind, seatId: weeklyParticipants.clanMemberId, rsn: weeklyParticipants.rsn, at: weeklyCompetitions.startDate })
          .from(weeklyParticipants)
          .innerJoin(weeklyCompetitions, eq(weeklyCompetitions.id, weeklyParticipants.competitionId))
          .innerJoin(hosts, eq(hosts.id, weeklyCompetitions.clanId))
          .where(
            or(
              seatIds.length ? inArray(weeklyParticipants.clanMemberId, seatIds.map((s) => s.id)) : sql`false`,
              accts.length ? inArray(weeklyParticipants.rsnNormalized, accts.map((a) => a.norm)) : sql`false`,
            ),
          )
          .orderBy(desc(weeklyCompetitions.id))
          .limit(100)
      : none<{ id: number; name: string; clanId: number; clanName: string; slug: string; hostKind: string; seatId: number | null; rsn: string; at: string }>(),
    accountIds.length
      ? db
          .select({ id: clips.id, status: clips.status, at: clips.createdAt, clanName: hosts.name, removedAt: clips.removedAt })
          .from(clips)
          .leftJoin(hosts, eq(hosts.id, clips.clanId))
          .where(inArray(clips.accountId, accountIds))
          .orderBy(desc(clips.createdAt))
          .limit(500)
      : none<{ id: number; status: string; at: Date; clanName: string | null; removedAt: Date | null }>(),
    accountIds.length
      ? db
          .select({ id: characterReports.id, accountId: characterReports.accountId, kind: characterReports.kind, status: characterReports.status, createdAt: characterReports.createdAt, clanName: hosts.name })
          .from(characterReports)
          .leftJoin(hosts, eq(hosts.id, characterReports.clanId))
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
      .select({ clanId: hosts.id, clanName: hosts.name, reason: clanBans.reason, bannedAt: clanBans.bannedAt, liftedAt: clanBans.liftedAt, by: users.displayName })
      .from(clanBans)
      .innerJoin(hosts, eq(hosts.id, clanBans.clanId))
      .leftJoin(users, eq(users.id, clanBans.bannedByUserId))
      .where(eq(clanBans.playerId, playerId))
      .orderBy(desc(clanBans.bannedAt)),
    db
      .select({ id: clanAuditLog.id, at: clanAuditLog.occurredAt, eventType: clanAuditLog.eventType, actor: users.displayName, notes: clanAuditLog.notes, before: clanAuditLog.oldValue, after: clanAuditLog.newValue })
      .from(clanAuditLog)
      .leftJoin(users, eq(users.id, clanAuditLog.actorUserId))
      .where(
        or(
          and(eq(clanAuditLog.eventType, 'renamed'), eq(clanAuditLog.notes, 'via staff'), seatIds.length ? inArray(clanAuditLog.clanMemberId, seatIds.map((x) => x.id)) : sql`false`),
          and(
          sql`(${clanAuditLog.eventType} like 'platform\\_%' or ${clanAuditLog.eventType} in ('supporter_gift_granted', 'supporter_gift_ended'))`,
          or(
            sql`coalesce(${clanAuditLog.newValue}, '') ~ ${pidRe}`,
            sql`coalesce(${clanAuditLog.oldValue}, '') ~ ${pidRe}`,
            sql`coalesce(${clanAuditLog.newValue}, '') ~ ${toRe}`,
            uidRe ? sql`coalesce(${clanAuditLog.newValue}, '') ~ ${uidRe}` : sql`false`,
          ),
          ),
        ),
      )
      .orderBy(desc(clanAuditLog.id))
      .limit(100),
    db.select({ clanId: clanStaff.clanId, userId: clanStaff.userId, role: clanStaff.role }).from(clanStaff).innerJoin(users, eq(users.id, clanStaff.userId)).where(eq(users.playerId, playerId)),
    db
      .select({ id: users.id, name: users.displayName, discordUsername: users.discordUsername, discordId: users.discordId, email: users.email, lastLoginAt: users.lastLoginAt, checkedAt: users.discordAvatarCheckedAt })
      .from(users)
      .where(eq(users.playerId, playerId))
      .orderBy(asc(users.id)),
    db.query.players.findFirst({ where: eq(players.id, playerId), columns: { createdAt: true } }),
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
    evs.push({ kind: 'board', id: b.id, name: b.name, clanId: b.clanId, clanName: b.clanName, rsn: b.accountId != null ? (rsnOf.get(b.accountId) ?? '') : '', at: b.at, href: b.hostKind === GOALS_KIND ? goalBoardPath(b.id) : `/staff/boards/${b.id}` });
  }
  for (const w of weeklies) {
    const key = `w${w.id}`;
    if (seen.has(key)) continue;
    seen.add(key);
    const acc = w.seatId != null ? seatAccount.get(w.seatId) : undefined;
    evs.push({ kind: 'weekly', id: w.id, name: w.name, clanId: w.clanId, clanName: w.clanName, rsn: acc != null ? (rsnOf.get(acc) ?? w.rsn) : w.rsn, at: w.at, href: clanPathOf({ slug: w.slug, kind: w.hostKind }, `/weekly/${w.id}`) });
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
    // One rename is one line, however many clans it was written down in.
    actions: actions.filter((a, i) => a.eventType !== 'renamed' || actions.findIndex((b) => b.eventType === 'renamed' && b.after === a.after && b.before === a.before && b.at.slice(0, 16) === a.at.slice(0, 16)) === i),
    characters: accts.map((a) => ({ id: a.id, rsn: a.rsn, past: pastNames(a.previousRsns), claimed: a.claimedAt != null, verified: a.verifiedAt != null, status: a.status, lastPlayed: rowActivity({ ...a, leftAt: null }).lastPlayed.at })),
    roles,
    logins,
    firstSeen: person?.createdAt ?? null,
  };
}
