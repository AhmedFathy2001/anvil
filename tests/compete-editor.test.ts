// Pure tests for the competitive box's logic (lib/competeEditor) and a run's kit (lib/competeKit):
// rates in human units, the tile's content, presets, tie-breaks, templates, the "Try it" samples.
//
// Run: npx tsx --test tests/compete-editor.test.ts

import { test } from 'node:test';
import assert from 'node:assert/strict';

import { contentFor, fitRule, inputToRate, parseDuration, presetOf, rateToInput, sampleRuns, templatesFor, tieChoices, tieOrder } from '@/lib/competeEditor';
import { kitOf } from '@/lib/competeKit';
import { PRESETS, factorsFor, normalizeScoreRule, scoreRun } from '@/lib/competeScore';
import { competeError } from '@/lib/competeRules';
import { normalizeGearRules, roomsError } from '@/lib/gearRules';

test('durations: m:ss, h:mm:ss, plain seconds, decimals; junk is null', () => {
  assert.equal(parseDuration('1:30'), 90);
  assert.equal(parseDuration('1:02:03'), 3723);
  assert.equal(parseDuration('45'), 45);
  assert.equal(parseDuration('45s'), 45);
  assert.equal(parseDuration('0.5'), 0.5);
  assert.equal(parseDuration(''), 0);
  assert.equal(parseDuration('1:75'), null);
  assert.equal(parseDuration('abc'), null);
});

test('gear rates are typed per 100m and stored per 1m', () => {
  assert.equal(inputToRate('gear', '1:00'), 0.6);
  assert.equal(inputToRate('team', '0:30'), 0.3);
  assert.equal(rateToInput('gear', 0.6), '1:00');
  assert.equal(rateToInput('gear', undefined), '');
  // Other rates are seconds, shown as a clock from a minute up.
  assert.equal(inputToRate('deaths', '2:00'), 120);
  assert.equal(rateToInput('deaths', 120), '2:00');
  assert.equal(rateToInput('heal', 10), '10');
  assert.equal(inputToRate('under', '0.5'), 0.5);
  assert.equal(rateToInput('under', 0.5), '0.5');
  assert.equal(inputToRate('heal', 'x'), null);
});

test('content: a raid tile goes by its first pick, challenge from CM/HM; timed by the activity', () => {
  assert.deepEqual(contentFor('raid', { v: 1, raids: [{ raid: 'cox', modes: ['cm'] }] }), { raid: 'cox', group: true, challenge: true });
  assert.deepEqual(contentFor('raid', { v: 1, raids: [{ raid: 'toa', toa: { min: 500, entry: false } }] }), { raid: 'toa', group: true, challenge: false });
  assert.equal(contentFor('timed', null, 'Theatre of Blood: Hard Mode').raid, 'tob');
  assert.equal(contentFor('timed', null, 'Theatre of Blood: Hard Mode').challenge, true);
  assert.deepEqual(contentFor('timed', null, 'TzKal-Zuk'), { raid: null, challenge: false, group: false });
  assert.equal(contentFor('kill', null).group, true);
});

test('fitRule drops factors the content has no use for; presets are recognised after fitting', () => {
  const inferno = factorsFor(contentFor('timed', null, 'Inferno'));
  const iron = fitRule(PRESETS.iron.rule, inferno);
  assert.equal(iron.deaths, undefined);
  assert.equal(iron.heal, 10);
  assert.equal(presetOf(iron, inferno), 'iron');
  assert.equal(presetOf({ gear: 0.6, ties: ['gear', 'first'] }, inferno), 'budget');
  assert.equal(presetOf({ gear: 0.5 }, inferno), 'custom');
});

test('tie-breaks: "first" always last; deaths only offered with the deaths factor', () => {
  assert.deepEqual(tieOrder(['first', 'deaths']), ['deaths', 'first']);
  assert.deepEqual(tieChoices(['deaths', 'first'], true), [{ tie: 'deaths', on: true }, { tie: 'gear', on: false }]);
  assert.deepEqual(tieChoices(['deaths', 'gear', 'first'], false), [{ tie: 'gear', on: true }]);
});

test('try it: the budget samples show a dear fast run and a cheap slow one, both scoreable', () => {
  const rule = PRESETS.budget.rule;
  const [a, b] = sampleRuns(rule, { raid: null });
  assert.equal(a.label, '20:00, 500m gear');
  assert.equal(b.label, '25:00, 10m gear');
  assert.equal(scoreRun(rule, a.facts)!.total, 1500);
  assert.equal(scoreRun(rule, b.facts)!.total, 1506);
  // Every factor at once still scores both.
  const all = { gear: 0.6, team: 0.1, heal: 10, pots: 5, deaths: 120, level: 30, levelFrom: 300, scale: 60, size: 60, sizeFrom: 4, under: 0.5 };
  for (const r of sampleRuns(all, { raid: 'cox', challenge: true })) assert.equal(scoreRun(all, r.facts)!.missing, undefined);
});

test('templates fit their tile kind and save clean', () => {
  for (const kind of ['kill', 'timed', 'raid'] as const) {
    for (const t of templatesFor(kind)) {
      assert.equal(competeError(kind, t.measure), null, t.key);
      if (t.scoring) assert.ok(normalizeScoreRule(t.scoring), t.key);
      assert.equal(roomsError(t.gear.rooms), null, t.key);
      assert.ok(normalizeGearRules(t.gear) || Object.keys(t.gear).length === 0, t.key);
    }
  }
  assert.ok(templatesFor('raid').length >= 3);
});

test('kit: gear dearest first, untradeables have no price, eaten and drunk counted per item', () => {
  const names = new Map([[1, 'Twisted bow'], [2, 'Fire cape'], [3, 'Shark'], [4, 'Saradomin brew(4)'], [5, 'Super restore(4)']]);
  const prices = new Map([[1, 1_500_000_000], [3, 900], [4, 8000], [5, 10000]]);
  const look = { price: (id: number) => prices.get(id), name: (id: number) => names.get(id) };
  const kit = kitOf(JSON.stringify({ g: [2, 1, 1], s: [3, 4, 5], e: [3, 3, 3], d: [4, 5, 4] }), look)!;
  assert.deepEqual(kit.gear, [{ id: 1, name: 'Twisted bow', gp: 1_500_000_000 }, { id: 2, name: 'Fire cape', gp: null }]);
  assert.equal(kit.supplies.length, 3);
  assert.deepEqual(kit.eaten, [{ id: 3, name: 'Shark', n: 3 }]);
  assert.deepEqual(kit.drunk, [{ id: 4, name: 'Saradomin brew(4)', n: 2 }, { id: 5, name: 'Super restore(4)', n: 1 }]);
  assert.equal(kitOf(null, look), null);
  assert.equal(kitOf('not json', look), null);
});
