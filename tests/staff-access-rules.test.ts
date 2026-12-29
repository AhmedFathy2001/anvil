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
  const base = { member: false, guest: false, staff: false, banned: false, awayDays: 0 };
  const people = [
    { ...base, member: true },
    { ...base, guest: true },
    { ...base, banned: true, awayDays: 90 }, // left, and banned
    { ...base, staff: true, awayDays: 45 }, // runs it with no character on the roster
    { ...base, member: true, guest: true, awayDays: null }, // a main seated, an alt as a guest
  ];
  const shown = (f: Parameters<typeof rosterFilterAllows>[0]) => people.flatMap((p, i) => (rosterFilterAllows(f, p) ? [i] : []));
  assert.equal(parseRosterFilter('nonsense'), 'current');
  assert.deepEqual(shown('current'), [0, 1, 3, 4]);
  assert.deepEqual(shown('members'), [0, 4]);
  assert.deepEqual(shown('guests'), [1], 'someone with a member seat is a member');
  assert.deepEqual(shown('staff'), [3]);
  assert.deepEqual(shown('away'), [3], 'neither someone who left nor someone we know nothing about');
  assert.deepEqual(shown('banned'), [2]);
  assert.deepEqual(shown('left'), [2]);
  assert.deepEqual(shown('all'), [0, 1, 2, 3, 4]);
});
