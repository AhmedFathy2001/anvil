// Look up before typing, and a clan's recruiting block (lib/pluginUi/recruitUi). Pure.
//
// Run: npx tsx --test tests/recruit-ui.test.ts

import { test } from 'node:test';
import assert from 'node:assert/strict';

import { accountMix, checkFit } from '../src/lib/recruitRules.ts';
import { clanRecruitUi, lookupClansUi, lookupPlayersUi } from '../src/lib/pluginUi/recruitUi.ts';

const json = (n: unknown) => JSON.stringify(n);

test('clans before typing: fitting clans first, the mix as ten segment cells', () => {
  const mix = accountMix(['ironman', 'ironman', 'hardcore', 'normal']);
  const ui = lookupClansUi([{ slug: 'lone-ashes', name: 'Lone Ashes', members: 31, line: 'Irons only', mix }], [], { checked: true });
  const s = json(ui);
  assert.ok(s.includes('TAKING MEMBERS, FITS YOU'));
  assert.ok(s.includes('"t":"segs"'));
  const segs = s.match(/"t":"segs","c":(\[[^\]]*\])/);
  assert.equal(JSON.parse(segs![1]).length, 10);
  assert.ok(s.includes('"v":"clan"'));
});

test('nothing to show falls back to the hint', () => {
  assert.ok(json(lookupClansUi([], [], { checked: false })).includes('Search a clan by name.'));
  assert.ok(json(lookupPlayersUi(null, [], [])).includes('Search a player by name.'));
});

test('players before typing: your clan, then the top of Anvil, each opens the card', () => {
  const s = json(lookupPlayersUi('Iron Forge', [{ rsn: 'Forge Carol', value: '+4.1M xp', line: null }], [{ rsn: 'Zezima Jr', value: '+9M xp', line: 'Main' }]));
  assert.ok(s.indexOf('IRON FORGE THIS WEEK') < s.indexOf('TOP OF ANVIL THIS WEEK'));
  assert.ok(s.includes('"a":"lookup","rsn":"Forge Carol"'));
});

test('a clan card: you meet it, and Ask to join opens the site form', () => {
  const fit = checkFit({ accountType: 'ironman', totalLevel: 1874, ehp: null, skills: {}, kc: {}, hasStats: true }, ['ironman'], { minTotal: 1500 });
  const s = json(clanRecruitUi({ slug: 'lone-ashes', recruiting: true, mix: accountMix(['ironman']), reqLine: '1,500 total', fit, asked: false }));
  assert.ok(s.includes('You meet it'));
  assert.ok(s.includes('"a":"site","path":"/clans?ask=lone-ashes"'));
  const asked = json(clanRecruitUi({ slug: 'x', recruiting: true, mix: null, reqLine: null, fit: null, asked: true }));
  assert.ok(!asked.includes('Ask to join on Anvil'));
});
