// What platform staff see of one clan's roster (/staff/clans/[id], Members). Read-only.
//
// Every seat, member or guest, current or departed, with the character, the person behind it, their
// clan authority, when they joined, when they last played and were last on the plugin (lib/rosterActivity),
// and whether they are banned from this clan or from the platform. The page that calls this logs the
// view (lib/staffAccess); this helper only reads.

import { and, eq, inArray, isNull } from 'drizzle-orm';

import { db } from '@/db';
import { accountPluginSeen, accounts, clanBans, clanMemberships, clanStaff, players, users } from '@/db/schema';
import { joinedMs, memberActivity, type MemberActivity } from '@/lib/rosterActivity';
import { normalRsn, rosterFilterAllows, ROSTER_PAGE_SIZE, type RosterFilter } from '@/lib/staffAccessRules';

export interface StaffRosterRow {
  seatId: number;
  accountId: number;
  rsn: string;
  playerId: number | null;
  personName: string | null;
  kind: string;
  rank: string | null;
  /** Clan authority held by the person's login here (owner/admin/…), if any. */
  role: string | null;
  joinedMs: number | null;
  left: boolean;
  leftAt: string | null;
  activity: MemberActivity;
  pluginVersion: string | null;
  clanBanned: boolean;
  platformBanned: boolean;
}

export interface StaffRoster {
  rows: StaffRosterRow[];
  total: number;
  page: number;
  pages: number;
  counts: { members: number; guests: number; left: number };
}

export async function staffClanRoster(clanId: number, opts: { q?: string; filter: RosterFilter; page?: number }): Promise<StaffRoster> {
  // clan-scope: this clan -- every seat of the one clan the staff page is about.
  const seats = await db
    .select({
      seatId: clanMemberships.id,
      accountId: accounts.id,
      rsn: accounts.rsn,
      playerId: accounts.playerId,
      personName: players.displayName,
      platformBanned: players.banned,
      kind: clanMemberships.kind,
      rank: clanMemberships.rank,
      joinedAt: clanMemberships.joinedAt,
      ingameJoinedOn: clanMemberships.ingameJoinedOn,
      leftAt: clanMemberships.leftAt,
      liveStatsAt: accounts.liveStatsAt,
      statsChangedAt: accounts.statsChangedAt,
      unseenPlayAt: accounts.unseenPlayAt,
      pluginVersion: accountPluginSeen.pluginVersion,
    })
    .from(clanMemberships)
    .innerJoin(accounts, eq(accounts.id, clanMemberships.accountId))
    .leftJoin(players, eq(players.id, accounts.playerId))
    .leftJoin(accountPluginSeen, eq(accountPluginSeen.accountId, accounts.id))
    .where(eq(clanMemberships.clanId, clanId));

  const playerIds = [...new Set(seats.map((s) => s.playerId).filter((v): v is number => v != null))];
  const [bans, roles] = playerIds.length
    ? await Promise.all([
        db.select({ playerId: clanBans.playerId }).from(clanBans).where(and(eq(clanBans.clanId, clanId), isNull(clanBans.liftedAt), inArray(clanBans.playerId, playerIds))),
        db
          .select({ playerId: users.playerId, role: clanStaff.role })
          .from(clanStaff)
          .innerJoin(users, eq(users.id, clanStaff.userId))
          .where(and(eq(clanStaff.clanId, clanId), inArray(users.playerId, playerIds))),
      ])
    : [[], []];
  const banned = new Set(bans.map((b) => b.playerId));
  const roleOf = new Map(roles.filter((r) => r.playerId != null).map((r) => [r.playerId as number, r.role]));
  const activity = memberActivity(seats.map((s) => ({ id: s.seatId, rsn: s.rsn, playerId: s.playerId, leftAt: s.leftAt, joinedAt: s.joinedAt, liveStatsAt: s.liveStatsAt, statsChangedAt: s.statsChangedAt, unseenPlayAt: s.unseenPlayAt })));

  const counts = { members: 0, guests: 0, left: 0 };
  for (const s of seats) {
    if (s.leftAt) counts.left++;
    else if (s.kind === 'member') counts.members++;
    else counts.guests++;
  }

  const q = normalRsn(opts.q ?? '');
  const matched = seats
    .filter((s) => rosterFilterAllows(opts.filter, { kind: s.kind, left: !!s.leftAt }))
    .filter((s) => !q || normalRsn(s.rsn).includes(q) || normalRsn(s.personName ?? '').includes(q))
    .map<StaffRosterRow>((s) => ({
      seatId: s.seatId,
      accountId: s.accountId,
      rsn: s.rsn,
      playerId: s.playerId,
      personName: s.personName,
      kind: s.kind,
      rank: s.rank,
      role: s.playerId != null ? (roleOf.get(s.playerId) ?? null) : null,
      joinedMs: joinedMs(s.joinedAt, s.ingameJoinedOn),
      left: !!s.leftAt,
      leftAt: s.leftAt,
      activity: activity.get(s.seatId)!,
      pluginVersion: s.pluginVersion,
      clanBanned: s.playerId != null && banned.has(s.playerId),
      platformBanned: !!s.platformBanned,
    }))
    .sort((a, b) => Number(a.left) - Number(b.left) || (b.activity.lastPlayed.at ?? 0) - (a.activity.lastPlayed.at ?? 0) || a.rsn.localeCompare(b.rsn));

  const pages = Math.max(1, Math.ceil(matched.length / ROSTER_PAGE_SIZE));
  const page = Math.min(Math.max(1, Math.floor(opts.page ?? 1)), pages);
  return { rows: matched.slice((page - 1) * ROSTER_PAGE_SIZE, page * ROSTER_PAGE_SIZE), total: matched.length, page, pages, counts };
}
