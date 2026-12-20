// Recruiting, the pure half (lib/recruitRules): the account-type mix, the fit checks, the filters.
//
// Run: npx tsx --test tests/recruit-rules.test.ts

import { test } from 'node:test';
import assert from 'node:assert/strict';

import {
  accountMix,
  checkFit,
  cleanQuestions,
  cleanRequirements,
  cleanWelcomeTypes,
  fitRank,
  matchesFilters,
  mixCells,
  mixFromRawCounts,
  mixKnownLine,
  mixLine,
  NO_FILTERS,
  requirementLine,
  welcomeTypeOf,
  typeRefusal,
  type FitCharacter,
} from '../src/lib/recruitRules.ts';

test('the three group modes are one type, unknown is left out', () => {
  assert.equal(welcomeTypeOf('group'), 'group');
  assert.equal(welcomeTypeOf('hardcore_group'), 'group');
  assert.equal(welcomeTypeOf('unranked_group'), 'group');
  assert.equal(welcomeTypeOf('normal'), 'mains');
  assert.equal(welcomeTypeOf(null), null);
  assert.equal(welcomeTypeOf('nonsense'), null);
});

test('mix: counts, known of total, percentages add to 100, largest first', () => {
  const mix = accountMix(['normal', 'normal', 'normal', 'ironman', 'group', 'hardcore_group', null, null]);
  assert.equal(mix.known, 6);
  assert.equal(mix.total, 8);
  assert.deepEqual(mix.parts.map((p) => [p.type, p.count]), [['mains', 3], ['group', 2], ['ironman', 1]]);
  assert.equal(mix.parts.reduce((a, p) => a + p.pct, 0), 100);
  assert.equal(mixLine(mix), '50% mains, 33% group irons, 17% irons');
  assert.equal(mixKnownLine(mix), 'from 6 of 8 members');
});

test('mix from grouped rows matches the row-by-row mix', () => {
  const a = accountMix(['normal', 'normal', 'ironman', null]);
  const b = mixFromRawCounts([{ accountType: 'normal', n: 2 }, { accountType: 'ironman', n: 1 }, { accountType: null, n: 1 }]);
  assert.deepEqual(a, b);
});

test('empty mix', () => {
  const mix = accountMix([null, null]);
  assert.deepEqual(mix, { parts: [], known: 0, total: 2 });
  assert.equal(mixLine(mix), '');
  assert.deepEqual(mixCells(mix), []);
});

test('mix cells: ten cells, a small part keeps one', () => {
  const mix = accountMix([...Array(97).fill('normal'), 'ironman', 'ironman', 'ultimate']);
  const cells = mixCells(mix, 10);
  assert.equal(cells.length, 10);
  assert.ok(cells.includes('ironman'));
  assert.equal(cells[0], 'mains');
});

const iron: FitCharacter = {
  accountType: 'ironman',
  totalLevel: 1874,
  ehp: 900,
  skills: { slayer: 85 },
  kc: { chambersOfXeric: 61 },
  hasStats: true,
};

test('fit: per-requirement lines, all met', () => {
  const fit = checkFit(iron, ['mains', 'ironman'], { minTotal: 1750, kc: [{ boss: 'chambersOfXeric', min: 50 }] });
  assert.deepEqual(fit.lines, [
    { ok: true, text: 'Irons welcome' },
    { ok: true, text: '1,874 total (needs 1,750)' },
    { ok: true, text: '61 Chambers of Xeric (needs 50)' },
  ]);
  assert.equal(fit.meets, true);
});

test('fit: a miss and a type not taken', () => {
  const fit = checkFit(iron, ['mains'], { skills: [{ skill: 'slayer', min: 90 }] });
  assert.equal(fit.meets, false);
  assert.deepEqual(fit.lines.map((l) => l.ok), [false, false]);
  assert.equal(fit.lines[0].text, 'Irons not taken');
});

test('fit: unknown type and no stats are not met, but say so', () => {
  const fit = checkFit({ ...iron, accountType: null, hasStats: false }, ['ironman'], { minTotal: 1500 });
  assert.deepEqual(fit.lines.map((l) => l.ok), [null, null]);
  assert.equal(fit.meets, false);
});

test('fit: a clan that asks for nothing is met', () => {
  assert.deepEqual(checkFit(iron, [], {}), { lines: [], meets: true });
});

test('requirement line', () => {
  assert.equal(requirementLine(['mains'], {}), 'Mains only');
  assert.equal(requirementLine([], { minTotal: 1750, kc: [{ boss: 'chambersOfXeric', min: 50 }] }), '1,750 total, 50 Chambers of Xeric kills');
  assert.equal(requirementLine([], {}), null);
});

test('cleaning: bad bosses, skills, duplicates and caps are dropped', () => {
  const r = cleanRequirements({
    minTotal: 1750.6,
    minEhp: -3,
    plays: ['evenings', 'nights'],
    kc: [{ boss: 'chambersOfXeric', min: 50 }, { boss: 'chambersOfXeric', min: 9 }, { boss: 'notABoss', min: 1 }],
    skills: [{ skill: 'overall', min: 99 }, { skill: 'slayer', min: 120 }],
  });
  assert.deepEqual(r, { minTotal: 1750, plays: ['evenings'], kc: [{ boss: 'chambersOfXeric', min: 50 }], skills: [{ skill: 'slayer', min: 99 }] });
  assert.deepEqual(cleanWelcomeTypes(['group', 'mains', 'x', 'group']), ['mains', 'group']);
  assert.deepEqual(cleanQuestions(['  Why us? ', '', 3, 'a', 'b', 'c', 'd', 'e']), ['Why us?', 'a', 'b', 'c', 'd']);
});

test('filters', () => {
  const fit = checkFit(iron, ['ironman'], { minTotal: 1500 });
  const clan = { recruiting: true, welcomeTypes: ['ironman', 'hardcore'] as const, plays: ['weekends'] as const, focus: ['skilling', 'clues'] as const, fit };
  assert.equal(matchesFilters(clan, NO_FILTERS), true);
  assert.equal(matchesFilters(clan, { ...NO_FILTERS, type: 'mains' }), false);
  assert.equal(matchesFilters(clan, { ...NO_FILTERS, type: 'ironman', recruiting: 'taking', meets: true }), true);
  assert.equal(matchesFilters(clan, { ...NO_FILTERS, recruiting: 'invite' }), false);
  assert.equal(matchesFilters(clan, { ...NO_FILTERS, plays: 'evenings' }), false);
  assert.equal(matchesFilters({ ...clan, plays: [] }, { ...NO_FILTERS, plays: 'evenings' }), true);
  assert.equal(matchesFilters(clan, { ...NO_FILTERS, content: ['clues'] }), true);
  assert.equal(matchesFilters(clan, { ...NO_FILTERS, content: ['clues', 'pvp'] }), false);
  // An empty welcome list takes everyone.
  assert.equal(matchesFilters({ ...clan, welcomeTypes: [] }, { ...NO_FILTERS, type: 'ultimate' }), true);
  // No character to check: "I meet the requirements" matches nothing.
  assert.equal(matchesFilters({ ...clan, fit: null }, { ...NO_FILTERS, meets: true }), false);
  assert.equal(fitRank(clan), 0);
  assert.equal(fitRank({ recruiting: false, fit }), 2);
});

test('type refusal: welcome list enforced, unknown let through', () => {
  assert.equal(typeRefusal([], 'ironman'), null);
  assert.equal(typeRefusal(['mains'], 'normal'), null);
  assert.equal(typeRefusal(['mains'], 'ironman'), "This clan isn't taking ironman accounts right now.");
  assert.equal(typeRefusal(['ironman'], 'hardcore_group'), "This clan isn't taking group iron accounts right now.");
  assert.equal(typeRefusal(['ironman'], null), null);
});
