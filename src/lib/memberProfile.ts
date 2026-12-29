// Reads behind the public member directory and player profiles.
//
// Everything here is served from stats we ALREADY hold — the sweep's last snapshot, the daily rollup
// rows, the milestone log. Opening a profile never triggers a hiscores fetch, which is what keeps a
// page anyone can link to from becoming a way to hammer Jagex on our behalf.

import { combatLevelOf } from '@/lib/combatLevel';
import { notPractice } from '@/lib/practiceScope';
import { historyEventShown, historyRowIsThisSeats } from '@/lib/clanScopeRules';
import { visibilityOf } from '@/lib/eventVisibility';
import { avatarUrl } from '@/lib/discord-oauth';
import { personaCharacterVisible } from '@/lib/rosterVisibility';
import type { StatDeltas } from '@/lib/statDeltas';
import { db } from '@/db';
import { notFriendsEvent } from '@/lib/friendEventsSql';
import { clanAuditLog, clanRoster, events, eventParticipants, users, memberDailyStats, memberMilestones, playerEventFacts, playerSnapshots, weeklyCompetitions, weeklyParticipants, accounts, players, clanMemberships, accountGameClans, gameClans, clans } from '@/db/schema';
import { offHiscoresSince } from '@/lib/offHiscores';
import { findRosterSeat, statSnapshotOf } from '@/lib/roster';
import { rosterClanSeat } from '@/lib/seatScope';
import { and, desc, eq, gte, inArray, isNotNull, isNull, or, sql } from 'drizzle-orm';
import type { HiscoresSnapshot } from '@/lib/hiscores';
import { computeEfficiency, type EfficiencyResult } from '@/lib/efficiency';
import {
  CLUE_TIER_KEYS,
  HISCORES_ACTIVITIES,
  activityFor,
  parseActivityBlob,
  readAllActivities,
  type ActivityGroup,
  type ActivityReading,
  type ActivityScale,
} from '@/lib/hiscoresActivities';
import { SKILLS, SKILL_LABELS, BOSSES, EFFICIENCY_SCALE } from '@/lib/constants';
import { progressToLevel } from '@/lib/xp';
import { snapshotFromLiveStats } from '@/lib/liveSnapshot';
import { overlaySnapshot } from '@/lib/liveHistory';
import { parsePluginStats } from '@/lib/pluginStats';
import { isPlausibleRsn, normalizeRsn } from '@/lib/auth';
import { ADJUSTED_CURRENT } from '@/lib/weeklyGain';

export interface MemberListRow {
  /** The SEAT — this member's place on this clan's roster. */
  id: number;
  /** The ACCOUNT — the character Jagex tracks, and what every stats table is keyed by. */
  accountId: number;
  rsn: string;
  rank: string | null;
  isGuest: boolean;
  status: string;
  /** Null until the member has been swept at least once since stat history landed. */
  overallXp: number | null;
  ehp: number | null;
  ehb: number | null;
  lastSeenAt: string | null;
  /** Game mode the plugin reported (lib/accountType), null until it has. */
  accountType: string | null;
  /** Living on Hardcore Worlds, by the world their plugin last reported from (lib/hardcoreHome). */
  onHardcoreWorlds: boolean;
  /** On Anvil: a signed-in person claimed this character. False for a roster name read only from the hiscores. */
  claimed?: boolean;
  /** When they stopped being on the hiscores (lib/offHiscores), or null. */
  offHiscores: string | null;
}

/**
 * The whole roster in one query, with the efficiency numbers the sweep already computed into the
 * member's most recent daily row. No per-member work, no snapshot parsing — a 500-member clan is one
 * indexed scan.
 */
export async function listMembers(clanId: number): Promise<MemberListRow[]> {
  // The member's newest daily row carries their latest totals. A correlated subquery keeps this to a
  // single statement rather than a query per member.
  // KEYED BY ACCOUNT, AND JOINED TO THE ROSTER BY ACCOUNT. Both joins below read `account_id` and
  // both used to match it against `clanRoster.id`, which is the SEAT — two ids from two sequences
  // that are never equal (456 of 456 live seats on the preview differ). So every figure in this
  // list — total XP, EHP, EHB, and every ranking built on them — belonged to whichever unrelated
  // character happened to hold that number. It looked entirely normal, because another account's
  // XP is still a believable amount of XP.
  const latestDay = db
    .select({
      accountId: memberDailyStats.accountId,
      day: sql<string>`MAX(${memberDailyStats.day})`.as('latest_day'),
    })
    .from(memberDailyStats)
    .groupBy(memberDailyStats.accountId)
    .as('latest_day_per_member');

  const rows = await db
    .select({
      id: clanRoster.id,
      accountId: clanRoster.accountId,
      rsn: clanRoster.rsn,
      rank: clanRoster.rank,
      kind: clanRoster.kind,
      status: clanRoster.status,
      lastSeenAt: clanRoster.lastSeenInClan,
      claimedAt: clanRoster.claimedAt,
      accountType: accounts.accountType,
      hardcoreWorldsAt: accounts.hardcoreWorldsAt,
      offHiscoresAt: accounts.offHiscoresAt,
      liveStatsAt: accounts.liveStatsAt,
      overallXp: memberDailyStats.overallXp,
      ehpMilli: memberDailyStats.ehpMilli,
      ehbMilli: memberDailyStats.ehbMilli,
    })
    .from(clanRoster)
    .innerJoin(accounts, eq(accounts.id, clanRoster.accountId))
    .leftJoin(latestDay, eq(latestDay.accountId, clanRoster.accountId))
    .leftJoin(
      memberDailyStats,
      and(eq(memberDailyStats.accountId, clanRoster.accountId), eq(memberDailyStats.day, latestDay.day)),
    )
    // Members who left the clan drop off the directory; the profile page still resolves by name so
    // old links and event recaps don't 404.
    // Members and guests: an event player's seat is not on the roster (and would read as a member below).
    .where(and(eq(clanRoster.clanId, clanId), isNull(clanRoster.leftAt), rosterClanSeat()))
    .orderBy(clanRoster.rsn);

  const now = Date.now();
  return rows
    // Placeholder rows RuneLite handed us before the sync learned to reject them ("#Player1404"):
    // never on the hiscores, never a stat, pure noise in a roster view. Filtered on read rather than
    // deleted — removing member rows is the operator's call, not a side effect of listing them.
    .filter((r) => isPlausibleRsn(r.rsn))
    .map((r) => ({
      id: r.id,
      accountId: r.accountId,
      rsn: r.rsn,
      rank: r.rank,
      isGuest: r.kind === 'guest',
      status: r.status,
      lastSeenAt: r.lastSeenAt,
      accountType: r.accountType,
      onHardcoreWorlds: r.hardcoreWorldsAt != null,
      claimed: r.claimedAt != null,
      offHiscores: offHiscoresSince(r, now),
      overallXp: r.overallXp ?? null,
      ehp: r.ehpMilli != null ? r.ehpMilli / EFFICIENCY_SCALE : null,
      ehb: r.ehbMilli != null ? r.ehbMilli / EFFICIENCY_SCALE : null,
    }));
}

export interface SkillRow {
  key: string;
  level: number;
  xp: number;
  rank: number;
  /** Hours this skill is worth — the per-skill EHP attribution. */
  ehp: number;
}

export interface BossRow {
  key: string;
  kc: number;
  rank: number;
  ehb: number;
}

export interface ActivityRow {
  key: string;
  label: string;
  shortLabel: string;
  group: ActivityGroup;
  scale: ActivityScale;
  unit: string | null;
  score: number;
  /** Hiscores position — 1 is the best in the game. Null when unranked. */
  rank: number | null;
}

/**
 * A CHARACTER, with no clan attached.
 *
 * Everything Jagex tracks about an account — skills, bosses, activities, efficiency — and nothing
 * about anybody's roster. `MemberProfile` is this plus the handful of facts that only exist relative
 * to a clan: the seat, the in-game rank, guest or member, when they joined.
 *
 * Split out because THE APEX HAS NO SEATS. /p/<rsn> is one character seen from the platform, and
 * without this it had to invent a clan to say anything at all — which is how it ended up a stub
 * listing four fields while the clan's own profile had four tabs and a collection log.
 */
export interface AccountProfile {
  /**
   * The ACCOUNT — the OSRS character itself, which is what Jagex tracks and what every stats table
   * is keyed by. Never a seat id: the two come from separate sequences and on the preview not one
   * of 456 live seats had them equal.
   */
  accountId: number;
  rsn: string;
  status: string;
  /** Game mode the plugin reported (lib/accountType), or null while unknown. */
  accountType: string | null;
  /** When the stats below were last observed. Null if we've never successfully fetched them. */
  statsAt: string | null;
  efficiency: EfficiencyResult | null;
  skills: SkillRow[];
  bosses: BossRow[];
  /** Clues, minigames and collection-log slots. Every activity the account has anything on. */
  activities: ActivityRow[];
  totalLevel: number;
  combatLevel: number | null;
}

export interface MemberProfile extends AccountProfile {
  /** The SEAT — this person's place on THIS clan's roster. What clan_member_id columns point at. */
  id: number;
  /** In-game clan rank, as this clan's roster reported it. */
  rank: string | null;
  isGuest: boolean;
  joinedAt: string;
  leftAt: string | null;
}

/**
 * A member's last known snapshot. Prefers the member-level blob the sweep keeps, and falls back to a
 * competition snapshot for members last seen before that column existed — so profiles aren't blank
 * for everyone until the roster has cycled through a sweep.
 */
async function lastSnapshotFor(member: {
  id: number;
  accountId: number;
  statsLastSnapshot: string | null;
}): Promise<{
  snapshot: HiscoresSnapshot | null;
  at: string | null;
}> {
  if (member.statsLastSnapshot) {
    try {
      return { snapshot: JSON.parse(member.statsLastSnapshot) as HiscoresSnapshot, at: null };
    } catch {
      /* fall through to the older store */
    }
  }
  // The ACCOUNT again. `member.id` is the seat, and this is the fallback path for a member whose
  // inline snapshot is missing — so the older store quietly answered with another character's.
  const row = await db.query.playerSnapshots.findFirst({
    where: eq(playerSnapshots.accountId, member.accountId),
    orderBy: [desc(playerSnapshots.capturedAt)],
  });
  if (!row?.payload) return { snapshot: null, at: null };
  try {
    return { snapshot: JSON.parse(row.payload) as HiscoresSnapshot, at: row.capturedAt };
  } catch {
    return { snapshot: null, at: null };
  }
}

/**
 * One character's profile, straight from the account — no clan, no seat.
 *
 * The apex's version of `getMemberProfile`. Same pipeline, same snapshot, same numbers: it is the
 * account row that carries `statsLastSnapshot`, so a clan was never actually needed to produce any
 * of this. The clan was only ever needed to say which ROSTER the character sits on.
 */
export async function getAccountProfile(accountId: number): Promise<AccountProfile | null> {
  const account = await db.query.accounts.findFirst({ where: eq(accounts.id, accountId) });
  if (!account) return null;
  return accountProfileFrom({
    accountId: account.id,
    rsn: account.rsn,
    status: account.status,
    liveStatsAt: account.liveStatsAt,
    liveStats: account.liveStats,
    statsLastSnapshot: await statSnapshotOf(account.id),
  });
}

/** Every boss the app knows, for the display overlay (lib/liveHistory overlaySnapshot). */
const BOSS_KEYS: ReadonlySet<string> = new Set(BOSSES.map((b) => b.key));

/** The shared half: everything derivable from an account's last snapshot. */
async function accountProfileFrom(row: {
  accountId: number;
  rsn: string;
  status: string;
  liveStatsAt: string | null;
  liveStats?: string | null;
  statsLastSnapshot: string | null;
}): Promise<AccountProfile> {
  const last = await lastSnapshotFor({
    id: row.accountId,
    accountId: row.accountId,
    statsLastSnapshot: row.statsLastSnapshot,
  });
  // No hiscores snapshot yet, but the plugin has pushed this character's XP: build the profile from
  // that rather than show dashes beside a "Verified" badge. Only until the sweep lands a real one.
  // Raised by what the plugin pushed since, so the card agrees with the game rather than the last
  // hiscores read — and a boss the hiscores don't rank yet still shows the kills the plugin saw.
  const snapshot = last.snapshot
    ? overlaySnapshot(last.snapshot, parsePluginStats(row.liveStats ?? null), BOSS_KEYS)
    : snapshotFromLiveStats(row.liveStats);
  const at = last.snapshot ? last.at : snapshot ? row.liveStatsAt : null;

  const [mode] = await db
    .select({ accountType: accounts.accountType })
    .from(accounts)
    .where(eq(accounts.id, row.accountId));
  const base = {
    accountId: row.accountId,
    rsn: row.rsn,
    status: row.status,
    accountType: mode?.accountType ?? null,
  };

  if (!snapshot) {
    return {
      ...base,
      statsAt: null,
      efficiency: null,
      skills: [],
      bosses: [],
      activities: [],
      totalLevel: 0,
      combatLevel: null,
    };
  }

  return {
    ...base,
    statsAt: at ?? row.liveStatsAt ?? null,
    ...profileFromSnapshot(snapshot),
  };
}

/**
 * Everything a profile derives from ONE hiscores snapshot: skills, bosses, activities, efficiency,
 * total and combat level. No database — the snapshot is the whole input.
 *
 * Split out of accountProfileFrom so a character Anvil has never seen (lib/publicHiscoresCard, the
 * plugin's Lookup on a stranger) is shaped by the same code as a tracked account, and the two cards
 * cannot disagree about what a snapshot means.
 */
export function profileFromSnapshot(snapshot: HiscoresSnapshot): Pick<
  AccountProfile,
  'efficiency' | 'skills' | 'bosses' | 'activities' | 'totalLevel' | 'combatLevel'
> {
  const efficiency = computeEfficiency(snapshot);

  const skills: SkillRow[] = SKILLS.filter((k) => k !== 'overall').map((key) => ({
    key,
    level: snapshot.skills?.[key]?.level ?? 0,
    xp: Math.max(0, snapshot.skills?.[key]?.xp ?? 0),
    rank: snapshot.skills?.[key]?.rank ?? -1,
    ehp: efficiency.ehpBySkill[key] ?? 0,
  }));

  const bosses: BossRow[] = Object.entries(snapshot.bosses ?? {})
    .map(([key, entry]) => ({
      key,
      kc: Math.max(0, entry?.score ?? 0),
      rank: entry?.rank ?? -1,
      ehb: efficiency.ehbByBoss[key] ?? 0,
    }))
    .filter((b) => b.kc > 0)
    .sort((a, b) => b.ehb - a.ehb || b.kc - a.kc);

  // Declaration order, not score order: these are read as a fixed list of things ("how many elite
  // clues?"), so a member with no master clues should show a zero row where the reader expects it
  // rather than silently dropping the row and shifting everything up.
  const readings = readAllActivities(snapshot);
  const activities: ActivityRow[] = HISCORES_ACTIVITIES.map((a) => {
    const reading = readings[a.key];
    return {
      key: a.key,
      label: a.label,
      shortLabel: a.shortLabel ?? a.label,
      group: a.group,
      scale: a.scale,
      unit: a.unit ?? null,
      score: reading?.score ?? 0,
      rank: reading?.rank ?? null,
    };
  });

  return {
    efficiency,
    skills,
    bosses,
    activities,
    totalLevel: snapshot.skills?.overall?.level ?? 0,
    combatLevel: combatLevelOf(snapshot),
  };
}

/** Resolve a profile by RSN (case-insensitive), or null when no such member exists. */
export async function getMemberProfile(clanId: number, rsn: string): Promise<MemberProfile | null> {
  const normalized = normalizeRsn(rsn);
  if (!normalized) return null;

  // Scoped to the clan whose page this is. The same RSN is legitimately on other clans' rosters, and
  // an unscoped lookup would render another clan's member under this clan's banner.
  // A clan seat only: an event player's seat is no member page here (and must not shadow a guest seat).
  const member = await findRosterSeat(
    and(eq(clanRoster.clanId, clanId), eq(clanRoster.rsnNormalized, normalized), rosterClanSeat()),
  );
  if (!member) return null;

  // DELEGATES, so the two profiles cannot drift. Everything Jagex tracks comes off the account and is
  // built in one place; the clan adds only what a roster knows — the seat, the in-game rank, guest or
  // member, and the dates. Duplicating it would have left the apex and the clan as two
  // implementations of the same numbers, disagreeing eventually.
  const account = await accountProfileFrom({
    accountId: member.accountId,
    rsn: member.rsn,
    status: member.status,
    liveStatsAt: member.liveStatsAt,
    liveStats: member.liveStats,
    statsLastSnapshot: member.statsLastSnapshot,
  });

  return {
    ...account,
    id: member.id,
    rank: member.rank,
    isGuest: member.kind === 'guest',
    joinedAt: member.joinedAt,
    leftAt: member.leftAt,
  };
}


// ── History reads ────────────────────────────────────────────────────────────────────────────────

export interface DailyPoint {
  day: string;
  xpGained: number;
  ehpGained: number;
  ehbGained: number;
  overallXp: number;
  /** What moved that day per skill (XP) and boss (KC) — the per-stat trends read these. */
  deltas?: StatDeltas;
}

/** The member's daily rows for the last N days, oldest first — the gained chart's series. */
/**
 * TAKES AN ACCOUNT ID. The parameter used to be called `clanMemberId`.
 *
 * That was not a naming nit, it was the bug. Every caller obediently passed a SEAT id, the query
 * below asks for `account_id`, and Postgres answered happily with somebody else's rows. On the
 * preview 456 of 456 live seats had an id that differed from their account's, so this was wrong for
 * every member on every profile: Drenvox mdps' page drew A Fish Taco's history, and Denoverse's drew
 * a blank, because the account whose id happened to match their seat had never been tracked.
 *
 * Nothing failed and nothing looked broken. Both ids are small positive integers from adjacent
 * sequences, so the wrong one is always a plausible answer — which is exactly why the name has to be
 * the true one.
 */
function parseDeltas(raw: string): StatDeltas | undefined {
  try {
    const d = JSON.parse(raw) as StatDeltas;
    return d && typeof d === 'object' ? d : undefined;
  } catch {
    return undefined; // a corrupt row costs that day's detail, not the chart
  }
}

export async function getDailySeries(accountId: number, days = 90): Promise<DailyPoint[]> {
  const from = new Date(Date.now() - days * 86_400_000).toISOString().slice(0, 10);
  const rows = await db
    .select()
    .from(memberDailyStats)
    .where(and(eq(memberDailyStats.accountId, accountId), gte(memberDailyStats.day, from)))
    .orderBy(memberDailyStats.day);

  // Densify: a day nobody played has no row, but it's a real zero, not a gap. Handing the sparse rows
  // straight to a chart would draw a fortnight of two good days as continuous activity, and would
  // slide a heatmap's calendar out of alignment.
  const byDay = new Map(rows.map((r) => [r.day, r]));
  const start = rows.length > 0 && rows[0].day > from ? rows[0].day : from;
  const out: DailyPoint[] = [];
  for (let t = Date.parse(`${start}T00:00:00Z`); t <= Date.now(); t += 86_400_000) {
    const day = new Date(t).toISOString().slice(0, 10);
    const row = byDay.get(day);
    out.push({
      day,
      xpGained: row?.xpGained ?? 0,
      ehpGained: (row?.ehpMilliGained ?? 0) / EFFICIENCY_SCALE,
      ehbGained: (row?.ehbMilliGained ?? 0) / EFFICIENCY_SCALE,
      // Totals carry forward across idle days — a chart of absolute XP shouldn't drop to zero
      // because somebody took a Tuesday off.
      overallXp: row?.overallXp ?? out[out.length - 1]?.overallXp ?? 0,
      ...(row?.deltas ? { deltas: parseDeltas(row.deltas) } : {}),
    });
  }
  return out;
}

/**
 * The first day we have history for this account — "tracked since". TAKES AN ACCOUNT ID, like the
 * reads above. It's the day we first saw them, not the day they started playing: everything before
 * it was never recorded, so a chart that starts here starts where the truth does.
 */
export async function getTrackingSince(accountId: number): Promise<string | null> {
  const [row] = await db
    .select({ first: sql<string | null>`min(${memberDailyStats.day})` })
    .from(memberDailyStats)
    .where(eq(memberDailyStats.accountId, accountId));
  return row?.first ?? null;
}

export interface MilestoneRow {
  kind: string;
  metric: string | null;
  threshold: number;
  noticedAt: string;
}

/**
 * TAKES AN ACCOUNT ID. The parameter used to be called `clanMemberId`.
 *
 * That was not a naming nit, it was the bug. Every caller obediently passed a SEAT id, the query
 * below asks for `account_id`, and Postgres answered happily with somebody else's rows. On the
 * preview 456 of 456 live seats had an id that differed from their account's, so this was wrong for
 * every member on every profile: Drenvox mdps' page drew A Fish Taco's history, and Denoverse's drew
 * a blank, because the account whose id happened to match their seat had never been tracked.
 *
 * Nothing failed and nothing looked broken. Both ids are small positive integers from adjacent
 * sequences, so the wrong one is always a plausible answer — which is exactly why the name has to be
 * the true one.
 */
export async function getMilestones(accountId: number, limit = 50): Promise<MilestoneRow[]> {
  const rows = await db
    .select()
    .from(memberMilestones)
    .where(eq(memberMilestones.accountId, accountId))
    .orderBy(desc(memberMilestones.noticedAt))
    .limit(limit);
  return rows.map((r) => ({ kind: r.kind, metric: r.metric, threshold: r.threshold, noticedAt: r.noticedAt }));
}

// ── Clan context ─────────────────────────────────────────────────────────────────────────────────

export interface Standing {
  rank: number;
  outOf: number;
}

export interface MemberStandings {
  ehp: Standing | null;
  ehb: Standing | null;
  xp: Standing | null;
}

/**
 * Where this member sits in the clan on each headline metric. A number on its own ("366 EHB") says
 * nothing to someone who doesn't already know what good looks like; "#3 of 47" does.
 */
export async function getStandings(clanMemberId: number): Promise<MemberStandings> {
  // "#3 of 47" only means anything within one clan, and the seat already names which one — so the
  // clan is derived here rather than threaded through every caller.
  // clan-scope: global -- keyed by a SEAT, and a seat belongs to exactly one clan, so the clan rides along with the id.
  const seat = await findRosterSeat(eq(clanRoster.id, clanMemberId));
  if (!seat) return { ehp: null, ehb: null, xp: null };
  const rows = await listMembers(seat.clanId);
  const rankIn = (pick: (r: MemberListRow) => number | null): Standing | null => {
    const ranked = rows.filter((r) => pick(r) !== null).sort((a, b) => (pick(b) ?? 0) - (pick(a) ?? 0));
    const index = ranked.findIndex((r) => r.id === clanMemberId);
    return index === -1 ? null : { rank: index + 1, outOf: ranked.length };
  };
  return { ehp: rankIn((r) => r.ehp), ehb: rankIn((r) => r.ehb), xp: rankIn((r) => r.overallXp) };
}

export interface RosterEvent {
  type: string;
  rsn: string;
  at: string;
  detail: string | null;
}

/**
 * The roster feed: who came, who went, and a few of the rank moves.
 *
 * Rank changes are capped rather than shown in full. One roster sync after a reshuffle writes a dozen
 * of them at the same timestamp, which buries the joins and leaves nobody wants to miss under a wall
 * of "imp → helper". Comings and goings are the point; rank churn is texture.
 */
export async function getRosterLog(clanId: number, limit = 25): Promise<RosterEvent[]> {
  const MAX_RANK_ROWS = 5;
  const rows = await db
    .select({
      eventType: clanAuditLog.eventType,
      occurredAt: clanAuditLog.occurredAt,
      oldValue: clanAuditLog.oldValue,
      newValue: clanAuditLog.newValue,
      rsn: clanRoster.rsn,
    })
    .from(clanAuditLog)
    // INNER, not LEFT: an entry whose seat is gone belongs to no clan, so it cannot be shown on any
    // clan's feed — and a left join would have let every clan's entries through the clan filter.
    .innerJoin(clanRoster, eq(clanAuditLog.clanMemberId, clanRoster.id))
    .where(
      and(
        eq(clanRoster.clanId, clanId),
        // The roster's comings and goings: an event player's seat never joined the roster.
        rosterClanSeat(),
        inArray(clanAuditLog.eventType, ['joined', 'left', 'returned', 'rank_changed', 'renamed']),
      ),
    )
    .orderBy(desc(clanAuditLog.occurredAt))
    // Over-fetch so the cap below still leaves a full feed of comings and goings.
    .limit(limit * 4);

  const readRank = (raw: string | null): string | null => {
    if (!raw) return null;
    try {
      const parsed = JSON.parse(raw) as { rank?: string; rsn?: string };
      return parsed.rank ?? parsed.rsn ?? null;
    } catch {
      return null;
    }
  };

  let rankRows = 0;
  return rows
    .filter((r) => r.rsn && isPlausibleRsn(r.rsn))
    .filter((r) => {
      if (r.eventType !== 'rank_changed') return true;
      rankRows += 1;
      return rankRows <= MAX_RANK_ROWS;
    })
    .slice(0, limit)
    .map((r) => ({
      type: r.eventType,
      rsn: r.rsn as string,
      at: r.occurredAt,
      detail:
        r.eventType === 'rank_changed' || r.eventType === 'renamed'
          ? [readRank(r.oldValue), readRank(r.newValue)].filter(Boolean).join(' → ') || null
          : null,
    }));
}

export interface ClanAnalytics {
  memberCount: number;
  guestCount: number;
  totalEhp: number;
  totalEhb: number;
  /** Clan-wide gains per day for the last year — the activity pulse. */
  activity: { day: string; value: number }[];
  /** Who gained the most efficient hours over the last 7 days. */
  topWeek: { rsn: string; hours: number }[];
  activeThisWeek: number;
  /** Members with any gain on today's row — "playing today", as far as the sweep can tell. */
  activeToday: number;
  /**
   * Highest lifetime EHP among the people who COUNT here.
   *
   * Computed server-side rather than in the pulse component, which had been reducing over the full
   * seat list it renders — so excluding guests from every other figure still left them able to own
   * the all-time line. One definition of "whose activity is the clan's", in one place.
   */
  allTimeLeader: { rsn: string; ehp: number } | null;
}

/**
 * The clan at a glance. Two grouped queries over the daily rows rather than per-member work, so this
 * costs the same for a 40-member clan and a 400-member one.
 */
/**
 * The clan's own activity, which by default means its MEMBERS.
 *
 * A guest is somebody we have seen who is not on this clan's roster — a visiting clan's player, an
 * alt, someone who turned up this morning. Counting their hours as the clan's made a page that
 * described the wrong people: LFL's week was headlined by two guests, its podium was both of them,
 * and its "clan EHP" was largely theirs. Neither number was about LFL.
 *
 * The dashboard already drew this line ("Active members" excludes guests so it matches the real
 * in-game count); this brings the members page into agreement with it.
 *
 * Opt-in per clan, because a clan built around regulars who never formally join is a real thing and
 * for them the guests ARE the activity. `members_count_guests` = '1' turns it back on.
 */
export async function getClanAnalytics(
  allSeats: MemberListRow[],
  opts: { countGuests?: boolean } = {},
): Promise<ClanAnalytics> {
  // The directory still lists everyone — this narrows what COUNTS, not what is shown.
  const members = opts.countGuests ? allSeats : allSeats.filter((m) => !m.isGuest);
  const sinceYear = new Date(Date.now() - 365 * 86_400_000).toISOString().slice(0, 10);
  // Seven day keys, today included: `now − 7 days` reached back to an eighth, so the card read a
  // day more than the roster's 7d column beside it.
  const since7 = new Date(Date.now() - 6 * 86_400_000).toISOString().slice(0, 10);
  // No account plays more than a day in a day. A first sighting that books a whole account's history
  // onto one day, or a kill rate that is far too slow, would otherwise top the week on its own.
  const dayCap = 24 * EFFICIENCY_SCALE;

  // SCOPED TO THIS CLAN'S ACCOUNTS. member_daily_stats is keyed by the global account, so without
  // this the SUM below added every clan's gains onto one clan's pulse chart and active count — the
  // cross-clan leak that only surfaces once two clans share a database. `members` already carries the
  // account id for every seat on this roster (listMembers), so it is the scope.
  const accountIds = members.map((m) => m.accountId);
  const empty = accountIds.length === 0;

  const activityRows = empty
    ? []
    : await db
        .select({
          day: memberDailyStats.day,
          ehp: sql<number>`SUM(LEAST(${memberDailyStats.ehpMilliGained}, ${dayCap}))`,
          ehb: sql<number>`SUM(LEAST(${memberDailyStats.ehbMilliGained}, ${dayCap} - LEAST(${memberDailyStats.ehpMilliGained}, ${dayCap})))`,
        })
        .from(memberDailyStats)
        .where(and(gte(memberDailyStats.day, sinceYear), inArray(memberDailyStats.accountId, accountIds)))
        .groupBy(memberDailyStats.day)
        .orderBy(memberDailyStats.day);

  const today = new Date().toISOString().slice(0, 10);
  const weekRows = empty
    ? []
    : await db
        .select({
          accountId: memberDailyStats.accountId,
          hours: sql<number>`SUM(LEAST(${memberDailyStats.ehpMilliGained} + ${memberDailyStats.ehbMilliGained}, ${dayCap}))`,
          // Today's slice of the same scan — one aggregate instead of a second round trip.
          todayHours: sql<number>`SUM(CASE WHEN ${memberDailyStats.day} = ${today} THEN ${memberDailyStats.ehpMilliGained} + ${memberDailyStats.ehbMilliGained} ELSE 0 END)`,
        })
        .from(memberDailyStats)
        .where(and(gte(memberDailyStats.day, since7), inArray(memberDailyStats.accountId, accountIds)))
        .groupBy(memberDailyStats.accountId);

  // Keyed by ACCOUNT id, to match weekRows.accountId — the previous map keyed by m.id (the SEAT) and
  // so matched nothing, dropping every name off topWeek and mis-counting activeToday.
  const nameById = new Map(members.map((m) => [m.accountId, m.rsn]));
  // Eight, not five: three go on the podium and the rest are the chasing pack under it.
  const topWeek = weekRows
    .filter((r) => nameById.has(r.accountId) && r.hours > 0)
    .sort((a, b) => b.hours - a.hours)
    .slice(0, 8)
    .map((r) => ({ rsn: nameById.get(r.accountId) as string, hours: r.hours / EFFICIENCY_SCALE }));

  // Walk the calendar, not the rows: a day nobody played has no row, and a pulse chart that skipped
  // it would compress quiet weeks out of existence.
  const byDay = new Map(activityRows.map((r) => [r.day, (Number(r.ehp) + Number(r.ehb)) / EFFICIENCY_SCALE]));
  const activity: { day: string; value: number }[] = [];
  for (let i = 364; i >= 0; i--) {
    const day = new Date(Date.now() - i * 86_400_000).toISOString().slice(0, 10);
    activity.push({ day, value: byDay.get(day) ?? 0 });
  }

  return {
    // Head counts describe the ROSTER, so they read `allSeats` — a clan that stops counting guests
    // in its activity still has them, and hiding that would be a different lie.
    memberCount: allSeats.filter((m) => !m.isGuest).length,
    guestCount: allSeats.filter((m) => m.isGuest).length,
    totalEhp: members.reduce((sum, m) => sum + (m.ehp ?? 0), 0),
    totalEhb: members.reduce((sum, m) => sum + (m.ehb ?? 0), 0),
    activity,
    topWeek,
    allTimeLeader: members.reduce<{ rsn: string; ehp: number } | null>(
      (best, m) => ((m.ehp ?? 0) > (best?.ehp ?? -1) ? { rsn: m.rsn, ehp: m.ehp ?? 0 } : best),
      null,
    ),
    activeThisWeek: weekRows.filter((r) => r.hours > 0).length,
    // Today's row only exists once the sweep has seen a gain today, so this is "played today" as
    // well as we can know it without a live heartbeat — and it reads as zero early in the morning,
    // which is honest rather than wrong.
    activeToday: weekRows.filter((r) => nameById.has(r.accountId) && Number(r.todayHours) > 0).length,
  };
}

/**
 * Per-member movement for the roster: the last week as a sparkline, the streak, and how many places
 * they've climbed since last week.
 *
 * One grouped scan of the same daily rows the pulse chart already reads — no per-member query, so a
 * 400-member clan costs one statement. The position delta is DERIVED rather than stored: last week's
 * standing is this week's totals minus this week's gains, which the daily rows give us exactly. That
 * avoids a snapshot table whose only job would be remembering an ordering we can recompute.
 */
export interface RosterMovement {
  /** Efficient hours per day for the last 7 days, oldest first. */
  spark: number[];
  /** Hours gained across those 7 days. */
  week: number;
  /** Consecutive days with any gain, counting back from the last day that could have one. */
  streak: number;
  /** Places gained since last week on combined EHP + EHB. Positive = climbed, 0 = unchanged. */
  delta: number;
}

const SPARK_DAYS = 7;
const STREAK_LOOKBACK = 60;

export async function getRosterMovement(members: MemberListRow[]): Promise<Record<number, RosterMovement>> {
  const since = new Date(Date.now() - STREAK_LOOKBACK * 86_400_000).toISOString().slice(0, 10);

  // SCOPED to this clan's accounts, and keyed by ACCOUNT throughout. member_daily_stats is global,
  // so without the scope this scanned every clan's rows; and the per-member lookup below used the
  // SEAT id against an account-keyed map, so every member's sparkline, streak and delta came back
  // empty. `members` carries both ids (listMembers) — account for the data, seat for the output key
  // the roster component reads (movement[member.id]).
  const accountIds = members.map((m) => m.accountId);
  const rows = accountIds.length === 0
    ? []
    : await db
        .select({
          accountId: memberDailyStats.accountId,
          day: memberDailyStats.day,
          gained: sql<number>`${memberDailyStats.ehpMilliGained} + ${memberDailyStats.ehbMilliGained}`,
        })
        .from(memberDailyStats)
        .where(and(gte(memberDailyStats.day, since), inArray(memberDailyStats.accountId, accountIds)));

  const byAccount = new Map<number, Map<string, number>>();
  for (const r of rows) {
    const hours = Number(r.gained) / EFFICIENCY_SCALE;
    if (!(hours > 0)) continue;
    let days = byAccount.get(r.accountId);
    if (!days) byAccount.set(r.accountId, (days = new Map()));
    days.set(r.day, hours);
  }

  const dayAt = (back: number) => new Date(Date.now() - back * 86_400_000).toISOString().slice(0, 10);

  // Today's row is written by the sweep, so at 00:30 nobody has one yet. Anchoring the streak on
  // yesterday in that case stops every streak in the clan reading 0 for the first hours of the day.
  const anyToday = [...byAccount.values()].some((days) => days.has(dayAt(0)));
  const anchor = anyToday ? 0 : 1;

  const out: Record<number, RosterMovement> = {};
  const weekByMember = new Map<number, number>();

  for (const m of members) {
    const days = byAccount.get(m.accountId) ?? new Map<string, number>();

    const spark: number[] = [];
    for (let i = SPARK_DAYS - 1; i >= 0; i--) spark.push(days.get(dayAt(i)) ?? 0);
    const week = spark.reduce((sum, h) => sum + h, 0);
    weekByMember.set(m.id, week);

    let streak = 0;
    for (let i = anchor; i < STREAK_LOOKBACK; i++) {
      if (!days.has(dayAt(i))) break;
      streak++;
    }

    out[m.id] = { spark, week, streak, delta: 0 };
  }

  // Rank now and rank a week ago over the same set, then diff. Members we've never swept (no EHP)
  // sit out entirely — they have no position to move between.
  const ranked = members.filter((m) => m.ehp != null || m.ehb != null);
  const total = (m: MemberListRow) => (m.ehp ?? 0) + (m.ehb ?? 0);
  const positions = (score: (m: MemberListRow) => number) => {
    const order = [...ranked].sort((a, b) => score(b) - score(a) || a.rsn.localeCompare(b.rsn));
    return new Map(order.map((m, i) => [m.id, i + 1]));
  };
  const now = positions(total);
  const before = positions((m) => total(m) - (weekByMember.get(m.id) ?? 0));
  for (const m of ranked) {
    out[m.id].delta = (before.get(m.id) ?? 0) - (now.get(m.id) ?? 0);
  }

  return out;
}

// ── Activity analytics ───────────────────────────────────────────────────────────────────────────
//
// The clue, minigame and collection-log numbers, read clan-wide. Everything here comes off
// clan_members.stats_activities — the compact map the sweep derives — so this is one indexed scan
// and a few hundred bytes of JSON per member, never a full snapshot. Adding a leaderboard costs
// nothing extra; adding one that needed snapshots would cost megabytes a page load.

/** One member's entry on an activity board. */
export interface ActivityLeader {
  rsn: string;
  score: number;
  /** Hiscores position, for rank-scaled activities where the score isn't the interesting number. */
  rank: number | null;
}

export interface ActivityBoard {
  key: string;
  label: string;
  unit: string | null;
  scale: ActivityScale;
  rows: ActivityLeader[];
}

/** A fun title, awarded to whoever leads one activity. Cosmetic — nothing scores off these. */
export interface ActivityTitle {
  key: string;
  emoji: string;
  title: string;
  /** What earns it, in the third person: "Most caskets opened". */
  blurb: string;
  rsn: string;
  /** Already formatted for display, because a rank reads "#1,204" and a count reads "4,812". */
  value: string;
}

export interface ClanActivityAnalytics {
  /** How many members had any activity data at all — the denominator for "nobody has X yet". */
  tracked: number;
  totals: { caskets: number; clogSlots: number; rifts: number; zeal: number; glory: number };
  /** Clan-wide caskets per tier, hardest last. */
  clueMix: { key: string; label: string; count: number }[];
  titles: ActivityTitle[];
  boards: ActivityBoard[];
}

/** The named titles, in the order they're shown. `key` picks the activity that decides the winner. */
const ACTIVITY_TITLES: { key: string; emoji: string; title: string; blurb: string }[] = [
  { key: 'cluesAll', emoji: '🗺️', title: 'Clue Hunter', blurb: 'Most caskets opened' },
  { key: 'cluesMaster', emoji: '👑', title: 'Trailblazer', blurb: 'Most master clues' },
  { key: 'collectionsLogged', emoji: '📕', title: 'Completionist', blurb: 'Most collection log slots' },
  { key: 'colosseumGlory', emoji: '⚔️', title: 'Gladiator', blurb: 'Highest Colosseum glory' },
  { key: 'riftsClosed', emoji: '🌀', title: 'Rift Closer', blurb: 'Most rifts closed' },
  { key: 'soulWarsZeal', emoji: '💀', title: 'Zealot', blurb: 'Most Soul Wars zeal' },
  { key: 'lastManStanding', emoji: '🎯', title: 'Last One Standing', blurb: 'Best LMS rank' },
  { key: 'bhHunter', emoji: '🩸', title: 'Bounty Hunter', blurb: 'Best Bounty Hunter rank' },
];

/**
 * Boards worth showing in full, as opposed to just naming a winner.
 *
 * `label` overrides the activity's own name where the picker-friendly one reads badly as a heading —
 * "Bounty Hunter (hunter)" is precise in a tile dropdown and clumsy as a leaderboard title.
 *
 * Boards with no qualifying member are dropped downstream, so listing both Bounty Hunter modes costs
 * a clan that only plays one of them exactly nothing.
 */
const ACTIVITY_BOARDS: { key: string; label?: string }[] = [
  { key: 'cluesAll' },
  { key: 'collectionsLogged' },
  { key: 'cluesMaster' },
  { key: 'riftsClosed' },
  { key: 'bhHunter', label: 'Bounty Hunter' },
  { key: 'bhRogue', label: 'Bounty Hunter — Rogue' },
];

const BOARD_SIZE = 8;

/** Every non-departed member's activity map, with their name. One query, small blobs. */
async function readClanActivities(
  clanId: number,
  countGuests = false,
): Promise<{ rsn: string; activities: Record<string, ActivityReading> }[]> {
  const rows = await db
    .select({
      rsn: clanRoster.rsn,
      statsActivities: clanRoster.statsActivities,
    })
    .from(clanRoster)
    // Members only by default, for the same reason the pulse is: a clue title or a minigame board
    // topped by somebody who is not on your roster is not your clan's record.
    .where(
      and(
        eq(clanRoster.clanId, clanId),
        isNull(clanRoster.leftAt),
        ...(countGuests ? [] : [eq(clanRoster.kind, 'member')]),
      ),
    );

  return rows
    .filter((r) => isPlausibleRsn(r.rsn) && r.statsActivities)
    .map((r) => ({ rsn: r.rsn, activities: parseActivityBlob(r.statsActivities) }));
}

/**
 * Order members for one activity, best first.
 *
 * A count sorts high-to-low. A RANK sorts low-to-high with unranked excluded entirely, because
 * hiscores rank 1 is the best in the game — sorting those like counts would put the clan's best
 * PKer last and someone who has never entered the arena first.
 */
function rankFor(
  rows: { rsn: string; activities: Record<string, ActivityReading> }[],
  key: string,
): ActivityLeader[] {
  const activity = activityFor(key);
  if (!activity) return [];
  const entries = rows
    .map((r) => ({ rsn: r.rsn, score: r.activities[key]?.score ?? 0, rank: r.activities[key]?.rank ?? null }))
    .filter((e) => (activity.scale === 'rank' ? e.rank != null : e.score > 0));

  entries.sort((a, b) =>
    activity.scale === 'rank' ? (a.rank as number) - (b.rank as number) : b.score - a.score || a.rsn.localeCompare(b.rsn),
  );
  return entries;
}

/** The clan's clues, minigames and collection logs, plus the fun titles that fall out of them. */
export async function getClanActivityAnalytics(
  clanId: number,
  opts: { countGuests?: boolean } = {},
): Promise<ClanActivityAnalytics> {
  const rows = await readClanActivities(clanId, opts.countGuests ?? false);

  const sum = (key: string) => rows.reduce((total, r) => total + (r.activities[key]?.score ?? 0), 0);

  const clueMix = CLUE_TIER_KEYS.map((key) => ({
    key,
    label: activityFor(key)?.shortLabel ?? key,
    count: sum(key),
  }));

  const titles: ActivityTitle[] = [];
  for (const t of ACTIVITY_TITLES) {
    const leader = rankFor(rows, t.key)[0];
    if (!leader) continue; // nobody in the clan has touched it — no title rather than an empty one
    const scale = activityFor(t.key)?.scale ?? 'count';
    titles.push({
      key: t.key,
      emoji: t.emoji,
      title: t.title,
      blurb: t.blurb,
      rsn: leader.rsn,
      value: scale === 'rank' ? `#${(leader.rank ?? 0).toLocaleString()}` : leader.score.toLocaleString(),
    });
  }

  const boards: ActivityBoard[] = ACTIVITY_BOARDS.map(({ key, label }) => {
    const activity = activityFor(key);
    return {
      key,
      label: label ?? activity?.label ?? key,
      unit: activity?.unit ?? null,
      scale: activity?.scale ?? 'count',
      rows: rankFor(rows, key).slice(0, BOARD_SIZE),
    };
  }).filter((b) => b.rows.length > 0);

  return {
    tracked: rows.length,
    totals: {
      caskets: sum('cluesAll'),
      clogSlots: sum('collectionsLogged'),
      rifts: sum('riftsClosed'),
      zeal: sum('soulWarsZeal'),
      glory: sum('colosseumGlory'),
    },
    clueMix,
    titles,
    boards,
  };
}

/** Where one member sits in the clan for an activity, out of everyone who has any. */
export interface ActivityStanding {
  key: string;
  position: number;
  of: number;
}

/**
 * A member's clan placing for every activity they have something on.
 *
 * "#3 of 41" is the number that makes a raw casket count mean something, and it's the reason the
 * derived blob exists — the alternative was parsing the whole roster's snapshots to render one
 * profile. Activities nobody in the clan has are simply absent.
 */
export async function getActivityStandings(clanId: number, rsn: string): Promise<Record<string, ActivityStanding>> {
  const normalized = normalizeRsn(rsn);
  if (!normalized) return {};
  const rows = await readClanActivities(clanId);

  const out: Record<string, ActivityStanding> = {};
  for (const activity of HISCORES_ACTIVITIES) {
    const ordered = rankFor(rows, activity.key);
    if (ordered.length === 0) continue;
    const index = ordered.findIndex((e) => normalizeRsn(e.rsn) === normalized);
    if (index < 0) continue; // they have none of it — no placing to report
    out[activity.key] = { key: activity.key, position: index + 1, of: ordered.length };
  }
  return out;
}

// ── Competition history ──────────────────────────────────────────────────────────────────────────

export interface EventResult {
  eventId: number;
  name: string;
  endedOn: string | null;
  /** Null when the format doesn't score points (a tile race is about order, not totals). */
  points: number | null;
  tiles: number | null;
  teamRank: number | null;
  teamsTotal: number | null;
  format: string | null;
}

/** Formats where a points total is a meaningful thing to show. */
/** Points mean something only on a points-scored board; a race or a tile-count board shows "—". */
function scoresPoints(format: string | null, scoringMode: string | null): boolean {
  return format !== 'race' && scoringMode === 'points';
}

export interface WeeklyResult {
  competitionId: number;
  title: string;
  metric: string;
  type: string;
  endedOn: string;
  gained: number;
  rank: number;
  entrants: number;
}

export interface CompetitionHistory {
  events: EventResult[];
  weeklies: WeeklyResult[];
  eventWins: number;
  eventPodiums: number;
  weeklyWins: number;
  weeklyPodiums: number;
}

/**
 * Everything this member has actually competed in, and how it went.
 *
 * Bingo results come from player_event_facts, which is written once per person per finished event —
 * so this is a read, not a re-derivation of scoring. Weekly placings are computed from the standings
 * of the comps they entered, since a weekly's result isn't materialised anywhere: one grouped query
 * over the participants of those comps, not a query per competition.
 */
export async function getCompetitionHistory(
  clanMemberId: number,
  rsn: string,
  viewer: { insider: boolean } = { insider: false },
): Promise<CompetitionHistory> {
  // Events come from ENROLLMENT, not from player_event_facts.
  //
  // Facts are computed when an event ends, so a bingo that finished before that machinery existed
  // (or was never backfilled) has none — which reads as "0 events played" for someone with years of
  // history. Enrollment always exists; facts then enrich the row with points and the team's finish
  // where they're available.
  //
  // Matched by clan_member_id OR any name this member has been known by, because a rename mid-history
  // leaves old `players` rows carrying the old RSN.
  // clan-scope: global -- keyed by a SEAT, and a seat belongs to exactly one clan, so the clan rides along with the id.
  const member = await findRosterSeat(eq(clanRoster.id, clanMemberId));
  const aliases = new Set<string>([normalizeRsn(rsn)]);
  if (member?.rsn) aliases.add(normalizeRsn(member.rsn));
  try {
    const prev = JSON.parse(member?.previousRsns ?? '[]');
    if (Array.isArray(prev)) for (const p of prev) aliases.add(normalizeRsn(String(p)));
  } catch {
    /* a malformed alias list shouldn't cost someone their history */
  }

  // The same boundary as lib/clanScopeRules historyRowIsThisSeats, as SQL: the seat's own rows in any
  // event, plus every row of this clan's own events (for the rename aliases).
  const ownOrSeat = (seatColumn: typeof eventParticipants.clanMemberId | typeof playerEventFacts.clanMemberId) =>
    member?.clanId != null ? or(eq(seatColumn, clanMemberId), eq(events.clanId, member.clanId))! : eq(seatColumn, clanMemberId);

  // clan-scope: this clan -- narrowed to this seat's rows and this clan's own events (ownOrSeat).
  const enrolled = await db
    .select({
      eventId: eventParticipants.eventId,
      playerName: eventParticipants.name,
      playerClanMemberId: eventParticipants.clanMemberId,
      name: events.name,
      endDate: events.endDate,
      format: events.format,
      scoringMode: events.scoringMode,
      eventClanId: events.clanId,
      visibility: events.visibility,
    })
    .from(eventParticipants)
    .innerJoin(events, eq(eventParticipants.eventId, events.id))
    // A Supporter's friends events are private to the friends invited (lib/friendEventRules): never on
    // a clan profile anybody can read.
    //
    // THIS SEAT'S ROWS, OR THIS CLAN'S EVENTS — in the query, not after it. This read every
    // participant of every event on Anvil and matched by name afterwards, so a same-named player in
    // another clan's event (a members-only clan's included) appeared in this member's history.
    .where(and(notFriendsEvent(events.clanId), notPractice(), ownOrSeat(eventParticipants.clanMemberId)))
    .orderBy(desc(events.endDate));

  const seatRef = { id: clanMemberId, clanId: member?.clanId ?? null };
  const mineEvents = enrolled.filter(
    (e) =>
      historyRowIsThisSeats(
        { seatId: e.playerClanMemberId, nameMatchesAlias: aliases.has(normalizeRsn(e.playerName)), eventClanId: e.eventClanId },
        seatRef,
      ) && historyEventShown(visibilityOf(e.visibility), viewer.insider),
  );

  // Facts for this member across ALL events, not just the enrolled ones: a player row can be dropped
  // from an event afterwards (the admin "remove from event" path) while the fact of having played it
  // survives. Enrollment ∪ facts is the set that can't lose an event either way.
  // clan-scope: global -- keyed by a SEAT, and a seat belongs to exactly one clan, so the clan rides along with the id.
  const factRows = await db
    .select({
      eventId: playerEventFacts.eventId,
      rsn: playerEventFacts.rsn,
      clanMemberId: playerEventFacts.clanMemberId,
      points: playerEventFacts.points,
      tilesContributed: playerEventFacts.tilesContributed,
      teamRank: playerEventFacts.teamRank,
      teamsTotal: playerEventFacts.teamsTotal,
      name: events.name,
      endDate: events.endDate,
      format: events.format,
      scoringMode: events.scoringMode,
      eventClanId: events.clanId,
      visibility: events.visibility,
    })
    .from(playerEventFacts)
    .innerJoin(events, eq(playerEventFacts.eventId, events.id))
    .where(and(notFriendsEvent(events.clanId), ownOrSeat(playerEventFacts.clanMemberId)));
  const factFor = new Map(
    factRows
      .filter(
        (f) =>
          historyRowIsThisSeats(
            { seatId: f.clanMemberId, nameMatchesAlias: aliases.has(normalizeRsn(f.rsn)), eventClanId: f.eventClanId },
            seatRef,
          ) && historyEventShown(visibilityOf(f.visibility), viewer.insider),
      )
      .map((f) => [f.eventId, f]),
  );

  const seen = new Set<number>();
  const eventResults: EventResult[] = [];
  for (const e of mineEvents) {
    if (seen.has(e.eventId)) continue; // an alt row for the same event mustn't double-count
    seen.add(e.eventId);
    const fact = factFor.get(e.eventId);
    eventResults.push({
      eventId: e.eventId,
      name: e.name,
      endedOn: e.endDate,
      // Race and other non-scoring formats have no points — null renders as "—" rather than a zero
      // that reads like they turned up and did nothing.
      points: scoresPoints(e.format, e.scoringMode) ? (fact?.points ?? null) : null,
      tiles: fact?.tilesContributed ?? null,
      teamRank: fact?.teamRank ?? null,
      teamsTotal: fact?.teamsTotal ?? null,
      format: e.format,
    });
  }

  for (const fact of factFor.values()) {
    if (seen.has(fact.eventId)) continue;
    seen.add(fact.eventId);
    eventResults.push({
      eventId: fact.eventId,
      name: fact.name,
      endedOn: fact.endDate,
      points: scoresPoints(fact.format, fact.scoringMode) ? fact.points : null,
      tiles: fact.tilesContributed,
      teamRank: fact.teamRank,
      teamsTotal: fact.teamsTotal,
      format: fact.format,
    });
  }
  eventResults.sort((a, b) => (b.endedOn ?? '').localeCompare(a.endedOn ?? ''));



  // Weeklies: find the finished comps this member took part in, then rank them within each.
  // clan-scope: global -- keyed by a SEAT, and a seat belongs to exactly one clan, so the clan rides along with the id.
  const mine = await db
    .select({
      competitionId: weeklyParticipants.competitionId,
      baselineValue: weeklyParticipants.baselineValue,
      currentValue: ADJUSTED_CURRENT,
      title: weeklyCompetitions.title,
      metric: weeklyCompetitions.metric,
      type: weeklyCompetitions.type,
      endDate: weeklyCompetitions.endDate,
      status: weeklyCompetitions.status,
    })
    .from(weeklyParticipants)
    .innerJoin(weeklyCompetitions, eq(weeklyParticipants.competitionId, weeklyCompetitions.id))
    .where(eq(weeklyParticipants.clanMemberId, clanMemberId));

  // Item hunts are left out: they are won by drops, and this history ranks by the hiscores gain.
  const finished = mine.filter((m) => m.status === 'completed' && m.type !== 'hunt');
  const weeklies: WeeklyResult[] = [];
  if (finished.length > 0) {
    const compIds = finished.map((m) => m.competitionId);
    const allParticipants = await db
      .select({
        competitionId: weeklyParticipants.competitionId,
        clanMemberId: weeklyParticipants.clanMemberId,
        rsn: weeklyParticipants.rsn,
        baselineValue: weeklyParticipants.baselineValue,
        currentValue: ADJUSTED_CURRENT,
      })
      .from(weeklyParticipants)
      .where(inArray(weeklyParticipants.competitionId, compIds));

    const byComp = new Map<number, typeof allParticipants>();
    for (const p of allParticipants) {
      const list = byComp.get(p.competitionId) ?? [];
      list.push(p);
      byComp.set(p.competitionId, list);
    }

    for (const comp of finished) {
      const field = (byComp.get(comp.competitionId) ?? [])
        .map((p) => ({
          ...p,
          gained: (p.currentValue ?? 0) - (p.baselineValue ?? 0),
        }))
        // Only entrants who actually moved are ranked — a comp of 80 enrolled and 6 active shouldn't
        // report "8th of 80" as if 74 people were beaten.
        .filter((p) => p.gained > 0)
        .sort((a, b) => b.gained - a.gained);
      const index = field.findIndex((p) => p.clanMemberId === clanMemberId || normalizeRsn(p.rsn) === normalizeRsn(rsn));
      if (index === -1) continue; // entered but never scored
      weeklies.push({
        competitionId: comp.competitionId,
        title: comp.title,
        metric: comp.metric,
        type: comp.type,
        endedOn: comp.endDate,
        gained: field[index].gained,
        rank: index + 1,
        entrants: field.length,
      });
    }
    weeklies.sort((a, b) => b.endedOn.localeCompare(a.endedOn));
  }

  return {
    events: eventResults,
    weeklies,
    eventWins: eventResults.filter((e) => e.teamRank === 1).length,
    eventPodiums: eventResults.filter((e) => e.teamRank !== null && e.teamRank <= 3).length,
    weeklyWins: weeklies.filter((w) => w.rank === 1).length,
    weeklyPodiums: weeklies.filter((w) => w.rank <= 3).length,
  };
}

// ── In-game clan join dates ──────────────────────────────────────────────────────────────────────

/**
 * Seat id → the day that character joined the clan in game (lib/clanJoinDate), where known.
 *
 * The roster sync's date first. Without one — a clan whose sync hasn't run since dates were kept —
 * the date the character's OWN plugin reported (account_game_clans), but only when the clan it
 * reported is this one: its name matches the clan's VERIFIED in-game name. An unverified clan's name
 * is a claim nobody checked.
 */
export async function ingameJoinDates(seatIds: number[]): Promise<Map<number, string>> {
  if (seatIds.length === 0) return new Map();
  // clan-scope: global -- keyed by seats the caller already holds; each belongs to one clan.
  const rows = await db
    .select({ id: clanMemberships.id, d: clanMemberships.ingameJoinedOn })
    .from(clanMemberships)
    .where(and(inArray(clanMemberships.id, seatIds), isNotNull(clanMemberships.ingameJoinedOn)));
  const out = new Map(rows.map((r) => [r.id, r.d as string]));
  const undated = seatIds.filter((id) => !out.has(id));
  if (undated.length === 0) return out;
  // clan-scope: global -- the same seats; each is matched only against its own clan's name.
  const reported = await db
    .select({ id: clanMemberships.id, d: accountGameClans.joinedOn })
    .from(clanMemberships)
    .innerJoin(clans, and(eq(clans.id, clanMemberships.clanId), isNotNull(clans.ingameNameVerifiedAt)))
    .innerJoin(
      accountGameClans,
      and(eq(accountGameClans.accountId, clanMemberships.accountId), isNotNull(accountGameClans.joinedOn)),
    )
    .innerJoin(
      gameClans,
      and(
        eq(gameClans.id, accountGameClans.gameClanId),
        // lib/gameClanReport gameClanKey, in SQL — the same match lib/gameClans makes.
        sql`${gameClans.nameKey} = lower(trim(regexp_replace(${clans.inGameName}, '[\\s_\\u00a0]+', ' ', 'g')))`,
      ),
    )
    .where(inArray(clanMemberships.id, undated));
  for (const r of reported) if (r.d && /^\d{4}-\d{2}-\d{2}$/.test(r.d)) out.set(r.id, r.d);
  return out;
}

// ── Personas (one human, several accounts) ───────────────────────────────────────────────────────

export interface PersonaAccount {
  /** The CHARACTER (accounts.id). */
  accountId: number;
  /** Its seat in THIS clan, or null when it plays elsewhere — the link target, and the status below. */
  id: number | null;
  rsn: string;
  /** Where it stands in this clan: a member, a guest, or not here at all. */
  status: 'member' | 'guest' | 'out';
  /** Ironman mode, when the plugin has reported it (lib/accountType). */
  accountType: string | null;
  isPrimary: boolean;
  ehp: number | null;
  ehb: number | null;
  overallXp: number | null;
  /** When this character joined THIS clan in game ('YYYY-MM-DD'), from the roster sync. */
  joinedOn: string | null;
}

export interface Persona {
  /** Clan insiders only (lib/rosterVisibility); null for anyone else. */
  discordUsername: string | null;
  /** Clan insiders only. Built here so the Discord id is never a field of its own. */
  avatarUrl: string | null;
  accounts: PersonaAccount[];
  totalEhp: number;
  totalEhb: number;
  totalXp: number;
}

/**
 * The person behind an account, and every other account they've linked.
 *
 * Grouping is by users.id — i.e. by LINKED DISCORD — and nothing else. Guessing at alts from name
 * similarity or shared play patterns would eventually merge two different people, which is the one
 * mistake this feature can't make. Accounts that never linked stay separate, correctly.
 *
 * Returns null when the member has no linked account or is the only one on it: a "persona" of one is
 * just the profile you're already looking at.
 */
export async function getPersona(clanMemberId: number, viewer: { insider: boolean } = { insider: false }): Promise<Persona | null> {
  // clan-scope: global -- keyed by a SEAT, and a seat belongs to exactly one clan, so the clan rides along with the id.
  const member = await findRosterSeat(eq(clanRoster.id, clanMemberId));
  if (!member?.playerId) return null;

  // THE SAME MISTAKE IN THE OTHER PAIR OF ID SPACES. `member.playerId` names a PERSON; `users.id`
  // names a LOGIN. Matching one against the other returns whichever unrelated account happens to
  // share the number — so a member's persona could carry a stranger's display name. The login that
  // belongs to a person is the one whose `playerId` points back at them.
  const user = await db.query.users.findFirst({ where: eq(users.playerId, member.playerId) });
  const rows = await listMembers(member.clanId);

  // EVERY CHARACTER THE PERSON OWNS, in every clan — each marked member / guest / not in this clan.
  // This used to show only the characters seated here, on the theory that someone's alts elsewhere
  // were that clan's business. Anvil's position now is the opposite: characters are the PERSON's,
  // and a clan seeing the whole of who it is dealing with is the point (the clan cannot change any
  // of them — lib/characterReports). Claimed characters only: an unclaimed roster entry has no person.
  // clan-scope: global -- one person's own characters, across clans by definition; their seats HERE are joined below.
  const owned = await db
    .select({
      accountId: accounts.id,
      rsn: accounts.rsn,
      isPrimary: accounts.isPrimary,
      accountType: accounts.accountType,
      overallXp: accounts.statsOverallXp,
    })
    .from(accounts)
    .where(and(eq(accounts.playerId, member.playerId), isNotNull(accounts.claimedAt)));
  const seatsHere = await db
    .select({ id: clanRoster.id, accountId: clanRoster.accountId, kind: clanRoster.kind })
    .from(clanRoster)
    // Member and guest seats: an event player's seat is not standing here (one per event, read as "guest").
    .where(and(eq(clanRoster.clanId, member.clanId), eq(clanRoster.playerId, member.playerId), isNull(clanRoster.leftAt), rosterClanSeat()));
  const seatByAccount = new Map(seatsHere.map((x) => [x.accountId, x]));
  // WHAT KEEPS A CHARACTER WITHOUT A SEAT HERE OFF THIS CARD — the same consent the apex reads
  // (lib/apexProfiles), because listing a character under this person is LINKING it to them: the
  // person agreed to have their characters linked publicly (players.linkAccountsPublicly).
  // Off, and only the characters seated here show — a clan always sees what it holds a
  // seat for (lib/accountVisibility). A platform-banned person's other characters are not shown.
  const ownerRow = await db.query.players.findFirst({
    where: eq(players.id, member.playerId),
    columns: { linkAccountsPublicly: true, banned: true },
  });
  const linkable = !!ownerRow?.linkAccountsPublicly && !ownerRow?.banned;
  //
  // AND WHO IS LOOKING. Any signed-in visitor to a public clan's member page used to get the whole
  // card: the Discord name and face, and every character seated here. Someone outside the clan now
  // gets only what the person agreed to link, and no Discord identity.
  for (let i = owned.length - 1; i >= 0; i--) {
    const visible = personaCharacterVisible({
      insider: viewer.insider,
      seatedHere: seatByAccount.has(owned[i].accountId),
      linkable,
    });
    if (!visible) owned.splice(i, 1);
  }
  // An unclaimed seat on this person (rare — a roster entry under a placeholder) still belongs here.
  for (const seat of viewer.insider ? seatsHere : []) {
    if (!owned.some((o) => o.accountId === seat.accountId)) {
      const row = rows.find((r) => r.id === seat.id);
      owned.push({ accountId: seat.accountId, rsn: row?.rsn ?? '', isPrimary: 0, accountType: null, overallXp: row?.overallXp ?? null });
    }
  }
  if (owned.length <= 1) return null;

  const statsById = new Map(rows.map((r) => [r.id, r]));
  const joinedBySeat = await ingameJoinDates(seatsHere.map((x) => x.id));
  const rank = { member: 0, guest: 1, out: 2 } as const;
  const characters: PersonaAccount[] = owned
    .map((o) => {
      const seat = seatByAccount.get(o.accountId);
      const stats = seat ? statsById.get(seat.id) : undefined;
      const status: PersonaAccount['status'] = !seat ? 'out' : seat.kind === 'member' ? 'member' : 'guest';
      return {
        accountId: o.accountId,
        id: seat?.id ?? null,
        rsn: o.rsn,
        status,
        accountType: o.accountType ?? null,
        isPrimary: o.isPrimary === 1,
        ehp: stats?.ehp ?? null,
        ehb: stats?.ehb ?? null,
        overallXp: stats?.overallXp ?? o.overallXp ?? null,
        joinedOn: seat ? (joinedBySeat.get(seat.id) ?? null) : null,
      };
    })
    .sort(
      (a, b) =>
        Number(b.isPrimary) - Number(a.isPrimary) || rank[a.status] - rank[b.status] || (b.ehp ?? 0) - (a.ehp ?? 0),
    );
  return {
    discordUsername: viewer.insider ? user?.discordUsername ?? null : null,
    avatarUrl: viewer.insider && user?.discordId ? avatarUrl(user.discordId, user.discordAvatar) : null,
    accounts: characters,
    // Summed, not averaged: hours spent on an alt are still hours this person played.
    totalEhp: characters.reduce((sum, a) => sum + (a.ehp ?? 0), 0),
    totalEhb: characters.reduce((sum, a) => sum + (a.ehb ?? 0), 0),
    totalXp: characters.reduce((sum, a) => sum + (a.overallXp ?? 0), 0),
  };
}

// ── Milestones in reach ──────────────────────────────────────────────────────────────────────────

export interface UpcomingMilestone {
  label: string;
  /** Which skill or boss it is about, so the list can show its picture. */
  kind: 'skill' | 'boss';
  key: string;
  /** The level, XP or kill count it lands on. */
  target: number;
  remaining: string;
  progress: number;
}

/**
 * What this member is closest to earning. The milestone log only ever looks backwards; the question
 * a player actually asks is "what am I near?".
 */
export function getUpcomingMilestones(profile: AccountProfile, limit = 12): UpcomingMilestone[] {
  const out: UpcomingMilestone[] = [];
  const XP_STEPS = [10_000_000, 25_000_000, 50_000_000, 100_000_000, 200_000_000];
  const KC_STEPS = [100, 500, 1_000, 2_500, 5_000, 10_000, 25_000];

  for (const skill of profile.skills) {
    if (skill.xp <= 0) continue;
    if (skill.level < 99) {
      const p = progressToLevel(skill.xp, 99);
      out.push({
        kind: 'skill',
        key: skill.key,
        target: 99,
        label: `99 ${SKILL_LABELS[skill.key] ?? skill.key}`,
        remaining: `${fmtCompact(p.xpToNext)} XP`,
        progress: p.progress,
      });
    }
    const nextXp = XP_STEPS.find((t) => skill.xp < t);
    if (nextXp) {
      out.push({
        kind: 'skill',
        key: skill.key,
        target: nextXp,
        label: `${fmtCompact(nextXp)} ${SKILL_LABELS[skill.key] ?? skill.key} XP`,
        remaining: `${fmtCompact(nextXp - skill.xp)} XP`,
        progress: skill.xp / nextXp,
      });
    }
  }

  // Boss keys are hiscores identifiers, not names: without this the card read
  // "100 daggannothSupreme" instead of "100 Dagannoth Supreme kills".
  const bossLabel = new Map(BOSSES.map((b) => [b.key, b.label]));
  for (const boss of profile.bosses) {
    const nextKc = KC_STEPS.find((t) => boss.kc < t);
    if (!nextKc) continue;
    out.push({
      kind: 'boss',
      key: boss.key,
      target: nextKc,
      label: `${nextKc.toLocaleString()} ${bossLabel.get(boss.key) ?? boss.key} kills`,
      remaining: `${(nextKc - boss.kc).toLocaleString()} kills`,
      progress: boss.kc / nextKc,
    });
  }

  return out.sort((a, b) => b.progress - a.progress).slice(0, limit);
}

/** Short number for a milestone label — 13.0M rather than 13,034,431. */
function fmtCompact(n: number): string {
  if (n >= 1_000_000) return `${(n / 1_000_000).toFixed(n >= 10_000_000 ? 0 : 1)}M`;
  if (n >= 1_000) return `${(n / 1_000).toFixed(0)}K`;
  return n.toLocaleString();
}
