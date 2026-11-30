import { test } from 'node:test';
import assert from 'node:assert/strict';

import { hashRenameVerdict } from '../src/lib/characterRenameRules.ts';

const mine = { storedHash: 'H1', claimed: true, playerId: 7 };

test('same stored hash on my own character → auto, no holder needed', () => {
  assert.deepEqual(hashRenameVerdict({ account: mine, reportingHash: 'H1', me: 7 }), { kind: 'auto' });
});

test('no stored hash, or a different one → the old (hiscores) path; first anchoring is not proof', () => {
  assert.deepEqual(hashRenameVerdict({ account: { ...mine, storedHash: null }, reportingHash: 'H1', me: 7 }), { kind: 'old' });
  assert.deepEqual(hashRenameVerdict({ account: mine, reportingHash: 'H2', me: 7 }), { kind: 'old' });
  assert.deepEqual(hashRenameVerdict({ account: mine, reportingHash: null, me: 7 }), { kind: 'old' });
});

test('not my character (unclaimed or someone else) → old path', () => {
  assert.deepEqual(hashRenameVerdict({ account: { ...mine, claimed: false }, reportingHash: 'H1', me: 7 }), { kind: 'old' });
  assert.deepEqual(hashRenameVerdict({ account: mine, reportingHash: 'H1', me: 8 }), { kind: 'old' });
  assert.deepEqual(hashRenameVerdict({ account: mine, reportingHash: 'H1', me: null }), { kind: 'old' });
});

test('holder of the new name: unclaimed with no hash or the same hash → absorb; mine → absorb', () => {
  assert.deepEqual(hashRenameVerdict({ account: mine, reportingHash: 'H1', me: 7, holder: { claimed: false, playerId: 99, accountHash: null } }), { kind: 'auto' });
  assert.deepEqual(hashRenameVerdict({ account: mine, reportingHash: 'H1', me: 7, holder: { claimed: false, playerId: 99, accountHash: 'H1' } }), { kind: 'auto' });
  assert.deepEqual(hashRenameVerdict({ account: mine, reportingHash: 'H1', me: 7, holder: { claimed: true, playerId: 7, accountHash: null } }), { kind: 'auto' });
});

test('holder with a different hash, or claimed by someone else → refused (staff look at it)', () => {
  assert.deepEqual(hashRenameVerdict({ account: mine, reportingHash: 'H1', me: 7, holder: { claimed: false, playerId: 99, accountHash: 'H9' } }), { kind: 'refuse', why: 'different_account' });
  assert.deepEqual(hashRenameVerdict({ account: mine, reportingHash: 'H1', me: 7, holder: { claimed: true, playerId: 99, accountHash: null } }), { kind: 'refuse', why: 'owned_by_other' });
});
