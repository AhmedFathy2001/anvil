// Boss Rush loot (lib/bossRush rushTargetDropIds): what a target can drop, by the repo's data, so a
// loot report holding anything else is trimmed before it scores.
//
// Run: TESTS_OK=1 npx tsx --test tests/rush-loot-tables.test.ts

import { test } from 'node:test';
import assert from 'node:assert/strict';

import { rushTargetDropIds } from '@/lib/bossRush';

test('a boss drops what its table and log page say, nothing else', () => {
  const vork = rushTargetDropIds('Vorkath');
  assert.ok(vork?.has(22006), 'skeletal visage');
  assert.ok(vork?.has(11286), 'draconic visage');
  assert.ok(!vork?.has(26219), "no Osmumten's fang at Vorkath");
});

test('a raid chest is every mode of that raid', () => {
  const toa = rushTargetDropIds('Tombs of Amascut: Expert Mode');
  assert.ok(toa?.has(26219), "Osmumten's fang");
  assert.ok(!toa?.has(22006));
  assert.ok(rushTargetDropIds('Chambers of Xeric Challenge Mode')?.has(20997), 'twisted bow');
});

test('without a whole table nothing is ruled out', () => {
  assert.equal(rushTargetDropIds('Barrows'), null);
  assert.equal(rushTargetDropIds('Some monster nobody has heard of'), null);
});
