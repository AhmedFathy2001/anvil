// Adaptive polling + the daily history the profile pages read.
//
// Two jobs, kept together because they're two halves of one idea: learn as much as possible from each
// hiscores fetch, and then don't make the next one until it can tell us something new.
//
// WHY IT MATTERS AT SCALE. Every clan container polls Jagex from the same box IP, so a per-clan rate
// limit composes into a per-box one: 2.5 req/s looks safe until the fiftieth clan makes it 125. The
// sweep used to poll every participating member every tick regardless of whether they'd played — a
// 200-member clan spending ~19,000 requests a day to discover that 160 people were offline. Backing
// idle members off to a two-hour interval cuts that by roughly 80% without making an active player
// any less live, because any plugin push (which means they're online right now) snaps them back.
//
// The history side adds ZERO requests: it's computed from the snapshot the sweep already holds.

import { COMBAT_METRIC, MAX_COMBAT_LEVEL, reachedMaxCombat } from '@/lib/combatLevel';
import { db } from '@/db';
import { catchUpDays, spread, spreadDeltas, type DayShare } from '@/lib/catchUp';
import { computeDeltas, mergeDeltas, type StatDeltas } from '@/lib/statDeltas';
import { accounts, memberDailyStats, memberMilestones } from '@/db/schema';
import { isActiveDay } from '@/lib/activityStreak';
import { and, eq, sql } from 'drizzle-orm';
import type { HiscoresSnapshot } from '@/lib/hiscores';
import { computeEhpEhb } from '@/lib/efficiency';
import { EFFICIENCY_SCALE } from '@/lib/constants';
import { crossedTotalXpMillions, totalXpOf } from '@/lib/totalXpMilestones';
import { announceMilestones } from '@/lib/milestoneAnnounce';
import { keepTotalXpStep, TOTAL_XP_GRAIN_M, TOTAL_XP_RECORD_STEP_M } from '@/lib/levelRules';
import { wantedTotalXpStepsM } from '@/lib/levelRulesStore';
import { log } from '@/lib/logger';
import { ensureRecordsBackfilled, updateRecords } from '@/lib/records';
import { gateMilestones } from '@/lib/milestoneGate';

// ── Adaptive polling ─────────────────────────────────────────────────────────────────────────────
//
// Moved to lib/pollLadder so it can be tested without a database; re-exported here because the
// sweep and everything else already import it from this module.

export { nextDueAfterMiss, nextDueAt, isDue } from '@/lib/pollLadder';

// ── Daily history ────────────────────────────────────────────────────────────────────────────────

/** UTC calendar day key. UTC because every other date in the app is, and a clan spans time zones. */
export function dayKey(when: Date | string = new Date()): string {
  const d = typeof when === 'string' ? new Date(when) : when;
  return (Number.isNaN(d.getTime()) ? new Date() : d).toISOString().slice(0, 10);
}

/** A stored deltas blob, or null if it's missing or corrupt (a bad row must not fail the tick). */
function parseStoredDeltas(raw: string | null | undefined): StatDeltas | null {
  if (!raw) return null;
  try {
    const parsed = JSON.parse(raw) as StatDeltas;
    return parsed && typeof parsed === 'object' ? parsed : null;
  } catch {
    return null;
  }
}

export interface DailyRollupInput {
  /** The ACCOUNT this day belongs to. One series per account, not one per clan they play in. */
  accountId: number;
  snapshot: HiscoresSnapshot;
  /** The previous snapshot, for the deltas. Null on a member's first-ever fetch (no gains recorded). */
  previous: HiscoresSnapshot | null;
  /** When `previous` was read. More than a day ago, the gain is spread over the days since (lib/catchUp). */
  previousAt?: string | null;
  now?: Date;
}

export interface DailyRollupResult {
  wrote: boolean;
  day: string;
  xpGained: number;
  ehpMilliGained: number;
  ehbMilliGained: number;
}

/**
 * Fold one snapshot into the member's row for today, creating it if this is their first activity of
 * the day and ADDING to it if they've already been seen. Nothing is written when nothing moved,
 * which is the common case — most members are offline most ticks.
 */
export async function recordDailyStats(input: DailyRollupInput): Promise<DailyRollupResult> {
  const now = input.now ?? new Date();
  const day = dayKey(now);
  const deltas = computeDeltas(input.previous, input.snapshot);

  const overallXp = Math.max(0, input.snapshot.skills?.overall?.xp ?? 0);
  const previousXp = Math.max(0, input.previous?.skills?.overall?.xp ?? 0);
  const xpGained = input.previous ? Math.max(0, overallXp - previousXp) : 0;

  const { ehp, ehb, combat } = computeEhpEhb(input.snapshot);
  const ehpMilli = Math.round(ehp * EFFICIENCY_SCALE);
  const ehbMilli = Math.round(ehb * EFFICIENCY_SCALE);

  let ehpMilliGained = 0;
  let ehbMilliGained = 0;
  if (input.previous) {
    const was = computeEhpEhb(input.previous);
    ehpMilliGained = Math.max(0, ehpMilli - Math.round(was.ehp * EFFICIENCY_SCALE));
    ehbMilliGained = Math.max(0, ehbMilli - Math.round(was.ehb * EFFICIENCY_SCALE));
    // ONE STRETCH OF PLAY, COUNTED ONCE. A boss kill moves both numbers: the kill is hours bossed and
    // the combat XP it gave is hours played. Every reader of these gains adds the two (the roster's
    // 7d column, the week's leaders, streaks), so an hour at a boss showed as nearly two. The combat
    // part of this window's hours-played gain is therefore counted only beyond the hours bossed in
    // the same window. The absolute totals above are untouched; only the day's GAIN is netted.
    const combatGained = Math.max(0, Math.round((combat - was.combat) * EFFICIENCY_SCALE));
    ehpMilliGained = Math.max(0, ehpMilliGained - Math.min(combatGained, ehbMilliGained));
  }

  const nothingMoved = xpGained === 0 && ehbMilliGained === 0 && ehpMilliGained === 0;
  const hasDeltas = !!(deltas.skills || deltas.bosses || deltas.levels);

  const missed = input.previous && !nothingMoved ? catchUpDays(input.previousAt, now) : null;
  if (input.previous && missed) {
    // Records are seeded from the daily rows, once: before the estimated days go in.
    await ensureRecordsBackfilled(input.accountId);
    await writeCatchUp(input.accountId, missed, { deltas, previousXp, xpGained, ehpMilli, ehbMilli, ehpMilliGained, ehbMilliGained, now });
    await updateRecords({ accountId: input.accountId, snapshot: input.snapshot, previous: input.previous, now, since: input.previousAt });
    return { wrote: true, day, xpGained, ehpMilliGained, ehbMilliGained };
  }

  // The day's row is read when there's per-metric detail to merge into, and when nothing moved (to
  // decide whether a first row is still owed). An idle tick with no gains reads nothing.
  const existing =
    hasDeltas || nothingMoved
      ? await db.query.memberDailyStats.findFirst({
          where: and(eq(memberDailyStats.accountId, input.accountId), eq(memberDailyStats.day, day)),
          columns: { id: true, deltas: true },
        })
      : null;

  // A member with no row yet still gets one the first time we see them with XP, so the chart has a
  // starting point; after that, an idle tick writes nothing.
  if (nothingMoved && (existing || overallXp === 0)) {
    return { wrote: false, day, xpGained: 0, ehpMilliGained: 0, ehbMilliGained: 0 };
  }

  const deltaJson = hasDeltas
    ? JSON.stringify(mergeDeltas(parseStoredDeltas(existing?.deltas), deltas))
    : null;

  // Totals overwrite (they're absolutes) while gains accumulate across the day's ticks. The numeric
  // gains still add in SQL rather than from the row read above, so two overlapping sweeps can't lose
  // one — the merged JSON is the only part that reads first, and losing a merge there is no worse
  // than the unconditional overwrite it replaced.
  await db
    .insert(memberDailyStats)
    .values({
      accountId: input.accountId,
      day,
      overallXp,
      ehpMilli,
      ehbMilli,
      xpGained,
      ehpMilliGained,
      ehbMilliGained,
      deltas: deltaJson,
      updatedAt: now.toISOString(),
    })
    .onConflictDoUpdate({
      target: [memberDailyStats.accountId, memberDailyStats.day],
      set: {
        overallXp,
        ehpMilli,
        ehbMilli,
        xpGained: sql`${memberDailyStats.xpGained} + ${xpGained}`,
        ehpMilliGained: sql`${memberDailyStats.ehpMilliGained} + ${ehpMilliGained}`,
        ehbMilliGained: sql`${memberDailyStats.ehbMilliGained} + ${ehbMilliGained}`,
        // Merging two delta objects in SQL isn't worth a JSON1 dependency; the latest window is the
        // one worth keeping detail for, and the day's totals are already exact in the columns above.
        deltas: deltaJson ?? sql`${memberDailyStats.deltas}`,
        // Play seen on the day itself: no longer only an estimate.
        ...(isActiveDay({ xpGained, ehbMilliGained }) ? { estimated: false } : {}),
        updatedAt: now.toISOString(),
      },
    });

  // Records ride on the same "something moved" signal, so an idle tick still costs nothing. It
  // writes only when a period rolls over or a best improves (lib/records), and never throws.
  if (input.previous && !nothingMoved) {
    await updateRecords({ accountId: input.accountId, snapshot: input.snapshot, previous: input.previous, now });
  }

  return { wrote: true, day, xpGained, ehpMilliGained, ehbMilliGained };
}

/** One reading's gain over the days it covers, all or nothing. A day with a row already is added to. */
async function writeCatchUp(
  accountId: number,
  days: DayShare[],
  g: { deltas: StatDeltas; previousXp: number; xpGained: number; ehpMilli: number; ehbMilli: number; ehpMilliGained: number; ehbMilliGained: number; now: Date },
): Promise<void> {
  const xp = spread(g.xpGained, days);
  const ehp = spread(g.ehpMilliGained, days);
  const ehb = spread(g.ehbMilliGained, days);
  const parts = spreadDeltas(g.deltas, days);
  await db.transaction(async (tx) => {
    let overallXp = g.previousXp;
    let [ehpLeft, ehbLeft] = [g.ehpMilliGained, g.ehbMilliGained];
    for (const [i, { day }] of days.entries()) {
      overallXp += xp[i];
      ehpLeft -= ehp[i];
      ehbLeft -= ehb[i];
      const moved = parts[i].skills || parts[i].bosses || parts[i].levels;
      if (!moved && xp[i] === 0 && ehp[i] === 0 && ehb[i] === 0) continue;
      const [have] = await tx
        .select({ deltas: memberDailyStats.deltas, xpGained: memberDailyStats.xpGained, ehbMilliGained: memberDailyStats.ehbMilliGained, estimated: memberDailyStats.estimated })
        .from(memberDailyStats)
        .where(and(eq(memberDailyStats.accountId, accountId), eq(memberDailyStats.day, day)))
        .for('update');
      const row = {
        overallXp,
        ehpMilli: Math.max(0, g.ehpMilli - ehpLeft),
        ehbMilli: Math.max(0, g.ehbMilli - ehbLeft),
        deltas: moved ? JSON.stringify(mergeDeltas(parseStoredDeltas(have?.deltas), parts[i])) : (have?.deltas ?? null),
        // They played at least once in the gap, so the day it was read counts as seen; the others are shares.
        estimated: i < days.length - 1 && (!have || have.estimated || !isActiveDay(have)),
        updatedAt: g.now.toISOString(),
      };
      await tx
        .insert(memberDailyStats)
        .values({ accountId, day, ...row, xpGained: xp[i], ehpMilliGained: ehp[i], ehbMilliGained: ehb[i] })
        .onConflictDoUpdate({
          target: [memberDailyStats.accountId, memberDailyStats.day],
          set: {
            ...row,
            xpGained: sql`${memberDailyStats.xpGained} + ${xp[i]}`,
            ehpMilliGained: sql`${memberDailyStats.ehpMilliGained} + ${ehp[i]}`,
            ehbMilliGained: sql`${memberDailyStats.ehbMilliGained} + ${ehb[i]}`,
          },
        });
    }
  });
}

// ── Milestones ───────────────────────────────────────────────────────────────────────────────────

const XP_THRESHOLDS = [10_000_000, 25_000_000, 50_000_000, 100_000_000, 150_000_000, 200_000_000];
const KC_THRESHOLDS = [100, 500, 1_000, 2_500, 5_000, 10_000, 25_000];
/** Efficient hours, whole numbers — every 100 up to a point where they stop being remarkable. */
const EFFICIENCY_THRESHOLDS = [100, 250, 500, 1_000, 2_000, 5_000];

export interface Milestone {
  /** 'totalxp' thresholds are in MILLIONS of overall XP (lib/totalXpMilestones), the rest raw. */
  kind: 'level' | 'xp' | 'kc' | 'ehp' | 'ehb' | 'totalxp';
  metric: string | null;
  threshold: number;
}

const crossed = (thresholds: number[], before: number, after: number): number[] =>
  thresholds.filter((t) => before < t && after >= t);

/**
 * Which thresholds this member crossed between two snapshots. Only metrics that actually moved are
 * examined, so an ordinary tick does almost no work — and a member's first-ever snapshot produces
 * nothing, because we'd otherwise announce a decade of someone else's achievements on the day they
 * joined.
 */
export function detectMilestones(
  before: HiscoresSnapshot | null,
  after: HiscoresSnapshot,
  deltas: StatDeltas,
): Milestone[] {
  if (!before) return [];
  const found: Milestone[] = [];

  for (const skill of Object.keys(deltas.skills ?? {})) {
    const wasXp = Math.max(0, before.skills?.[skill]?.xp ?? 0);
    const nowXp = Math.max(0, after.skills?.[skill]?.xp ?? 0);
    for (const threshold of crossed(XP_THRESHOLDS, wasXp, nowXp)) {
      found.push({ kind: 'xp', metric: skill, threshold });
    }
    const wasLevel = before.skills?.[skill]?.level ?? 0;
    const nowLevel = after.skills?.[skill]?.level ?? 0;
    if (wasLevel < 99 && nowLevel >= 99) found.push({ kind: 'level', metric: skill, threshold: 99 });
  }
  if (reachedMaxCombat(before, after)) found.push({ kind: 'level', metric: COMBAT_METRIC, threshold: MAX_COMBAT_LEVEL });

  for (const boss of Object.keys(deltas.bosses ?? {})) {
    const wasKc = Math.max(0, before.bosses?.[boss]?.score ?? 0);
    const nowKc = Math.max(0, after.bosses?.[boss]?.score ?? 0);
    for (const threshold of crossed(KC_THRESHOLDS, wasKc, nowKc)) {
      found.push({ kind: 'kc', metric: boss, threshold });
    }
  }

  // Overall XP isn't in the deltas (lib/statDeltas skips 'overall'), so read it off the snapshots.
  // At the fine grain: a clan may announce every 10M (lib/levelRules). recordMilestones drops the
  // off-ladder steps nobody asked for, so a profile still reads in 50M steps by default.
  for (const threshold of crossedTotalXpMillions(totalXpOf(before), totalXpOf(after), TOTAL_XP_GRAIN_M)) {
    found.push({ kind: 'totalxp', metric: null, threshold });
  }

  const was = computeEhpEhb(before);
  const now = computeEhpEhb(after);
  for (const threshold of crossed(EFFICIENCY_THRESHOLDS, was.ehp, now.ehp)) {
    found.push({ kind: 'ehp', metric: null, threshold });
  }
  for (const threshold of crossed(EFFICIENCY_THRESHOLDS, was.ehb, now.ehb)) {
    found.push({ kind: 'ehb', metric: null, threshold });
  }

  return found;
}

/** The two observations a set of milestones was detected between (lib/milestoneGate). */
export interface MilestoneSamples {
  before: HiscoresSnapshot | null;
  after: HiscoresSnapshot;
  /** When `before` was observed: the account's statsPolledAt as it stood BEFORE this poll. */
  previousAt: string | null | undefined;
  now?: Date;
}

/**
 * Insert newly crossed milestones. The unique index (NULLS NOT DISTINCT since 0249, so the
 * account-wide kinds dedupe too) makes a re-detection a no-op, not a duplicate — and since the push
 * and the sweep can both detect the same crossing, only the rows THIS call inserted are announced,
 * so Discord hears about each one once.
 *
 * Every crossing is recorded; only the ones lib/milestoneGate passes are ANNOUNCED. A step that lies
 * across a long gap, starts from an unknown value or implies an impossible rate is history, not
 * news: it is stored as seen, so it can never be posted later either. Returns how many were new.
 */
export async function recordMilestones(accountId: number, milestones: Milestone[], samples: MilestoneSamples): Promise<number> {
  // Total-XP steps off the usual 50M ladder are kept only when a destination of this account wants
  // that step (a clan's or the person's own `totalXpStepM`). The lookup only runs when such a step
  // was actually crossed — once per few million XP — never on an ordinary tick.
  if (milestones.some((m) => m.kind === 'totalxp' && m.threshold % TOTAL_XP_RECORD_STEP_M !== 0)) {
    const wanted = await wantedTotalXpStepsM(accountId);
    milestones = milestones.filter((m) => m.kind !== 'totalxp' || keepTotalXpStep(m.threshold, wanted));
  }
  if (milestones.length === 0) return 0;
  const rows = milestones.map((m) => ({
    accountId,
    kind: m.kind,
    metric: m.metric,
    threshold: m.threshold,
    noticedAt: new Date().toISOString(),
  }));
  const inserted = await db
    .insert(memberMilestones)
    .values(rows)
    .onConflictDoNothing()
    .returning({ kind: memberMilestones.kind, metric: memberMilestones.metric, threshold: memberMilestones.threshold });
  if (inserted.length > 0) {
    // The account type picks the ironman vs main rate table for the rate check. Read only here,
    // when something new was actually crossed — never on an ordinary tick.
    const acct = await db.query.accounts
      .findFirst({ where: eq(accounts.id, accountId), columns: { accountType: true } })
      .catch(() => undefined);
    const gate = gateMilestones(inserted as Milestone[], { ...samples, accountType: acct?.accountType ?? null });
    if (gate.silent.length > 0) {
      log.info('milestones.recorded-silently', {
        accountId,
        reason: gate.reason,
        previousAt: samples.previousAt ?? null,
        milestones: gate.silent.map((m) => `${m.kind}:${m.metric ?? ''}:${m.threshold}`).join(','),
      });
    }
    if (gate.announce.length > 0) {
      // Fire-and-forget: a slow or failing webhook must never hold up the push or the sweep.
      void announceMilestones(accountId, gate.announce).catch((e) =>
        log.warn('milestones.announce-failed', { accountId, error: (e as Error).message }),
      );
    }
  }
  return inserted.length;
}

// Re-exported so existing importers keep working; the definitions live in lib/statDeltas.
export { computeDeltas, mergeDeltas };
export type { StatDeltas };
