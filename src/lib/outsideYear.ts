// A year's Wrapped for a player who is NOT on Anvil: asks the public Wise Old Man API for their year
// and hands it to lib/outsideYearRules. Used by the year page and its cards only when no character
// of that name is on Anvil.
//
// GOING EASY ON IT. Four requests per player, the first one alone so an unknown name costs one. The
// answer is kept for half a day (outside_years), everybody asking at once shares one read, and one budget
// stays under the limit (20 requests a minute, 100 with a key in WISE_OLD_MAN_API_KEY). Being told to
// slow down stops all reads for as long as it says. All of it is counted in Postgres, because
// production runs several copies of the site (lib/crossProcess). It only reads theirs;
// the name joins our own daily readings instead (lib/trackedNames), so next year needs them less.
// Everything shown is what the public hiscores already say, so any name works.

import { and, asc, eq, gt, gte, isNotNull, isNull, lt } from 'drizzle-orm';

import { db } from '@/db';
import { accounts, accountStatSnapshots, memberDailyStats, memberMilestones, outsideYears } from '@/db/schema';
import { normalizeRsn } from '@/lib/auth';
import { getClientIp } from '@/lib/clientIp';
import { claimWindow, sharedWork, takeBudget, windowHeld } from '@/lib/crossProcess';
import type { HiscoresSnapshot } from '@/lib/hiscores';
import { log } from '@/lib/logger';
import { isYearKey, monthHasAnything, wrappedIsOpen } from '@/lib/monthlyWrappedRules';
import {
  gainedNothing,
  outsideName,
  outsideStoryInput,
  ownStoryInput,
  sameName,
  type OutsideAchievement,
  type OutsideGains,
  type OutsidePlayer,
  type OutsideReading,
} from '@/lib/outsideYearRules';
import { publicHiscoresCard } from '@/lib/publicHiscoresCard';
import { rateLimitByKey } from '@/lib/rate-limit';
import { trackName } from '@/lib/trackedNames';
import { STORY_ICONS, type YearStory } from '@/lib/yearlyStory';
import { buildStory } from '@/lib/yearlyStoryRules';
import type { YearlyWrapped } from '@/lib/yearlyWrappedRules';

const API = 'https://api.wiseoldman.net/v2/players';
const FIRST_YEAR = 2026;
const TIMEOUT_MS = 12_000;

export type OutsideYear =
  | { kind: 'year'; rsn: string; y: YearlyWrapped; story: YearStory }
  /** Read all year (or since a day in it), and nothing went up. */
  | { kind: 'quiet'; rsn: string; since: string | null }
  /** Nobody has ever read this name, or not twice this year. */
  | { kind: 'unknown'; rsn: string; tracking: boolean }
  /** Too many lookups right now, or it didn't answer: worth trying again. */
  | { kind: 'busy'; rsn: string };

/** It has never heard of this name. */
export class Unknown extends Error {}

// On globalThis: the page and the card routes are bundled apart and would each keep their own copy.
const inflight = ((globalThis as { __anvilOutsideYears?: Map<string, Promise<OutsideYear>> }).__anvilOutsideYears ??= new Map());

const SCOPE = 'outside-year';
const PER_PLAYER = 4;
/** Longer than one player's reads take, timeouts and all. */
const WORK_MS = 60_000;
/** Requests a minute, all copies of the site together. Kept a little under the real limit with a key. */
const perMinute = () => (process.env.WISE_OLD_MAN_API_KEY ? 92 : 20);
/** Told to slow down: nothing is read until this lapses. */
const toldToWait = () => windowHeld(SCOPE, 'quiet');

/** What one lookup has spent. */
export interface Spent {
  requests: number;
}

export async function read<T>(path: string, spent: Spent): Promise<T> {
  if (await toldToWait()) throw new Error('outside year read: told to wait');
  spent.requests++;
  const key = process.env.WISE_OLD_MAN_API_KEY;
  const res = await fetch(`${API}/${path}`, {
    cache: 'no-store',
    signal: AbortSignal.timeout(TIMEOUT_MS),
    headers: {
      'User-Agent': process.env.WISE_OLD_MAN_USER_AGENT || 'Anvil clan-events (https://anvilosrs.com)',
      ...(key ? { 'x-api-key': key } : {}),
    },
  });
  // 400 is a name it won't look up.
  if (res.status === 404 || res.status === 400) throw new Unknown();
  if (res.status === 429) await claimWindow(SCOPE, 'quiet', Math.min(3600, Math.max(30, Number(res.headers.get('retry-after')) || 60)) * 1000);
  if (!res.ok) throw new Error(`outside year read ${res.status}`);
  return (await res.json()) as T;
}

/**
 * Our own daily readings of a name somebody looked up (lib/trackedNames), or null when there are none
 * this year. Hiscores readings from after the lookup only: the character may have had an owner on
 * Anvil before, and nothing from their time here (events, drops, bests) belongs on a public page.
 */
export async function ownYear(rsn: string, year: string, fromTheStart: boolean): Promise<OutsideYear | null> {
  // clan-scope: global -- a character belongs to a person, not to a clan.
  const acct = await db.query.accounts.findFirst({
    where: and(
      eq(accounts.rsnNormalized, normalizeRsn(rsn)),
      isNotNull(accounts.trackedAt),
      isNull(accounts.claimedAt),
      isNull(accounts.erasedAt),
      isNull(accounts.hiscoresOptOutAt),
    ),
    columns: { id: true, rsn: true, trackedAt: true },
  });
  if (!acct?.trackedAt) return null;
  const from = acct.trackedAt.slice(0, 10);
  if (fromTheStart && from > `${year}-01-07`) return null;
  const end = `${Number(year) + 1}-01-01`;
  const [rows, milestones, snap] = await Promise.all([
    // clan-scope: global -- one account's own history, by id. The day of the lookup itself is only a starting line.
    db
      .select({ day: memberDailyStats.day, xpGained: memberDailyStats.xpGained, ehpMilliGained: memberDailyStats.ehpMilliGained, ehbMilliGained: memberDailyStats.ehbMilliGained, deltas: memberDailyStats.deltas })
      .from(memberDailyStats)
      .where(and(eq(memberDailyStats.accountId, acct.id), gt(memberDailyStats.day, from), gte(memberDailyStats.day, `${year}-01-01`), lt(memberDailyStats.day, end)))
      .orderBy(asc(memberDailyStats.day)),
    // clan-scope: global -- one account's own history, by id.
    db
      .select({ kind: memberMilestones.kind, metric: memberMilestones.metric, threshold: memberMilestones.threshold, noticedAt: memberMilestones.noticedAt })
      .from(memberMilestones)
      .where(and(eq(memberMilestones.accountId, acct.id), gt(memberMilestones.noticedAt, acct.trackedAt), gte(memberMilestones.noticedAt, `${year}-01-01`), lt(memberMilestones.noticedAt, end))),
    db.query.accountStatSnapshots.findFirst({ where: eq(accountStatSnapshots.accountId, acct.id), columns: { snapshot: true } }),
  ]);
  let skills: HiscoresSnapshot['skills'] = {};
  try {
    skills = snap?.snapshot ? ((JSON.parse(snap.snapshot) as HiscoresSnapshot).skills ?? {}) : {};
  } catch {
    // An unreadable snapshot only costs the hours estimate some precision.
  }
  const input = ownStoryInput({
    rsn: acct.rsn,
    year,
    now: new Date(),
    since: from,
    rows,
    milestones: milestones.filter((m): m is typeof m & { noticedAt: string } => m.noticedAt != null),
    xpNow: new Map(Object.entries(skills).map(([k, v]) => [k, v?.xp ?? 0])),
  });
  if (!monthHasAnything(input.y)) return null;
  return { kind: 'year', rsn: acct.rsn, y: input.y, story: { input, slides: buildStory(input, STORY_ICONS) } };
}

/** They have no year of this player: whatever we have ourselves, else start reading them today if they're on the hiscores. */
async function nothing(rsn: string, year: string): Promise<OutsideYear> {
  const own = await ownYear(rsn, year, false);
  if (own) return own;
  const card = await publicHiscoresCard(rsn);
  return { kind: 'unknown', rsn, tracking: card.kind === 'card' && (await trackName(rsn)) };
}

async function fetchYear(rsn: string, year: string, spent: Spent): Promise<OutsideYear> {
  // Our own readings first when they cover the year: no request, and they know every day.
  const own = await ownYear(rsn, year, true).catch(() => null);
  if (own) return own;
  const name = encodeURIComponent(rsn);
  const span = `startDate=${year}-01-01T00:00:00Z&endDate=${Number(year) + 1}-01-01T00:00:00Z`;
  try {
    const player = await read<OutsidePlayer>(name, spent);
    // First, and quick: no year means no wait for the history, which takes several seconds.
    const gains = await read<OutsideGains>(`${name}/gained?${span}`, spent);
    if (!gains.startsAt || gains.startsAt === gains.endsAt) return nothing(player.displayName, year);
    // Read all year and nothing moved: the same, no history to wait for.
    const { y } = outsideStoryInput({ year, now: new Date(), player, gains, readings: [], achievements: [] });
    if (gainedNothing(y)) {
      void trackName(player.displayName);
      return (await ownYear(player.displayName, year, false)) ?? { kind: 'quiet', rsn: player.displayName, since: y.trackedSince };
    }
    const [readings, achievements] = await Promise.all([
      // The story stands without these two: no day slides, no 99s.
      read<OutsideReading[]>(`${name}/snapshots/timeline?metric=overall&${span}`, spent).catch(() => []),
      read<OutsideAchievement[]>(`${name}/achievements`, spent).catch(() => []),
    ]);
    // From here on we read them ourselves too.
    void trackName(player.displayName);
    const input = outsideStoryInput({ year, now: new Date(), player, gains, readings, achievements });
    return { kind: 'year', rsn: player.displayName, y: input.y, story: { input, slides: buildStory(input, STORY_ICONS) } };
  } catch (err) {
    if (err instanceof Unknown) return nothing(rsn, year);
    log.warn('outsideYear.fail', { year }, err);
    return { kind: 'busy', rsn };
  }
}

const KEEP_MS = { year: 12 * 3600_000, quiet: 3 * 3600_000, unknown: 3600_000 };

async function stored(key: string): Promise<OutsideYear | null> {
  const row = await db.query.outsideYears.findFirst({ where: and(eq(outsideYears.key, key), gt(outsideYears.expiresAt, new Date().toISOString())) });
  if (!row) return null;
  try {
    return JSON.parse(row.body) as OutsideYear;
  } catch {
    return null;
  }
}

/** Only answers are kept: "busy" is for whoever asked just then. */
async function store(key: string, value: OutsideYear): Promise<void> {
  if (value.kind === 'busy') return;
  const now = Date.now();
  const row = { body: JSON.stringify(value), expiresAt: new Date(now + KEEP_MS[value.kind]).toISOString() };
  await db.insert(outsideYears).values({ key, ...row }).onConflictDoUpdate({ target: outsideYears.key, set: row });
  await db.delete(outsideYears).where(lt(outsideYears.expiresAt, new Date(now).toISOString()));
}

/** Do something that takes up to `n` requests, when the shared allowance has room for them; null when not now. */
export async function withinAllowance<T>(n: number, work: (spent: Spent) => Promise<T>): Promise<T | null> {
  if (await toldToWait()) return null;
  const budget = await takeBudget(SCOPE, n, perMinute(), 60_000, WORK_MS);
  if (!budget) return null;
  const spent: Spent = { requests: 0 };
  try {
    return await work(spent);
  } finally {
    await budget.settle(spent.requests);
  }
}

async function readAndStore(rsn: string, year: string, key: string): Promise<OutsideYear> {
  const value = await withinAllowance(PER_PLAYER, async (spent) => {
    const v = await fetchYear(rsn, year, spent);
    await store(key, v);
    return v;
  });
  return value ?? { kind: 'busy', rsn };
}

/**
 * The year of somebody not on Anvil. Null when this name or year gets no page at all. `visitor` is
 * whoever is asking (request headers): reading somebody new spends from their own small budget first.
 */
export async function outsideYear(raw: string, year: string, visitor: { get(name: string): string | null }): Promise<OutsideYear | null> {
  const rsn = outsideName(raw);
  if (!rsn || !isYearKey(year) || Number(year) < FIRST_YEAR || !wrappedIsOpen(year)) return null;

  const key = `${sameName(rsn)}:${year}`;
  const kept = await stored(key);
  if (kept) return kept;
  const joined = inflight.get(key);
  if (joined) return joined;
  if (!(await rateLimitByKey(SCOPE, getClientIp({ headers: visitor }), { limit: 5, windowMs: 60_000 })).ok) return { kind: 'busy', rsn };
  // Again after the wait: somebody may have started this very read. Nothing is awaited from here to the set.
  const started = inflight.get(key);
  if (started) return started;
  const value = sharedWork(SCOPE, key, WORK_MS, () => stored(key), () => readAndStore(rsn, year, key))
    .then((v): OutsideYear => v ?? { kind: 'busy', rsn })
    .catch((err): OutsideYear => {
      log.warn('outsideYear.fail', { year }, err);
      return { kind: 'busy', rsn };
    })
    .finally(() => inflight.delete(key));
  inflight.set(key, value);
  return value;
}
