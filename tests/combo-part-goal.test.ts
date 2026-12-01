// Combo display (lib/comboPartGoal, lib/tileKinds): a combo is its own kind (not a "Standard" screenshot
// tile), and each part states how many it needs — before any team has progress to show. Pure.
//
// Run: npx tsx --test tests/combo-part-goal.test.ts

import { test } from 'node:test';
import assert from 'node:assert/strict';
import { partAmountPrefix, partGoalText } from '../src/lib/comboPartGoal';
import { howTileCounts, tileKindKey, TILE_KIND_BADGES } from '../src/lib/tileKinds';

test('a combo is its own kind, counted through its parts', () => {
  assert.equal(tileKindKey({ tileType: 'combo' }), 'combo');
  assert.equal(TILE_KIND_BADGES.combo.label, 'Combo');
  const how = howTileCounts('combo', false);
  assert.equal(how.auto, true);
  assert.doesNotMatch(how.text, /screenshot/i);
});

test('each part says how many', () => {
  assert.equal(partGoalText({ tileType: 'standard', trackedStat: 'runecraft', statType: 'skill', statGoal: 100000, statBasis: 'gain' }), 'Gain 100,000 Runecraft XP');
  assert.match(partGoalText({ tileType: 'standard', trackedStat: 'wintertodt', statType: 'boss', statGoal: 50 }) ?? '', /^Gain 50 .+ KC$/);
  assert.equal(partGoalText({ tileType: 'gain', requiredAmount: 1024 }), '1,024 needed');
  assert.equal(partGoalText({ tileType: 'kill', requiredAmount: 100 }), '100 kills');
  assert.equal(partGoalText({ tileType: 'drop', requiredAmount: 1 }), null);
});

test('plugin item lines lead with the amount', () => {
  assert.equal(partAmountPrefix({ tileType: 'gain', requiredAmount: 1024 }), '1,024× ');
  assert.equal(partAmountPrefix({ tileType: 'drop', requiredAmount: 1 }), '');
});
