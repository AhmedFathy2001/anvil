// "Who is this player?" for platform staff: one name, current or past, across the whole platform.
//
// Finds characters whose name or a previous name contains the query, and for each one: the person and
// login behind it, every clan roster it sits on (member, guest or departed), and when it was last on
// the plugin and on which plugin version. Read-only; the page logs the search (lib/staffAccess).

import { and, asc, eq, inArray, sql } from 'drizzle-orm';

import { db } from '@/db';
import { accountPluginSeen, accounts, clanMemberships, clans, players, users } from '@/db/schema';
import { normalizeRsn } from '@/lib/auth';
import { stampMs } from '@/lib/rosterActivity';
import { escapeLike, pastNamesMatch } from '@/lib/staffAccessRules';

export interface RsnHit {
  accountId: number;
  rsn: string;
  /** Previous names that matched the query (empty when the current name matched). */
  matchedPast: string[];
  status: string;
  playerId: number | null;
  personName: string | null;
  login: { userId: number; name: string } | null;
  clans: { clanId: number; name: string; kind: string; left: boolean }[];
  pluginSeenMs: number | null;
  pluginVersion: string | null;
}

export const RSN_SEARCH_MIN = 2;
const LIMIT = 30;

export async function searchRsn(query: string): Promise<RsnHit[]> {
  const q = normalizeRsn(query).slice(0, 32);
  if (q.length < RSN_SEARCH_MIN) return [];
  const pattern = `%${escapeLike(q)}%`;
  // Past names are stored as their display spelling in a JSON array; matched case-insensitively with
  // underscores read as spaces, the same way normalizeRsn treats the current name.
  const pastPattern = `%${escapeLike(q).replace(/ /g, '_')}%`;
  // clan-scope: global -- finding a character anywhere on the platform is the purpose of this tool.
  const found = await db
    .select({
      accountId: accounts.id,
      rsn: accounts.rsn,
      previousRsns: accounts.previousRsns,
      status: accounts.status,
      playerId: accounts.playerId,
      personName: players.displayName,
      liveStatsAt: accounts.liveStatsAt,
      pluginVersion: accountPluginSeen.pluginVersion,
      pluginSeenAt: accountPluginSeen.seenAt,
    })
    .from(accounts)
    .leftJoin(players, eq(players.id, accounts.playerId))
    .leftJoin(accountPluginSeen, eq(accountPluginSeen.accountId, accounts.id))
    .where(
      sql`${accounts.rsnNormalized} ilike ${pattern}
        or replace(lower(coalesce(${accounts.previousRsns}, '')), ' ', '_') ilike ${pastPattern}`,
    )
    .orderBy(sql`case when ${accounts.rsnNormalized} = ${q} then 0 when ${accounts.rsnNormalized} ilike ${`${escapeLike(q)}%`} then 1 else 2 end`, asc(accounts.rsn))
    .limit(LIMIT);
  if (!found.length) return [];

  const accountIds = found.map((f) => f.accountId);
  const playerIds = [...new Set(found.map((f) => f.playerId).filter((v): v is number => v != null))];
  const [seats, logins] = await Promise.all([
    db
      .select({ accountId: clanMemberships.accountId, clanId: clans.id, name: clans.name, kind: clanMemberships.kind, leftAt: clanMemberships.leftAt })
      .from(clanMemberships)
      .innerJoin(clans, eq(clans.id, clanMemberships.clanId))
      .where(inArray(clanMemberships.accountId, accountIds))
      .orderBy(asc(clans.name)),
    playerIds.length
      ? db.select({ userId: users.id, name: users.displayName, playerId: users.playerId }).from(users).where(and(inArray(users.playerId, playerIds)))
      : Promise.resolve([] as { userId: number; name: string; playerId: number | null }[]),
  ]);
  const loginOf = new Map(logins.filter((l) => l.playerId != null).map((l) => [l.playerId as number, { userId: l.userId, name: l.name }]));

  return found.map((f) => {
    const currentHit = normalizeRsn(f.rsn).includes(q);
    const seen = [stampMs(f.pluginSeenAt), stampMs(f.liveStatsAt)].filter((v): v is number => v != null);
    return {
      accountId: f.accountId,
      rsn: f.rsn,
      matchedPast: currentHit ? [] : pastNamesMatch(f.previousRsns, q),
      status: f.status,
      playerId: f.playerId,
      personName: f.personName,
      login: f.playerId != null ? (loginOf.get(f.playerId) ?? null) : null,
      clans: seats.filter((s) => s.accountId === f.accountId).map((s) => ({ clanId: s.clanId, name: s.name, kind: s.kind, left: !!s.leftAt })),
      pluginSeenMs: seen.length ? Math.max(...seen) : null,
      pluginVersion: f.pluginVersion,
    };
  });
}
