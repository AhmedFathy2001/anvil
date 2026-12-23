// Settings that did nothing on some event types: what the opening panel offers, where contests may go,
// and a territory war's tile ids carried to a copy.
//
// Run: npx tsx --test tests/event-type-mismatch.test.ts

import { test } from 'node:test';
import assert from 'node:assert/strict';

import { eventAxes, openingSettings, supportsContests, supportsFirstOnly, tierBonusShows } from '../src/lib/eventAxes.ts';
import { parseEventRules } from '../src/lib/eventRules.ts';
import { mapRuleTileIds } from '../src/lib/rulesTileIds.ts';

const board = (rules: Record<string, unknown> | null, over: Record<string, unknown> = {}) => ({ format: 'bingo', scoringMode: 'points', rules: rules ? JSON.stringify(rules) : null, ...over });

test('the opening panel offers only what does something', () => {
  assert.deepEqual(openingSettings(board(null)), { policy: true, firstBonus: true, decay: false, lockout: true }, 'Point Hunt, all open: no points over time');
  assert.equal(openingSettings(board(null), 'interval').decay, true, 'picking a rotation brings it in');
  assert.deepEqual(openingSettings(board({ revealPolicy: 'interval' })), { policy: true, firstBonus: true, decay: true, lockout: true });
  assert.deepEqual(openingSettings(board({ challenge: true })), { policy: false, firstBonus: false, decay: false, lockout: false });
  assert.deepEqual(openingSettings(board({ battleship: {} })), { policy: false, firstBonus: true, decay: false, lockout: true });
  for (const mode of ['territory', 'snakes']) assert.deepEqual(openingSettings(board({ [mode]: {} })), { policy: false, firstBonus: false, decay: false, lockout: false }, mode);
  assert.deepEqual(openingSettings(board(null, { scoringMode: 'tiles' })), { policy: false, firstBonus: false, decay: false, lockout: false }, 'a classic grid');
});

test('a setting already changed never goes out of reach', () => {
  const set = openingSettings(board({ challenge: true, firstBonus: 5, lockout: true, decay: { targetPct: 50, hours: 24 } }));
  assert.deepEqual(set, { policy: false, firstBonus: true, decay: true, lockout: true });
  assert.equal(tierBonusShows(parseEventRules('{"snakes":{}}')), false);
  assert.equal(tierBonusShows(parseEventRules('{"snakes":{},"tierBonus":{"easy":5}}')), true);
  assert.equal(tierBonusShows(parseEventRules(null)), true);
});

test('contests only where nothing waits on them', () => {
  const ok = (rules: Record<string, unknown> | null, over = {}) => supportsContests(eventAxes(board(rules, over)));
  assert.equal(ok(null), true);
  assert.equal(ok({ challenge: true }), true);
  assert.equal(ok({ territory: {} }), true);
  assert.equal(ok(null, { format: 'tilerace', scoringMode: 'tiles' }), false);
  for (const mode of ['battleship', 'elimination', 'snakes']) assert.equal(ok({ [mode]: {} }), false, mode);
  assert.equal(supportsFirstOnly(eventAxes(board({ snakes: {} }))), false);
  assert.equal(supportsFirstOnly(eventAxes(board(null))), true);
});

test('a war’s tile ids follow its tiles, and one left behind is dropped', () => {
  const raw = JSON.stringify({ lockout: true, territory: { rotateHours: 24, regions: { misthalin: 1, asgarnia: 2 }, pools: { misthalin: [1, 3], kandarin: [9] } } });
  const to = new Map([[1, 101], [3, 103]]);
  assert.deepEqual(JSON.parse(mapRuleTileIds(raw, (id) => to.get(id))!), { lockout: true, territory: { rotateHours: 24, regions: { misthalin: 101 }, pools: { misthalin: [101, 103] } } });
  assert.equal(mapRuleTileIds('{"lockout":true}', () => 5), '{"lockout":true}');
  assert.equal(mapRuleTileIds(null, () => 5), null);
  assert.equal(mapRuleTileIds('nope', () => 5), 'nope');
});
