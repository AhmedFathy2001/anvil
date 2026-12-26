// How a clan has been playing, so the generator starts from the clan it is for. Server only.

import { and, eq, gte, isNull, sql } from 'drizzle-orm';

import { db } from '@/db';
import { clanRoster, memberDailyStats } from '@/db/schema';
import { EFFICIENCY_SCALE } from '@/lib/constants';
import { MUCH, MUCHES } from './board';
import type { ClanHabits } from './types';

const DAYS = 28;
/** Fewer than this and one keen member would speak for everybody. */
const MIN_PLAYERS = 5;
/** Anvil counts hours at the best pace there is. An ordinary hour of play is worth about 0.6 of one. */
const PLAYED_PER_EFFICIENT = 1.6;

/** From each player's efficient hours a day, averaged over four weeks. The middle player speaks for the clan. */
export function habitsOf(perDay: readonly number[]): ClanHabits | null {
  const played = perDay.filter((h) => h > 0).sort((a, b) => a - b);
  if (played.length < MIN_PLAYERS) return null;
  const hours = played[played.length >> 1] * PLAYED_PER_EFFICIENT;
  const off = (h: number) => Math.abs(Math.log(h / hours));
  const much = MUCHES.reduce((a, m) => (off(MUCH[m].hoursADay) < off(MUCH[a].hoursADay) ? m : a));
  return { much, pace: hours >= 2 ? 'sweaty' : hours < 0.4 ? 'casual' : 'regular', players: played.length };
}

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
