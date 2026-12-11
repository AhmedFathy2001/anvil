// Splits: a plugin drop's item, quantity and source checked against the site's own tables
// (lib/splitDropCheck). The notify body is the client's word, and "gp given in splits" gates ranks.
//
// Run: npm run test:clanpoints

import { test } from 'node:test';
import assert from 'node:assert/strict';

import { PLUGIN_SPLIT, PLUGIN_SPLIT_UNCHECKED, discordMessageLink, gpCounts, safeProofUrl, splitImage, staffCheckFor, staffLetsCount, vetPluginSplitItem } from '../src/lib/splitDropCheck.ts';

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

// ── Staff check ──────────────────────────────────────────────────────────────────────────────────


const LINK = 'https://discord.com/channels/111111111111111111/222222222222222222/333333333333333333';

test('only a checked plugin drop with its screenshot skips the moderator', () => {
  assert.equal(staffCheckFor({ source: PLUGIN_SPLIT, proofUrl: LINK }), null);
  assert.equal(staffCheckFor({ source: PLUGIN_SPLIT, proofUrl: null }), 'waiting');
  assert.equal(staffCheckFor({ source: PLUGIN_SPLIT_UNCHECKED, proofUrl: LINK }), 'waiting');
  // A typed /split: with its screenshot re-posted, like a plugin drop; without, a moderator checks it.
  assert.equal(staffCheckFor({ source: 'manual', proofUrl: LINK }), null);
  assert.equal(staffCheckFor({ source: 'manual', proofUrl: null }), 'waiting');
  // Only a Discord message link counts as a screenshot.
  assert.equal(staffCheckFor({ source: 'manual', proofUrl: 'https://evil.example/x.png' }), 'waiting');
});

test('a split counts only with no check needed, or once approved', () => {
  assert.equal(staffLetsCount(null, PLUGIN_SPLIT), true);
  assert.equal(staffLetsCount(undefined, 'manual'), true);
  assert.equal(staffLetsCount('approved', PLUGIN_SPLIT_UNCHECKED), true);
  assert.equal(staffLetsCount('waiting', PLUGIN_SPLIT), false);
  assert.equal(staffLetsCount('rejected', 'manual'), false);
  // An unchecked source with no check recorded fails closed.
  assert.equal(staffLetsCount(null, PLUGIN_SPLIT_UNCHECKED), false);
});

test('gp counts only for a value the site priced', () => {
  assert.equal(gpCounts(PLUGIN_SPLIT), true);
  assert.equal(gpCounts(PLUGIN_SPLIT_UNCHECKED), true);
  assert.equal(gpCounts('manual'), false);
});

test('a proof link is a Discord message link, nothing else', () => {
  assert.equal(discordMessageLink('111111111111111111', '222222222222222222', '333333333333333333'), LINK);
  assert.equal(discordMessageLink('', '222222222222222222', '333333333333333333'), null);
  assert.equal(discordMessageLink('1/../x', '2', '3'), null);
  assert.equal(safeProofUrl(LINK), LINK);
  assert.equal(safeProofUrl('javascript:alert(1)'), null);
  assert.equal(safeProofUrl('https://evil.example/channels/1/2/3'), null);
  assert.equal(safeProofUrl(null), null);
});

test('a /split screenshot is only a picture on Discord\'s own CDN', () => {
  const ok = { content_type: 'image/png', size: 200_000, url: 'https://cdn.discordapp.com/ephemeral-attachments/1/2/drop.png?ex=1&is=2&hm=3' };
  assert.deepEqual(splitImage(ok), { url: ok.url, filename: 'split.png', contentType: 'image/png' });
  assert.equal(splitImage({ ...ok, url: 'https://media.discordapp.net/attachments/1/2/a.webp', content_type: 'image/webp' })?.filename, 'split.webp');
  // Anywhere else is never fetched.
  for (const url of ['http://cdn.discordapp.com/a.png', 'https://evil.example/a.png', 'https://cdn.discordapp.com.evil.example/a.png', 'https://user@cdn.discordapp.com/a.png', 'https://cdn.discordapp.com:8443/a.png', 'not a url', 42]) {
    assert.equal(splitImage({ ...ok, url }), null, String(url));
  }
  // Not a picture, empty, or too big.
  assert.equal(splitImage({ ...ok, content_type: 'text/html' }), null);
  assert.equal(splitImage({ ...ok, content_type: 'image/svg+xml' }), null);
  assert.equal(splitImage({ ...ok, size: 0 }), null);
  assert.equal(splitImage({ ...ok, size: 9 * 1024 * 1024 }), null);
  assert.equal(splitImage(null), null);
});
