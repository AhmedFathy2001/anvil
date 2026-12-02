// Deathless streaks (lib/deathlessStreak): a death the plugin reported breaks the player's streak on
// every kills-in-a-row tile of a running board it counts against.
//
// clan-scope: global -- keyed by the reporting character's own account: only that player's own event
// seats and their own kill rows are read or changed.

import { and, eq, inArray, isNotNull, isNull } from 'drizzle-orm';

import { db } from '@/db';
import { completions, eventParticipants, events, submissions, tiles } from '@/db/schema';
import { parseStamp } from '@/lib/dbTime';
import { eventStage } from '@/lib/eventStage';
import { normalizeStreak, rowsToBreak, streakGoal } from '@/lib/deathlessStreak';
import { deathBreaks, type StreakDeath } from '@/lib/deathlessStreakDeaths';
import { parseConditions } from '@/lib/tileConditions';
import { parseJsonArray } from '@/lib/tileKinds';
import { log } from '@/lib/logger';

/**
 * Break this account's streaks for these deaths (each with its time, ISO). Returns how many kill rows
 * were set aside. Never throws: a streak left unbroken is a lesser harm than a lost moments push.
 */
export async function breakStreaksOnDeaths(accountId: number, deaths: (StreakDeath & { occurredAt: string })[], now = Date.now()): Promise<number> {
  if (deaths.length === 0) return 0;
  try {
    // clan-scope: global -- the player's own event seats, by their account, on whatever clan's board.
    const seats = await db
      .select({ id: eventParticipants.id, teamId: eventParticipants.teamId, eventId: eventParticipants.eventId, startDate: events.startDate, endDate: events.endDate, forceEndedAt: events.forceEndedAt })
      .from(eventParticipants)
      .innerJoin(events, eq(events.id, eventParticipants.eventId))
      .where(and(eq(eventParticipants.accountId, accountId), isNotNull(eventParticipants.teamId)));
    const live = seats.filter((s) => eventStage(s, now) === 'run');
    if (live.length === 0) return 0;
    // clan-scope: global -- the boards of the seats above, by their event ids.
    const boardTiles = await db
      .select({ id: tiles.id, eventId: tiles.eventId, conditions: tiles.conditions, targetNpcs: tiles.targetNpcs })
      .from(tiles)
      .where(and(inArray(tiles.eventId, [...new Set(live.map((s) => s.eventId))]), eq(tiles.tileType, 'kill'), isNotNull(tiles.conditions)));
    const streakTiles = boardTiles.flatMap((t) => {
      const rule = normalizeStreak(parseConditions(t.conditions)?.streak ?? null);
      return rule ? [{ ...t, rule, targets: parseJsonArray<string>(t.targetNpcs) }] : [];
    });
    if (streakTiles.length === 0) return 0;
    let broken = 0;
    for (const t of streakTiles) {
      const seat = live.find((s) => s.eventId === t.eventId);
      if (!seat?.teamId) continue;
      // A finished tile stays finished: a later death never takes it back.
      const done = await db.select({ id: completions.id }).from(completions).where(and(eq(completions.tileId, t.id), eq(completions.teamId, seat.teamId))).limit(1);
      if (done.length) continue;
      const hits = deaths.filter((d) => deathBreaks(t.rule, t.targets, d));
      if (hits.length === 0) continue;
      const rows = (
        await db
          .select({ id: submissions.id, playerId: submissions.playerId, creditPlayerId: submissions.creditPlayerId, amount: submissions.amount, goal: submissions.goal, createdAt: submissions.createdAt })
          .from(submissions)
          .where(and(eq(submissions.tileId, t.id), eq(submissions.teamId, seat.teamId), isNull(submissions.goal)))
      ).map((r) => ({ ...r, at: parseStamp(r.createdAt) ?? 0 }));
      // Oldest death first, so each set-aside streak keeps its own kills (its best is told apart).
      for (const d of [...hits].sort((a, b) => Date.parse(a.occurredAt) - Date.parse(b.occurredAt))) {
        // The death's own time, never one the client set in the future.
        const at = Math.min(Date.parse(d.occurredAt) || now, now);
        const ids = rowsToBreak(rows, seat.id, at);
        if (ids.length === 0) continue;
        await db.update(submissions).set({ goal: streakGoal(at) }).where(and(inArray(submissions.id, ids), isNull(submissions.goal)));
        for (const r of rows) if (ids.includes(r.id)) r.goal = streakGoal(at);
        broken += ids.length;
      }
    }
    if (broken) log.info('streak.broken', { accountId, rows: broken });
    return broken;
  } catch (err) {
    log.warn('streak.break-failed', { accountId }, err);
    return 0;
  }
}
