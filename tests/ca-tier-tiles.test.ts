import { test } from 'node:test';
import assert from 'node:assert/strict';
import { caTierCrossed, caTierGoal, caTierOfSelector, caTierSelector, modeProgressKey } from '../src/lib/caTierTiles.ts';

// "Reach the Elite tier" tiles: credited when the reported tier crosses the bar during the event.

test('a tier selector reads as the stored 1–6; task selectors are not tiers', () => {
  assert.equal(caTierOfSelector(caTierSelector('Elite')), 4);
  assert.equal(caTierOfSelector('tier: grandmaster'), 6);
  assert.equal(caTierOfSelector('Any Elite'), null);
  assert.equal(caTierOfSelector('Tier: Nonsense'), null);
  assert.equal(caTierOfSelector('Noxious Foe'), null);
});

test('several tiers on one tile: the lowest is the bar', () => {
  assert.equal(caTierGoal(['Tier: Master', 'Tier: Elite']), 4);
  assert.equal(caTierGoal(['Any Elite', 'Noxious Foe']), null);
});

test('only a crossing counts', () => {
  assert.equal(caTierCrossed(3, 4, 4), true, 'hard to elite reaches elite');
  assert.equal(caTierCrossed(3, 5, 4), true, 'jumping past it still crosses it');
  assert.equal(caTierCrossed(4, 5, 4), false, 'already elite before');
  assert.equal(caTierCrossed(null, 4, 4), false, 'a first report is the starting point, not a crossing');
  assert.equal(caTierCrossed(2, 3, 4), false, 'not there yet');
});

test("a mode world's tier has its own key", () => {
  assert.equal(modeProgressKey('hardcore', 'caTier'), 'hardcore:caTier');
});
