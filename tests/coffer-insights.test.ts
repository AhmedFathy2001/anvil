import { test } from 'node:test';
import assert from 'node:assert/strict';
import { cofferInsights, type InsightRow } from '../src/lib/cofferInsights';

const NOW = Date.UTC(2026, 11, 18, 12); // 18 Dec 2026
const day = (d: number) => new Date(NOW - d * 86_400_000).toISOString().replace('T', ' ').slice(0, 19);

let id = 0;
function row(p: Partial<InsightRow> & Pick<InsightRow, 'kind' | 'status' | 'amount'>, daysAgo: number): InsightRow {
  return { id: ++id, createdAt: day(daysAgo), eventId: null, weeklyCompetitionId: null, completionId: null, tileId: null, clanMemberId: null, who: null, ...p };
}

const rows: InsightRow[] = [
  row({ kind: 'donation', status: 'approved', amount: 150_000_000, who: 'Owner' }, 120),
  row({ kind: 'donation', status: 'approved', amount: 40_000_000, who: 'Carol' }, 10),
  row({ kind: 'donation', status: 'approved', amount: 5_000_000, who: 'Carol' }, 3),
  row({ kind: 'donation', status: 'pending', amount: 25_000_000, who: 'Admin' }, 2),
  row({ kind: 'award', status: 'reserved', amount: -30_000_000, who: 'Brave', weeklyCompetitionId: 7 }, 5),
  row({ kind: 'pool', status: 'paid', amount: -20_000_000, eventId: 3 }, 45),
  row({ kind: 'adjustment', status: 'approved', amount: -10_000_000 }, 19),
  row({ kind: 'award', status: 'cancelled', amount: -99_000_000, eventId: 3 }, 4),
];

test('this month counts settled money in and prizes out, not claims or cancelled rows', () => {
  const i = cofferInsights(rows, 135_000_000, NOW);
  assert.deepEqual(i.month, { in: 45_000_000, out: 30_000_000, net: 15_000_000, donors: 1 });
  assert.deepEqual(i.donorsMonth, [{ name: 'Carol', total: 45_000_000 }]);
});

test('won not sent is only the held prizes', () => {
  assert.equal(cofferInsights(rows, 0, NOW).wonNotSent, 30_000_000);
});

test('trend ends at the pot today and reports the 12-week change', () => {
  const i = cofferInsights(rows, 0, NOW);
  assert.equal(i.trend.length, 12);
  // 150 + 40 + 5 − 30 − 20 − 10 = 135m today; 150m twelve weeks ago.
  assert.equal(i.trend[11], 135_000_000);
  assert.equal(i.trendChange, -15_000_000);
});

test('runway divides the free gp by the usual spend per board', () => {
  // Boards: weekly 7 spent 30m, event 3 spent 20m: 25m each.
  const i = cofferInsights(rows, 100_000_000, NOW);
  assert.deepEqual(i.runway, { events: 4, perEvent: 25_000_000 });
  assert.equal(cofferInsights([], 100, NOW).runway, null);
});

test('where it goes groups the last 90 days of money out', () => {
  const i = cofferInsights(rows, 0, NOW);
  assert.deepEqual(
    i.goes.map((g) => [g.key, g.gp]),
    [
      ['competitions', 30_000_000],
      ['events', 20_000_000],
      ['by-hand', 10_000_000],
    ],
  );
});
