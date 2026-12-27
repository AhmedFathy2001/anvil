// Combat level is not a skill: its 99 is no news, and 126 is what a 99 is to a skill (lib/combatLevel).
import { test } from 'node:test';
import assert from 'node:assert/strict';

import { combatLevelOf, reachedMaxCombat } from '../src/lib/combatLevel.ts';
import { DEFAULT_MILESTONE_RULES, levelPostMatches, levelPostOf } from '../src/lib/levelRules.ts';
import { clanWantsLevel } from '../src/lib/moments.ts';

const snap = (over: Record<string, number> = {}, base = 99) =>
  ({ skills: Object.fromEntries(Object.entries({ attack: base, strength: base, defence: base, hitpoints: base, ranged: base, prayer: base, magic: base, ...over }).map(([k, level]) => [k, { level, xp: 1 }])) }) as never;

test('combat level is worked out like the game does', () => {
  assert.equal(combatLevelOf(snap()), 126);
  assert.equal(combatLevelOf(snap({ hitpoints: 10 }, 1)), 3);
  assert.equal(combatLevelOf({ skills: {} }), null);
});

test('126 is found once, on the step that reaches it, and never from a gap in the reading', () => {
  assert.equal(reachedMaxCombat(snap({ defence: 90 }), snap()), true);
  assert.equal(reachedMaxCombat(snap(), snap()), false);
  assert.equal(reachedMaxCombat(snap({ prayer: 0 }), snap()), false, 'prayer was unranked, not zero');
  assert.equal(reachedMaxCombat(null, snap()), false);
});

test('a "Combat" level-up is never a skill 99, whatever the clan posts', () => {
  const all = { ...DEFAULT_MILESTONE_RULES, ninetyNines: true, skillStep: 1, skillFrom: 1 };
  assert.equal(levelPostMatches(levelPostOf('level', { skill: 'Combat', level: 99 })!, all), false);
  assert.equal(levelPostMatches(levelPostOf('level99', { skill: 'Combat' })!, all), false);
  assert.equal(levelPostMatches(levelPostOf('level', { skill: 'Slayer', level: 99 })!, all), true);
  const clan = { levelRules: all } as never;
  assert.equal(clanWantsLevel({ itemName: 'Combat', sourceKind: 'skill', quantity: 99 }, clan), false);
  assert.equal(clanWantsLevel({ itemName: 'Combat', sourceKind: 'skill', quantity: 126 }, clan), true);
  assert.equal(clanWantsLevel({ itemName: 'Slayer', sourceKind: 'skill', quantity: 99 }, clan), true);
});
