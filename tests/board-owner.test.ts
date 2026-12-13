// Who runs a board (lib/boardOwnerRules). Pure.
//
// Run: npx tsx --test tests/board-owner.test.ts

import { test } from 'node:test';
import assert from 'node:assert/strict';

import { mayChangeOwner, runsBoard } from '../src/lib/boardOwnerRules.ts';

const owned = { ownerUserId: 5 };
const unowned = { ownerUserId: null };

test("the board's owner runs it, and nobody else on the staff does", () => {
  assert.equal(runsBoard({ userId: 5, role: 'admin' }, owned), true);
  assert.equal(runsBoard({ userId: 6, role: 'admin' }, owned), false);
  assert.equal(runsBoard({ userId: 6, role: 'moderator' }, owned), false);
  assert.equal(runsBoard(null, owned), false);
});

test('the clan owner runs every board, and stands in where nobody owns it', () => {
  assert.equal(runsBoard({ userId: 1, role: 'owner' }, owned), true);
  assert.equal(runsBoard({ userId: 1, role: 'admin', isOwner: true }, owned), true);
  assert.equal(runsBoard({ userId: 1, role: 'owner' }, unowned), true);
  assert.equal(runsBoard({ userId: 6, role: 'admin' }, unowned), false);
});

test('whoever runs it may hand it over or flip the switch', () => {
  assert.equal(mayChangeOwner({ userId: 5, role: 'admin' }, owned), true);
  assert.equal(mayChangeOwner({ userId: 6, role: 'admin' }, owned), false);
});
