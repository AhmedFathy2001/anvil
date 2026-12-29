// Getting into a clan, the pure rules (lib/joiningRules): who still needs an in-game invite, trying a
// trial again, and trials that close by themselves.
//
// Run: npx tsx --test tests/joining-rules.test.ts

import { test } from 'node:test';
import assert from 'node:assert/strict';

import { cleanJoiningRules, closesAt, DAY_MS, DEFAULT_JOINING_RULES, needsGettingIn, parseJoiningRules, retryState } from '../src/lib/joiningRules.ts';

const NOW = Date.UTC(2026, 11, 28);
const ago = (d: number) => NOW - d * DAY_MS;

test('a clan that never chose keeps today\'s behaviour, and junk is never stored', () => {
  assert.deepEqual(parseJoiningRules(null), { invite: 'accept', retry: 'now', closeAfter: 0 });
  assert.deepEqual(cleanJoiningRules({ invite: 'x', retry: '2w', closeAfter: 9 }), { ...DEFAULT_JOINING_RULES, retry: '2w' });
});

test('get them in: a pass, or a yes with no trial after it', () => {
  const none = { trials: [], acceptedAt: null, closedAt: null };
  assert.equal(needsGettingIn(none, NOW), null);
  assert.deepEqual(needsGettingIn({ ...none, acceptedAt: ago(2) }, NOW), { since: ago(2), passed: false });
  assert.deepEqual(needsGettingIn({ ...none, acceptedAt: ago(9), trials: [{ status: 'passed', at: ago(1) }] }, NOW), { since: ago(1), passed: true });
  // Still on trial, failed it, or took it back: not yet.
  for (const status of ['draft', 'submitted', 'failed', 'withdrawn']) assert.equal(needsGettingIn({ ...none, acceptedAt: ago(9), trials: [{ status, at: ago(1) }] }, NOW), null, status);
  // An old fail, then a fresh yes with trials off: the yes stands.
  assert.deepEqual(needsGettingIn({ ...none, acceptedAt: ago(1), trials: [{ status: 'failed', at: ago(20) }] }, NOW), { since: ago(1), passed: false });
  // Stopped since, or a month old.
  assert.equal(needsGettingIn({ ...none, acceptedAt: ago(3), closedAt: ago(1) }, NOW), null);
  assert.deepEqual(needsGettingIn({ ...none, acceptedAt: ago(1), closedAt: ago(3) }, NOW), { since: ago(1), passed: false });
  assert.equal(needsGettingIn({ ...none, acceptedAt: ago(31) }, NOW), null);
});

test('trying again: right away, after two weeks, or when staff say so', () => {
  const r = (retry: 'now' | '2w' | 'staff') => ({ ...DEFAULT_JOINING_RULES, retry });
  assert.deepEqual(retryState(r('now'), ago(0), false, NOW), { ok: true });
  assert.deepEqual(retryState(r('2w'), ago(3), false, NOW), { ok: false, until: ago(3) + 14 * DAY_MS });
  assert.deepEqual(retryState(r('2w'), ago(14), false, NOW), { ok: true });
  assert.deepEqual(retryState(r('staff'), ago(300), false, NOW), { ok: false, until: null });
  assert.deepEqual(retryState(r('staff'), ago(1), true, NOW), { ok: true });
});

test('a quiet trial closes only where the clan chose it', () => {
  assert.equal(closesAt(DEFAULT_JOINING_RULES, ago(100)), null);
  assert.equal(closesAt({ ...DEFAULT_JOINING_RULES, closeAfter: 14 }, ago(1)), ago(1) + 14 * DAY_MS);
});
