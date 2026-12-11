import { test } from 'node:test';
import assert from 'node:assert/strict';
import { rulesForMode, rulesPatchForMode, rawRules } from '../src/lib/eventModes.ts';
import { mergeEventRulesPatch, parseEventRules } from '../src/lib/eventRules.ts';
import { gameModeOf } from '../src/lib/gameModes/rules.ts';

test('switching type carries the game-mode key, classic clears the rules', () => {
  assert.deepEqual(rulesForMode('snakes'), { snakes: {} });
  assert.deepEqual(rulesForMode('elimination'), { revealPolicy: 'scheduled', elimination: {} });
  assert.deepEqual(rulesForMode('challenge'), { challenge: true });
  assert.equal(rulesForMode('classic'), null);
});

test('a same-shape switch patches the rules: the new mode on, every other mode off', () => {
  const stored = JSON.stringify({ battleship: { shotsPerTile: 2 }, mission: { x: 1 } });
  const merged = mergeEventRulesPatch(stored, rulesPatchForMode('territory', rawRules(stored))) as Record<string, unknown>;
  assert.equal(merged.battleship, undefined);
  assert.deepEqual(merged.territory, {});
  assert.deepEqual(merged.mission, { x: 1 });
  assert.equal(gameModeOf(parseEventRules(JSON.stringify(merged))), 'territory');
});

test('re-picking the current mode keeps its settings', () => {
  const stored = JSON.stringify({ battleship: { shotsPerTile: 2 } });
  const merged = mergeEventRulesPatch(stored, rulesPatchForMode('battleship', rawRules(stored))) as Record<string, unknown>;
  assert.deepEqual(merged.battleship, { shotsPerTile: 2 });
});
