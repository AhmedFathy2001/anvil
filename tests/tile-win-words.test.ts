// Pure tests for lib/tileWinWords: how a tile is won, said to members (the tile detail, the hover card
// and the plugin's rule line), and the editor's Coming soon starts. No database.

import { test } from 'node:test';
import assert from 'node:assert/strict';
import { howItsWon, winChip, withHowItsWon } from '@/lib/tileWinWords';
import { templateComingSoon } from '@/lib/pluginFeatureGate';
import { TEMPLATES } from '@/lib/competeEditor';

test('Most on one item names it', () => {
  const t = { tileType: 'drop', compete: 'most' };
  assert.equal(winChip(t), 'Most wins');
  assert.equal(howItsWon(t, 'Rune boots'), 'Most wins: the team with the most Rune boots when the event ends wins it.');
  assert.equal(withHowItsWon('Get the item below.', t, 'Rune boots'), 'Get the item below. Most wins: the team with the most Rune boots when the event ends wins it.');
  assert.equal(howItsWon(t), 'Most wins: the team with the most drops when the event ends wins it.');
  assert.equal(howItsWon({ tileType: 'stat', compete: 'most' }), 'Most wins: the team that gained the most when the event ends wins it.');
});

test('every measure has a chip and a sentence', () => {
  for (const m of ['most', 'fastest', 'cheapest', 'score', 'supplies', 'food', 'longest']) {
    assert.ok(winChip({ compete: m })?.endsWith(' wins'));
    assert.match(howItsWon({ tileType: 'raid', compete: m }) ?? '', /wins: the team .* when the event ends wins it\.$/);
    assert.ok(!(howItsWon({ compete: m }) ?? '').includes(' · '));
  }
});

test('first to finish; pass or fail and missions say nothing more', () => {
  assert.equal(winChip({ firstOnly: 1 }), 'First to finish');
  assert.equal(howItsWon({ firstOnly: true }), 'First to finish: only the first team to finish it scores it.');
  assert.equal(winChip({ firstOnly: 1, mission: 1 }), null);
  assert.equal(winChip({}), null);
  assert.equal(howItsWon({ compete: null, firstOnly: 0 }), null);
  assert.equal(withHowItsWon('Get the item below.', {}), 'Get the item below.');
  assert.equal(withHowItsWon(null, {}), null);
});

test('starts that need the next plugin are not offered while it is unreleased', () => {
  const keys = (released: string) => TEMPLATES.filter((t) => !templateComingSoon(t, released)).map((t) => t.key);
  assert.deepEqual(keys('1.17.3'), ['tob-hm-solo']);
  assert.equal(keys('1.18.0').length, TEMPLATES.length);
});
