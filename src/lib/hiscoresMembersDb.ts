// The reads and writes behind lib/hiscoresMembers: members not on Anvil yet, read from the hiscores.
// The rules themselves are in that file and tested without a database; this only fetches what they
// need and applies what they decide.

import { and, asc, desc, eq, gte, inArray, isNotNull, isNull, lt, or, sql } from 'drizzle-orm';

import { db } from '@/db';
import {
  accountPeriodBaselines,
  accountRecords,
  accountStatSnapshots,
  accounts,
  clanMemberships,
  clanRoster,
  earlierYears,
  memberDailyStats,
  memberMilestones,
  settings,
  weeklyCompetitions,
  weeklyParticipants,
} from '@/db/schema';
import { weeklyMetricLabel } from '@/lib/constants';
import { parseActivityBlob } from '@/lib/hiscoresActivities';
import {
  HISCORES_IN_COMPETITIONS_KEY,
  HISCORES_MEMBERS_KEY,
  readingsExpired,
  settingOn,
  thinToWeekly,
  type NotOnAnvilDetail,
} from '@/lib/hiscoresMembers';
import { log } from '@/lib/logger';
import { hiddenNameSet } from '@/lib/rosterVisibility';
import { getSetting } from '@/lib/settings';

export interface HiscoresSwitches {
  /** Read the hiscores for roster names not on Anvil. */
  reads: boolean;
  /** Let those readings count in Skill and Boss of the Week. */
  competitions: boolean;
}

export async function hiscoresSwitches(clanId: number): Promise<HiscoresSwitches> {
  const [reads, competitions] = await Promise.all([
    getSetting(clanId, HISCORES_MEMBERS_KEY),
    getSetting(clanId, HISCORES_IN_COMPETITIONS_KEY),
  ]);
  return { reads: settingOn(reads), competitions: settingOn(competitions) };
}

/** Every clan that turned a switch OFF. Both default on, so the stored 'false' rows are the whole answer. */
export async function clansWithSwitchOff(key: string): Promise<Set<number>> {
  // clan-scope: global -- one read for the whole sweep, a cron tick IS every clan.
  const rows = await db
    .select({ clanId: settings.clanId, value: settings.value })
    .from(settings)
    .where(eq(settings.key, key));
  return new Set(rows.filter((r) => !settingOn(r.value)).map((r) => r.clanId));
}

/**
 * The live roster names of this clan that are not on Anvil, as name keys: hidden from anyone outside
 * the clan (lib/clanInsider hiddenNamesForViewer).
 */
export async function unclaimedRosterNames(clanId: number): Promise<Set<string>> {
  const rows = await db
    .select({ rsn: accounts.rsn })
    .from(clanMemberships)
    .innerJoin(accounts, eq(accounts.id, clanMemberships.accountId))
    .where(and(eq(clanMemberships.clanId, clanId), isNull(clanMemberships.leftAt), isNull(accounts.claimedAt)));
  return hiddenNameSet(rows.map((r) => r.rsn));
}

/** A condition on `accounts`: on Anvil (claimed by a signed-in person). For public lists of names. */
export const onAnvilAccount = isNotNull(accounts.claimedAt);

// ── The side panel ─────────────────────────────────────────────────────────────────────────────


/**
 * What the members list's side panel shows for each name not on Anvil. For the clan's own members
 * only: the caller has already decided the viewer is inside the clan.
 */
export async function notOnAnvilDetails(clanId: number, accountIds: number[]): Promise<Record<number, NotOnAnvilDetail>> {
  const ids = [...new Set(accountIds)];
  if (ids.length === 0) return {};
  const since = new Date(Date.now() - 7 * 86_400_000).toISOString().slice(0, 10);
  const [acctRows, seats, snaps, firstDays, weekXp] = await Promise.all([
    // clan-scope: global -- the accounts behind this clan's own seats, by id.
    db
      .select({ id: accounts.id, accountType: accounts.accountType, polledAt: accounts.statsPolledAt, activities: accounts.statsActivities, optOut: accounts.hiscoresOptOutAt, overallXp: accounts.statsOverallXp })
      .from(accounts)
      .where(inArray(accounts.id, ids)),
    db
      .select({ accountId: clanMemberships.accountId, joinedAt: clanMemberships.joinedAt, ingame: clanMemberships.ingameJoinedOn })
      .from(clanMemberships)
      .where(and(eq(clanMemberships.clanId, clanId), inArray(clanMemberships.accountId, ids), isNull(clanMemberships.leftAt))),
    // clan-scope: global -- by account id, as above.
    db.select({ accountId: accountStatSnapshots.accountId, snapshot: accountStatSnapshots.snapshot }).from(accountStatSnapshots).where(inArray(accountStatSnapshots.accountId, ids)),
    // clan-scope: global -- by account id, as above.
    db
      .select({ accountId: memberDailyStats.accountId, first: sql<string>`min(${memberDailyStats.day})` })
      .from(memberDailyStats)
      .where(inArray(memberDailyStats.accountId, ids))
      .groupBy(memberDailyStats.accountId),
    // clan-scope: global -- by account id, as above.
    db
      .select({ accountId: memberDailyStats.accountId, xp: sql<number>`coalesce(sum(${memberDailyStats.xpGained}), 0)` })
      .from(memberDailyStats)
      .where(and(inArray(memberDailyStats.accountId, ids), gte(memberDailyStats.day, since)))
      .groupBy(memberDailyStats.accountId),
  ]);
  const seatBy = new Map(seats.map((s) => [s.accountId, s]));
  const snapBy = new Map(snaps.map((s) => [s.accountId, s.snapshot]));
  const firstBy = new Map(firstDays.map((r) => [r.accountId, r.first]));
  const weekBy = new Map(weekXp.map((r) => [r.accountId, Number(r.xp)]));
  const out: Record<number, NotOnAnvilDetail> = {};
  for (const a of acctRows) {
    let totalLevel: number | null = null;
    let topBoss: NotOnAnvilDetail['topBoss'] = null;
    const raw = snapBy.get(a.id);
    if (raw) {
      try {
        const snap = JSON.parse(raw) as { skills?: Record<string, { level?: number }>; bosses?: Record<string, { score?: number }> };
        const lvl = snap.skills?.overall?.level;
        totalLevel = typeof lvl === 'number' && lvl > 0 ? lvl : null;
        for (const [key, b] of Object.entries(snap.bosses ?? {})) {
          const kc = typeof b?.score === 'number' ? b.score : 0;
          if (kc > 0 && (!topBoss || kc > topBoss.kc)) topBoss = { label: weeklyMetricLabel('boss', key), kc };
        }
      } catch {
        // A corrupt snapshot is a panel without those figures.
      }
    }
    const clues = parseActivityBlob(a.activities).cluesAll?.score ?? null;
    const seat = seatBy.get(a.id);
    out[a.id] = {
      accountId: a.id,
      accountType: a.accountType,
      inClanSince: seat?.ingame ?? seat?.joinedAt?.slice(0, 10) ?? null,
      firstReadDay: firstBy.get(a.id) ?? null,
      polledAt: a.polledAt,
      totalLevel,
      xpWeek: weekBy.has(a.id) ? weekBy.get(a.id)! : firstBy.has(a.id) ? 0 : null,
      topBoss,
      clues: clues && clues > 0 ? clues : null,
      optedOut: a.optOut != null,
      hasReading: a.overallXp != null || raw != null,
    };
  }
  return out;
}

// ── Left out, and dropping readings ────────────────────────────────────────────────────────────

/**
 * Drop everything we read from the hiscores for one account: its history, records, baselines,
 * milestones, the last snapshot and the account's own stat columns. Competition rows are the
 * competitions' records and stay; an active one stops counting them (`setHiscoresOptOut`).
 */
export async function dropReadings(accountId: number): Promise<void> {
  await db.transaction(async (tx) => {
    // clan-scope: global -- one account's own readings, by id.
    await tx.delete(earlierYears).where(eq(earlierYears.accountId, accountId));
    await tx.delete(memberDailyStats).where(eq(memberDailyStats.accountId, accountId));
    await tx.delete(accountRecords).where(eq(accountRecords.accountId, accountId));
    await tx.delete(accountPeriodBaselines).where(eq(accountPeriodBaselines.accountId, accountId));
    await tx.delete(memberMilestones).where(eq(memberMilestones.accountId, accountId));
    await tx.delete(accountStatSnapshots).where(eq(accountStatSnapshots.accountId, accountId));
    await tx
      .update(accounts)
      .set({ statsOverallXp: null, statsActivities: null, statsChangedAt: null, unseenPlayAt: null, statsMissStreak: 0, statsNextDueAt: null })
      .where(eq(accounts.id, accountId));
  });
}

/**
 * Leave a name not on Anvil out of hiscores reading, or read it again. Leaving out drops the readings
 * at once and takes them out of this clan's running Skill or Boss of the Week. Refuses an account on
 * Anvil (that person decides for themselves), and an account another clan also has on its live roster:
 * one clan's staff can't wipe what another clan relies on.
 */
export async function setHiscoresOptOut(
  accountId: number,
  clanId: number,
  leaveOut: boolean,
): Promise<'ok' | 'claimed' | 'missing' | 'shared'> {
  // clan-scope: global -- one account, by id; the route checked the caller's seat in a clan holding it.
  const acct = await db.query.accounts.findFirst({ where: eq(accounts.id, accountId), columns: { id: true, claimedAt: true } });
  if (!acct) return 'missing';
  if (acct.claimedAt) return 'claimed';
  // clan-scope: global -- this account's live seats in every clan, to see whether another clan holds it.
  const seats = await db
    .select({ id: clanMemberships.id, clanId: clanMemberships.clanId })
    .from(clanMemberships)
    .where(and(eq(clanMemberships.accountId, accountId), isNull(clanMemberships.leftAt)));
  if (!seats.some((s) => s.clanId === clanId)) return 'missing';
  if (seats.some((s) => s.clanId !== clanId)) return 'shared';
  // clan-scope: global -- the same account, by id; only this clan holds it (checked above).
  await db.update(accounts).set({ hiscoresOptOutAt: leaveOut ? new Date().toISOString() : null }).where(eq(accounts.id, accountId));
  if (leaveOut) {
    await dropReadings(accountId);
    const seatIds = seats.map((s) => s.id);
    // clan-scope: global -- narrowed by the next query to this clan's own seats' participant rows.
    const live = db
      .select({ id: weeklyCompetitions.id })
      .from(weeklyCompetitions)
      .where(inArray(weeklyCompetitions.status, ['active', 'upcoming']));
    // clan-scope: this clan -- seatIds are this clan's seats only (checked above).
    await db
      .update(weeklyParticipants)
      .set({ optedOut: true })
      .where(and(inArray(weeklyParticipants.clanMemberId, seatIds), inArray(weeklyParticipants.competitionId, live)));
  }
  return 'ok';
}

// ── Retention ──────────────────────────────────────────────────────────────────────────────────

export interface RetentionResult {
  dryRun: boolean;
  /** Accounts whose readings were (or would be) deleted. */
  expired: number;
  /** Accounts whose finished weeks were folded to one point a week. */
  thinned: number;
  rowsFolded: number;
}

/**
 * The daily keep-rules for names not on Anvil:
 *   - readings of a name nothing reads any more, 30 days after the last one, are deleted;
 *   - every other unclaimed account keeps the latest reading plus one point a week.
 * Claimed accounts are never touched.
 */
export async function runHiscoresRetention(opts: { dryRun?: boolean; now?: Date } = {}): Promise<RetentionResult> {
  const dryRun = opts.dryRun ?? false;
  const now = opts.now ?? new Date();
  const result: RetentionResult = { dryRun, expired: 0, thinned: 0, rowsFolded: 0 };
  const clansOff = await clansWithSwitchOff(HISCORES_MEMBERS_KEY);

  // clan-scope: global -- retention is platform-wide, like the sweep that wrote these readings.
  const unclaimed = await db
    .select({ id: accounts.id, polledAt: accounts.statsPolledAt, optOut: accounts.hiscoresOptOutAt, trackedAt: accounts.trackedAt, erasedAt: accounts.erasedAt })
    .from(accounts)
    .where(and(isNull(accounts.claimedAt), or(isNotNull(accounts.statsPolledAt), isNotNull(accounts.statsOverallXp))));
  if (unclaimed.length === 0) return result;

  // Who is still read: a live member seat in a clan that reads, or entered in a running competition.
  const ids = unclaimed.map((a) => a.id);
  const readNow = new Set<number>();
  for (let i = 0; i < ids.length; i += 1000) {
    const chunk = ids.slice(i, i + 1000);
    // clan-scope: global -- every clan's live seats for these accounts.
    const seats = await db
      .select({ accountId: clanMemberships.accountId, clanId: clanMemberships.clanId })
      .from(clanMemberships)
      .where(and(inArray(clanMemberships.accountId, chunk), isNull(clanMemberships.leftAt), eq(clanMemberships.kind, 'member')));
    for (const s of seats) if (!clansOff.has(s.clanId)) readNow.add(s.accountId);
    // clan-scope: global -- running competitions across every clan.
    const racing = await db
      .select({ accountId: clanRoster.accountId })
      .from(weeklyParticipants)
      .innerJoin(clanRoster, eq(clanRoster.id, weeklyParticipants.clanMemberId))
      .innerJoin(weeklyCompetitions, eq(weeklyCompetitions.id, weeklyParticipants.competitionId))
      .where(and(inArray(clanRoster.accountId, chunk), eq(weeklyCompetitions.status, 'active'), eq(weeklyParticipants.optedOut, false)));
    for (const r of racing) readNow.add(r.accountId);
  }

  const nowMs = now.getTime();
  const today = now.toISOString().slice(0, 10);
  for (const a of unclaimed) {
    // Somebody looked the name up: it is read for as long as it isn't left out, and its days are kept
    // whole, since they are what next year's Wrapped is made of (lib/trackedNames).
    if (a.trackedAt != null && a.optOut == null && a.erasedAt == null) continue;
    const read = readNow.has(a.id) && a.optOut == null;
    if (readingsExpired({ claimed: false, readNow: read, polledAt: a.polledAt }, nowMs)) {
      result.expired++;
      if (!dryRun) await dropReadings(a.id);
      continue;
    }
    // clan-scope: global -- one account's own history, by id.
    const rows = await db
      .select({
        id: memberDailyStats.id,
        day: memberDailyStats.day,
        xpGained: memberDailyStats.xpGained,
        ehpMilliGained: memberDailyStats.ehpMilliGained,
        ehbMilliGained: memberDailyStats.ehbMilliGained,
        deltas: memberDailyStats.deltas,
      })
      .from(memberDailyStats)
      .where(and(eq(memberDailyStats.accountId, a.id), lt(memberDailyStats.day, today)))
      .orderBy(asc(memberDailyStats.day));
    const plan = thinToWeekly(rows, today);
    if (plan.deleteIds.length === 0) continue;
    result.thinned++;
    result.rowsFolded += plan.deleteIds.length;
    if (dryRun) continue;
    await db.transaction(async (tx) => {
      for (const u of plan.updates) {
        // clan-scope: global -- rows of this one account, by id.
        await tx
          .update(memberDailyStats)
          .set({ xpGained: u.xpGained, ehpMilliGained: u.ehpMilliGained, ehbMilliGained: u.ehbMilliGained, deltas: u.deltas })
          .where(eq(memberDailyStats.id, u.id));
      }
      // clan-scope: global -- rows of this one account, by id.
      await tx.delete(memberDailyStats).where(inArray(memberDailyStats.id, plan.deleteIds));
    });
  }
  log.info('hiscores-retention.done', { ...result });
  return result;
}

// ── When they join ─────────────────────────────────────────────────────────────────────────────

export interface CarryOver {
  rsn: string;
  claimedAt: string;
  firstReadDay: string;
  /** XP since the first reading. */
  xpSince: number;
  /** The boss they killed most since the first reading. */
  topBoss: { label: string; kills: number } | null;
  /** Finished Skill and Boss of the Week places in the top 10, counted while not on Anvil. */
  topTens: number;
  rank: string | null;
}

/**
 * What carried over for a character that was read from the hiscores before its owner joined: the
 * figures for the "We've been counting for N weeks" card on their own profile. Null when there was no
 * reading before the claim.
 */
export async function carryOverFor(accountId: number, clanId: number): Promise<CarryOver | null> {
  // clan-scope: global -- the viewer's own account, by id (the caller checked it is theirs).
  const acct = await db.query.accounts.findFirst({ where: eq(accounts.id, accountId), columns: { rsn: true, claimedAt: true, statsOverallXp: true } });
  if (!acct?.claimedAt) return null;
  const claimDay = acct.claimedAt.slice(0, 10);
  // clan-scope: global -- this account's own history.
  const before = await db
    .select({ day: memberDailyStats.day, overallXp: memberDailyStats.overallXp, xpGained: memberDailyStats.xpGained })
    .from(memberDailyStats)
    .where(and(eq(memberDailyStats.accountId, accountId), lt(memberDailyStats.day, claimDay)))
    .orderBy(asc(memberDailyStats.day))
    .limit(1);
  const first = before[0];
  if (!first) return null;
  // clan-scope: global -- this account's own history.
  const all = await db
    .select({ xp: memberDailyStats.xpGained, deltas: memberDailyStats.deltas, day: memberDailyStats.day })
    .from(memberDailyStats)
    .where(and(eq(memberDailyStats.accountId, accountId), gte(memberDailyStats.day, first.day)))
    .orderBy(desc(memberDailyStats.day));
  // The first row's gain happened before it, so it does not count.
  let xpSince = 0;
  const kills = new Map<string, number>();
  for (const r of all) {
    if (r.day === first.day) continue;
    xpSince += r.xp;
    try {
      const d = r.deltas ? (JSON.parse(r.deltas) as { bosses?: Record<string, number> }) : null;
      for (const [k, v] of Object.entries(d?.bosses ?? {})) if (typeof v === 'number') kills.set(k, (kills.get(k) ?? 0) + v);
    } catch {
      // A corrupt day is a day without kills.
    }
  }
  const top = [...kills].sort((a, b) => b[1] - a[1])[0];

  const seat = await db
    .select({ id: clanMemberships.id, rank: clanMemberships.rank })
    .from(clanMemberships)
    .where(and(eq(clanMemberships.clanId, clanId), eq(clanMemberships.accountId, accountId), isNull(clanMemberships.leftAt)))
    .limit(1)
    .then((r) => r[0] ?? null);

  let topTens = 0;
  if (seat) {
    // Finished competitions this seat was in, placed by gain among everyone who counted.
    const placed = db
      .select({
        participantId: weeklyParticipants.id,
        clanMemberId: weeklyParticipants.clanMemberId,
        place: sql<number>`rank() over (partition by ${weeklyParticipants.competitionId} order by (coalesce(${weeklyParticipants.currentValue}, 0) - coalesce(${weeklyParticipants.baselineValue}, 0)) desc)`.as('place'),
        gain: sql<number>`coalesce(${weeklyParticipants.currentValue}, 0) - coalesce(${weeklyParticipants.baselineValue}, 0)`.as('gain'),
      })
      .from(weeklyParticipants)
      .innerJoin(weeklyCompetitions, eq(weeklyCompetitions.id, weeklyParticipants.competitionId))
      .where(
        and(
          eq(weeklyCompetitions.clanId, clanId),
          eq(weeklyCompetitions.status, 'completed'),
          gte(weeklyCompetitions.endDate, first.day),
          lt(weeklyCompetitions.startDate, acct.claimedAt),
          eq(weeklyParticipants.optedOut, false),
        ),
      )
      .as('placed');
    const mine = await db
      .select({ n: sql<number>`count(*)` })
      .from(placed)
      .where(and(eq(placed.clanMemberId, seat.id), sql`${placed.place} <= 10`, sql`${placed.gain} > 0`));
    topTens = Number(mine[0]?.n ?? 0);
  }

  return {
    rsn: acct.rsn,
    claimedAt: acct.claimedAt,
    firstReadDay: first.day,
    xpSince,
    topBoss: top && top[1] > 0 ? { label: weeklyMetricLabel('boss', top[0]), kills: top[1] } : null,
    topTens,
    rank: seat?.rank ?? null,
  };
}
