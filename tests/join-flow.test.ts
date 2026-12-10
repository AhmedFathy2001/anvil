// The one journey from signing up to playing (lib/joinFlow): the steps, the sentence and the counts
// that the Players & teams tab, the settings and the join card all read.
//
// Run: npm run test:joinflow

import { test } from 'node:test';
import assert from 'node:assert/strict';

import { joinCounts, joinSentence, joinSteps, myJourney } from '../src/lib/joinFlow.ts';

const base = { signupsEnabled: true, autoEnroll: null, signupFee: null, guestSignupFee: null, teamPlacement: 'draft', teamFormation: 'draft', startDate: '2026-12-11T19:00:00.000Z' };

test('a free board has no Pay step', () => {
  assert.deepEqual(joinSteps(base).map((s) => s.key), ['join', 'ok', 'team', 'play']);
});

test('a fee adds Pay between OK and Team, with the guest price when it differs', () => {
  const steps = joinSteps({ ...base, signupFee: 5_000_000, guestSignupFee: 8_000_000 });
  assert.deepEqual(steps.map((s) => s.key), ['join', 'ok', 'pay', 'team', 'play']);
  assert.equal(steps[2].staff, '5m entry, guests 8m');
});

test('the Team step follows the placement, and a clan-vs-clan board ignores it', () => {
  assert.equal(joinSteps({ ...base, teamPlacement: 'auto' }).find((s) => s.key === 'team')!.staff, 'Anvil puts them on the smallest team');
  assert.equal(joinSteps({ ...base, teamFormation: 'per_clan', teamPlacement: 'auto' }).find((s) => s.key === 'team')!.staff, 'Their clan is their team');
  assert.equal(joinSteps(base).find((s) => s.key === 'team')!.note, 'Before Fri 11 Dec');
});

test('no sign-up form means staff add people and there is nothing to OK', () => {
  const steps = joinSteps({ ...base, signupsEnabled: false, autoEnroll: 'auto' });
  assert.equal(steps[0].staff, 'Staff add them');
  assert.equal(steps[0].note, 'Clan members with the plugin are added too');
  assert.equal(steps[1].staff, 'Nothing to OK');
});

test('straight in: the OK step says so, and the sentence lets them straight in', () => {
  const steps = joinSteps({ ...base, signupsAutoApprove: true });
  assert.equal(steps[1].staff, 'Straight in, no OK');
  assert.equal(steps[1].player, 'You are in straight away');
  assert.equal(steps[1].note, undefined);
  assert.equal(joinSentence({ ...base, signupsAutoApprove: true, teamPlacement: 'auto' }), 'Sign up and you are in, then Anvil puts you on the smallest team.');
  // No form: there is nothing to let in, whatever the switch says.
  assert.equal(joinSteps({ ...base, signupsEnabled: false, signupsAutoApprove: true })[1].staff, 'Nothing to OK');
});

test('the sentence reads the whole journey in order', () => {
  assert.equal(joinSentence({ ...base, signupFee: 5_000_000 }), 'Sign up and staff OK you, pay the 5m entry in game, then captains draft the teams before Fri 11 Dec.');
  assert.equal(joinSentence({ ...base, teamPlacement: 'solo' }), 'Sign up and staff OK you.');
});

test('counts: withdrawn and rejected sign-ups count nowhere, confirmed and refunded fees are settled', () => {
  const signups = [
    { status: 'pending', fee: { status: 'pending' } },
    { status: 'approved', fee: { status: 'pending' } },
    { status: 'approved', fee: { status: 'confirmed' } },
    { status: 'approved', fee: { status: 'refunded' } },
    { status: 'withdrawn', fee: { status: 'pending' } },
    { status: 'rejected', fee: null },
  ];
  const players = [{ teamId: null }, { teamId: 4 }, { teamId: null }];
  assert.deepEqual(joinCounts({ ...base, signupFee: 1 }, signups, players), { signedUp: 4, waiting: 1, notPaid: 1, noTeam: 2 });
  assert.equal(joinCounts({ ...base, teamPlacement: 'solo' }, signups, players).noTeam, 0);
  assert.equal(joinCounts(base, signups, players).notPaid, 0);
});

test('my journey: signed up and waiting, then let in, paid and drafted', () => {
  const ev = { ...base, signupFee: 5_000_000 };
  const none = myJourney(ev, { status: null, feeStatus: null, teamName: null, drafting: false });
  assert.equal(none.now, 'join');
  assert.equal(none.steps[0].line, 'Not signed up yet');

  const waiting = myJourney(ev, { status: 'pending', feeStatus: 'pending', teamName: null, drafting: false });
  assert.equal(waiting.now, 'ok');
  assert.equal(waiting.steps[1].line, 'Waiting for staff to OK you');

  const owes = myJourney(ev, { status: 'approved', feeStatus: 'reported', teamName: null, drafting: false });
  assert.equal(owes.now, 'pay');
  assert.equal(owes.steps[2].line, 'Marked paid, staff are checking it');

  const pool = myJourney(ev, { status: 'approved', feeStatus: 'confirmed', teamName: null, drafting: true });
  assert.equal(pool.now, 'team');
  assert.equal(pool.steps[3].line, 'In the draft pool, captains are picking now');

  const set = myJourney(ev, { status: 'approved', feeStatus: 'confirmed', teamName: 'Red', drafting: false });
  assert.equal(set.now, null);
  assert.equal(set.steps[3].line, 'On Red');
});

test('my journey: straight in and solo boards have nothing to wait for', () => {
  const j = myJourney({ ...base, signupsAutoApprove: true, teamPlacement: 'solo' }, { status: 'approved', feeStatus: null, teamName: null, drafting: false });
  assert.equal(j.steps[1].line, 'Straight in');
  assert.equal(j.now, null);
});
