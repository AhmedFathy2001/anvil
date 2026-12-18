// "Coming soon" (lib/pluginFeatureGate): the tile features the released plugin (1.17.3) couldn't count
// before 1.18.0 (now released), and that they all clear once the released version reaches 1.18.0. Pure: no database.
import { test } from 'node:test';
import assert from 'node:assert/strict';

import { NEXT_PLUGIN, RELEASED_PLUGIN, measureComingSoon, nextPluginPending, tileComingSoon, tileComingSoonFeatures } from '../src/lib/pluginFeatureGate';

/** The plugin before 1.18.0, for what the notes said while it was the released one. */
const OLD = '1.17.3';

test('the released plugin has reached the next one', () => {
  assert.equal(RELEASED_PLUGIN, '1.18.0');
  assert.equal(NEXT_PLUGIN, '1.18.0');
  assert.equal(nextPluginPending(), false);
  assert.equal(nextPluginPending('1.17.3'), true);
  assert.equal(nextPluginPending('1.18.0'), false);
  assert.equal(nextPluginPending('1.19.2'), false);
});

test('what counts today needs no note', () => {
  assert.deepEqual(tileComingSoon({ tileType: 'kill' }), []);
  assert.deepEqual(tileComingSoon({ tileType: 'kill', conditions: JSON.stringify({ v: 1, streak: {} }) }), []);
  assert.deepEqual(tileComingSoon({ tileType: 'raid', conditions: { v: 1, raids: [{ raid: 'cox', modes: ['cm'], under: 1800 }] } }), []);
  assert.deepEqual(tileComingSoon({ tileType: 'timed', compete: 'fastest' }), []);
  assert.deepEqual(tileComingSoon({ tileType: 'kill', compete: 'most' }), []);
  // A score on the clear time alone (deaths, raid level) is judged from the raid fact.
  assert.equal(measureComingSoon('score', { deaths: 60 }), false);
});

test('gear limits, encounter contests, invocations and runs need the next plugin', () => {
  assert.deepEqual(tileComingSoonFeatures({ tileType: 'kill', conditions: { v: 1, gear: { noFood: true } } }, OLD), ['limits']);
  assert.deepEqual(tileComingSoonFeatures({ tileType: 'kill', conditions: { v: 1, gear: { survive: 120 } } }, OLD), ['limits']);
  for (const m of ['cheapest', 'supplies', 'food', 'longest']) assert.deepEqual(tileComingSoonFeatures({ tileType: 'kill', compete: m }, OLD), ['measure'], m);
  assert.equal(measureComingSoon('score', { gear: 0.6, ties: ['gear', 'first'] }, OLD), true);
  assert.equal(measureComingSoon('score', { deaths: 60, ties: ['gear', 'first'] }, OLD), true, 'a gear tie-break reads the encounter');
  assert.deepEqual(tileComingSoonFeatures({ tileType: 'raid', conditions: { v: 1, raids: [{ raid: 'toa', toa: { min: 300, entry: false } }], toaInvos: { need: ['Walk the Path'] } } }, OLD), ['invocations']);
  assert.deepEqual(tileComingSoonFeatures({ tileType: 'raid', conditions: JSON.stringify({ v: 1, raids: [{ raid: 'doom', modes: ['normal'], depth: 16 }] }) }, OLD), ['runs']);
  assert.deepEqual(tileComingSoon({ tileType: 'raid', compete: 'cheapest', conditions: { v: 1, raids: [{ raid: 'inferno', modes: ['normal'], depth: 69 }], gear: { maxGp: 1 } } }, OLD), [
    'wave and delve tiles',
    'gear and supply limits',
    'a contest judged on gear or supplies',
  ]);
});

test('every note clears once 1.18.0 is the released plugin', () => {
  const t = { tileType: 'raid', compete: 'cheapest', conditions: { v: 1 as const, raids: [{ raid: 'doom' as const, modes: ['normal' as const], depth: 8 }], gear: { noFood: true }, toaInvos: { need: ['Walk the Path'] } } };
  assert.ok(tileComingSoon(t, OLD).length > 0);
  assert.deepEqual(tileComingSoon(t), [], 'cleared now 1.18.0 is released');
  assert.deepEqual(tileComingSoon(t, '1.18.0'), []);
  assert.equal(measureComingSoon('cheapest', null, '1.18.0'), false);
});

test('"Before you start" names 1.18.0 for these rules, and the per-player check says Coming soon', async () => {
  const { tileNeeds, needChecks } = await import('../src/lib/tileRequirements');
  const { nextPluginVerdict } = await import('../src/lib/tileRequirementChecks');
  const gear = tileNeeds({ tileType: 'kill', targetNpcs: ['Zulrah'], conditions: { v: 1, gear: { noFood: true } } });
  const line = gear.requirements.find((r) => r.id === 'next-plugin-version');
  assert.ok(line, 'a gear-limited kill tile asks for the next plugin');
  assert.match(line!.text, /1\.18\.0 or newer/);
  assert.match(line!.text, /gear and supply limits/);
  assert.ok(needChecks(gear).includes('next-plugin-version'));
  const contest = tileNeeds({ tileType: 'kill', targetNpcs: ['Zulrah'], compete: 'cheapest' });
  assert.ok(contest.requirements.some((r) => r.id === 'next-plugin-version'));
  // A plain kill tile asks for nothing new.
  assert.ok(!tileNeeds({ tileType: 'kill', targetNpcs: ['Zulrah'] }).requirements.some((r) => r.id === 'next-plugin-version'));
  // A run tile's own line names the version and checks it.
  const run = tileNeeds({ tileType: 'raid', conditions: { v: 1, raids: [{ raid: 'doom', modes: ['normal'], depth: 16 }] } });
  const runLine = run.requirements.find((r) => r.id === 'run-plugin-version');
  assert.match(runLine!.text, /1\.18\.0 or newer/);
  assert.equal(runLine!.check, 'next-plugin-version');

  const old = nextPluginVerdict({ version: '1.17.3', seenAt: '2026-12-01' }, '1.18.0', true);
  assert.equal(old.status, 'problem');
  assert.match(old.text, /^Coming soon: this tile needs the next Anvil plugin update \(1\.18\.0\)/);
  assert.equal(nextPluginVerdict({ version: '1.18.0', seenAt: '2026-12-01' }, '1.18.0', true).status, 'ok');
  assert.match(nextPluginVerdict({ version: '1.17.3', seenAt: '2026-12-01' }, '1.18.0', false).text, /Update the plugin/);
});
