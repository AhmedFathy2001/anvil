// A reading that covers more than a day. The hiscores say what a character has now, not when they got
// it: after days without a reading (a quiet name is read weekly, a stalled queue can be longer) the
// whole gain used to land on the day it was finally read, so somebody who had not played all week led
// it. The gain is spread evenly over the time it covers instead. Totals stay exact; the days are an
// estimate, so they never set a record for a period shorter than the gap (lib/records).
//
// Pure (tests/catch-up.test.ts). Written by lib/statHistory and, for days stored before this,
// lib/catchUpRepairDb.

import type { StatDeltas } from '@/lib/statDeltas';

const DAY = 86_400_000;

/** Readings closer together than this belong to the day they were taken, as always. */
export const CATCH_UP_AFTER_MS = DAY;
/** A gap longer than this is spread over its last year. */
const MOST_DAYS = 366;

export interface DayShare {
  /** 'YYYY-MM-DD', UTC. */
  day: string;
  /** How much of the gap has passed by the end of this day's part, 0 to 1. The last one is 1. */
  upTo: number;
}

/** The later of two ISO times, either of which may be missing. */
export function laterOf(a: string | null | undefined, b: string | null | undefined): string | null {
  const at = (s: string | null | undefined) => (s ? Date.parse(s.includes('T') ? s : `${s.replace(' ', 'T')}Z`) : NaN);
  const [x, y] = [at(a), at(b)];
  if (Number.isNaN(x) && Number.isNaN(y)) return null;
  return new Date(Math.max(Number.isNaN(x) ? -Infinity : x, Number.isNaN(y) ? -Infinity : y)).toISOString();
}

/** The days a reading at `now` covers when the last was at `previousAt`, or null when it is an ordinary one. */
export function catchUpDays(previousAt: string | null | undefined, now: Date): DayShare[] | null {
  const since = previousAt ? Date.parse(previousAt) : NaN;
  const end = now.getTime();
  if (Number.isNaN(since) || end - since <= CATCH_UP_AFTER_MS) return null;
  const start = Math.max(since, end - MOST_DAYS * DAY);
  const out: DayShare[] = [];
  for (let midnight = Math.floor(start / DAY) * DAY; midnight < end; midnight += DAY) {
    out.push({ day: new Date(midnight).toISOString().slice(0, 10), upTo: Math.min(1, (midnight + DAY - start) / (end - start)) });
  }
  return out;
}

/** A whole number split over the days; the parts always add up to it. */
export function spread(total: number, days: DayShare[]): number[] {
  let given = 0;
  return days.map((d) => {
    const reached = Math.round(total * d.upTo);
    const part = reached - given;
    given = reached;
    return part;
  });
}

/** Per-metric gains split the same way. Levels are where a skill ended up, so they stay on the last day. */
export function spreadDeltas(deltas: StatDeltas, days: DayShare[]): StatDeltas[] {
  const out: StatDeltas[] = days.map(() => ({}));
  for (const group of ['skills', 'bosses'] as const) {
    for (const [key, total] of Object.entries(deltas[group] ?? {})) {
      spread(total, days).forEach((part, i) => {
        if (part > 0) (out[i][group] ??= {})[key] = part;
      });
    }
  }
  if (deltas.levels && out.length) out[out.length - 1].levels = deltas.levels;
  return out;
}
