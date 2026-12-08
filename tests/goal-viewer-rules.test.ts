import { test } from 'node:test';
import assert from 'node:assert/strict';

import { CALL_LEAD_MS, cleanCheer, settleCalls, utcStampMs } from '../src/lib/goalViewerRules.ts';

test('a finish settles the calls made before it; a call counts only made in time and on that goal', () => {
  const at = '2026-12-08 12:00:00';
  const early = new Date(utcStampMs(at) - CALL_LEAD_MS - 60_000).toISOString().slice(0, 19).replace('T', ' ');
  const late = new Date(utcStampMs(at) - 60_000).toISOString().slice(0, 19).replace('T', ' ');
  const after = '2026-12-08 12:05:00';
  const out = settleCalls(
    [
      { id: 1, tileId: 7, createdAt: early },
      { id: 2, tileId: 7, createdAt: late },
      { id: 3, tileId: 8, createdAt: early },
      { id: 4, tileId: 7, createdAt: after },
    ],
    { tileId: 7, completedAt: at },
  );
  assert.deepEqual(out, [
    { id: 1, correct: true },
    { id: 2, correct: false },
    { id: 3, correct: false },
  ]);
});

test('a cheer is one short line', () => {
  assert.deepEqual(cleanCheer('  gz   on the cape \n'), { ok: true, value: 'gz on the cape' });
  assert.equal(cleanCheer('   ').ok, false);
  assert.equal(cleanCheer('x'.repeat(81)).ok, false);
});
