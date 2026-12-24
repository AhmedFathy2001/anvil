import { test } from 'node:test';
import assert from 'node:assert/strict';
import { draftTurnOrder, orderForRound, getTeamForPick } from '../src/lib/draft';

test('orderForRound flips on odd rounds, matching who picks', () => {
  const order = [1, 2, 3];
  assert.deepEqual(orderForRound(order, 0), [1, 2, 3]);
  assert.deepEqual(orderForRound(order, 1), [3, 2, 1]);
  assert.deepEqual(orderForRound(order, 2), [1, 2, 3]);
  // First pick of round 2 (pick number 3) is the first team shown for that round.
  assert.equal(getTeamForPick(order, 3), orderForRound(order, 1)[0]);
});

test('a team that arrives mid-draft does not move the turns', () => {
  assert.deepEqual(draftTurnOrder('[3,1,2]', [1, 2, 3, 9], 'active'), [3, 1, 2]);
  assert.deepEqual(draftTurnOrder('[3,1,2]', [1, 2, 3, 9], 'paused'), [3, 1, 2]);
  // Before the draft it goes on the end, and a deleted team drops out.
  assert.deepEqual(draftTurnOrder('[3,1,2]', [1, 3, 9], 'pending'), [3, 1, 9]);
  assert.deepEqual(draftTurnOrder(null, [1, 2], 'active'), [1, 2]);
  assert.deepEqual(draftTurnOrder('nonsense', [1, 2], 'pending'), [1, 2]);
});
