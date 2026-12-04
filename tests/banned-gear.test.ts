// Banned gear on a tile (lib/gearRules `banned`, lib/bannedGear): the rule's shape, judging a fight
// on the ids the plugin reports (RuneLite's item variations), its words, the client's live check
// (fightLimits `bi`), the Coming soon gate, the classic form, and which items one pick bans.
import { test } from 'node:test';
import assert from 'node:assert/strict';

import { banFamily, bannedFamilies, pluginItemId, searchGear } from '@/lib/bannedGear';
import { MAX_BANNED_ITEMS, bannedGearWords, gearRulesSentence, hasGearRules, judgeGear, normalizeGearRules, type GearLookup } from '@/lib/gearRules';
import { tileComingSoonFeatures } from '@/lib/pluginFeatureGate';
import { classicHiddenSettings } from '@/lib/tileEditorClassic';
import type { TileConditions } from '@/lib/tileConditions';

const SLAYER_HELMET = 11864;
const SLAYER_HELMET_I = 25177;
const BLACK_SLAYER_HELMET_I = 25179;
const BLACK_MASK = 8915;
const WHIP = 4151;

const NAMES: Record<number, string> = { [SLAYER_HELMET]: 'Slayer helmet', [SLAYER_HELMET_I]: 'Slayer helmet (i)', [BLACK_SLAYER_HELMET_I]: 'Black slayer helmet (i)', [BLACK_MASK]: 'Black mask', 8901: 'Black mask (10)', [WHIP]: 'Abyssal whip' };
const look: GearLookup = { price: () => 1, name: (id) => NAMES[id], base: pluginItemId };
const fmt = (n: number) => `${n}`;

test('normalize keeps whole positive ids, once each, capped', () => {
  assert.deepEqual(normalizeGearRules({ banned: [SLAYER_HELMET_I, SLAYER_HELMET_I, -1, 0, 2.5, 'x', BLACK_MASK] }), { banned: [SLAYER_HELMET_I, BLACK_MASK] });
  assert.equal(normalizeGearRules({ banned: [] }), null);
  assert.equal(normalizeGearRules({ banned: 'nope' }), null);
  const many = Array.from({ length: 300 }, (_, i) => i + 1);
  assert.equal(normalizeGearRules({ banned: many })!.banned!.length, MAX_BANNED_ITEMS);
  assert.ok(hasGearRules({ banned: [WHIP] }));
  assert.ok(!hasGearRules({ banned: [] }));
});

test('a banned item worn refuses the fight and names it; not worn passes', () => {
  const rules = { banned: [WHIP] };
  const worn = judgeGear(rules, { g: [WHIP, 1] }, look, fmt);
  assert.equal(worn.ok, false);
  assert.deepEqual(worn.why, ["you wore Abyssal whip (it's banned on this tile)"]);
  assert.deepEqual(judgeGear(rules, { g: [1, 2] }, look, fmt), { ok: true, why: [], gp: 2 });
});

test("gear that wasn't seen is refused like every gear rule", () => {
  assert.deepEqual(judgeGear({ banned: [WHIP] }, null, look, fmt), { ok: false, why: ["your gear wasn't seen; update the Anvil plugin"], gp: 0 });
});

test('a banned Slayer helmet (i) refuses a fight the plugin reports as the plain Slayer helmet', () => {
  // The plugin sends every worn item through RuneLite's ItemVariationMapping: the imbued helmet arrives as 11864.
  assert.equal(pluginItemId(SLAYER_HELMET_I), SLAYER_HELMET);
  assert.equal(pluginItemId(BLACK_SLAYER_HELMET_I), SLAYER_HELMET);
  const v = judgeGear({ banned: [SLAYER_HELMET_I] }, { g: [SLAYER_HELMET] }, look, fmt);
  assert.equal(v.ok, false);
  assert.deepEqual(v.why, ["you wore Slayer helmet (it's banned on this tile)"]);
  // A raw id (an older or test client) is caught too.
  assert.equal(judgeGear({ banned: [SLAYER_HELMET_I] }, { g: [BLACK_SLAYER_HELMET_I] }, look, fmt).ok, false);
});

test('the words: one family by its plain name, two joined by "or", more counted', () => {
  const name = (id: number) => NAMES[id];
  assert.equal(bannedGearWords([SLAYER_HELMET, SLAYER_HELMET_I, BLACK_SLAYER_HELMET_I], name), 'no Slayer helmet');
  assert.equal(bannedGearWords([SLAYER_HELMET_I], name), 'no Slayer helmet (i)');
  assert.equal(bannedGearWords([SLAYER_HELMET, BLACK_MASK], name), 'no Slayer helmet or Black mask');
  assert.equal(bannedGearWords([SLAYER_HELMET, BLACK_MASK, WHIP], name), 'no banned gear (3 items)');
  assert.equal(bannedGearWords([SLAYER_HELMET]), 'no banned gear');
  assert.equal(gearRulesSentence({ noFood: true, banned: [WHIP] }, fmt, name), 'no food, no Abyssal whip');
  assert.ok(!gearRulesSentence({ banned: [WHIP] }, fmt, name).includes('·'));
});

test('the client is told the banned ids as the plugin reports them, and a ban alone sends a limit', async () => {
  const { buildRuleTable } = await import('@/lib/pluginFacts/rules');
  const t = buildRuleTable({
    trackedKills: [{ tileId: 5, label: 'Cerberus, no slayer helm', requiredAmount: 1, currentAmount: 0, targetNpcs: ['Cerberus'], conditions: { v: 1, gear: { banned: [SLAYER_HELMET_I, BLACK_SLAYER_HELMET_I, BLACK_MASK] } } as TileConditions }],
  });
  assert.equal(t.enc, true);
  assert.equal(t.lim?.length, 1);
  assert.deepEqual(t.lim![0].bi, [SLAYER_HELMET, 8901]);
});

test('a ban is a gear limit: Coming soon gate and the classic form', () => {
  assert.deepEqual(tileComingSoonFeatures({ tileType: 'kill', conditions: { v: 1, gear: { banned: [WHIP] } } as TileConditions }, '1.17.0'), ['limits']);
  assert.deepEqual(classicHiddenSettings({ tileType: 'kill', compete: null, firstOnly: false, conditions: JSON.stringify({ v: 1, gear: { banned: [WHIP] } }) }), ['Limits']);
});

test('picking Slayer helmet (i) bans every slayer helmet, imbued or not, and nothing else', () => {
  const fam = banFamily(SLAYER_HELMET_I);
  const names = fam.items.map((i) => i.name);
  assert.equal(fam.name, 'Slayer helmet');
  for (const n of ['Slayer helmet', 'Slayer helmet (i)', 'Black slayer helmet', 'Black slayer helmet (i)', 'Hydra slayer helmet', 'Twisted slayer helmet (i)', 'Tztok slayer helmet (i)']) assert.ok(names.includes(n), n);
  assert.ok(names.every((n) => /slayer helmet/i.test(n)), names.join(', '));
  assert.ok(!names.includes('Black mask'));
  assert.ok(!names.some((n) => /^(helm of neitiznot|nose peg|earmuffs)/i.test(n)));
  // All of them reach the plugin as one id.
  assert.deepEqual([...new Set(fam.items.map((i) => i.base))], [SLAYER_HELMET]);
});

test('a Black mask is its own family, and saved bans sort back into families', () => {
  const mask = banFamily(BLACK_MASK).items.map((i) => i.name);
  assert.ok(mask.includes('Black mask') && mask.includes('Black mask (i)'));
  assert.ok(!mask.some((n) => /slayer helmet/i.test(n)));
  const fams = bannedFamilies([SLAYER_HELMET_I, BLACK_SLAYER_HELMET_I, BLACK_MASK]);
  assert.deepEqual(fams.map((f) => f.name), ['Slayer helmet', 'Black mask']);
  // A whip's kits are its family; a different weapon is not.
  const whip = banFamily(WHIP).items.map((i) => i.name);
  assert.ok(whip.includes('Volcanic abyssal whip'));
  assert.ok(!whip.includes('Abyssal tentacle'));
  assert.equal(searchGear('slayer helmet (i)', 1)[0].name, 'Slayer helmet (i)');
});
