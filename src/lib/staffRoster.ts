// What platform staff see of one clan's people (/staff/clans/[id], People).
//
// One row per PERSON, with every character of theirs that has a seat here, member or guest, current or
// departed; plus anyone who runs the clan, or is banned from it, without a character on the roster. The
// page that calls staffClanPeople logs the view (lib/staffAccess); this helper only reads.

import { and, eq, inArray, isNull, ne, sql } from 'drizzle-orm';

import { db } from '@/db';
import { accountPluginSeen, accounts, analyticsEvents, clanBans, clanMemberships, clanStaff, players, users } from '@/db/schema';
import { isRealDiscordId } from '@/lib/anvilDiscordRoles';
import { rankOf } from '@/lib/clanRoles';
import { parseStamp } from '@/lib/dbTime';
import { daysSince, joinedMs, rowActivity } from '@/lib/rosterActivity';
import { normalRsn, rosterFilterAllows, ROSTER_PAGE_SIZE, type RosterFilter } from '@/lib/staffAccessRules';

export interface StaffCharacter {
  accountId: number;
  rsn: string;
  kind: string;
  rank: string | null;
  joinedMs: number | null;
  left: boolean;
  lastPlayed: number | null;
}

export interface StaffClanPerson {
  /** Stable per row: a person, or a login with no person behind it. */
  key: string;
  playerId: number | null;
  /** The login a role goes to: the one holding a role here, else one they really sign in with. */
  userId: number | null;
  name: string;
  /** Clan authority ('member' when none). */
  role: string;
  characters: StaffCharacter[];
  /** Newest across their current characters here, epoch ms. */
  lastPlayed: number | null;
  lastPlugin: number | null;
  pluginVersion: string | null;
  clanBanned: boolean;
  banReason: string | null;
  platformBanned: boolean;
  /** No current seat and no role. */
  left: boolean;
}

export interface StaffClanPeople {
  rows: StaffClanPerson[];
  total: number;
  page: number;
  pages: number;
  /** Current people under each filter, before the search. */
  counts: Record<RosterFilter, number>;
}

const newest = (vs: (number | null)[]): number | null => vs.reduce((a, b) => (b != null && (a == null || b > a) ? b : a), null);

async function loadPeople(clanId: number): Promise<StaffClanPerson[]> {
  // clan-scope: this clan -- every seat, role and ban of the one clan the staff page is about.
  const [seats, bans, staff] = await Promise.all([
    db
      .select({
        accountId: accounts.id,
        rsn: accounts.rsn,
        playerId: accounts.playerId,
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
      .leftJoin(accountPluginSeen, eq(accountPluginSeen.accountId, accounts.id))
      .where(eq(clanMemberships.clanId, clanId)),
    db.select({ playerId: clanBans.playerId, reason: clanBans.reason }).from(clanBans).where(and(eq(clanBans.clanId, clanId), isNull(clanBans.liftedAt))),
    db
      .select({ userId: clanStaff.userId, role: clanStaff.role, playerId: users.playerId, name: users.displayName })
      .from(clanStaff)
      .innerJoin(users, eq(users.id, clanStaff.userId))
      .where(and(eq(clanStaff.clanId, clanId), ne(clanStaff.role, 'member'))),
  ]);

  const playerIds = [...new Set([...seats.map((s) => s.playerId), ...bans.map((b) => b.playerId), ...staff.map((s) => s.playerId)].filter((v): v is number => v != null))];
  const [people, logins] = playerIds.length
    ? await Promise.all([
        db.select({ id: players.id, name: players.displayName, banned: players.banned }).from(players).where(inArray(players.id, playerIds)),
        db.select({ id: users.id, playerId: users.playerId, discordId: users.discordId, lastLoginAt: users.lastLoginAt }).from(users).where(inArray(users.playerId, playerIds)),
      ])
    : [[], []];

  const rows = new Map<string, StaffClanPerson>();
  const row = (playerId: number | null, key: string, name: string) => {
    let r = rows.get(key);
    if (!r) rows.set(key, (r = { key, playerId, userId: null, name, role: 'member', characters: [], lastPlayed: null, lastPlugin: null, pluginVersion: null, clanBanned: false, banReason: null, platformBanned: false, left: false }));
    return r;
  };
  for (const p of people) {
    const r = row(p.id, `p${p.id}`, p.name ?? '');
    r.platformBanned = !!p.banned;
    // Newest real sign-in wins; a login that was never a Discord one cannot be given a role.
    const usable = logins.filter((l) => l.playerId === p.id && isRealDiscordId(l.discordId)).sort((a, b) => (parseStamp(b.lastLoginAt) ?? 0) - (parseStamp(a.lastLoginAt) ?? 0) || b.id - a.id);
    r.userId = usable[0]?.id ?? null;
  }
  for (const s of staff) {
    // A login with no person behind it can still run a clan.
    const r = s.playerId != null ? rows.get(`p${s.playerId}`)! : row(null, `u${s.userId}`, s.name ?? `Login ${s.userId}`);
    // Several logins, one person: the strongest role is theirs, and the one a change has to reach.
    if (r.role === 'member' || rankOf(s.role) > rankOf(r.role)) {
      r.role = s.role;
      r.userId = s.userId;
    }
  }
  for (const b of bans) {
    const r = rows.get(`p${b.playerId}`);
    if (r) Object.assign(r, { clanBanned: true, banReason: b.reason });
  }
  for (const s of seats) {
    const r = rows.get(`p${s.playerId}`)!;
    const a = rowActivity({ id: s.accountId, ...s });
    r.characters.push({ accountId: s.accountId, rsn: s.rsn, kind: s.kind, rank: s.rank, joinedMs: joinedMs(s.joinedAt, s.ingameJoinedOn), left: !!s.leftAt, lastPlayed: a.lastPlayed.at });
    const plugin = a.lastPlugin.at;
    if (plugin != null && (r.lastPlugin == null || plugin >= r.lastPlugin)) r.pluginVersion = s.pluginVersion;
    r.lastPlugin = newest([r.lastPlugin, plugin]);
  }
  for (const r of rows.values()) {
    const current = r.characters.filter((c) => !c.left);
    // A character they took out of this clan does not say when they were last here.
    r.lastPlayed = newest((current.length ? current : r.characters).map((c) => c.lastPlayed));
    r.left = current.length === 0 && r.role === 'member';
    r.characters.sort((a, b) => Number(a.left) - Number(b.left) || (b.lastPlayed ?? 0) - (a.lastPlayed ?? 0) || a.rsn.localeCompare(b.rsn));
    // A person nobody has signed in as is known by their character.
    r.name ||= r.characters[0]?.rsn ?? `Person ${r.playerId}`;
  }
  // Somebody with no seat, no role and no ban has nothing to do with this clan.
  return [...rows.values()].filter((r) => r.characters.length > 0 || r.role !== 'member' || r.clanBanned);
}

const factsOf = (r: StaffClanPerson, now: number) => ({
  member: r.characters.some((c) => !c.left && c.kind === 'member'),
  guest: r.characters.some((c) => !c.left && c.kind !== 'member'),
  staff: r.role !== 'member',
  banned: r.clanBanned,
  awayDays: daysSince(r.lastPlayed, now),
});

export async function staffClanPeople(clanId: number, opts: { q?: string; filter: RosterFilter; page?: number; now?: number }): Promise<StaffClanPeople> {
  const now = opts.now ?? Date.now();
  const all = (await loadPeople(clanId)).map((r) => ({ r, facts: factsOf(r, now) }));
  const counts = { current: 0, staff: 0, away: 0, members: 0, guests: 0, banned: 0, left: 0, all: 0 } satisfies Record<RosterFilter, number>;
  for (const f of Object.keys(counts) as RosterFilter[]) counts[f] = all.filter((p) => rosterFilterAllows(f, p.facts)).length;

  const q = normalRsn(opts.q ?? '');
  const matched = all
    .filter((p) => rosterFilterAllows(opts.filter, p.facts))
    .map((p) => p.r)
    .filter((r) => !q || normalRsn(r.name).includes(q) || r.characters.some((c) => normalRsn(c.rsn).includes(q)))
    // Whoever runs it first, then the most recently played.
    .sort((a, b) => Number(a.left) - Number(b.left) || rankOf(b.role) - rankOf(a.role) || (b.lastPlayed ?? 0) - (a.lastPlayed ?? 0) || a.name.localeCompare(b.name));
  const pages = Math.max(1, Math.ceil(matched.length / ROSTER_PAGE_SIZE));
  const page = Math.min(Math.max(1, Math.floor(opts.page ?? 1)), pages);
  return { rows: matched.slice((page - 1) * ROSTER_PAGE_SIZE, page * ROSTER_PAGE_SIZE), total: matched.length, page, pages, counts };
}

/** How many of a clan's current characters played in the last 7 days. */
export async function playedThisWeek(clanId: number, now: number = Date.now()): Promise<number> {
  // clan-scope: this clan.
  const seats = await db
    .select({ id: accounts.id, rsn: accounts.rsn, playerId: accounts.playerId, leftAt: clanMemberships.leftAt, liveStatsAt: accounts.liveStatsAt, statsChangedAt: accounts.statsChangedAt, unseenPlayAt: accounts.unseenPlayAt })
    .from(clanMemberships)
    .innerJoin(accounts, eq(accounts.id, clanMemberships.accountId))
    .where(and(eq(clanMemberships.clanId, clanId), isNull(clanMemberships.leftAt)));
  return seats.filter((s) => (daysSince(rowActivity(s).lastPlayed.at, now) ?? 99) < 7).length;
}

/**
 * When each of a clan's staff was last seen at all: playing any of their characters, signing in, or
 * doing anything in this clan. By login, epoch ms; absent = nothing says.
 */
export async function staffLastSeen(clanId: number, staff: { userId: number }[]): Promise<Map<number, number>> {
  const out = new Map<number, number>();
  const ids = staff.map((s) => s.userId);
  if (ids.length === 0) return out;
  const see = (userId: number | null, at: number | null) => {
    if (userId != null && at != null && at > (out.get(userId) ?? 0)) out.set(userId, at);
  };
  const [logins, characters, visits] = await Promise.all([
    db.select({ id: users.id, at: users.lastLoginAt }).from(users).where(inArray(users.id, ids)),
    db
      .select({ userId: users.id, id: accounts.id, rsn: accounts.rsn, playerId: accounts.playerId, liveStatsAt: accounts.liveStatsAt, statsChangedAt: accounts.statsChangedAt, unseenPlayAt: accounts.unseenPlayAt })
      .from(users)
      .innerJoin(accounts, eq(accounts.playerId, users.playerId))
      .where(inArray(users.id, ids)),
    db
      .select({ userId: analyticsEvents.userId, at: sql<string | null>`max(${analyticsEvents.ts})` })
      .from(analyticsEvents)
      .where(and(eq(analyticsEvents.clanId, clanId), inArray(analyticsEvents.userId, ids)))
      .groupBy(analyticsEvents.userId),
  ]);
  for (const l of logins) see(l.id, parseStamp(l.at));
  for (const c of characters) see(c.userId, rowActivity({ ...c, leftAt: null }).lastPlayed.at);
  for (const v of visits) see(v.userId, parseStamp(v.at));
  return out;
}
