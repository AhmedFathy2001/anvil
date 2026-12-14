// Event type rollout (lib/eventTypeRolloutRules). Pure.
//
// Run: npx tsx --test tests/event-type-rollout.test.ts

import { test } from 'node:test';
import assert from 'node:assert/strict';

import { formatKeyForBoard, formatKeyForWeekly, parseRolloutMap, typeOpenTo, withRollout } from '../src/lib/eventTypeRolloutRules.ts';
import { FORMAT_CARDS } from '../src/lib/formatCatalog.ts';

const KNOWN = FORMAT_CARDS.map((f) => f.key);

test('nothing stored opens every type to every clan', () => {
  const map = parseRolloutMap(null, KNOWN);
  for (const k of KNOWN) assert.ok(typeOpenTo(map, k, 1));
});

test('only these clans, and nobody', () => {
  let map = withRollout({}, 'battleship', { stage: 'clans', clans: [7, 7, 3] });
  map = withRollout(map, 'snakes', { stage: 'nobody', clans: [7] });
  assert.deepEqual(map.battleship, { stage: 'clans', clans: [3, 7] });
  assert.ok(typeOpenTo(map, 'battleship', 7));
  assert.ok(!typeOpenTo(map, 'battleship', 8));
  assert.ok(!typeOpenTo(map, 'battleship', null));
  assert.ok(!typeOpenTo(map, 'snakes', 7), 'nobody means our own clan too');
  assert.ok(typeOpenTo(map, 'classic', 8));
  // Back to everyone removes it.
  assert.equal(withRollout(map, 'battleship', { stage: 'everyone', clans: [] }).battleship, undefined);
});

test('a bad or stale stored value opens the type rather than hiding it', () => {
  assert.deepEqual(parseRolloutMap('not json', KNOWN), {});
  assert.deepEqual(parseRolloutMap(JSON.stringify({ gone: { stage: 'nobody', clans: [] }, classic: { stage: 'odd' } }), KNOWN), {});
  assert.deepEqual(parseRolloutMap(JSON.stringify({ race: { stage: 'clans', clans: ['4', -1, 'x'] } }), KNOWN), { race: { stage: 'clans', clans: [4] } });
});

test('a new board is matched to its picker card', () => {
  assert.equal(formatKeyForBoard({ format: 'bingo', scoringMode: 'tiles' }), 'classic');
  assert.equal(formatKeyForBoard({ format: 'bingo', scoringMode: 'tiles', teamPlacement: 'solo' }), 'solo');
  assert.equal(formatKeyForBoard({ format: 'bingo', scoringMode: 'points', rules: { battleship: {} } }), 'battleship');
  assert.equal(formatKeyForBoard({ format: 'bingo', scoringMode: 'points', rules: JSON.stringify({ revealPolicy: 'bounty' }) }), 'bounty');
  assert.equal(formatKeyForBoard({ format: 'tilerace' }), 'race');
  assert.equal(formatKeyForBoard({ format: 'ladder' }), 'ladder');
});

test('a new weekly is matched to its picker card', () => {
  assert.equal(formatKeyForWeekly('skill'), 'sotw');
  assert.equal(formatKeyForWeekly('boss'), 'botw');
  assert.equal(formatKeyForWeekly('efficiency'), 'efficiency');
  assert.equal(formatKeyForWeekly('hunt', 'most'), 'hunt');
  assert.equal(formatKeyForWeekly('hunt', 'rush'), 'rush');
  assert.equal(formatKeyForWeekly('other'), null);
});
