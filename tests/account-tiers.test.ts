import { test } from 'node:test';
import assert from 'node:assert/strict';
import { accountMetal, caTierIndex, killStepsFor, killTier, niceCount, readPillars, readTier, sidesToNextMetal } from '../src/lib/accountTiers.ts';

test('a value below the first step is bronze, heading for iron', () => {
  const t = readTier(25, [50, 100, 250, 500, 750, 1000, 2000]);
  assert.equal(t.metal, 'bronze');
  assert.equal(t.next, 'iron');
  assert.equal(t.nextAt, 50);
  assert.equal(t.progress, 0.5);
});

test('a step reached exactly counts as reached', () => {
  assert.equal(killTier(100).metal, 'steel');
  assert.equal(killTier(99).metal, 'iron');
});

test('the top of the ladder has nothing next and full progress', () => {
  const t = killTier(5000);
  assert.equal(t.metal, 'gilded');
  assert.equal(t.next, null);
  assert.equal(t.progress, 1);
});

test('the account takes the median of its five sides', () => {
  const pillars = readPillars({ totalLevel: 2229, ehb: 434, logSlots: 498, caTier: 5, logValue: 1.6e9 });
  assert.deepEqual(pillars.map((p) => p.metal), ['rune', 'rune', 'adamant', 'rune', 'rune']);
  assert.equal(accountMetal(pillars), 'rune');
  // Three sides must reach dragon; none have.
  assert.deepEqual(sidesToNextMetal(pillars), { metal: 'dragon', sides: 3 });
});

test('one maxed side does not carry a fresh account', () => {
  const pillars = readPillars({ totalLevel: 2376, ehb: 0, logSlots: 0, caTier: 0, logValue: 0 });
  assert.equal(accountMetal(pillars), 'bronze');
});

test('grandmaster is the top of the feats side', () => {
  const [, , , feats] = readPillars({ totalLevel: 0, ehb: 0, logSlots: 0, caTier: 6, logValue: 0 });
  assert.equal(feats.metal, 'dragon');
});

test('ca tier index is the highest cleared tier', () => {
  const names = ['Easy', 'Medium', 'Hard', 'Elite', 'Master', 'Grandmaster'];
  assert.equal(caTierIndex(names.map((name, i) => ({ name, cleared: i < 4 }))), 4);
  assert.equal(caTierIndex(names.map((name) => ({ name, cleared: false }))), 0);
});

test('boss rungs follow the boss: Zuk climbs on a handful of kills, Scorpia needs thousands', () => {
  const zuk = killStepsFor(1);
  assert.deepEqual(zuk, [2, 5, 10, 25, 50, 100, 200]);
  assert.equal(killTier(200, zuk).metal, 'gilded');
  const scorpia = killStepsFor(130);
  assert.equal(killTier(3087, scorpia).metal, 'adamant');
  assert.equal(scorpia[6], 25000);
});

test('rungs are round numbers and always climb', () => {
  assert.equal(niceCount(1560), 1500);
  assert.equal(niceCount(38.4), 40);
  assert.equal(niceCount(6.4), 6);
  for (const rate of [0.3, 1, 2.7, 3.2, 34, 46, 250]) {
    const s = killStepsFor(rate);
    for (let i = 1; i < s.length; i++) assert.ok(s[i] > s[i - 1], `${rate}: ${s}`);
  }
});

test('a boss without a rate keeps the fixed ladder', () => {
  assert.deepEqual(killStepsFor(null), [50, 100, 250, 500, 750, 1000, 2000]);
});
