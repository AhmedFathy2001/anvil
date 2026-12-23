import { test } from 'node:test';
import assert from 'node:assert/strict';
import { everyWords, howItCounts } from '../src/lib/howItCounts.ts';
import { parseEventRules } from '../src/lib/eventRules.ts';

const rules = (o: object = {}) => ({ ...parseEventRules(null), ...o });

test('a plain board says how it scores and how proof gets in', () => {
  assert.deepEqual(howItCounts({ points: false, rules: rules() }), [
    'Every tile counts the same. Most tiles wins.',
    'The plugin sends your proof. Without it, open a tile and add a screenshot.',
  ]);
  assert.match(howItCounts({ points: true, rules: rules() })[0], /Most points wins/);
});

test('how tiles open is said only when it is not all at once', () => {
  assert.equal(howItCounts({ points: true, rules: rules({ revealPolicy: 'interval', revealIntervalMinutes: 60 }) })[1], 'New tiles open every hour.');
  assert.equal(howItCounts({ points: true, rules: rules({ revealPolicy: 'rotating', revealWindowSize: 3 }) })[1], '3 tiles are open at a time.');
  assert.equal(howItCounts({ points: true, solo: true, rules: rules({ revealPolicy: 'bounty', lockout: true }) }).filter((l) => /first player/.test(l)).length, 1);
  assert.equal(howItCounts({ points: true, rules: rules({ lockout: true }) })[1], 'The first team to finish a tile takes it.');
});

test('a game mode explains itself on its own board', () => {
  assert.deepEqual(howItCounts({ points: true, rules: rules({ snakes: {} as never }) }), []);
});

test('every so often, in words', () => {
  assert.deepEqual([1, 30, 60, 120, 1440, 90].map(everyWords), ['minute', '30 minutes', 'hour', '2 hours', 'day', '90 minutes']);
});
