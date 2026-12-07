// Game mode rules keys (lib/gameModes/rules) through the event rules parser and validator.
//
// Run: npx tsx --test tests/game-mode-rules.test.ts

import { test } from 'node:test';
import assert from 'node:assert/strict';

import { parseEventRules, validateEventRules } from '../src/lib/eventRules.ts';
import { modeKeyFor } from '../src/lib/eventModes.ts';
import { DEFAULT_BATTLESHIP, DEFAULT_ELIMINATION, DEFAULT_TERRITORY, gameModeOf } from '../src/lib/gameModes/rules.ts';
import { scoreTeams, bonusSources } from '../src/lib/boardScoring.ts';

function stored(input: unknown): string {
  const r = validateEventRules(input);
  assert.ok('rules' in r, JSON.stringify(r));
  assert.ok(r.rules, 'a game mode is never the default');
  return r.rules!;
}

test('an empty key stores the full defaults and resolves to its mode', () => {
  const b = parseEventRules(stored({ battleship: {} }));
  assert.deepEqual(b.battleship, DEFAULT_BATTLESHIP);
  assert.equal(modeKeyFor('bingo', 'points', b), 'battleship');
  assert.equal(gameModeOf(b), 'battleship');

  const t = parseEventRules(stored({ territory: {} }));
  assert.deepEqual(t.territory, DEFAULT_TERRITORY);
  assert.equal(modeKeyFor('bingo', 'points', t), 'territory');

  const e = parseEventRules(stored({ revealPolicy: 'scheduled', elimination: {} }));
  assert.deepEqual(e.elimination, DEFAULT_ELIMINATION);
  assert.equal(e.revealPolicy, 'scheduled');
  assert.equal(modeKeyFor('bingo', 'points', e), 'elimination');
});

test('a plain board has no game mode', () => {
  assert.equal(gameModeOf(parseEventRules(null)), null);
  assert.equal(modeKeyFor('bingo', 'points', null), 'leagues');
});

test('two modes at once, or a mode on another board type, are refused', () => {
  assert.ok('error' in validateEventRules({ battleship: {}, territory: {} }));
  assert.ok('error' in validateEventRules({ battleship: {}, challenge: true }));
  assert.ok('error' in validateEventRules({ territory: {}, revealPolicy: 'interval' }));
});

test('bad values are refused at the door, odd ones clamped on read', () => {
  assert.ok('error' in validateEventRules({ battleship: { fleet: [9] } }));
  assert.ok('error' in validateEventRules({ battleship: { targeting: 'everyone' } }));
  assert.ok('error' in validateEventRules({ territory: { flip: 'daily' } }));
  assert.ok('error' in validateEventRules({ elimination: { knockedOut: 'kick' } }));
  const b = parseEventRules(JSON.stringify({ battleship: { fleet: [2, 5, 3], callsAtOnce: 99, powerUps: { 12: 'sonar', x: 'strike', 13: 'nuke' } } })).battleship!;
  assert.deepEqual(b.fleet, [5, 3, 2]);
  assert.equal(b.callsAtOnce, 10);
  assert.deepEqual(b.powerUps, { 12: 'sonar' });
});

test('switching options keeps the rest of the key', () => {
  const t = parseEventRules(stored({ territory: { flip: 'hourly', homes: 'captains' } })).territory!;
  assert.equal(t.flip, 'hourly');
  assert.equal(t.homes, 'captains');
  assert.equal(t.attack, 'adjacent');
});

test('a mode bonus is bonus points, named, and never moves board progress', () => {
  const tiles = [{ id: 1, points: 10 }, { id: 2, points: 10 }] as never;
  const [a, b] = scoreTeams({
    scoringMode: 'points',
    tiles,
    completions: [{ teamId: 1, tileId: 1 }],
    teams: [{ id: 1 }, { id: 2 }],
    modeBonus: { label: 'hits and sinks', byTeam: { 1: 7 } },
  });
  assert.equal(a.boardScore, 10);
  assert.equal(a.bonusScore, 7);
  assert.equal(a.score, 17);
  assert.equal(a.pct, 50);
  assert.equal(bonusSources(a), 'hits and sinks +7');
  assert.equal(b.score, 0);
  assert.equal(b.modeBonus, undefined);
});
