// Skill rates measured from Anvil's own players, and the numbers already stored on the rates before them.
//
// Run: npx tsx --test tests/own-skill-rates.test.ts

import { test } from 'node:test';
import assert from 'node:assert/strict';
import { readFileSync } from 'node:fs';

import { SKILLS } from '../src/lib/constants.ts';
import { computeEhpEhb, ehpBeforeOwnRates, hoursForXp, rebasedBaseline, xpForLevel, xpPerHourAt } from '../src/lib/efficiency.ts';
import { HOURS_PLAYED, metricValues, periodGains, snapshotOfValues } from '../src/lib/recordsRules.ts';

type Own = { from: string; at85to98: number; bands: [number, number][] };
const own = JSON.parse(readFileSync(new URL('../src/data/ownSkillRates.json', import.meta.url), 'utf8')).skills as Record<'main' | 'ironman', Record<string, Own>>;
const snap = (skills: Record<string, number>) => ({
  skills: Object.fromEntries(Object.entries(skills).map(([k, xp]) => [k, { rank: 1, level: 1, xp }])),
  bosses: {},
});

test('every trainable skill but Hitpoints has our own rate, and the site uses it', () => {
  const want = SKILLS.filter((s) => s !== 'overall' && s !== 'hitpoints').sort();
  for (const table of ['main', 'ironman'] as const) {
    assert.deepEqual(Object.keys(own[table]).sort(), want);
    for (const [skill, r] of Object.entries(own[table])) {
      assert.ok(['days', 'guide', 'ours'].includes(r.from), skill);
      for (const [level, rate] of r.bands) assert.equal(xpPerHourAt(skill, level, table), rate, `${table} ${skill} ${level}`);
      r.bands.forEach(([level, rate], i) => i && assert.ok(level > r.bands[i - 1][0] && rate >= r.bands[i - 1][1], `${table} ${skill} never slows down`));
    }
  }
});

test('the pace over levels 85 to 98 is the one the file states', () => {
  const [from, to] = [xpForLevel(85), xpForLevel(99)];
  for (const table of ['main', 'ironman'] as const) {
    for (const [skill, r] of Object.entries(own[table])) {
      const pace = (to - from) / hoursForXp(skill, from, to - from, table);
      assert.ok(Math.abs(pace / r.at85to98 - 1) < 0.04, `${table} ${skill}: ${Math.round(pace)} against ${r.at85to98}`);
    }
  }
});

test('a running hours-played competition moves onto our rates once, and a corrected start is left alone', () => {
  const s = snap({ attack: 9_000_000, magic: 14_000_000, fletching: 6_000_000, farming: 9_000_000, smithing: 3_000_000, mining: 5_000_000, slayer: 2_000_000 });
  const before = Math.round(ehpBeforeOwnRates(s) * 1000);
  const now = Math.round(computeEhpEhb(s).ehp * 1000);
  assert.ok(now > before);
  assert.equal(rebasedBaseline(before, s, 'ehp'), now);
  assert.equal(rebasedBaseline(now, s, 'ehp'), null);
  assert.equal(rebasedBaseline(before - 5000, s, 'ehp'), null);
});

test('a records baseline written on older rates does not turn into a gain', () => {
  const start = snap({ overall: 50_000_000, magic: 14_000_000 });
  const stored = metricValues(start, { played: ehpBeforeOwnRates(start), bossed: 0 });
  const after = snap({ overall: 50_090_000, magic: 14_090_000 });
  const current = metricValues(after, { played: computeEhpEhb(after).ehp, bossed: 0 });
  assert.ok(periodGains(stored, current, [HOURS_PLAYED])[HOURS_PLAYED] > 50, 'the trap: half an hour of Magic would read as days');
  const again = snapshotOfValues(stored);
  const fixed = metricValues(again, { played: computeEhpEhb(again).ehp, bossed: 0 });
  assert.ok(periodGains(fixed, current, [HOURS_PLAYED])[HOURS_PLAYED] < 1);
});
