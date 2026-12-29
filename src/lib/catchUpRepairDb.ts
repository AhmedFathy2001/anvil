// Runs lib/catchUpRepair over everybody: spreads each stored backlog over the days it covers, puts
// back the records it set, and moves the running periods' starting totals past it (otherwise the next
// update would count it again). Once spread, a day is no longer found, so running it twice is safe.

import { and, eq, sql } from 'drizzle-orm';

import { db } from '@/db';
import { accountPeriodBaselines, accountRecords, accounts, memberDailyStats } from '@/db/schema';
import { findCatchUps, honestRecords, setByCatchUp, unknownPeriods, type CatchUp, type OddDay, type StoredDay } from '@/lib/catchUpRepair';
import { spread, spreadDeltas } from '@/lib/catchUp';
import { HOURS_BOSSED, HOURS_PLAYED, periodStart, recordKey, type MetricValues, type RecordPeriod } from '@/lib/recordsRules';
import { mergeDeltas, type StatDeltas } from '@/lib/statDeltas';

export interface RepairedAccount {
  accountId: number;
  days: { day: string; since: string; hours: number; perDay: number }[];
  /** Left as they are. */
  odd: OddDay[];
  recordsLowered: number;
  recordsRemoved: number;
}

const parse = <T,>(json: string | null): T | null => {
  try {
    return json ? (JSON.parse(json) as T) : null;
  } catch {
    return null;
  }
};

type Tx = Parameters<Parameters<typeof db.transaction>[0]>[0];

async function spreadOne(tx: Tx, accountId: number, c: CatchUp): Promise<void> {
  const [now] = await tx.select().from(memberDailyStats).where(eq(memberDailyStats.id, c.row.id));
  const xp = spread(c.row.xpGained, c.days);
  const ehp = spread(c.row.ehpMilliGained, c.days);
  const ehb = spread(c.row.ehbMilliGained, c.days);
  const parts = spreadDeltas(parse<StatDeltas>(c.row.deltas) ?? {}, c.days);
  let [xpLeft, ehpLeft, ehbLeft] = [c.row.xpGained, c.row.ehpMilliGained, c.row.ehbMilliGained];
  for (const [i, { day }] of c.days.entries()) {
    xpLeft -= xp[i];
    ehpLeft -= ehp[i];
    ehbLeft -= ehb[i];
    const deltas = parts[i].skills || parts[i].bosses || parts[i].levels ? parts[i] : null;
    if (day === c.row.day) {
      await tx
        .update(memberDailyStats)
        .set({ xpGained: xp[i], ehpMilliGained: ehp[i], ehbMilliGained: ehb[i], deltas: deltas && JSON.stringify(deltas) })
        .where(eq(memberDailyStats.id, c.row.id));
      continue;
    }
    if (!deltas && !xp[i] && !ehp[i] && !ehb[i]) continue;
    const gained = { xpGained: xp[i], ehpMilliGained: ehp[i], ehbMilliGained: ehb[i] };
    // The first day is the one the reading before was on, which has a row already.
    const [have] = await tx
      .select()
      .from(memberDailyStats)
      .where(and(eq(memberDailyStats.accountId, accountId), eq(memberDailyStats.day, day)));
    const totals = { overallXp: now.overallXp - xpLeft, ehpMilli: Math.max(0, now.ehpMilli - ehpLeft), ehbMilli: Math.max(0, now.ehbMilli - ehbLeft) };
    if (!have) {
      await tx.insert(memberDailyStats).values({ accountId, day, ...totals, ...gained, deltas: deltas && JSON.stringify(deltas), estimated: true, updatedAt: c.at });
      continue;
    }
    await tx
      .update(memberDailyStats)
      .set({
        ...totals,
        xpGained: have.xpGained + gained.xpGained,
        ehpMilliGained: have.ehpMilliGained + gained.ehpMilliGained,
        ehbMilliGained: have.ehbMilliGained + gained.ehbMilliGained,
        deltas: deltas ? JSON.stringify(mergeDeltas(parse<StatDeltas>(have.deltas), deltas)) : have.deltas,
      })
      .where(eq(memberDailyStats.id, have.id));
  }
}

/** The catch-up's own movement, as record metrics. */
function movement(c: CatchUp): MetricValues {
  const d = parse<StatDeltas>(c.row.deltas) ?? {};
  return { ...d.skills, ...d.bosses, overall: c.row.xpGained, [HOURS_PLAYED]: c.row.ehpMilliGained / 1000, [HOURS_BOSSED]: c.row.ehbMilliGained / 1000 };
}

async function repairAccount(accountId: number, apply: boolean): Promise<RepairedAccount | null> {
  return db.transaction(async (tx) => {
    const [account] = await tx.select({ pluginAt: accounts.liveStatsAt }).from(accounts).where(eq(accounts.id, accountId));
    const read = tx.select().from(memberDailyStats).where(eq(memberDailyStats.accountId, accountId)).orderBy(memberDailyStats.day);
    const rows: StoredDay[] = apply ? await read.for('update') : await read;
    const { found, odd } = findCatchUps(rows, account?.pluginAt ?? null);
    if (!found.length && !odd.length) return null;

    const honest = honestRecords(rows, found);
    let [lowered, removed] = [0, 0];
    for (const r of await tx.select().from(accountRecords).where(eq(accountRecords.accountId, accountId))) {
      if (!setByCatchUp(r, found)) continue;
      const best = honest.get(recordKey(r.metric, r.period as RecordPeriod));
      if (best && best.value >= r.value) continue;
      if (best) lowered++;
      else removed++;
      if (!apply) continue;
      if (best) await tx.update(accountRecords).set({ value: best.value, startedAt: best.startedAt, endedAt: best.endedAt }).where(eq(accountRecords.id, r.id));
      else await tx.delete(accountRecords).where(eq(accountRecords.id, r.id));
    }
    if (apply) {
      for (const b of await tx.select().from(accountPeriodBaselines).where(eq(accountPeriodBaselines.accountId, accountId))) {
        const inside = found.filter((c) => unknownPeriods(c).includes(b.period as RecordPeriod) && periodStart(b.period as RecordPeriod, new Date(c.at)) === b.periodStart);
        const values = parse<MetricValues>(b.values);
        if (!inside.length || !values) continue;
        for (const c of inside) for (const [k, v] of Object.entries(movement(c))) if (values[k] !== undefined) values[k] += v;
        await tx.update(accountPeriodBaselines).set({ values: JSON.stringify(values) }).where(eq(accountPeriodBaselines.id, b.id));
      }
      for (const c of found) await spreadOne(tx, accountId, c);
    }
    return {
      accountId,
      days: found.map((c) => ({ day: c.row.day, since: c.since, hours: c.hours, perDay: (c.hours * 86_400_000) / (Date.parse(c.at) - Date.parse(c.since)) })),
      odd,
      recordsLowered: lowered,
      recordsRemoved: removed,
    };
  });
}

/** Everyone after `afterId` with a day that could be one, a batch at a time. Changes nothing unless `apply`. */
export async function repairCatchUps(opts: { apply: boolean; afterId: number; limit: number }): Promise<{ repaired: RepairedAccount[]; next: number | null }> {
  // clan-scope: global -- a one-off repair of every account's own daily rows; nothing here is a clan's.
  const ids = await db
    .selectDistinct({ id: memberDailyStats.accountId })
    .from(memberDailyStats)
    .where(and(sql`${memberDailyStats.accountId} > ${opts.afterId}`, sql`${memberDailyStats.ehpMilliGained} + ${memberDailyStats.ehbMilliGained} >= 8000`))
    .orderBy(memberDailyStats.accountId)
    .limit(opts.limit);
  const repaired: RepairedAccount[] = [];
  for (const { id } of ids) {
    const r = await repairAccount(id, opts.apply);
    if (r) repaired.push(r);
  }
  return { repaired, next: ids.length === opts.limit ? ids[ids.length - 1].id : null };
}
