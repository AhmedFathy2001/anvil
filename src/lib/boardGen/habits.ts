// How a clan has been playing, so the generator starts from the clan it is for. Pure; the read is
// ./habitsDb.

import { MUCH, MUCHES } from './board';
import type { ClanHabits } from './types';

/** Fewer than this and one keen member would speak for everybody. */
const MIN_PLAYERS = 5;
/** Anvil counts hours at the best pace there is. An ordinary hour of play is worth about 0.6 of one. */
const PLAYED_PER_EFFICIENT = 1.6;
/** People play more in an event than in the weeks before it. Our estimate. */
const EVENT_LIFT = 1.5;

/** From each player's efficient hours a day, averaged over four weeks. The middle player speaks for the clan. */
export function habitsOf(perDay: readonly number[]): ClanHabits | null {
  const played = perDay.filter((h) => h > 0).sort((a, b) => a - b);
  if (played.length < MIN_PLAYERS) return null;
  const hours = played[played.length >> 1] * PLAYED_PER_EFFICIENT;
  const off = (h: number) => Math.abs(Math.log(h / (hours * EVENT_LIFT)));
  const much = MUCHES.reduce((a, m) => (off(MUCH[m].hoursADay) < off(MUCH[a].hoursADay) ? m : a));
  return { much, pace: hours >= 2 ? 'sweaty' : hours < 0.4 ? 'casual' : 'regular', players: played.length };
}
