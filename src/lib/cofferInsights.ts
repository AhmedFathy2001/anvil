// What the coffer page says about the pot beyond its balance: this month, the trend, how many more
// events it can pay for, where the money goes, and who fills it.
//
// Worked out from the ledger rows themselves, so there is nothing new to store. A clan's coffer is a
// few hundred rows at most; the page reads them once and everything here folds over that list.
//
// PURE (no database) — tests/coffer-insights.test.ts.

import { countsTowardBalance } from '@/lib/cofferMath';
import { parseStamp } from '@/lib/dbTime';

export interface InsightRow {
  id: number;
  kind: string;
  status: string;
  /** Signed gp, as stored: donations positive, prizes and pools negative. */
  amount: number;
  createdAt: string;
  eventId: number | null;
  weeklyCompetitionId: number | null;
  completionId: number | null;
  tileId: number | null;
  clanMemberId: number | null;
  /** Who it was about: the roster name when the seat still exists, else the name captured at the time. */
  who: string | null;
}

export interface CofferInsights {
  month: { in: number; out: number; net: number; donors: number };
  /** Prizes and pools held for winners and boards, not sent yet (positive gp). */
  wonNotSent: number;
  /** The pot (what it can still fund) at the end of each of the last 12 weeks, oldest first. */
  trend: number[];
  /** Pot now minus the pot 12 weeks ago. */
  trendChange: number;
  /** How many more events the free gp covers at the clan's usual prize spend; null with no history. */
  runway: { events: number; perEvent: number } | null;
  /** Money out over the last 90 days, by what it paid for. Biggest first, empty slices dropped. */
  goes: { key: 'events' | 'competitions' | 'missions' | 'by-hand'; label: string; gp: number }[];
  donorsMonth: { name: string; total: number }[];
}

const DAY = 86_400_000;

/** Money that left (or is held to leave) the pot: prizes and pools held or sent, and gp taken out by hand. */
function outflow(r: InsightRow): boolean {
  if (r.kind === 'award' || r.kind === 'pool') return r.status === 'reserved' || r.status === 'paid';
  return r.kind === 'adjustment' && r.amount < 0 && countsTowardBalance(r);
}

/** Money that came in: confirmed donations, gp added by hand, refunds. */
function inflow(r: InsightRow): boolean {
  return (r.kind === 'donation' || r.kind === 'adjustment' || r.kind === 'refund') && r.amount > 0 && countsTowardBalance(r);
}

function goesKey(r: InsightRow): CofferInsights['goes'][number]['key'] {
  if (r.kind === 'adjustment') return 'by-hand';
  if (r.weeklyCompetitionId != null) return 'competitions';
  if (r.completionId != null) return 'missions';
  return 'events';
}

const GOES_LABEL: Record<CofferInsights['goes'][number]['key'], string> = {
  events: 'Event prizes',
  competitions: 'Competition prizes',
  missions: 'Mission and tile prizes',
  'by-hand': 'Taken out by hand',
};

export function cofferInsights(rows: InsightRow[], available: number, now: number): CofferInsights {
  const stamped = rows
    .map((r) => ({ r, at: parseStamp(r.createdAt) }))
    .filter((x): x is { r: InsightRow; at: number } => x.at != null);

  const d = new Date(now);
  const monthStart = Date.UTC(d.getUTCFullYear(), d.getUTCMonth(), 1);

  const month = { in: 0, out: 0, net: 0, donors: 0 };
  const donorSet = new Set<string>();
  const donorTotals = new Map<string, number>();
  for (const { r, at } of stamped) {
    if (at < monthStart) continue;
    if (inflow(r)) {
      month.in += r.amount;
      if (r.kind === 'donation') {
        const name = r.who ?? 'Anonymous';
        donorSet.add(name);
        donorTotals.set(name, (donorTotals.get(name) ?? 0) + r.amount);
      }
    } else if (outflow(r)) month.out += Math.abs(r.amount);
  }
  month.net = month.in - month.out;
  month.donors = donorSet.size;
  const donorsMonth = [...donorTotals.entries()]
    .map(([name, total]) => ({ name, total }))
    .sort((a, b) => b.total - a.total || a.name.localeCompare(b.name));

  const wonNotSent = rows
    .filter((r) => (r.kind === 'award' || r.kind === 'pool') && r.status === 'reserved')
    .reduce((n, r) => n + Math.abs(r.amount), 0);

  // The pot at each week's end: every settled movement up to then. Statuses are today's (a donation
  // confirmed last week counts from the day it was filed), which is close enough for a trend line.
  const counted = stamped.filter(({ r }) => countsTowardBalance(r));
  const trend: number[] = [];
  for (let w = 11; w >= 0; w--) {
    const end = now - w * 7 * DAY;
    trend.push(counted.reduce((n, { r, at }) => (at <= end ? n + r.amount : n), 0));
  }
  const start = counted.reduce((n, { r, at }) => (at <= now - 12 * 7 * DAY ? n + r.amount : n), 0);
  const trendChange = trend[trend.length - 1] - start;

  // Usual prize spend per board over the last half year: prizes and pools grouped by the board,
  // competition or tile they were for.
  const perBoard = new Map<string, number>();
  for (const { r, at } of stamped) {
    if (at < now - 182 * DAY) continue;
    if ((r.kind !== 'award' && r.kind !== 'pool') || !outflow(r)) continue;
    const key =
      r.eventId != null ? `e${r.eventId}` : r.weeklyCompetitionId != null ? `w${r.weeklyCompetitionId}` : r.tileId != null ? `t${r.tileId}` : `r${r.id}`;
    perBoard.set(key, (perBoard.get(key) ?? 0) + Math.abs(r.amount));
  }
  const spends = [...perBoard.values()].filter((n) => n > 0);
  const perEvent = spends.length ? Math.round(spends.reduce((a, b) => a + b, 0) / spends.length) : 0;
  const runway = perEvent > 0 ? { events: Math.floor(Math.max(0, available) / perEvent), perEvent } : null;

  const goesTotals = new Map<CofferInsights['goes'][number]['key'], number>();
  for (const { r, at } of stamped) {
    if (at < now - 90 * DAY || !outflow(r)) continue;
    const k = goesKey(r);
    goesTotals.set(k, (goesTotals.get(k) ?? 0) + Math.abs(r.amount));
  }
  const goes = [...goesTotals.entries()]
    .filter(([, gp]) => gp > 0)
    .map(([key, gp]) => ({ key, label: GOES_LABEL[key], gp }))
    .sort((a, b) => b.gp - a.gp);

  return { month, wonNotSent, trend, trendChange, runway, goes, donorsMonth };
}

/** The ledger's month heading for a time: "December 2026". UTC, like the month totals. */
export function monthLabel(ms: number): string {
  return new Date(ms).toLocaleDateString('en-GB', { month: 'long', year: 'numeric', timeZone: 'UTC' });
}
