// A member's year from before Anvil first read them, from the same public API as lib/outsideYear and
// inside the same allowance. Asked for when somebody opens their year, one character at a time, and
// only once: the past doesn't change. A page waits a few seconds for it, then shows what Anvil has.

import { and, asc, eq, gte, isNull, lt, sql } from 'drizzle-orm';

import { db } from '@/db';
import { accounts, accountStatSnapshots, earlierYears, memberDailyStats } from '@/db/schema';
import { claimWindow, sharedWork, windowHeld } from '@/lib/crossProcess';
import { shapeEarlier, type EarlierYear, type StartLine } from '@/lib/earlierYearRules';
import type { HiscoresSnapshot } from '@/lib/hiscores';
import { log } from '@/lib/logger';
import { read, Unknown, withinAllowance } from '@/lib/outsideYear';
import { outsideName, type OutsideAchievement, type OutsideGains, type OutsideReading } from '@/lib/outsideYearRules';

const FIRST_YEAR = 2026;
const SCOPE = 'earlier-year';
const REQUESTS = 3;
const HOLD_MS = 60_000;
/** How long a page waits before it goes on without. */
const PATIENCE_MS = 9_000;
/** After a failure, or no room, nobody tries this character again for a moment. */
const RETRY_MS = 45_000;
/** "Nothing there" is asked again after this. */
const EMPTY_MS = 7 * 86_400_000;

/** `settled` is false when it may still come: don't keep an answer built without it. */
export interface Earlier {
  value: EarlierYear | null;
  settled: boolean;
}
const NONE: Earlier = { value: null, settled: true };

async function stored(accountId: number, year: string, firstDay: string): Promise<{ value: EarlierYear | null } | null> {
  const row = await db.query.earlierYears.findFirst({ where: and(eq(earlierYears.accountId, accountId), eq(earlierYears.year, year)) });
  if (!row || row.firstDay !== firstDay) return null;
  if (!row.body) return Date.now() - Date.parse(row.fetchedAt) < EMPTY_MS ? { value: null } : null;
  return { value: JSON.parse(row.body) as EarlierYear };
}

/** Where Anvil's readings of this year start: their XP now, less everything gained since. */
async function startLine(accountId: number, year: string): Promise<StartLine | null> {
  // clan-scope: global -- one account's own history, by id.
  const rows = await db
    .select({ overallXp: memberDailyStats.overallXp, xpGained: memberDailyStats.xpGained, deltas: memberDailyStats.deltas })
    .from(memberDailyStats)
    .where(and(eq(memberDailyStats.accountId, accountId), gte(memberDailyStats.day, `${year}-01-01`)))
    .orderBy(asc(memberDailyStats.day));
  const snap = await db.query.accountStatSnapshots.findFirst({ where: eq(accountStatSnapshots.accountId, accountId), columns: { snapshot: true } });
  if (!rows.length || !snap?.snapshot) return null;
  const skills: Record<string, number> = {};
  for (const [k, v] of Object.entries((JSON.parse(snap.snapshot) as HiscoresSnapshot).skills ?? {})) if (v && v.xp > 0) skills[k] = v.xp;
  for (const r of rows) {
    const gained = r.deltas ? ((JSON.parse(r.deltas) as { skills?: Record<string, number> }).skills ?? {}) : {};
    for (const [k, v] of Object.entries(gained)) if (skills[k] != null) skills[k] -= v;
  }
  return { overallXp: rows[0].overallXp - rows[0].xpGained, skills };
}

async function fetchAndStore(accountId: number, rsn: string, year: string, firstDay: string): Promise<{ value: EarlierYear | null } | null> {
  const start = await startLine(accountId, year);
  // The day before our first one: nothing is counted twice.
  const end = new Date(Date.parse(`${firstDay}T00:00:00Z`) - 86_400_000).toISOString();
  const span = `startDate=${year}-01-01T00:00:00Z&endDate=${end}`;
  const name = encodeURIComponent(rsn);
  // No reading to compare theirs with: nothing can be shown to be this character's.
  const got = !start ? { value: null } : await withinAllowance(REQUESTS, async (spent): Promise<{ value: EarlierYear | null }> => {
    try {
      const gains = await read<OutsideGains>(`${name}/gained?${span}`, spent);
      const shape = (readings: OutsideReading[], achievements: OutsideAchievement[]) => shapeEarlier({ rsn, year, now: new Date(), start, gains, readings, achievements });
      // Not theirs, or nothing in it: no need for the slow history.
      if (!shape([], [])) return { value: null };
      const [readings, achievements] = await Promise.all([
        read<OutsideReading[]>(`${name}/snapshots/timeline?metric=overall&${span}`, spent),
        read<OutsideAchievement[]>(`${name}/achievements`, spent),
      ]);
      return { value: shape(readings, achievements) };
    } catch (err) {
      if (err instanceof Unknown) return { value: null };
      throw err;
    }
  });
  if (!got) return null;
  const row = { firstDay, body: got.value ? JSON.stringify(got.value) : null, fetchedAt: new Date().toISOString() };
  await db.insert(earlierYears).values({ accountId, year, ...row }).onConflictDoUpdate({ target: [earlierYears.accountId, earlierYears.year], set: row });
  return got;
}

/** What this character did in `year` before Anvil's first reading of them, and the day of that reading. */
export async function earlierYear(accountId: number, rsn: string, year: string): Promise<Earlier & { firstDay: string | null }> {
  if (Number(year) < FIRST_YEAR) return { ...NONE, firstDay: null };
  // clan-scope: global -- one account's own history, by id.
  const [first] = await db
    .select({ day: memberDailyStats.day })
    .from(memberDailyStats)
    .where(and(eq(memberDailyStats.accountId, accountId), gte(memberDailyStats.day, `${year}-01-01`), lt(memberDailyStats.day, `${Number(year) + 1}-01-01`)))
    .orderBy(asc(memberDailyStats.day))
    .limit(1);
  const firstDay = first?.day ?? null;
  if (!firstDay || firstDay <= `${year}-01-07` || !outsideName(rsn)) return { ...NONE, firstDay };
  const kept = await stored(accountId, year, firstDay);
  if (kept) return { value: kept.value, settled: true, firstDay };

  const acct = await db.query.accounts.findFirst({ where: eq(accounts.id, accountId), columns: { hiscoresOptOutAt: true } });
  if (!acct || acct.hiscoresOptOutAt) return { ...NONE, firstDay };
  const key = `${accountId}:${year}`;
  if (await windowHeld(`${SCOPE}-retry`, key)) return { value: null, settled: false, firstDay };

  const work = sharedWork(SCOPE, key, HOLD_MS, () => stored(accountId, year, firstDay), async () => {
    const got = await fetchAndStore(accountId, rsn, year, firstDay).catch((err) => {
      log.warn('earlierYear.fail', { year }, err);
      return null;
    });
    if (!got) await claimWindow(`${SCOPE}-retry`, key, RETRY_MS);
    return got;
  }).catch((err) => {
    log.warn('earlierYear.fail', { year }, err);
    return null;
  });
  let timer: ReturnType<typeof setTimeout> | undefined;
  const got = await Promise.race([work, new Promise<null>((r) => { timer = setTimeout(() => r(null), PATIENCE_MS); })]);
  clearTimeout(timer);
  return got ? { value: got.value, settled: true, firstDay } : { value: null, settled: false, firstDay };
}

/**
 * Fill in a few characters nobody has opened yet, claimed ones first, so their year is whole the
 * first time. A few per call, from the same allowance as everybody looking somebody up.
 */
export async function fillEarlierYears(year: string, limit: number): Promise<{ asked: number; found: number; later: number; left: number }> {
  if (Number(year) < FIRST_YEAR) return { asked: 0, found: 0, later: 0, left: 0 };
  // clan-scope: global -- every character with readings this year, whatever clan it is in.
  const waiting = await db
    .select({ id: accounts.id, rsn: accounts.rsn, left: sql<number>`count(*) over ()::int` })
    .from(accounts)
    .innerJoin(memberDailyStats, and(eq(memberDailyStats.accountId, accounts.id), gte(memberDailyStats.day, `${year}-01-01`), lt(memberDailyStats.day, `${Number(year) + 1}-01-01`)))
    .leftJoin(earlierYears, and(eq(earlierYears.accountId, accounts.id), eq(earlierYears.year, year)))
    .where(and(isNull(accounts.hiscoresOptOutAt), isNull(earlierYears.accountId)))
    .groupBy(accounts.id)
    .having(sql`min(${memberDailyStats.day}) > ${`${year}-01-07`}`)
    // In no order otherwise: one that keeps failing must not hold up the rest.
    .orderBy(sql`${accounts.claimedAt} is null`, sql`random()`)
    .limit(limit);
  let found = 0;
  let later = 0;
  for (const a of waiting) {
    const r = await earlierYear(a.id, a.rsn, year);
    if (r.value) found++;
    if (!r.settled) later++;
  }
  return { asked: waiting.length, found, later, left: Math.max(0, (waiting[0]?.left ?? 0) - waiting.length + later) };
}
