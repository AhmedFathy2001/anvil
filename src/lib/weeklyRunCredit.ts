/**
 * A boss of the week counted by waves (lib/runCount): each run the plugin reports adds its waves, or
 * one for a run deep enough, to the player's score. Only competitions with the setting on are touched;
 * the rest go on counting kills off the hiscores.
 *
 * A run is counted once per competition, by its fact id (kept in feed_items like a tile's credit),
 * so a re-sent run never adds twice. A run without an id (an old plugin) counts as it comes.
 */
import { and, eq, inArray, isNotNull, isNull, or, sql } from 'drizzle-orm';

import { db } from '@/db';
import { accounts, clanRoster, feedItems, memberProgress, weeklyCompetitions, weeklyParticipants } from '@/db/schema';
import { countsWorld } from '@/lib/competitionGame';
import { log } from '@/lib/logger';
import { factKey } from '@/lib/pluginFacts/factIds';
import type { Fact } from '@/lib/pluginFacts/match';
import { RUN_BOSS_KEYS, RUN_COUNTERS, counterStart, parseRunCount, runCountCredit, runCountUnit, runOfMetric } from '@/lib/runCount';
import { RUN_KINDS } from '@/lib/runKinds';
import { RUN_DEPTH, isRunId, type RunId } from '@/lib/tileConditions';
import { weeklyStatus } from '@/lib/weeklyStage';

/** "This run's credit on this competition is in." */
export function factWeeklyKey(userId: number, id: string, competitionId: number): string {
  return `${factKey(userId, id)}:w${competitionId}`;
}

/** The game counter's latest reading for this character, or null when the plugin never sent it. */
async function counterNow(accountId: number, key: string): Promise<number | null> {
  const row = await db.query.memberProgress.findFirst({ where: and(eq(memberProgress.accountId, accountId), eq(memberProgress.key, key)), columns: { value: true } });
  return row?.value ?? null;
}

/** The run a `raid` fact reports, with its deepest wave, or null for a raid or a run with no depth. */
export function runOfFact(f: Fact): { run: RunId; dl: number; id: string | null } | null {
  if (f.k !== 'raid' || f.dl == null) return null;
  const kind = RUN_KINDS.find((k) => k.key === f.key);
  // Never past the run's deepest depth (lib/tileConditions RUN_DEPTH): a forged report can't add more than one full run.
  return kind && isRunId(kind.id) ? { run: kind.id, dl: Math.min(f.dl, RUN_DEPTH[kind.id].max), id: f.id ?? null } : null;
}

export interface WeeklyRunCredit {
  /** "Boss of the Week: +8 waves". */
  notes: string[];
}

/**
 * Credit a batch's runs to the wave-counted competitions this character is in. Never throws: a
 * failure is logged, and the board's own credit goes on.
 */
export async function creditWeeklyRuns(
  who: { userId: number; accountId: number },
  facts: Fact[],
  modeKey: string | null,
  now = new Date(),
): Promise<WeeklyRunCredit> {
  const out: WeeklyRunCredit = { notes: [] };
  const runs = facts.map(runOfFact).filter((r): r is NonNullable<ReturnType<typeof runOfFact>> => r != null);
  if (!runs.length) return out;
  try {
    const metrics = [...new Set(runs.map((r) => RUN_BOSS_KEYS[r.run]))];
    const acct = await db.query.accounts.findFirst({ where: eq(accounts.id, who.accountId), columns: { rsnNormalized: true } });
    // clan-scope: global -- one character's own seats, in every clan running a wave-counted competition.
    const seats = await db
      .select({ p: weeklyParticipants, c: weeklyCompetitions })
      .from(weeklyParticipants)
      .innerJoin(weeklyCompetitions, eq(weeklyCompetitions.id, weeklyParticipants.competitionId))
      .leftJoin(clanRoster, eq(weeklyParticipants.clanMemberId, clanRoster.id))
      .where(
        and(
          eq(weeklyCompetitions.status, 'active'),
          eq(weeklyCompetitions.type, 'boss'),
          isNotNull(weeklyCompetitions.runCount),
          inArray(weeklyCompetitions.metric, metrics),
          eq(weeklyParticipants.optedOut, false),
          isNull(weeklyParticipants.stoppedAt),
          or(
            and(eq(clanRoster.accountId, who.accountId), eq(clanRoster.status, 'active')),
            // A guest added by name: their seat is their name.
            acct ? and(isNull(weeklyParticipants.clanMemberId), eq(weeklyParticipants.rsnNormalized, acct.rsnNormalized)) : sql`false`,
          ),
        ),
      );
    const nowMs = now.getTime();
    const nowIso = now.toISOString();
    for (const { p, c } of seats) {
      if (weeklyStatus(c, nowMs) !== 'active' || !countsWorld(c.countsOn, modeKey)) continue;
      const rule = parseRunCount(c.runCount, c.type, c.metric);
      if (!rule) continue;
      let gained = 0;
      let raw = 0;
      let unit = '';
      for (const r of runs) {
        if (RUN_BOSS_KEYS[r.run] !== c.metric) continue;
        const add = runCountCredit(rule, r.dl, r.run);
        if (add <= 0) continue;
        if (r.id) {
          const claimed = await db
            .insert(feedItems)
            .values({ accountId: who.accountId, dedupKey: factWeeklyKey(who.userId, r.id, c.id) })
            .onConflictDoNothing()
            .returning({ id: feedItems.id });
          if (!claimed.length) continue;
        }
        gained += add;
        raw += r.dl;
        unit = runCountUnit(r.run, rule);
      }
      if (gained <= 0) continue;
      // The game's own wave counter (lib/runCount RUN_COUNTERS), checked at the end (lib/weeklyRunCheck):
      // its reading before this entrant's first credited run, kept once, and the waves credited since.
      const counterKey = RUN_COUNTERS[runOfMetric(c.type, c.metric)!];
      const counter = counterKey ? await counterNow(who.accountId, counterKey) : null;
      const start = counter != null ? counterStart(counter, raw) : null;
      const check = sql`jsonb_build_object('raw', coalesce((${weeklyParticipants.runCheck}->>'raw')::int, 0) + ${raw})
        || case when ${weeklyParticipants.runCheck} ? 'start' then jsonb_build_object('start', (${weeklyParticipants.runCheck}->>'start')::int)
                when ${start}::int is not null then jsonb_build_object('start', ${start}::int)
                else '{}'::jsonb end`;
      // Counted from zero: the start is 0 and every run adds on top, in one statement so two batches can't lose a run.
      await db
        .update(weeklyParticipants)
        .set({
          baselineValue: sql`coalesce(${weeklyParticipants.baselineValue}, 0)`,
          currentValue: sql`coalesce(${weeklyParticipants.currentValue}, 0) + ${gained}`,
          lastUpdated: nowIso,
          gainAt: nowIso,
          runCheck: check,
        })
        .where(eq(weeklyParticipants.id, p.id));
      out.notes.push(`${c.title}: +${gained} ${gained === 1 ? unit.replace(/s$/, '') : unit}`);
    }
  } catch (err) {
    log.warn('weekly.run-credit-failed', { accountId: who.accountId, message: (err as Error).message });
  }
  return out;
}
