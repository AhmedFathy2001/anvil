// Nickname sync's exceptions (lib/nickKeep): members keeping their own, and rewriting Anvil's own.
//
// Run: npx tsx --test tests/nick-keep.test.ts

import { test } from 'node:test';
import assert from 'node:assert/strict';

import { isAnvilStyleNick, nickKeepAllowed, parseNickKeep, shouldWriteNick } from '../src/lib/nickKeep.ts';

const rsns = ['Main Guy', 'Alt Guy'];
const base = { desired: 'Main Guy / Alt Guy', rsns, overwrite: false, keeping: false, keepAllowed: true };

test('a nickname of only their names is Anvil’s, in any order', () => {
  assert.ok(isAnvilStyleNick('Alt Guy / Main Guy', rsns));
  assert.ok(isAnvilStyleNick('alt guy', rsns));
  assert.ok(!isAnvilStyleNick('Big Dave', rsns));
  assert.ok(!isAnvilStyleNick('Alt Guy / Big Dave', rsns));
});

test('fill-blanks mode still fixes the order of an Anvil-style nickname', () => {
  assert.ok(shouldWriteNick({ ...base, current: 'Alt Guy / Main Guy' }));
  assert.ok(shouldWriteNick({ ...base, current: '' }));
  assert.ok(!shouldWriteNick({ ...base, current: 'Big Dave' }));
  assert.ok(shouldWriteNick({ ...base, current: 'Big Dave', overwrite: true }));
  assert.ok(!shouldWriteNick({ ...base, current: 'Main Guy / Alt Guy' }));
});

test('keeping their own wins, unless the clan switched that off', () => {
  assert.ok(!shouldWriteNick({ ...base, current: 'Big Dave', overwrite: true, keeping: true }));
  assert.ok(!shouldWriteNick({ ...base, current: '', keeping: true }));
  assert.ok(shouldWriteNick({ ...base, current: 'Big Dave', overwrite: true, keeping: true, keepAllowed: false }));
});

test('stored values that can’t be trusted', () => {
  assert.deepEqual(parseNickKeep('["123456789", "123456789", "x", 5]'), ['123456789']);
  assert.deepEqual(parseNickKeep('nope'), []);
  assert.ok(nickKeepAllowed(null));
  assert.ok(!nickKeepAllowed('false'));
});
