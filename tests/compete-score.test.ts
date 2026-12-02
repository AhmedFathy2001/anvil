// Pure tests for custom competitive scores (lib/competeScore) and runs built from credited rows
// (lib/competeRuns): team gear, the team budget, tie-breaks. No database.
//
// Run: npx tsx --test tests/compete-score.test.ts

import { test } from 'node:test';
import assert from 'node:assert/strict';

import { PRESETS, factorsFor, normalizeScoreRule, scoreRun, scoreSentence, scoreWords } from '@/lib/competeScore';
import { buildRuns, type RunRow } from '@/lib/competeRuns';
import { rankCompete } from '@/lib/competeRules';
import { isHealingSip, supplyCounts } from '@/lib/gearRules';
import { formatGp } from '@/lib/itemPrices';

test('speed on a budget: 500m at 20:00 and 10m at 25:00 come out nearly level', () => {
  const rule = PRESETS.budget.rule;
  const a = scoreRun(rule, { sec: 1200, gp: 500e6 })!;
  const b = scoreRun(rule, { sec: 1500, gp: 10e6 })!;
  assert.equal(scoreWords(rule, a.total), '25:00');
  assert.equal(scoreWords(rule, b.total), '25:06');
  assert.equal(scoreSentence(rule, a.total, a.parts), '25:00 = 20:00 clear + 5:00 gear (500m)');
});

test('every factor: healing, doses, deaths, ToA level, CoX extra scale, fewer players, under the challenge time', () => {
  const rule = { heal: 10, pots: 5, deaths: 120, level: 30, levelFrom: 500, scale: 60, size: 60, sizeFrom: 4, under: 0.5 };
  const s = scoreRun(rule, { sec: 1500, heal: 3, pots: 2, deaths: 1, lvl: 530, party: 1, scale: 5, target: 1800 })!;
  // 1500 + 30 + 10 + 120 - 90 (3 x 10 levels) - 240 (4 extra scale) - 180 (3 under 4) - 150 (300s under x 0.5)
  assert.equal(s.total, 1000);
  // A weighed fact the run lacks: it can't be scored.
  assert.equal(scoreRun({ gear: 1 }, { sec: 100 })!.missing, 'your gear');
  assert.deepEqual(factorsFor({ raid: null }), ['gear', 'heal', 'pots']);
  assert.ok(factorsFor({ raid: 'cox', challenge: true }).includes('scale'));
  assert.ok(!factorsFor({ raid: 'tob' }).includes('level'));
  assert.equal(normalizeScoreRule({ time: true }), null, 'nothing weighed: plain fastest');
  assert.deepEqual(normalizeScoreRule({ gear: 0.6, junk: 1, ties: ['deaths', 'nope'] }), { gear: 0.6, ties: ['deaths'] });
});

test('healing: bites and healing sips count, other doses do not', () => {
  const names: Record<number, string> = { 1: 'Shark', 2: 'Saradomin brew(3)', 3: 'Super combat potion(4)', 4: 'Nectar (2)' };
  const look = { price: () => undefined, name: (id: number) => names[id] };
  assert.deepEqual(supplyCounts({ g: [], e: [1, 1], d: [2, 2, 3, 4] }, look), { heal: 5, pots: 1, food: 2 });
  assert.equal(isHealingSip('Prayer potion(4)'), false);
});

const row = (id: number, teamId: number, playerId: number, sec: number, gp: number | null, at: number, party = 2): RunRow => ({ id, teamId, playerId, amount: 1, durationSeconds: sec, gearValue: gp, facts: { party }, at });

test('team gear: one raid reported by each member adds up; a missing report keeps it unknown', () => {
  const rows = [row(1, 1, 10, 1500, 40e6, 1000), row(2, 1, 11, 1501, 60e6, 2000), row(3, 2, 20, 1400, 20e6, 3000)];
  const { runs, out } = buildRuns('score', { team: 0.6 }, 150e6, rows, formatGp);
  assert.equal(runs.length, 2, 'team 1 both rows count, with 100m team gear');
  assert.equal(out.length, 1);
  assert.match(out[0].why, /team gear unknown: 1 of the team didn't report/);
  const over = buildRuns('fastest', null, 90e6, rows.slice(0, 2), formatGp);
  assert.match(over.out[0].why, /team gear was 100m, over the 90m team cap/);
});

test('ties: equal scores go to cheaper gear, then whoever finished first', () => {
  const rows = [row(1, 1, 10, 1500, 90e6, 1000, 1), row(2, 2, 20, 1500, 30e6, 2000, 1)];
  const { runs } = buildRuns('fastest', null, null, rows, formatGp);
  assert.deepEqual(rankCompete('fastest', runs).map((s) => s.teamId), [2, 1]);
});

test('points by place: typed or stored, trailing zeros dropped', async () => {
  const { parsePlaces } = await import('@/lib/competeRules');
  assert.deepEqual(parsePlaces('5, 3, 1'), [5, 3, 1]);
  assert.deepEqual(parsePlaces('[10,0,0]'), [10]);
  assert.equal(parsePlaces(''), null);
});
