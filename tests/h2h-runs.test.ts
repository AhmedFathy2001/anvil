// Head-to-head best runs: the pure rules (lib/h2hRules kind 'run'). Validating the target (activity,
// measure, gear rules), the sentence, the lower-best-wins call, the result line, and the virtual tile
// id range the plugin's run rules ride on.
//
// Run: npx tsx --test tests/h2h-runs.test.ts

import assert from 'node:assert/strict';
import test from 'node:test';

import {
  H2H_RUN_TILE_BASE,
  decideByBest,
  describe as describeChallenge,
  h2hRunChallengeId,
  h2hRunTileId,
  normalizeRunRule,
  parseTarget,
  resultSentence,
  runWords,
} from '../src/lib/h2hRules.ts';
import { RUN_ACTIVITIES, raidFamilyKeys, runActivity } from '../src/lib/timedActivities.ts';
import { PRESETS } from '../src/lib/competeScore.ts';
import { decodeCapTileId } from '../src/lib/tileCaps.ts';

const items = { nameOf: () => null, isDrop: () => false };

test('parseTarget: a best run takes a known activity and a measure', () => {
  const inferno = parseTarget({ kind: 'run', activity: 'Inferno', measure: 'fastest', durationMin: 10080 }, items);
  assert.ok(inferno.ok);
  assert.equal(inferno.target.statKey, 'Inferno');
  assert.equal(inferno.target.label, 'Inferno');
  assert.deepEqual(inferno.target.rule, { measure: 'fastest' });

  const toa = parseTarget({ kind: 'run', activity: 'Tombs of Amascut: Expert Mode', measure: 'cheapest', gear: { noFood: true, maxGp: 50_000_000, team: { op: 'eq', n: 2 } }, durationMin: 1440 }, items);
  assert.ok(toa.ok);
  assert.equal(toa.target.statKey, 'tombs of amascut: expert mode', 'raid keys are the lower-cased clear line');
  assert.equal(toa.target.label, 'ToA Expert');
  assert.deepEqual(toa.target.rule, { measure: 'cheapest', gear: { noFood: true, maxGp: 50_000_000 } }, 'team rules are dropped: one on one');

  const budget = parseTarget({ kind: 'run', activity: 'Fortis Colosseum', measure: 'score', durationMin: 60 }, items);
  assert.ok(budget.ok);
  assert.deepEqual(budget.target.rule?.scoring, PRESETS.budget.rule, 'score defaults to Speed on a budget');

  assert.equal(parseTarget({ kind: 'run', activity: 'Lumbridge cows', measure: 'fastest', durationMin: 60 }, items).ok, false, 'unknown activity');
  assert.equal(parseTarget({ kind: 'run', activity: 'Inferno', measure: 'most', durationMin: 60 }, items).ok, false, 'not a run measure');
  assert.equal(parseTarget({ kind: 'run', activity: 'Inferno', measure: 'fastest', durationMin: 30 }, items).ok, false, 'bad duration');
  assert.equal(normalizeRunRule('{"measure":"fastest"'), null);
});

test('activities: timed ones by name, raids by their clear keys, the whole raid listed for the plugin', () => {
  assert.ok(runActivity('inferno')?.raid === false);
  assert.ok(runActivity("Phosani's Nightmare"));
  assert.equal(runActivity('chambers of xeric challenge mode')?.short, 'CoX CM');
  assert.equal(runActivity('theatre of blood: hard mode')?.short, 'ToB HM');
  assert.ok(!RUN_ACTIVITIES.some((a) => / — /.test(a.key)), 'no Barracuda ranks: a rank is not a time');
  assert.equal(new Set(RUN_ACTIVITIES.map((a) => a.key.toLowerCase())).size, RUN_ACTIVITIES.length, 'no duplicates');
  assert.deepEqual(raidFamilyKeys('theatre of blood: hard mode').sort(), ['theatre of blood', 'theatre of blood: entry mode', 'theatre of blood: hard mode']);
});

test('describe and runWords', () => {
  assert.equal(describeChallenge('run', 'Inferno', 10080, { measure: 'fastest' }), 'Fastest Inferno in 7 days');
  assert.equal(describeChallenge('run', 'ToA Expert', 1440, { measure: 'cheapest' }), 'Cheapest-gear ToA Expert in 24 hours');
  assert.equal(describeChallenge('run', 'Inferno', 60, { measure: 'score', scoring: PRESETS.budget.rule, gear: { noFood: true } }), 'Best score on Inferno in 1 hour, no food');
  assert.equal(runWords({ measure: 'fastest' }, 1361), '22:41');
  assert.equal(runWords({ measure: 'cheapest' }, 1_200_000), '1.2m gear');
});

test('decide: lower best wins, no run loses, neither is a tie', () => {
  assert.equal(decideByBest(1361, 1390), 'challenger');
  assert.equal(decideByBest(1400, 1390), 'opponent');
  assert.equal(decideByBest(1390, 1390), 'tie');
  assert.equal(decideByBest(null, 1390), 'opponent');
  assert.equal(decideByBest(5000, null), 'challenger');
  assert.equal(decideByBest(null, null), 'tie');
  assert.equal(decideByBest(0, null), 'challenger', 'a best of 0 (free gear) is a run');
});

test('result sentences for a run', () => {
  const names = { challenger: 'Zezima', opponent: 'Lynx' };
  const rule = { measure: 'fastest' as const };
  assert.equal(resultSentence('run', 'Inferno', 'challenger', names, undefined, { rule, challenger: 1361, opponent: 1390 }), 'Zezima beat Lynx on the fastest Inferno (22:41 to 23:10)');
  assert.equal(resultSentence('run', 'Inferno', 'opponent', names, undefined, { rule, challenger: null, opponent: 1390 }), 'Lynx beat Zezima on the fastest Inferno (23:10 to no run)');
  assert.equal(resultSentence('run', 'Inferno', 'tie', names, undefined, { rule, challenger: null, opponent: null }), 'Zezima and Lynx drew: no Inferno run counted for either');
  assert.equal(resultSentence('run', 'ToA Expert', 'tie', names, undefined, { rule: { measure: 'cheapest' }, challenger: 2e6, opponent: 2e6 }), 'Zezima and Lynx tied on the cheapest-gear ToA Expert (2m gear each)');
});

test('virtual run tile ids never collide with tiles or cap counters', () => {
  assert.equal(h2hRunTileId(42), H2H_RUN_TILE_BASE + 42);
  assert.equal(h2hRunChallengeId(h2hRunTileId(42)), 42);
  assert.equal(h2hRunChallengeId(123), null, 'a real tile');
  assert.equal(h2hRunChallengeId(H2H_RUN_TILE_BASE), null);
  assert.equal(h2hRunChallengeId(-17), null, 'a cap counter or a rush');
  assert.equal(decodeCapTileId(h2hRunTileId(42)), null);
});
