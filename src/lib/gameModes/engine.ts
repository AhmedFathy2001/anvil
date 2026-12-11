// The game mode engine (lib/gameModes): what the lifecycle tick, the scoreboard and the end step ask of
// battleship, territory war, elimination and shortcuts and skulls. Each mode keeps its own state in its own tables and its
// own module (battleshipDb / territoryDb / eliminationDb); this file only dispatches.
//
// clan-scope: global -- the tick is cron-driven and spans clans by design, like the lifecycle.

import { and, eq, sql } from 'drizzle-orm';

import { db } from '@/db';
import { events } from '@/db/schema';
import type { ModeBonus } from '@/lib/boardScoring';
import { type EventRules, parseEventRules } from '@/lib/eventRules';
import { notPractice } from '@/lib/practiceScope';
import { log } from '@/lib/logger';
import { gameModeOf } from '@/lib/gameModes/rules';
import { battleshipBonus, battleshipTick } from '@/lib/gameModes/battleshipDb';
import { territoryBonus, territoryTick } from '@/lib/gameModes/territoryDb';
import { maybePostDailyTerritoryMap } from '@/lib/gameModes/territoryMapPostDb';
import { eliminationEndOrder, eliminationTick } from '@/lib/gameModes/eliminationDb';
import { snakesEndOrder, snakesTick } from '@/lib/gameModes/snakesDb';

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
      notPractice(),
      eq(events.endNotified, 0),
      sql`${events.forceEndedAt} is null`,
      sql`${events.rules} ~ '"(battleship|territory|elimination|snakes)"'`,
    ));
  for (const event of rows) {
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

/** A game mode's points per team, for scoreTeams. Null when the event isn't a points-adding mode. */
export async function modeBonusFor(eventId: number, rules: EventRules, nowMs = Date.now()): Promise<ModeBonus | null> {
  try {
    if (rules.battleship) return { label: 'hits and sinks', byTeam: await battleshipBonus(eventId, rules.battleship) };
    if (rules.territory) return { label: 'regions held', byTeam: await territoryBonus(eventId, rules.territory, nowMs) };
  } catch (err) {
    log.warn('game-modes.bonus-failed', { eventId }, err);
  }
  return null;
}

/**
 * The final order of an event's teams when the mode decides it (elimination: survivors first, then
 * by the round they went out). Null = rank by score as usual.
 */
export async function gameModeEndOrder(eventId: number, rules: EventRules): Promise<number[] | null> {
  if (rules.snakes) return snakesEndOrder(eventId).catch(() => null);
  if (!rules.elimination) return null;
  return eliminationEndOrder(eventId).catch(() => null);
}
