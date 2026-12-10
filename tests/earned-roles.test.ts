// Earned roles (lib/earnedRoles): who gets which role, and config that can't be trusted.
//
// Run: npx tsx --test tests/earned-roles.test.ts

import { test } from 'node:test';
import assert from 'node:assert/strict';

import { earnedRoleIds, earnedTargets, parseEarnedRoles, type EarnedFacts } from '../src/lib/earnedRoles.ts';

const cfg = parseEarnedRoles({
  accountType: { ironman: '500001', hardcore: '500002', nonsense: '500009' },
  verified: '500003',
  supporter: '500004',
  streak: { roleId: '500005', weeks: 4 },
  eventWinner: { roleId: '500006', days: 7 },
});
const nobody: EarnedFacts = { accountTypes: [null], verified: false, supporter: false, streakWeeks: 0, wins: [] };

test('nothing earned, nothing given', () => {
  assert.deepEqual([...earnedTargets(cfg, nobody)], []);
});

test('one role per account type they play', () => {
  const give = earnedTargets(cfg, { ...nobody, accountTypes: ['ironman', 'hardcore', 'normal'] });
  assert.deepEqual([...give].sort(), ['500001', '500002']);
});

test('streak and win thresholds', () => {
  assert.ok(!earnedTargets(cfg, { ...nobody, streakWeeks: 3 }).has('500005'));
  assert.ok(earnedTargets(cfg, { ...nobody, streakWeeks: 4 }).has('500005'));
  assert.ok(earnedTargets(cfg, { ...nobody, wins: [{ eventId: 1, daysAgo: 7 }] }).has('500006'));
  assert.ok(!earnedTargets(cfg, { ...nobody, wins: [{ eventId: 1, daysAgo: 8 }] }).has('500006'));
});

test("an event's own winner role lasts its own timer, and only for that event", () => {
  const c = parseEarnedRoles({
    eventRoles: [
      { eventId: 41, roleId: '600001', days: 3 },
      { eventId: 41, roleId: '600009', days: 30 },
      { eventId: 42, roleId: '600002', days: 30 },
    ],
  });
  assert.equal(c.eventRoles.length, 2);
  assert.deepEqual([...earnedTargets(c, { ...nobody, wins: [{ eventId: 41, daysAgo: 2 }] })], ['600001']);
  assert.deepEqual([...earnedTargets(c, { ...nobody, wins: [{ eventId: 41, daysAgo: 4 }] })], []);
  assert.deepEqual([...earnedTargets(c, { ...nobody, wins: [{ eventId: 42, daysAgo: 29 }] })], ['600002']);
  assert.ok(earnedRoleIds(c).has('600002'));
});

test('verified and supporter', () => {
  const give = earnedTargets(cfg, { ...nobody, verified: true, supporter: true });
  assert.deepEqual([...give].sort(), ['500003', '500004']);
});

test('parsing drops unknown types and bad ids, and clamps numbers', () => {
  assert.equal(Object.keys(cfg.accountType).length, 2);
  const bad = parseEarnedRoles({ verified: 'abc', streak: { roleId: '500005', weeks: 999 }, eventWinner: { days: -3 } });
  assert.equal(bad.verified, null);
  assert.equal(bad.streak.weeks, 52);
  assert.equal(bad.eventWinner.days, 1);
  assert.deepEqual(parseEarnedRoles('not json').accountType, {});
});

test('every configured role is one sync may take back', () => {
  assert.equal(earnedRoleIds(cfg).size, 6);
});
