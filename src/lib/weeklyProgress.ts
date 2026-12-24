import { and, eq, gt, sql } from 'drizzle-orm';

import { db } from '@/db';
import { huntDrops, weeklyCompetitions, weeklyDayRanks, weeklyParticipants } from '@/db/schema';

/**
 * Has anything been played for in this competition? Read from what happened (results posted, prizes
 * settled, gains, drops, a day's standings) and not from its dates or status, which whoever runs it
 * can edit: moving the start back does not turn a competition with standings into one that never ran.
 */
export async function competitionHasProgress(
  comp: Pick<typeof weeklyCompetitions.$inferSelect, 'id' | 'resultsPostedAt' | 'prizesSettledAt'>,
): Promise<boolean> {
  if (comp.resultsPostedAt || comp.prizesSettledAt) return true;
  const [gained, drops, days] = await Promise.all([
    db
      .select({ id: weeklyParticipants.id })
      .from(weeklyParticipants)
      .where(and(eq(weeklyParticipants.competitionId, comp.id), gt(weeklyParticipants.currentValue, sql`${weeklyParticipants.baselineValue}`)))
      .limit(1),
    db.select({ id: huntDrops.id }).from(huntDrops).where(eq(huntDrops.competitionId, comp.id)).limit(1),
    db.select({ day: weeklyDayRanks.day }).from(weeklyDayRanks).where(eq(weeklyDayRanks.competitionId, comp.id)).limit(1),
  ]);
  return gained.length + drops.length + days.length > 0;
}
