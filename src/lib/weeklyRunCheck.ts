/**
 * The end-of-competition check on a wave-counted boss of the week (lib/runCount): the waves credited
 * to an entrant can't add up to more than the game's own lifetime wave counter rose while they were
 * credited. When they do, the score is cut by the same share and the entrant is flagged for staff.
 *
 * The counter and the run reports come from the same plugin, so this catches a misread run (or a
 * plugin bug), not a client built to lie about both. It runs at the end, not per run: the counter is
 * pushed every half minute and would race the run report it should already hold.
 */
import { and, eq, inArray, isNotNull } from 'drizzle-orm';

import { db } from '@/db';
import { clanRoster, memberProgress, weeklyParticipants, type weeklyCompetitions } from '@/db/schema';
import { log } from '@/lib/logger';
import { RUN_COUNTERS, counterCut, runCountOf, runCountUnit } from '@/lib/runCount';

type Comp = typeof weeklyCompetitions.$inferSelect;

/** How long after the end the results wait on a wave-counted competition, for the last counter push. */
export const RUN_CHECK_WAIT_MS = 10 * 60_000;

/** True while a wave-counted competition should still wait for the counters to catch up. */
export function runCheckWaiting(comp: Pick<Comp, 'type' | 'metric' | 'runCount' | 'endDate'>, nowMs: number): boolean {
  if (!runCountOf(comp)) return false;
  const end = Date.parse(comp.endDate);
  return Number.isFinite(end) && nowMs < end + RUN_CHECK_WAIT_MS;
}

/** Check every entrant of a finished wave-counted competition. Returns how many were cut. */
export async function checkRunCounters(comp: Comp): Promise<number> {
  const counted = runCountOf(comp);
  const key = counted ? RUN_COUNTERS[counted.run] : undefined;
  if (!counted || !key) return 0;
  // clan-scope: global -- one competition by id; its clan is settled by the caller.
  const rows = await db
    .select({ id: weeklyParticipants.id, rsn: weeklyParticipants.rsn, base: weeklyParticipants.baselineValue, cur: weeklyParticipants.currentValue, check: weeklyParticipants.runCheck, accountId: clanRoster.accountId })
    .from(weeklyParticipants)
    .leftJoin(clanRoster, eq(weeklyParticipants.clanMemberId, clanRoster.id))
    .where(and(eq(weeklyParticipants.competitionId, comp.id), isNotNull(weeklyParticipants.runCheck)));
  const ids = [...new Set(rows.map((r) => r.accountId).filter((id): id is number => id != null))];
  if (!ids.length) return 0;
  const now = new Map(
    (await db.select({ accountId: memberProgress.accountId, value: memberProgress.value }).from(memberProgress).where(and(inArray(memberProgress.accountId, ids), eq(memberProgress.key, key)))).map((r) => [r.accountId, r.value]),
  );
  const unit = runCountUnit(counted.run, counted.rule);
  let cut = 0;
  for (const r of rows) {
    const start = r.check?.start;
    const end = r.accountId != null ? now.get(r.accountId) : undefined;
    // No reading before the first run, or none now: nothing to check against.
    if (start == null || end == null) continue;
    const score = (r.cur ?? 0) - (r.base ?? 0);
    const verdict = counterCut(score, r.check?.raw ?? 0, end - start);
    if (!verdict) continue;
    await db
      .update(weeklyParticipants)
      .set({
        currentValue: (r.base ?? 0) + verdict.score,
        flagged: 1,
        flagReason: `Runs reported ${verdict.raw} waves cleared, but the game's own counter only rose ${verdict.rose}. Score cut from ${score} to ${verdict.score} ${unit}.`,
      })
      .where(eq(weeklyParticipants.id, r.id));
    log.warn('weekly.run-check-cut', { competitionId: comp.id, participantId: r.id, rsn: r.rsn, raw: verdict.raw, rose: verdict.rose, from: score, to: verdict.score });
    cut++;
  }
  return cut;
}
