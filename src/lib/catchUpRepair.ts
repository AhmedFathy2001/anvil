// Days stored before lib/catchUp existed, when a gain covering weeks landed whole on the day it was
// read. Finds those days in one account's history, and works out what its records should have been.
//
// Pure (tests/catch-up.test.ts); lib/catchUpRepairDb reads and writes.

import { catchUpDays, type DayShare } from '@/lib/catchUp';
import { backfillRecords, RECORD_PERIODS, recordKey, startedBefore, type BackfillRecord, type DailyHistoryRow, type RecordPeriod } from '@/lib/recordsRules';

const DAY = 86_400_000;

export interface StoredDay extends DailyHistoryRow {
  id: number;
  overallXp: number;
  updatedAt: string;
}

export interface CatchUp {
  row: StoredDay;
  /** The reading before it. */
  since: string;
  at: string;
  hours: number;
  days: DayShare[];
}

/** A day that is wrong in some other way, left for a person: spreading it would only smear it. */
export interface OddDay {
  day: string;
  hours: number;
  why: 'more than a day each day' | 'more XP than the total moved';
}

/** A stored time held inside its own day, whichever of the two formats it is in. */
function within(day: string, stored: string): number {
  const start = Date.parse(`${day}T00:00:00Z`);
  const t = Date.parse(stored.includes('T') ? stored : `${stored.replace(' ', 'T')}Z`);
  return Number.isNaN(t) ? start : Math.min(start + DAY - 1, Math.max(start, t));
}

const hoursOf = (r: StoredDay) => (r.ehpMilliGained + r.ehbMilliGained) / 1000;

/**
 * The days that are a backlog rather than a day. A row is only written when something moved, so the
 * row before it is the last reading known. Eight hours after three days of nothing, or more than a
 * day's worth after two. Somebody whose plugin has been on since then may just have played all day:
 * theirs only counts when it could not have fitted in one.
 */
export function findCatchUps(rows: StoredDay[], pluginAt: string | null): { found: CatchUp[]; odd: OddDay[] } {
  const found: CatchUp[] = [];
  const odd: OddDay[] = [];
  const byDay = [...rows].sort((a, b) => a.day.localeCompare(b.day));
  for (let i = 1; i < byDay.length; i++) {
    const [before, row] = [byDay[i - 1], byDay[i]];
    const hours = hoursOf(row);
    // The day a spread gap began on holds a share of it, and is not itself a backlog for that.
    const next = byDay[i + 1];
    const own = next && next.updatedAt.slice(0, 10) > next.day ? hours - hoursOf(next) : hours;
    const gap = Math.round((Date.parse(row.day) - Date.parse(before.day)) / DAY);
    const impossible = own > 24 && gap >= 2;
    if (!impossible && (own < 8 || gap < 3 || (pluginAt !== null && pluginAt.slice(0, 10) >= row.day))) continue;
    const since = new Date(within(before.day, before.updatedAt)).toISOString();
    const at = new Date(within(row.day, row.updatedAt));
    const days = catchUpDays(since, at);
    if (!days) continue;
    if ((hours * DAY) / (at.getTime() - Date.parse(since)) > 24) odd.push({ day: row.day, hours, why: 'more than a day each day' });
    else if (row.xpGained > (row.overallXp - before.overallXp) * 1.05) odd.push({ day: row.day, hours, why: 'more XP than the total moved' });
    else found.push({ row, since, at: at.toISOString(), hours, days });
  }
  return { found, odd };
}

/** Periods a catch-up says nothing about: they began after the reading before it. */
export const unknownPeriods = (c: CatchUp): RecordPeriod[] => RECORD_PERIODS.filter((p) => !startedBefore(p, new Date(c.at), c.since));

/** The account's best gains with each catch-up counted only in periods that hold all of it, as live updates now do. */
export function honestRecords(rows: StoredDay[], found: CatchUp[]): Map<string, BackfillRecord> {
  const out = new Map<string, BackfillRecord>();
  for (const period of RECORD_PERIODS) {
    const drop = new Set(found.filter((c) => unknownPeriods(c).includes(period)).map((c) => c.row.id));
    for (const r of backfillRecords(rows.filter((x) => !drop.has(x.id)))) if (r.period === period) out.set(recordKey(r.metric, period), r);
  }
  return out;
}

/** Whether a stored record was set in a period that a catch-up was wrongly counted in. */
export function setByCatchUp(record: { period: string; startedAt: string; endedAt: string }, found: CatchUp[]): boolean {
  return found.some((c) => unknownPeriods(c).includes(record.period as RecordPeriod) && record.startedAt <= c.at && record.endedAt.slice(0, 10) >= c.row.day);
}
