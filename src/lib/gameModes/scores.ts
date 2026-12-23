// What a game mode adds to an event's scores and placings (lib/gameModes): the points battleship and
// territory war pay on top of the board, and the order elimination and shortcuts and skulls decide.
//
// EVERY reader that scores or ranks teams needs both, or it disagrees with the board: the payouts,
// the stats page and the events list each scored teams on their own and left them out. Read teams
// through lib/statStandings getTeamStandings where you can; reach for these only when you can't.

import { eq } from 'drizzle-orm';

import { db } from '@/db';
import { battleshipShots, events } from '@/db/schema';
import type { ModeBonus } from '@/lib/boardScoring';
import type { EventRules } from '@/lib/eventRules';
import { log } from '@/lib/logger';
import { type ShotResult, type ShotVia, bonusFromShots } from '@/lib/gameModes/battleship';
import { eliminationEndOrder } from '@/lib/gameModes/eliminationDb';
import { snakesEndOrder } from '@/lib/gameModes/snakesDb';
import { territoryPoints } from '@/lib/gameModes/territory';
import { eventEndMs, loadHolds, tsMs } from '@/lib/gameModes/territoryDb';

/**
 * A game mode's points per team at any moment of the event, from one read: what the charts step
 * through hour by hour. Null when the event isn't a points-adding mode.
 */
export async function modeBonusCurve(eventId: number, rules: EventRules): Promise<((ms: number) => ModeBonus) | null> {
  try {
    if (rules.battleship) {
      const battleship = rules.battleship;
      const shots = (await db.select().from(battleshipShots).where(eq(battleshipShots.eventId, eventId))).map((s) => ({
        shooterTeamId: s.shooterTeamId,
        result: s.result as ShotResult,
        via: s.via as ShotVia,
        firedMs: tsMs(s.firedAt) ?? 0,
      }));
      return (ms) => ({ label: 'hits and sinks', byTeam: bonusFromShots(shots.filter((s) => s.firedMs <= ms), battleship) });
    }
    if (rules.territory) {
      const territory = rules.territory;
      // clan-scope: this clan -- the event being scored, by its id.
      const [event] = await db.select({ startDate: events.startDate, endDate: events.endDate, forceEndedAt: events.forceEndedAt }).from(events).where(eq(events.id, eventId)).limit(1);
      const startMs = tsMs(event?.startDate);
      const label = 'regions held';
      if (!event || startMs == null) return () => ({ label, byTeam: {} });
      const holds = (await loadHolds(eventId)).map((h) => ({ region: h.regionKey, teamId: h.teamId, fromMs: tsMs(h.fromAt) ?? startMs, toMs: tsMs(h.toAt) }));
      const window = { startMs, endMs: eventEndMs(event) };
      return (ms) => ({ label, byTeam: Object.fromEntries([...territoryPoints(holds, window, ms, territory)].map(([team, s]) => [team, s.points])) });
    }
  } catch (err) {
    log.warn('game-modes.bonus-failed', { eventId }, err);
  }
  return null;
}

/** A game mode's points per team, for scoreTeams. Null when the event isn't a points-adding mode. */
export async function modeBonusFor(eventId: number, rules: EventRules, nowMs = Date.now()): Promise<ModeBonus | null> {
  return (await modeBonusCurve(eventId, rules))?.(nowMs) ?? null;
}

/**
 * One team's own points from the mode, for a page about that team. The page's data reaches the
 * browser, so the other teams' points must not be in it: the standings may be hidden.
 */
export async function modeBonusForTeam(eventId: number, rules: EventRules, teamId: number): Promise<ModeBonus | null> {
  const all = await modeBonusFor(eventId, rules);
  return all && { label: all.label, byTeam: { [teamId]: all.byTeam[teamId] ?? 0 } };
}

/**
 * The order of an event's teams when the mode decides it, while it runs and at the end (elimination:
 * survivors first, then by the round they went out; shortcuts: first over the line, then furthest
 * along). Null = rank by score as usual.
 */
export async function gameModeEndOrder(eventId: number, rules: EventRules): Promise<number[] | null> {
  const order = rules.snakes
    ? await snakesEndOrder(eventId).catch(() => null)
    : rules.elimination
      ? await eliminationEndOrder(eventId).catch(() => null)
      : null;
  return order?.length ? order : null;
}
