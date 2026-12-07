// Holding a start for everyone's starting stats (lib/startHoldRules). Pure, no database.
//
// Run: npx tsx --test tests/start-hold.test.ts

import { test } from 'node:test';
import assert from 'node:assert/strict';

import { START_HOLD_CAP_MS, START_HOLD_STEP_MS, raiseStart, startStep } from '../src/lib/startHoldRules.ts';

const T = Date.parse('2026-12-07T00:00:00Z');
const MIN = 60_000;

test('ready: starts at its own time, not before', () => {
  assert.deepEqual(startStep({ startMs: T, heldFromMs: null, nowMs: T - 5 * MIN, waiting: 0 }), { kind: 'early' });
  assert.deepEqual(startStep({ startMs: T, heldFromMs: null, nowMs: T - 30_000, waiting: 0 }), { kind: 'early' });
  assert.deepEqual(startStep({ startMs: T, heldFromMs: null, nowMs: T + 20_000, waiting: 0 }), { kind: 'start', at: T });
});

test('still reading well before the start: nothing to decide yet', () => {
  assert.deepEqual(startStep({ startMs: T, heldFromMs: null, nowMs: T - 5 * MIN, waiting: 40 }), { kind: 'early' });
});

test('imminent with players still out: held while the date is still ahead', () => {
  const now = T - MIN;
  assert.deepEqual(startStep({ startMs: T, heldFromMs: null, nowMs: now, waiting: 3 }), { kind: 'hold', heldFrom: T, until: now + START_HOLD_STEP_MS });
});

test('made after its own start time: held from now, so it still gets the full wait', () => {
  const now = T + 5 * MIN;
  assert.deepEqual(startStep({ startMs: T, heldFromMs: null, nowMs: now, waiting: 150 }), { kind: 'hold', heldFrom: now, until: now + START_HOLD_STEP_MS });
});

test('held: starts now once everyone is in, or when the wait runs out', () => {
  const now = T + 2 * MIN;
  assert.deepEqual(startStep({ startMs: now + MIN, heldFromMs: T, nowMs: now, waiting: 0 }), { kind: 'start', at: now });
  assert.equal(startStep({ startMs: now + MIN, heldFromMs: T, nowMs: now, waiting: 2 }).kind, 'hold');
  const late = T + START_HOLD_CAP_MS;
  assert.deepEqual(startStep({ startMs: late + MIN, heldFromMs: T, nowMs: late, waiting: 2 }), { kind: 'start', at: late });
});

test('the plugin raises a starting line per key and never lowers it', () => {
  // Logged in chopping all evening: the hiscores have their logout, the plugin has now.
  assert.deepEqual(raiseStart({ woodcutting: 199_136, fishing: 822_975, mining: 49_480 }, { woodcutting: 229_001, mining: 40_000 }), {
    woodcutting: 229_001,
    fishing: 822_975,
    mining: 49_480,
  });
  assert.equal(raiseStart({ woodcutting: 229_001 }, { woodcutting: 229_001 }), null);
  assert.equal(raiseStart({ zulrah: 10 }, {}), null);
});
