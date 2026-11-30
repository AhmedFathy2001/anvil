import { test } from 'node:test';
import assert from 'node:assert/strict';

import {
  ACCESS_DEDUPE_MS,
  accessKey,
  escapeLike,
  normalTerm,
  parseRosterFilter,
  pastNamesMatch,
  rosterFilterAllows,
  shouldLogAccess,
} from '../src/lib/staffAccessRules.ts';

test('one log line per staff member and target per ten minutes', () => {
  const now = 1_800_000_000_000;
  assert.equal(shouldLogAccess(null, now), true, 'never logged');
  assert.equal(shouldLogAccess(now - 60_000, now), false, 'a reload a minute later');
  assert.equal(shouldLogAccess(now - ACCESS_DEDUPE_MS, now), true, 'ten minutes on');
  // The same search typed differently is the same look; another target is not.
  assert.equal(accessKey({ kind: 'rsn_search', term: '  Zezima ' }), accessKey({ kind: 'rsn_search', term: 'zezima' }));
  assert.notEqual(accessKey({ kind: 'person', playerId: 1 }), accessKey({ kind: 'person', playerId: 2 }));
  assert.notEqual(accessKey({ kind: 'person', playerId: 1 }), accessKey({ kind: 'clan_roster', clanId: 1 }));
  assert.equal(normalTerm('   '), null);
  assert.equal(normalTerm('x'.repeat(100))?.length, 64);
});

test('a search is taken literally: LIKE wildcards are escaped', () => {
  assert.equal(escapeLike('100%_sure\\'), '100\\%\\_sure\\\\');
  assert.equal(escapeLike('plain name'), 'plain name');
});

test('past names: JSON list or plain list, spaces and underscores alike', () => {
  assert.deepEqual(pastNamesMatch('["Old_Name","Other"]', 'old name'), ['Old_Name']);
  assert.deepEqual(pastNamesMatch('Old Name, Other', 'other'), ['Other']);
  assert.deepEqual(pastNamesMatch(null, 'x'), []);
  assert.deepEqual(pastNamesMatch('["A"]', ''), []);
});

test('roster filters', () => {
  const member = { kind: 'member', left: false };
  const guest = { kind: 'guest', left: false };
  const gone = { kind: 'member', left: true };
  assert.equal(parseRosterFilter('nonsense'), 'current');
  assert.deepEqual([member, guest, gone].map((s) => rosterFilterAllows('current', s)), [true, true, false]);
  assert.deepEqual([member, guest, gone].map((s) => rosterFilterAllows('members', s)), [true, false, false]);
  assert.deepEqual([member, guest, gone].map((s) => rosterFilterAllows('guests', s)), [false, true, false]);
  assert.deepEqual([member, guest, gone].map((s) => rosterFilterAllows('left', s)), [false, false, true]);
  assert.deepEqual([member, guest, gone].map((s) => rosterFilterAllows('all', s)), [true, true, true]);
});
