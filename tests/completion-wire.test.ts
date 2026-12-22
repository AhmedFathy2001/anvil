import { test } from 'node:test';
import assert from 'node:assert/strict';
import { packCompletions, unpackCompletions } from '../src/lib/completionWire';

test('completions survive the trip to the browser, in order, a zero award included', () => {
  const rows = [
    { id: 9, teamId: 1, tileId: 4, completedAt: '2026-12-22 03:34:12', awardedPoints: null },
    { id: 2, teamId: 3, tileId: 5, completedAt: '2026-12-21 03:34:12', awardedPoints: 0 },
    { id: 5, teamId: 1, tileId: 6, completedAt: '2026-12-20 03:34:12', awardedPoints: 7 },
  ];
  assert.deepEqual(unpackCompletions(JSON.parse(JSON.stringify(packCompletions(rows)))), rows);
});
