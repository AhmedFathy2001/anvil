// Boss rates measured from Anvil's own players, and the numbers already stored on the rates before them.
//
// Run: npx tsx --test tests/own-boss-rates.test.ts

import { test } from 'node:test';
import assert from 'node:assert/strict';
import { readFileSync } from 'node:fs';

import { bossKillsPerHour, computeEhpEhb, ehbBeforeOwnRates, rebasedBaseline } from '../src/lib/efficiency.ts';
import { HOURS_BOSSED, HOURS_PLAYED, metricValues, periodGains, snapshotOfValues } from '../src/lib/recordsRules.ts';

const own = JSON.parse(readFileSync(new URL('../src/data/ownBossRates.json', import.meta.url), 'utf8')).bosses as Record<string, { killsPerHour: number; from: string }>;
const snap = (skills: Record<string, number>, bosses: Record<string, number>) => ({
  skills: Object.fromEntries(Object.entries(skills).map(([k, xp]) => [k, { rank: 1, level: 1, xp }])),
  bosses: Object.fromEntries(Object.entries(bosses).map(([k, score]) => [k, { rank: 1, score }])),
});

test('hours use our own rate for every boss we have one for, on both account types', () => {
  assert.ok(Object.keys(own).length >= 60);
  for (const [boss, r] of Object.entries(own)) {
    assert.ok(['times', 'days', 'ours'].includes(r.from), boss);
    assert.equal(bossKillsPerHour(boss, 'main'), r.killsPerHour, boss);
    assert.equal(bossKillsPerHour(boss, 'ironman'), r.killsPerHour, boss);
  }
});

test('a running hours-bossed competition moves onto our rates once, and a corrected start is left alone', () => {
  const s = snap({}, { chambersOfXeric: 700, vorkath: 340, wintertodt: 50 });
  const before = Math.round(ehbBeforeOwnRates(s) * 1000);
  const now = Math.round(computeEhpEhb(s).ehb * 1000);
  assert.equal(before, 210_000);
  assert.notEqual(before, now);
  assert.equal(rebasedBaseline(before, s, 'ehb'), now);
  assert.equal(rebasedBaseline(now, s, 'ehb'), null);
  assert.equal(rebasedBaseline(before - 5000, s, 'ehb'), null);
});

test('a records baseline written on older rates does not turn into a gain', () => {
  const start = snap({ overall: 50_000_000, agility: 4_000_000 }, { chambersOfXeric: 1000 });
  const stored = metricValues(start, { played: computeEhpEhb(start).ehp, bossed: ehbBeforeOwnRates(start) });
  const after = snap({ overall: 50_000_000, agility: 4_000_000 }, { chambersOfXeric: 1001 });
  const current = metricValues(after, { played: computeEhpEhb(after).ehp, bossed: computeEhpEhb(after).ehb });
  assert.ok(periodGains(stored, current, [HOURS_BOSSED])[HOURS_BOSSED] > 100, 'the trap: one raid would read as over 100 hours');

  const again = computeEhpEhb(snapshotOfValues(stored));
  const fixed = metricValues(snapshotOfValues(stored), { played: again.ehp, bossed: again.ehb });
  assert.ok(Math.abs(periodGains(fixed, current, [HOURS_BOSSED])[HOURS_BOSSED] - 1 / bossKillsPerHour('chambersOfXeric')!) < 1e-6);
  assert.ok(Math.abs(fixed[HOURS_PLAYED] - computeEhpEhb(start).ehp) < 1e-9);
  assert.equal(fixed.chambersOfXeric, 1000);
  assert.equal(fixed.agility, 4_000_000);
});
