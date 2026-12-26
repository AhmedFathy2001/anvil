// The read behind ./habits: each member's last four weeks. Server only.

import { and, eq, gte, isNull, sql } from 'drizzle-orm';

import { db } from '@/db';
import { clanRoster, memberDailyStats } from '@/db/schema';
import { EFFICIENCY_SCALE } from '@/lib/constants';
import { habitsOf } from './habits';
import type { ClanHabits } from './types';

const DAYS = 28;

export async function clanHabits(clanId: number, now = Date.now()): Promise<ClanHabits | null> {
  const since = new Date(now - DAYS * 86_400_000).toISOString().slice(0, 10);
  // Held to 24 a day: a first sighting can book a whole account's history onto one.
  const hours = sql<number>`SUM(LEAST(${memberDailyStats.ehpMilliGained} + ${memberDailyStats.ehbMilliGained}, ${24 * EFFICIENCY_SCALE}))`;
  const rows = await db
    .select({ account: clanRoster.accountId, hours })
    .from(memberDailyStats)
    .innerJoin(clanRoster, eq(clanRoster.accountId, memberDailyStats.accountId))
    .where(and(eq(clanRoster.clanId, clanId), eq(clanRoster.kind, 'member'), isNull(clanRoster.leftAt), gte(memberDailyStats.day, since)))
    .groupBy(clanRoster.accountId);
  return habitsOf(rows.map((r) => Number(r.hours) / EFFICIENCY_SCALE / DAYS));
}
