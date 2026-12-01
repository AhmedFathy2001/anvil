import { test } from 'node:test';
import assert from 'node:assert/strict';

import { boardStatus, isBoardStatus } from '../src/lib/staffBoardsRules';

const NOW = Date.parse('2026-12-01T12:00:00Z');
const ev = (startDate: string | null, endDate: string | null, forceEndedAt: string | null = null) => ({ startDate, endDate, forceEndedAt });

test('a board with no start date is a draft', () => {
  assert.equal(boardStatus(ev(null, null), NOW), 'draft');
  assert.equal(boardStatus(ev(null, '2026-12-10T00:00:00Z'), NOW), 'draft');
});

test('a future start is upcoming, a past one running, a past end finished', () => {
  assert.equal(boardStatus(ev('2026-12-05T19:00:00Z', '2026-12-12T19:00:00Z'), NOW), 'upcoming');
  assert.equal(boardStatus(ev('2026-11-30T19:00:00Z', '2026-12-12T19:00:00Z'), NOW), 'running');
  assert.equal(boardStatus(ev('2026-11-20T19:00:00Z', '2026-11-30T19:00:00Z'), NOW), 'finished');
});

test('force-ended is finished whatever the dates say', () => {
  assert.equal(boardStatus(ev('2026-11-30T19:00:00Z', '2026-12-12T19:00:00Z', '2026-12-01T10:00:00Z'), NOW), 'finished');
});

test('the old space-separated stamps read the same', () => {
  assert.equal(boardStatus(ev('2026-11-30 19:00:00', null), NOW), 'running');
});

test('status filter values', () => {
  assert.ok(isBoardStatus('running'));
  assert.ok(!isBoardStatus('live'));
  assert.ok(!isBoardStatus(undefined));
});
