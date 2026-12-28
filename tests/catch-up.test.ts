// A gain that covers days without a reading is spread over them (lib/catchUp), and the ones stored
// before that are found and put right (lib/catchUpRepair).
//
// Run: npx tsx --test tests/catch-up.test.ts

import { test } from 'node:test';
import assert from 'node:assert/strict';

import { catchUpDays, laterOf, spread, spreadDeltas } from '../src/lib/catchUp.ts';
import { findCatchUps, honestRecords, setByCatchUp, unknownPeriods, type StoredDay } from '../src/lib/catchUpRepair.ts';

const at = (s: string) => new Date(s);

test('readings a day apart or closer are left alone', () => {
  assert.equal(catchUpDays('2026-12-27T12:00:00Z', at('2026-12-28T12:00:00Z')), null);
  assert.equal(catchUpDays(null, at('2026-12-28T12:00:00Z')), null);
  assert.equal(catchUpDays('nonsense', at('2026-12-28T12:00:00Z')), null);
});

test('a longer gap covers every day it touches, by the hours of each', () => {
  const days = catchUpDays('2026-12-25T12:00:00Z', at('2026-12-28T12:00:00Z'))!;
  assert.deepEqual(days.map((d) => d.day), ['2026-12-25', '2026-12-26', '2026-12-27', '2026-12-28']);
  assert.deepEqual(spread(300, days), [50, 100, 100, 50]);
});

test('the parts always add up, however small the total', () => {
  const days = catchUpDays('2026-10-01T03:21:00Z', at('2026-12-28T17:45:00Z'))!;
  for (const total of [0, 1, 7, 1_000_003]) assert.equal(spread(total, days).reduce((a, b) => a + b, 0), total);
});

test('levels stay on the day they were read', () => {
  const days = catchUpDays('2026-12-26T00:00:00Z', at('2026-12-28T00:00:00Z'))!;
  assert.deepEqual(spreadDeltas({ skills: { slayer: 10 }, bosses: { zulrah: 1 }, levels: { slayer: 90 } }, days), [
    { skills: { slayer: 5 }, bosses: { zulrah: 1 } },
    { skills: { slayer: 5 }, levels: { slayer: 90 } },
  ]);
});

test('a gap longer than a year is spread over its last year', () => {
  assert.ok(catchUpDays('2020-01-01T00:00:00Z', at('2026-12-28T00:00:00Z'))!.length <= 367);
});

test('the later reading counts, in either stored format', () => {
  assert.equal(laterOf('2026-12-20 10:00:00', '2026-12-19T10:00:00Z'), '2026-12-20T10:00:00.000Z');
  assert.equal(laterOf(null, null), null);
});

let id = 0;
let total = 0;
const row = (day: string, hours: number, zulrah = 0): StoredDay => ({
  id: ++id,
  day,
  overallXp: (total += hours * 1000),
  xpGained: hours * 1000,
  ehpMilliGained: hours * 1000,
  ehbMilliGained: 0,
  deltas: JSON.stringify({ bosses: zulrah ? { zulrah } : {} }),
  updatedAt: `${day} 12:00:00`,
});

test('a backlog is found; ordinary days, long days in a row and a plugin user’s long day are not', () => {
  const rows = [row('2026-12-10', 12), row('2026-12-11', 14), row('2026-12-18', 3), row('2026-12-28', 34)];
  assert.deepEqual(findCatchUps(rows, null).found.map((c) => c.row.day), ['2026-12-28']);
  const long = [row('2026-12-10', 1), row('2026-12-20', 15)];
  assert.equal(findCatchUps(long, null).found.length, 1);
  assert.equal(findCatchUps(long, '2026-12-28T10:00:00Z').found.length, 0);
  assert.equal(findCatchUps([row('2026-12-10', 1), row('2026-12-20', 60)], '2026-12-28T10:00:00Z').found.length, 1);
});

test('its records go back to the best honest day and week; the year keeps all of it', () => {
  const rows = [row('2026-12-08', 6, 20), row('2026-12-18', 3, 5), row('2026-12-28', 34, 90)];
  const { found } = findCatchUps(rows, null);
  assert.deepEqual(unknownPeriods(found[0]), ['day', 'week']);
  const best = honestRecords(rows, found);
  assert.equal(best.get('zulrah|day')?.value, 20);
  assert.equal(best.get('zulrah|week')?.value, 20);
  assert.equal(best.get('zulrah|month')?.value, 115);
  assert.equal(best.get('zulrah|year')?.value, 115);
  const rec = (period: string, startedAt: string, endedAt: string) => setByCatchUp({ period, startedAt, endedAt }, found);
  assert.equal(rec('day', '2026-12-28T00:00:00.000Z', '2026-12-28T12:00:00.000Z'), true);
  assert.equal(rec('day', '2026-12-08T00:00:00.000Z', '2026-12-08T12:00:00.000Z'), false);
  assert.equal(rec('year', '2026-01-01T00:00:00.000Z', '2026-12-28T12:00:00.000Z'), false);
});

test('a day that cannot be a backlog is listed and left alone', () => {
  const tooFast = findCatchUps([row('2026-11-08', 1), row('2026-11-12', 1005)], null);
  assert.deepEqual([tooFast.found.length, tooFast.odd[0].why], [0, 'more than a day each day']);
  const [a, b] = [row('2026-12-04', 1), row('2026-12-14', 40)];
  const twice = findCatchUps([a, { ...b, overallXp: a.overallXp + 5_000 }], null);
  assert.deepEqual([twice.found.length, twice.odd[0].why], [0, 'more XP than the total moved']);
});

test('a day holding a share of a spread gap is not taken for one', () => {
  const share = { ...row('2026-12-18', 3), updatedAt: '2026-12-20T12:00:00.000Z' };
  assert.equal(findCatchUps([row('2026-12-13', 1), row('2026-12-17', 9), share], null).found.length, 0);
});
