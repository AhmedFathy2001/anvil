import { test } from 'node:test';
import assert from 'node:assert/strict';
import { accountMetal, caTierIndex, killTier, readPillars, readTier, sidesToNextMetal } from '../src/lib/accountTiers.ts';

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
