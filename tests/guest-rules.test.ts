// Guests (lib/guestRules): who stays with the clan on the site, and who only came for one thing.
// Pure: no database.

import { test } from 'node:test';
import assert from 'node:assert/strict';

import {
  isLeaverPolicy,
  isOutsidersMode,
  outsidersGetEventSeats,
  parseLeaverPolicy,
  parseOutsiders,
  revivesOnPlay,
} from '../src/lib/guestRules.ts';

test('outsiders play just the event unless the clan keeps them', () => {
  assert.equal(parseOutsiders(null), 'event');
  assert.equal(parseOutsiders('nonsense'), 'event');
  assert.equal(parseOutsiders('guest'), 'guest');
});

test('a leaver is asked about unless the clan chose otherwise', () => {
  assert.equal(parseLeaverPolicy(null), 'ask');
  assert.equal(parseLeaverPolicy('x'), 'ask');
  assert.equal(parseLeaverPolicy('guest'), 'guest');
  assert.equal(parseLeaverPolicy('remove'), 'remove');
});

test('only an in-game clan set to "just that event" seats outsiders per event because of the setting', () => {
  assert.equal(outsidersGetEventSeats({ kind: 'clan' }, 'event'), true);
  assert.equal(outsidersGetEventSeats({ kind: null }, 'event'), true);
  assert.equal(outsidersGetEventSeats({ kind: 'clan' }, 'guest'), false);
  // Creator spaces and friends hosts seat event players anyway (lib/creatorSpaces); goals seat nobody.
  assert.equal(outsidersGetEventSeats({ kind: 'creator' }, 'event'), false);
  assert.equal(outsidersGetEventSeats({ kind: 'friends' }, 'event'), false);
  assert.equal(outsidersGetEventSeats({ kind: 'goals' }, 'event'), false);
});

test('a plugin play brings a departed seat back only where leavers are kept as guests', () => {
  assert.equal(revivesOnPlay('guest'), true);
  assert.equal(revivesOnPlay('ask'), false);
  assert.equal(revivesOnPlay('remove'), false);
});

test('the API takes only the values the page offers', () => {
  assert.ok(isOutsidersMode('event') && isOutsidersMode('guest') && !isOutsidersMode('member'));
  assert.ok(isLeaverPolicy('ask') && isLeaverPolicy('guest') && isLeaverPolicy('remove') && !isLeaverPolicy('kick'));
});
