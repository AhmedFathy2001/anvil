// A raid chest seen inside (with its kill count) and claimed again later from the reward chest outside
// (lib/notifyDedupe raidChestStep): the second sighting is the claim, not a new drop.
//
// Run: TESTS_OK=1 npx tsx --test tests/raid-chest-repeat.test.ts

import { test } from 'node:test';
import assert from 'node:assert/strict';

import { raidChestFamily, raidChestItemsKey, raidChestStep } from '@/lib/notifyDedupe';

const fang = [{ name: "Osmumten's fang", qty: 1, value: 12_665_780 }];

test('raid sources name their raid, any mode, inside or at the chest', () => {
  assert.equal(raidChestFamily('Tombs of Amascut: Expert Mode'), 'toa');
  assert.equal(raidChestFamily('Tombs of Amascut'), 'toa');
  assert.equal(raidChestFamily('Theatre of Blood: Hard Mode'), 'tob');
  assert.equal(raidChestFamily('Chambers of Xeric Challenge Mode'), 'cox');
  assert.equal(raidChestFamily('Doom of Mokhaiotl'), 'doom');
  assert.equal(raidChestFamily('Vorkath'), null);
  assert.equal(raidChestFamily(null), null);
});

test('items compare loosely and in any order', () => {
  assert.equal(raidChestItemsKey([{ name: 'B', qty: 2 }, { name: '<col=ff>A</col>' }]), raidChestItemsKey([{ name: 'a', qty: 1 }, { name: 'b', qty: 2 }]));
  assert.notEqual(raidChestItemsKey([{ name: 'A', qty: 1 }]), raidChestItemsKey([{ name: 'A', qty: 2 }]));
  assert.equal(raidChestItemsKey([]), null);
});

test('the inside post is remembered; the outside claim is checked against it', () => {
  const inside = raidChestStep({ source: 'Tombs of Amascut: Expert Mode', kc: 475, items: fang });
  assert.equal(inside.check.length, 0);
  const outside = raidChestStep({ source: 'Tombs of Amascut', kc: null, items: fang });
  assert.deepEqual(outside.check, inside.remember);
  // No source at all: checked against every raid.
  assert.ok(raidChestStep({ items: fang }).check.includes(inside.remember[0]));
});

test('a drop with a kill count, or from somewhere else named, is never a claim', () => {
  assert.deepEqual(raidChestStep({ source: 'Vorkath', items: fang }), { remember: [], check: [] });
  assert.deepEqual(raidChestStep({ source: 'Vorkath', kc: 10, items: fang }), { remember: [], check: [] });
  assert.equal(raidChestStep({ source: 'Tombs of Amascut', kc: 476, items: fang }).check.length, 0);
});
