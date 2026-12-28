// Records — the DB half. Rules (period boundaries, rollover, "beats the best") live in
// lib/recordsRules, which is pure and tested.
//
// Cost on the update path: called from recordDailyStats only when something actually moved, so an
// idle tick does nothing. A moving tick reads the account's four baselines and the stored bests for
// the metrics that moved (two indexed reads), and writes only when a period rolls over (at most four
// rows, once per period) or a best improves.

import { db } from '@/db';
import { accountPeriodBaselines, accountRecords, accounts, clanRoster, memberDailyStats } from '@/db/schema';
import { and, desc, eq, inArray, isNull, sql } from 'drizzle-orm';
import type { HiscoresSnapshot } from '@/lib/hiscores';
import { computeEfficientHours } from '@/lib/efficiency';
import {
  RECORD_PERIODS,
  backfillRecords,
  baselinesToRoll,
  startedBefore,
  improvements,
  metricValues,
  movedMetrics,
  periodGains,
  periodStart,
  recordKey,
  snapshotOfValues,
  type Baseline,
  type MetricValues,
  type RecordCandidate,
  type RecordPeriod,
} from '@/lib/recordsRules';
import { log } from '@/lib/logger';

function parseValues(json: string): MetricValues {
  try {
    const v = JSON.parse(json);
    return v && typeof v === 'object' ? (v as MetricValues) : {};
  } catch {
    return {};
  }
}

const hoursOf = (s: HiscoresSnapshot | null) => {
  if (!s?.skills || !s.bosses) return null;
  const h = computeEfficientHours(s);
  return { played: h.ehp, bossed: h.ehb };
};

/** A stored baseline with its hours worked out again from its own XP and kills, at today's rates. */
export function onTodaysRates(values: MetricValues): MetricValues {
  if (Object.keys(values).length === 0) return values;
  const snapshot = snapshotOfValues(values);
  return metricValues(snapshot, hoursOf(snapshot));
}

export interface RecordsUpdateInput {
  accountId: number;
  snapshot: HiscoresSnapshot;
  previous: HiscoresSnapshot | null;
  now?: Date;
  /** When `previous` was read, for a gain covering more than a day (lib/catchUp). It says nothing about
   *  a period that began after that: such a period starts counting from here. */
  since?: string | null;
}

/** Fold one stat update into the account's baselines and records. Never throws. */
export async function updateRecords(input: RecordsUpdateInput): Promise<{ rolled: number; improved: number }> {
  try {
    return await updateRecordsInner(input);
  } catch (err) {
    log.warn('records.update_failed', { accountId: input.accountId, error: String(err) });
    return { rolled: 0, improved: 0 };
  }
}

async function updateRecordsInner(input: RecordsUpdateInput): Promise<{ rolled: number; improved: number }> {
  await ensureRecordsBackfilled(input.accountId);
  const now = input.now ?? new Date();
  const nowIso = now.toISOString();
  const current = metricValues(input.snapshot, hoursOf(input.snapshot));
  const previous = metricValues(input.previous, hoursOf(input.previous));

  const rows = await db
    .select({ period: accountPeriodBaselines.period, periodStart: accountPeriodBaselines.periodStart, values: accountPeriodBaselines.values })
    .from(accountPeriodBaselines)
    .where(eq(accountPeriodBaselines.accountId, input.accountId));
  const existing: Baseline[] = rows.map((r) => ({
    period: r.period as RecordPeriod,
    periodStart: r.periodStart,
    values: onTodaysRates(parseValues(r.values)),
  }));

  const { since } = input;
  const unknown = since ? RECORD_PERIODS.filter((p) => !startedBefore(p, now, since)) : [];
  const rolled = [
    ...baselinesToRoll(existing, previous, current, now).filter((b) => !unknown.includes(b.period)),
    ...unknown.map((period) => ({ period, periodStart: periodStart(period, now), values: { ...current } })),
  ];
  for (const b of rolled) {
    await db
      .insert(accountPeriodBaselines)
      .values({ accountId: input.accountId, period: b.period, periodStart: b.periodStart, values: JSON.stringify(b.values) })
      .onConflictDoUpdate({
        target: [accountPeriodBaselines.accountId, accountPeriodBaselines.period],
        set: { periodStart: b.periodStart, values: JSON.stringify(b.values) },
      });
  }
  const baselines = new Map(existing.map((b) => [b.period, b]));
  for (const b of rolled) baselines.set(b.period, b);

  const moved = movedMetrics(previous, current);
  if (moved.length === 0) return { rolled: rolled.length, improved: 0 };

  const candidates: RecordCandidate[] = [];
  for (const period of RECORD_PERIODS) {
    const b = baselines.get(period);
    if (!b) continue;
    for (const [metric, value] of Object.entries(periodGains(b.values, current, moved))) {
      candidates.push({ metric, period, value, startedAt: b.periodStart });
    }
  }
  if (candidates.length === 0) return { rolled: rolled.length, improved: 0 };

  const bestRows = await db
    .select({ metric: accountRecords.metric, period: accountRecords.period, value: accountRecords.value })
    .from(accountRecords)
    .where(and(eq(accountRecords.accountId, input.accountId), inArray(accountRecords.metric, [...new Set(candidates.map((c) => c.metric))])));
  const best = new Map(bestRows.map((r) => [recordKey(r.metric, r.period as RecordPeriod), r.value]));
  const better = improvements(candidates, best);
  if (better.length === 0) return { rolled: rolled.length, improved: 0 };

  await db
    .insert(accountRecords)
    .values(better.map((c) => ({ accountId: input.accountId, metric: c.metric, period: c.period, value: c.value, startedAt: c.startedAt, endedAt: nowIso })))
    .onConflictDoUpdate({
      target: [accountRecords.accountId, accountRecords.metric, accountRecords.period],
      set: {
        value: sql`excluded.value`,
        startedAt: sql`excluded.started_at`,
        endedAt: sql`excluded.ended_at`,
      },
      // Two overlapping updates (sweep + push) can race; the higher value always wins.
      setWhere: sql`excluded.value > ${accountRecords.value}`,
    });
  return { rolled: rolled.length, improved: better.length };
}

// ── Backfill ─────────────────────────────────────────────────────────────────────────────────────

/**
 * Seed an account's records from its stored daily history, once. Records otherwise count from the
 * launch; the daily rows reach back to when Anvil started tracking the account. The higher value
 * wins per (metric, period) — a live record already above the history is left alone — so nothing
 * shown ever goes down. Marked on the account so later reads cost one tiny indexed read.
 * Never throws.
 */
export async function ensureRecordsBackfilled(accountId: number): Promise<void> {
  try {
    const [acct] = await db.select({ done: accounts.recordsBackfilledAt }).from(accounts).where(eq(accounts.id, accountId));
    if (!acct || acct.done) return;
    await backfillAccount(accountId);
  } catch (err) {
    log.warn('records.backfill_failed', { accountId, error: String(err) });
  }
}

async function backfillAccount(accountId: number): Promise<void> {
  const rows = await db
    .select({
      day: memberDailyStats.day,
      xpGained: memberDailyStats.xpGained,
      ehpMilliGained: memberDailyStats.ehpMilliGained,
      ehbMilliGained: memberDailyStats.ehbMilliGained,
      deltas: memberDailyStats.deltas,
    })
    .from(memberDailyStats)
    .where(eq(memberDailyStats.accountId, accountId));
  const found = backfillRecords(rows);
  for (let i = 0; i < found.length; i += 500) {
    await db
      .insert(accountRecords)
      .values(found.slice(i, i + 500).map((c) => ({ accountId, metric: c.metric, period: c.period, value: c.value, startedAt: c.startedAt, endedAt: c.endedAt })))
      .onConflictDoUpdate({
        target: [accountRecords.accountId, accountRecords.metric, accountRecords.period],
        set: { value: sql`excluded.value`, startedAt: sql`excluded.started_at`, endedAt: sql`excluded.ended_at` },
        setWhere: sql`excluded.value > ${accountRecords.value}`,
      });
  }
  await db.update(accounts).set({ recordsBackfilledAt: new Date().toISOString() }).where(eq(accounts.id, accountId));
}

/** Seed any not-yet-seeded current members of a clan (bounded per call; the rest follow next read). */
async function ensureClanBackfilled(clanId: number, limit = 100): Promise<void> {
  try {
    const todo = await db
      .select({ id: accounts.id })
      .from(accounts)
      .where(and(isNull(accounts.recordsBackfilledAt), inArray(accounts.id, clanMemberAccounts(clanId))))
      .limit(limit);
    for (const a of todo) await ensureRecordsBackfilled(a.id);
  } catch (err) {
    log.warn('records.clan_backfill_failed', { clanId, error: String(err) });
  }
}

// ── Reads ────────────────────────────────────────────────────────────────────────────────────────

export interface AccountRecord {
  metric: string;
  period: RecordPeriod;
  value: number;
  startedAt: string;
  endedAt: string;
}

/** Every record an account holds. At most (metrics × 4) small rows. */
export async function getAccountRecords(accountId: number): Promise<AccountRecord[]> {
  await ensureRecordsBackfilled(accountId);
  const rows = await db
    .select({
      metric: accountRecords.metric,
      period: accountRecords.period,
      value: accountRecords.value,
      startedAt: accountRecords.startedAt,
      endedAt: accountRecords.endedAt,
    })
    .from(accountRecords)
    .where(eq(accountRecords.accountId, accountId));
  return rows.map((r) => ({ ...r, period: r.period as RecordPeriod }));
}

export interface ClanRecordHolder extends AccountRecord {
  accountId: number;
  rsn: string;
}

/**
 * The clan's record holder for each metric in one period: the single best gain among the clan's
 * current roster accounts.
 */
export async function getClanRecordHolders(clanId: number, period: RecordPeriod): Promise<ClanRecordHolder[]> {
  await ensureClanBackfilled(clanId);
  const rows = await db
    .selectDistinctOn([accountRecords.metric], {
      metric: accountRecords.metric,
      period: accountRecords.period,
      value: accountRecords.value,
      startedAt: accountRecords.startedAt,
      endedAt: accountRecords.endedAt,
      accountId: accountRecords.accountId,
      rsn: accounts.rsn,
    })
    .from(accountRecords)
    .innerJoin(accounts, eq(accounts.id, accountRecords.accountId))
    .where(and(eq(accountRecords.period, period), inArray(accountRecords.accountId, clanMemberAccounts(clanId))))
    .orderBy(accountRecords.metric, desc(accountRecords.value), accountRecords.endedAt);
  return rows.map((r) => ({ ...r, period: r.period as RecordPeriod }));
}

/** Current members' accounts (not guests, not leavers). */
const clanMemberAccounts = (clanId: number) =>
  db
    .select({ id: clanRoster.accountId })
    .from(clanRoster)
    .where(and(eq(clanRoster.clanId, clanId), eq(clanRoster.kind, 'member'), isNull(clanRoster.leftAt)));

/** Top N accounts in a clan for one metric and period. */
export async function getClanRecordBoard(clanId: number, metric: string, period: RecordPeriod, limit = 10) {
  await ensureClanBackfilled(clanId);
  return db
    .select({ accountId: accountRecords.accountId, rsn: accounts.rsn, value: accountRecords.value, startedAt: accountRecords.startedAt, endedAt: accountRecords.endedAt })
    .from(accountRecords)
    .innerJoin(accounts, eq(accounts.id, accountRecords.accountId))
    .where(
      and(
        eq(accountRecords.metric, metric),
        eq(accountRecords.period, period),
        inArray(accountRecords.accountId, clanMemberAccounts(clanId)),
      ),
    )
    .orderBy(desc(accountRecords.value))
    .limit(Math.min(Math.max(limit, 1), 50));
}
