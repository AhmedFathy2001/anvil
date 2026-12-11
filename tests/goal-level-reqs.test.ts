// Level requirement lines on a goals board's goal (lib/goalLevelReqs): filled from the item, edited
// by hand, shown with the character's level. Display only; nothing here gates a goal.
//
// Run: npx tsx --test tests/goal-level-reqs.test.ts

import { test } from 'node:test';
import assert from 'node:assert/strict';

import { KNOWN_UNLOCKS, checkLevelReqs, goalLevelReqs, goalItemIds, levelReqLine, levelReqsJson, parseLevelReqs, unlockReqsFor } from '../src/lib/goalLevelReqs.ts';

const AUGURY = 21079;
const RIGOUR = 21034;
const ZEAL = 34679;

test('known unlocks: Augury, Rigour, Zeal', () => {
  assert.deepEqual(KNOWN_UNLOCKS[ZEAL], [{ skill: 'prayer', level: 84 }, { skill: 'defence', level: 70 }]);
  assert.deepEqual(unlockReqsFor([AUGURY], 'any'), [{ skill: 'defence', level: 70 }, { skill: 'prayer', level: 77 }]);
});

test('any one of the items: what every one asks, at the lowest level', () => {
  assert.deepEqual(unlockReqsFor([AUGURY, RIGOUR], 'any'), [{ skill: 'defence', level: 70 }, { skill: 'prayer', level: 74 }]);
});

test('all of the items: everything, the highest level per skill', () => {
  assert.deepEqual(unlockReqsFor([AUGURY, RIGOUR, ZEAL], 'all'), [{ skill: 'defence', level: 70 }, { skill: 'prayer', level: 84 }]);
});

test('unknown items bring nothing', () => {
  assert.deepEqual(unlockReqsFor([4151], 'any'), []);
  assert.deepEqual(unlockReqsFor([4151, ZEAL], 'any'), [{ skill: 'defence', level: 70 }, { skill: 'prayer', level: 84 }]);
});

test('item ids from either kind of item goal', () => {
  assert.deepEqual(goalItemIds({ tileType: 'drop', trackedItemIds: '[21079,21034]', itemRequirements: null }), { ids: [AUGURY, RIGOUR], match: 'any' });
  assert.deepEqual(goalItemIds({ tileType: 'drop', trackedItemIds: null, itemRequirements: '[{"itemId":34679,"requiredAmount":1}]' }), { ids: [ZEAL], match: 'all' });
  assert.deepEqual(goalItemIds({ tileType: 'standard', trackedItemIds: '[1]', itemRequirements: null }).ids, []);
});

test('hand edits: checked, deduped, cleared with null or an empty list', () => {
  assert.deepEqual(checkLevelReqs([{ skill: 'prayer', level: 84 }, { skill: 'prayer', level: 70 }]), { ok: true, value: '[{"skill":"prayer","level":84}]' });
  assert.deepEqual(checkLevelReqs(null), { ok: true, value: '[]' }, 'cleared by hand: kept as none');
  assert.deepEqual(checkLevelReqs([]), { ok: true, value: '[]' });
  assert.equal(checkLevelReqs([{ skill: 'overall', level: 50 }]).ok, false);
  assert.equal(checkLevelReqs([{ skill: 'prayer', level: 100 }]).ok, false);
  assert.equal(checkLevelReqs('prayer').ok, false);
});

test('stored lines survive a round trip and junk is dropped', () => {
  assert.deepEqual(parseLevelReqs(levelReqsJson([{ skill: 'defence', level: 70 }])), [{ skill: 'defence', level: 70 }]);
  assert.deepEqual(parseLevelReqs('not json'), []);
  assert.deepEqual(parseLevelReqs('[{"skill":"nope","level":5}]'), []);
});

test('the line as shown', () => {
  assert.equal(levelReqLine({ skill: 'prayer', level: 84 }, 61).text, 'Prayer 61 / 84');
  assert.equal(levelReqLine({ skill: 'defence', level: 70 }, 72).text, 'Defence 70 ✓');
  assert.equal(levelReqLine({ skill: 'defence', level: 70 }, 72).met, true);
  assert.equal(levelReqLine({ skill: 'prayer', level: 84 }, null).text, 'Prayer — / 84');
  assert.equal(levelReqLine({ skill: 'prayer', level: 84 }, null).met, false);
});

test('a goal never given lines gets its items\' own, worked out on read; a hand-cleared one stays empty', () => {
  const tile = { tileType: 'drop', trackedItemIds: JSON.stringify([34679]), itemRequirements: null };
  assert.deepEqual(goalLevelReqs({ ...tile, goalReqs: null }), [{ skill: 'defence', level: 70 }, { skill: 'prayer', level: 84 }]);
  assert.deepEqual(goalLevelReqs({ ...tile, goalReqs: '[]' }), []);
  assert.deepEqual(goalLevelReqs({ ...tile, goalReqs: '[{"skill":"prayer","level":50}]' }), [{ skill: 'prayer', level: 50 }]);
});
