// Splits: a plugin drop's item, quantity and source checked against the site's own tables
// (lib/splitDropCheck). The notify body is the client's word, and "gp given in splits" gates ranks.
//
// Run: npm run test:clanpoints

import { test } from 'node:test';
import assert from 'node:assert/strict';

import { PLUGIN_SPLIT, PLUGIN_SPLIT_UNCHECKED, vetPluginSplitItem } from '../src/lib/splitDropCheck.ts';

const TWISTED_BOW = 20997;
const ABYSSAL_WHIP = 4151;
const COINS = 617; // the id the wiki drop tables use
const FIRE_RUNE = 554;

test('a real drop from the source that drops it is checked, one at a time', () => {
  assert.deepEqual(vetPluginSplitItem(TWISTED_BOW, 1, 'Chambers of Xeric'), { itemId: TWISTED_BOW, qty: 1, checked: true });
  assert.deepEqual(vetPluginSplitItem(ABYSSAL_WHIP, 1, 'Abyssal demon'), { itemId: ABYSSAL_WHIP, qty: 1, checked: true });
  // Case and spacing don't matter; a wiki variant ("Vorkath#Post-quest") answers for its base name.
  assert.equal(vetPluginSplitItem(ABYSSAL_WHIP, 1, '  abyssal   DEMON ')?.checked, true);
});

test('a raid unique is held to one, however many the client says', () => {
  assert.equal(vetPluginSplitItem(TWISTED_BOW, 1_000_000, 'Chambers of Xeric')?.qty, 1);
  assert.equal(vetPluginSplitItem(ABYSSAL_WHIP, 500, 'Abyssal demon')?.qty, 1);
});

test('a stack is held to the most the source gives in one kill', () => {
  const v = vetPluginSplitItem(COINS, 10_000_000, 'Vorkath');
  assert.ok(v && v.checked);
  assert.ok(v.qty < 10_000_000 && v.qty >= 1, `coins capped, got ${v.qty}`);
  // An honest stack under the cap is kept as sent.
  assert.equal(vetPluginSplitItem(COINS, 1000, 'Vorkath')?.qty, 1000);
});

test('a known source that does not drop the item is no split', () => {
  assert.equal(vetPluginSplitItem(TWISTED_BOW, 1, 'Abyssal demon'), null);
  assert.equal(vetPluginSplitItem(TWISTED_BOW, 1, 'Goblin'), null);
});

test('no source, or one outside the tables: recorded unchecked, still a real droppable item', () => {
  assert.deepEqual(vetPluginSplitItem(TWISTED_BOW, 3, null), { itemId: TWISTED_BOW, qty: 1, checked: false });
  assert.deepEqual(vetPluginSplitItem(TWISTED_BOW, 1, 'Some casket nobody tabled'), { itemId: TWISTED_BOW, qty: 1, checked: false });
  // A stackable is held to the most any source gives in a kill.
  const runes = vetPluginSplitItem(FIRE_RUNE, 1e9, undefined);
  assert.ok(runes && runes.qty < 1e9);
});

test('an id that is not a whole positive number, or an item nothing drops, is no split', () => {
  for (const bad of [0, -5, 1.5, NaN, Infinity, '20997', null, undefined]) {
    assert.equal(vetPluginSplitItem(bad, 1, 'Chambers of Xeric'), null, String(bad));
  }
  assert.equal(vetPluginSplitItem(987_654_321, 1, null), null);
});

test('a junk quantity counts as one', () => {
  for (const q of [0, -3, NaN, '5', null, undefined]) {
    assert.equal(vetPluginSplitItem(TWISTED_BOW, q, 'Chambers of Xeric')?.qty, 1, String(q));
  }
  assert.equal(vetPluginSplitItem(COINS, 2.9, 'Vorkath')?.qty, 2);
});

test('checked and unchecked drops store different sources', () => {
  assert.notEqual(PLUGIN_SPLIT, PLUGIN_SPLIT_UNCHECKED);
  assert.equal(PLUGIN_SPLIT, 'plugin');
});

test('the game\'s name for a chest finds its collection-log page', () => {
  assert.equal(vetPluginSplitItem(4718, 1, 'Barrows')?.checked, true); // Dharok's greataxe
  assert.equal(vetPluginSplitItem(TWISTED_BOW, 1, 'Barrows'), null);
});
