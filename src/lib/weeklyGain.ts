// A weekly seat's value and gain with staff corrections in (lib/weeklyCorrections), as SQL.
//
// ONE place for it: every read of standings (boards, cards, Discord, recaps, prizes, profiles) selects
// these instead of the raw columns, so a correction shows everywhere at once. The raw current_value is
// still what the hiscores sweep and the final read write and compare against: never these.

import { sql } from 'drizzle-orm';

import { weeklyParticipants } from '@/db/schema';

/** current_value + staff gain corrections. Null stays null: no reading yet is still no reading. */
export const ADJUSTED_CURRENT = sql<number | null>`(${weeklyParticipants.currentValue} + ${weeklyParticipants.gainAdjust})`.mapWith((v: unknown) =>
  v == null ? null : Number(v),
);

/** current - baseline with staff gain corrections, never below nothing. */
export const ADJUSTED_GAIN = sql<number>`GREATEST(COALESCE(${weeklyParticipants.currentValue}, 0) + ${weeklyParticipants.gainAdjust} - COALESCE(${weeklyParticipants.baselineValue}, 0), 0)`.mapWith(Number);
