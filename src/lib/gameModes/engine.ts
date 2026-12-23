// The game mode engine (lib/gameModes): what the lifecycle tick asks of
// battleship, territory war, elimination and shortcuts and skulls. Each mode keeps its own state in its own tables and its
// own module (battleshipDb / territoryDb / eliminationDb); this file only dispatches. Points and placings are lib/gameModes/scores.
//
// clan-scope: global -- the tick is cron-driven and spans clans by design, like the lifecycle.

import { and, sql } from 'drizzle-orm';

import { db } from '@/db';
import { events } from '@/db/schema';
import { parseEventRules } from '@/lib/eventRules';
import { practiceRunning } from '@/lib/practiceRules';
import { endStepPending } from '@/lib/practiceScope';
import { log } from '@/lib/logger';
import { gameModeOf } from '@/lib/gameModes/rules';
import { battleshipTick } from '@/lib/gameModes/battleshipDb';
import { territoryTick } from '@/lib/gameModes/territoryDb';
import { maybePostDailyTerritoryMap } from '@/lib/gameModes/territoryMapPostDb';
import { eliminationTick } from '@/lib/gameModes/eliminationDb';
import { snakesTick } from '@/lib/gameModes/snakesDb';

export type GameModeEvent = typeof events.$inferSelect;

/**
 * Every minute, from the lifecycle tick (after the start loop, before tile reveals): each running or
 * about-to-run game mode does its minute's work. Before the start that is setup (random fleets, homes
 * dealt); at the start, locking it in; while it runs, shots, captures and cuts. Idempotent: a tick
 * that runs twice, or a box that was down, catches up rather than doubling.
 */
export async function processGameModes(nowMs: number): Promise<void> {
  // clan-scope: global -- the lifecycle tick runs every clan's game modes; each event is then handled within its own clan
  const rows = await db
    .select()
    .from(events)
    .where(and(
      // Practice boards too: playing the mode is what one is for. Their posts go to their test webhook
      // only (lib/discord sendPracticePost).
      endStepPending(),
      sql`${events.forceEndedAt} is null`,
      sql`${events.rules} ~ '"(battleship|territory|elimination|snakes)"'`,
    ));
  for (const event of rows) {
    if (event.practice && !practiceRunning(event, nowMs)) continue;
    const rules = parseEventRules(event.rules);
    try {
      if (rules.battleship) await battleshipTick(event, rules.battleship, nowMs);
      else if (rules.territory) {
        await territoryTick(event, rules.territory, nowMs);
        // The day's map picture in Discord, when one is due (lib/gameModes/territoryMapPost).
        await maybePostDailyTerritoryMap(event, rules.territory, nowMs);
      } else if (rules.elimination) await eliminationTick(event, rules.elimination, nowMs);
      else if (rules.snakes) await snakesTick(event, rules.snakes, nowMs);
    } catch (err) {
      log.warn('game-modes.tick-failed', { eventId: event.id, mode: gameModeOf(rules) }, err);
    }
  }
}
