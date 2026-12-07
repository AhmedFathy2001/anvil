// Starting a weekly competition: starting stats first, then "Live now" (rules: lib/startHoldRules).
//
// Runs every minute from /api/cron/flush-notifications, and from the weekly cron too (beta has only
// that one). It used to be the weekly cron's job alone, every 15 minutes: the competition flipped to
// active and posted "Live now", and the starting stats came from whichever sweep reached each player
// afterwards, up to 15 minutes later. One created after its own start time was born active and read
// nobody until then.
//
// Now, per upcoming competition:
//   - from PRESTART_LEAD_MS before the start, everybody without a starting line is read
//     (lib/startingStats captureWeeklyBaselinesSoon: the sweep's own read and apply, with the plugin's
//     numbers folded in), so the line is in by the start;
//   - at the start, if anybody is still being read, the start is held (pushed a little ahead each
//     minute, startHeldFrom set) for up to START_HOLD_CAP_MS;
//   - when it starts, every line is raised to the plugin's numbers as they stood at the start (per key,
//     never lowered): a player logged in all day has hiscores that haven't seen their session, and a
//     read taken minutes before the start hasn't seen the last minutes. Somebody the hiscores couldn't
//     read at all but whose plugin holds every key starts from the plugin. Then it flips to active and
//     posts the start, once (the flip is the claim).

import { and, eq, inArray } from 'drizzle-orm';
import { db } from '@/db';
import { clanRoster, weeklyCompetitions, weeklyParticipants } from '@/db/schema';
import { countsWorld } from '@/lib/competitionGame';
import { metricKeys } from '@/lib/constants';
import { competitionStat, liveMetricValue, readMetricFromSnapshot } from '@/lib/weeklyMetric';
import type { HiscoresSnapshot } from '@/lib/hiscores';
import { parsePluginStats } from '@/lib/pluginStats';
import { parseStatKeyTimes } from '@/lib/liveStats';
import { overlayAtStart, PRESTART_LEAD_MS } from '@/lib/startLineRules';
import { raiseStart, startStep } from '@/lib/startHoldRules';
import { captureWeeklyBaselinesSoon } from '@/lib/startingStats';
import { finishCompetition } from '@/lib/weeklyFinish';
import { announceCompetitionStart } from '@/lib/competitionTeamsPosts';
import { parseStamp } from '@/lib/dbTime';
import { log } from '@/lib/logger';

type CompRow = typeof weeklyCompetitions.$inferSelect;

function parseSnapshot(json: string | null): HiscoresSnapshot | null {
  if (!json) return null;
  try {
    return JSON.parse(json) as HiscoresSnapshot;
  } catch {
    return null;
  }
}
type Row = typeof weeklyParticipants.$inferSelect;

/** Rows that take a starting line off the main hiscores (the rest are lib/weeklyModeScores'). */
function readable(comp: CompRow, rows: Row[]): Row[] {
  if (!competitionStat(comp) || !countsWorld(comp.countsOn, null)) return [];
  return rows.filter((r) => !r.hiscoresTable && !r.stoppedAt);
}

/** Without a line, and not already answered empty since the reads began. */
function waitingOn(rows: Row[], readsFromMs: number): Row[] {
  return rows.filter((r) => {
    if (r.baselineValue !== null) return false;
    // A miss stamps lastUpdated (lib/startingStats captureWeeklyOne); nothing else writes it before the start.
    const missed = parseStamp(r.lastUpdated);
    return missed == null || missed < readsFromMs;
  });
}

export interface WeeklyStartTally {
  reading: number;
  held: number;
  started: number;
}

export async function startDueWeeklies(nowMs: number = Date.now()): Promise<WeeklyStartTally> {
  const tally: WeeklyStartTally = { reading: 0, held: 0, started: 0 };
  // clan-scope: global -- the lifecycle tick runs over every clan; each competition on its own id.
  const upcoming = await db.select().from(weeklyCompetitions).where(eq(weeklyCompetitions.status, 'upcoming'));
  for (const comp of upcoming) {
    try {
      await stepOne(comp, nowMs, tally);
    } catch (e) {
      log.warn('weekly-start.failed', { competitionId: comp.id, error: (e as Error).message });
    }
  }
  return tally;
}

async function stepOne(comp: CompRow, nowMs: number, tally: WeeklyStartTally): Promise<void> {
  const startMs = parseStamp(comp.startDate);
  if (startMs == null || startMs - nowMs > PRESTART_LEAD_MS) return;
  const endMs = parseStamp(comp.endDate);
  if (endMs != null && endMs <= nowMs) {
    // Finished before it ever started: results and prizes through the one finish (lib/weeklyFinish).
    await finishCompetition(comp.id);
    return;
  }

  // clan-scope: global -- this competition's own participants, by its id.
  const rows = readable(comp, await db.select().from(weeklyParticipants).where(eq(weeklyParticipants.competitionId, comp.id)));
  const heldFromMs = parseStamp(comp.startHeldFrom);
  const readsFromMs = (heldFromMs ?? startMs) - PRESTART_LEAD_MS;
  const waiting = waitingOn(rows, readsFromMs);
  if (waiting.length) {
    captureWeeklyBaselinesSoon(comp, waiting.map((r) => r.id));
    tally.reading += waiting.length;
  }

  const step = startStep({ startMs, heldFromMs, nowMs, waiting: waiting.length });
  if (step.kind === 'early') return;
  if (step.kind === 'hold') {
    await db
      .update(weeklyCompetitions)
      .set({ startDate: new Date(step.until).toISOString(), startHeldFrom: new Date(step.heldFrom).toISOString() })
      .where(and(eq(weeklyCompetitions.id, comp.id), eq(weeklyCompetitions.status, 'upcoming')));
    if (heldFromMs == null) log.info('weekly-start.held', { competitionId: comp.id, waiting: waiting.length });
    tally.held++;
    return;
  }

  const startIso = new Date(step.at).toISOString();
  await raiseToPlugin(comp, rows, step.at);
  const flipped = await db
    .update(weeklyCompetitions)
    .set({ status: 'active', startDate: startIso, startHeldFrom: null })
    .where(and(eq(weeklyCompetitions.id, comp.id), eq(weeklyCompetitions.status, 'upcoming')))
    .returning();
  if (!flipped.length) return;
  tally.started++;
  const missing = waitingOn(rows, readsFromMs).length;
  log.info('weekly-start.started', {
    competitionId: comp.id,
    heldMs: heldFromMs == null ? 0 : step.at - heldFromMs,
    players: rows.length,
    withoutLine: missing,
  });
  try {
    await announceCompetitionStart(flipped[0]);
  } catch (err) {
    log.warn('weekly-start.notify-failed', { competitionId: comp.id }, err);
  }
}

/** Each line raised to the plugin's numbers at the start; a player with no read starts from the plugin. */
async function raiseToPlugin(comp: CompRow, rows: Row[], startMs: number): Promise<void> {
  const stat = competitionStat(comp);
  if (!stat || stat.type === 'efficiency') return;
  const keys = metricKeys(stat.metric);
  const seatIds = [...new Set(rows.map((r) => r.clanMemberId).filter((id): id is number => id != null))];
  if (!seatIds.length) return;
  // clan-scope: global -- the seats this competition's own participant rows point at.
  const seats = await db
    .select({ id: clanRoster.id, live: clanRoster.liveStats, times: clanRoster.liveStatKeyTimes, last: clanRoster.statsLastSnapshot })
    .from(clanRoster)
    .where(inArray(clanRoster.id, seatIds));
  // A key that rose after the start holds play from after it: never a start (lib/startLineRules overlayAtStart
  // keeps those for bingo's line, approximated; here they would wipe a real gain).
  const overlayBySeat = new Map(
    seats.map((s) => {
      const { overlay, roseAfterStart } = overlayAtStart(parsePluginStats(s.live), parseStatKeyTimes(s.times), startMs);
      for (const k of roseAfterStart) delete overlay[k];
      return [s.id, overlay];
    }),
  );
  const lastRead = new Map(seats.map((s) => [s.id, parseSnapshot(s.last)]));
  const at = new Date(startMs).toISOString();
  let raised = 0;
  let fromPlugin = 0;

  for (const r of rows) {
    const overlay = r.clanMemberId != null ? overlayBySeat.get(r.clanMemberId) : undefined;
    if (!overlay || !Object.keys(overlay).length) continue;
    // clan-scope: global -- one of this competition's own rows, re-read so a capture landing meanwhile is seen.
    const fresh = await db.query.weeklyParticipants.findFirst({ where: eq(weeklyParticipants.id, r.id) });
    if (!fresh) continue;

    if (fresh.baselineValue === null) {
      // No read at all: the plugin is the starting line when it holds every key. Those numbers come from
      // the player's own client, so each is held up to the last hiscores reading we took ourselves (a
      // start can't be below one: XP and kills never go down), and a key we have never read is not
      // taken on the client's word alone: that player is left to the read after the start, as before.
      if (liveMetricValue(stat.type, stat.metric, overlay) == null) continue;
      const known = r.clanMemberId != null ? lastRead.get(r.clanMemberId) : null;
      if (!known) continue;
      const floored: Record<string, number> = {};
      for (const k of keys) {
        const f = readMetricFromSnapshot(known, stat.type, k);
        if (f.kind !== 'value') break;
        floored[k] = Math.max(overlay[k], f.value);
      }
      if (Object.keys(floored).length !== keys.length) continue;
      const value = Object.values(floored).reduce((a, b) => a + b, 0);
      const parts = keys.length > 1 ? floored : null;
      await db
        .update(weeklyParticipants)
        .set({ baselineValue: value, currentValue: value, lastUpdated: at, ...(parts ? { baselineParts: parts, currentParts: parts } : {}) })
        .where(and(eq(weeklyParticipants.id, fresh.id), eq(weeklyParticipants.competitionId, comp.id)));
      fromPlugin++;
      continue;
    }

    const start: Record<string, number> | null =
      keys.length === 1 ? { [keys[0]]: fresh.baselineValue } : (fresh.baselineParts as Record<string, number> | null);
    if (!start) continue; // a split the line never had can't be raised key by key
    const up = raiseStart(start, overlay);
    if (!up) continue;
    const value = Object.values(up).reduce((a, b) => a + b, 0);
    const current = Math.max(fresh.currentValue ?? value, value);
    const currentParts = keys.length > 1 ? (raiseStart((fresh.currentParts as Record<string, number> | null) ?? up, up) ?? (fresh.currentParts as Record<string, number> | null) ?? up) : null;
    await db
      .update(weeklyParticipants)
      .set({ baselineValue: value, currentValue: current, ...(keys.length > 1 ? { baselineParts: up, currentParts } : {}) })
      .where(and(eq(weeklyParticipants.id, fresh.id), eq(weeklyParticipants.competitionId, comp.id)));
    raised++;
  }
  if (raised + fromPlugin > 0) log.info('weekly-start.plugin-lines', { competitionId: comp.id, raised, fromPlugin });
}
