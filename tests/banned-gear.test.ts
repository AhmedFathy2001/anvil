// Banned items on a tile (lib/gearRules `banned`, lib/bannedGear): the rule's shape, judging a fight
// on the ids the plugin reports (RuneLite's item variations) across gear, supplies, bites and sips,
// its words, the client's live check (fightLimits `bi`), the Coming soon gate, the classic form, and
// which items one pick bans (gear families, potion doses).
import { test } from 'node:test';
import assert from 'node:assert/strict';

import { banFamily, bannedFamilies, pluginItemId, searchGear, searchItems } from '@/lib/bannedGear';
import { MAX_BANNED_ITEMS, bannedGearWords, gearRulesSentence, hasGearRules, judgeGear, normalizeGearRules, type GearLookup } from '@/lib/gearRules';
import { tileComingSoonFeatures } from '@/lib/pluginFeatureGate';
import { classicHiddenSettings } from '@/lib/tileEditorClassic';
import type { TileConditions } from '@/lib/tileConditions';

const SLAYER_HELMET = 11864;
const SLAYER_HELMET_I = 25177;
const BLACK_SLAYER_HELMET_I = 25179;
const BLACK_MASK = 8915;
const WHIP = 4151;
const STAMINA_4 = 12625;
const STAMINA_3 = 12627;
const STAMINA_2 = 12629;
const STAMINA_1 = 12631;
const VARROCK_TELEPORT = 8007;
const SHARK = 385;

const NAMES: Record<number, string> = { [SLAYER_HELMET]: 'Slayer helmet', [SLAYER_HELMET_I]: 'Slayer helmet (i)', [BLACK_SLAYER_HELMET_I]: 'Black slayer helmet (i)', [BLACK_MASK]: 'Black mask', 8901: 'Black mask (10)', [WHIP]: 'Abyssal whip', [STAMINA_4]: 'Stamina potion(4)', [STAMINA_3]: 'Stamina potion(3)', [STAMINA_2]: 'Stamina potion(2)', [STAMINA_1]: 'Stamina potion(1)', [VARROCK_TELEPORT]: 'Varrock teleport', [SHARK]: 'Shark' };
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
  assert.deepEqual(worn.why, ["you had Abyssal whip (it's banned on this tile)"]);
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
  assert.deepEqual(v.why, ["you had Slayer helmet (it's banned on this tile)"]);
  // A raw id (an older or test client) is caught too.
  assert.equal(judgeGear({ banned: [SLAYER_HELMET_I] }, { g: [BLACK_SLAYER_HELMET_I] }, look, fmt).ok, false);
});

test('the words: one family by its plain name, two joined by "or", more counted', () => {
  const name = (id: number) => NAMES[id];
  assert.equal(bannedGearWords([SLAYER_HELMET, SLAYER_HELMET_I, BLACK_SLAYER_HELMET_I], name), 'no Slayer helmet');
  assert.equal(bannedGearWords([SLAYER_HELMET_I], name), 'no Slayer helmet (i)');
  assert.equal(bannedGearWords([SLAYER_HELMET, BLACK_MASK], name), 'no Slayer helmet or Black mask');
  assert.equal(bannedGearWords([SLAYER_HELMET, BLACK_MASK, WHIP], name), 'no banned items (3 kinds)');
  assert.equal(bannedGearWords([SLAYER_HELMET]), 'no banned items');
  // A potion is said once, without its doses.
  assert.equal(bannedGearWords([STAMINA_4, STAMINA_3, STAMINA_2, STAMINA_1], name), 'no Stamina potion');
  assert.equal(bannedGearWords([STAMINA_4, VARROCK_TELEPORT], name), 'no Stamina potion or Varrock teleport');
  assert.equal(bannedGearWords([BLACK_MASK, 8901], name), 'no Black mask');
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

test('a Stamina potion sip is refused by name, whichever dose was banned or drunk', () => {
  // Sips arrive as the canonical id (unmapped); the ban was picked as the (4).
  const v = judgeGear({ banned: [STAMINA_4] }, { g: [WHIP], d: [STAMINA_3] }, look, fmt);
  assert.equal(v.ok, false);
  assert.deepEqual(v.why, ["you drank Stamina potion (it's banned on this tile)"]);
  // Banned as the (1), drunk as the (3): one family on the plugin's ids.
  assert.equal(judgeGear({ banned: [STAMINA_1] }, { g: [], d: [STAMINA_3] }, look, fmt).ok, false);
  // Drinking something else is fine.
  assert.equal(judgeGear({ banned: [STAMINA_4] }, { g: [], d: [2434] }, look, fmt).ok, true);
});

test('a banned item carried as a supply refuses the fight', () => {
  // Supplies are reported mapped: any stamina dose arrives as the (4).
  const v = judgeGear({ banned: [STAMINA_2] }, { g: [WHIP], s: [SHARK, STAMINA_4] }, look, fmt);
  assert.deepEqual(v, { ok: false, why: ["you had Stamina potion (it's banned on this tile)"], gp: 1 });
  const tab = judgeGear({ banned: [VARROCK_TELEPORT] }, { g: [WHIP], s: [VARROCK_TELEPORT] }, look, fmt);
  assert.deepEqual(tab.why, ["you had Varrock teleport (it's banned on this tile)"]);
  assert.equal(judgeGear({ banned: [VARROCK_TELEPORT] }, { g: [WHIP], s: [SHARK] }, look, fmt).ok, true);
});

test('a banned food eaten is named as eaten', () => {
  const v = judgeGear({ banned: [SHARK] }, { g: [], e: [SHARK] }, look, fmt);
  assert.deepEqual(v.why, ["you ate Shark (it's banned on this tile)"]);
});

test('picking Stamina potion(4) bans every dose as one plugin id, and the client is told it', async () => {
  const fam = banFamily(STAMINA_4, (id) => NAMES[id]);
  assert.equal(fam.name, 'Stamina potion');
  const ids = fam.items.map((i) => i.id);
  for (const id of [STAMINA_4, STAMINA_3, STAMINA_2, STAMINA_1]) assert.ok(ids.includes(id), String(id));
  assert.deepEqual([...new Set(fam.items.map((i) => i.base))], [STAMINA_4]);
  assert.deepEqual(fam.items.filter((i) => i.id < 20000).map((i) => i.name), ['Stamina potion(4)', 'Stamina potion(3)', 'Stamina potion(2)', 'Stamina potion(1)']);
  // A dose no list names takes a named dose's name, never "Item 123".
  assert.ok(fam.items.every((i) => /^Stamina potion\(\d\)$/.test(i.name)), fam.items.map((i) => i.name).join(', '));
  // Picking another dose is the same family.
  assert.deepEqual(banFamily(STAMINA_2, (id) => NAMES[id]).items.map((i) => i.id).sort(), [...ids].sort());
  assert.deepEqual(bannedFamilies([...ids, VARROCK_TELEPORT], (id) => NAMES[id]).map((f) => f.name), ['Stamina potion', 'Varrock teleport']);
  const { buildRuleTable } = await import('@/lib/pluginFacts/rules');
  const t = buildRuleTable({
    trackedKills: [{ tileId: 6, label: 'Zulrah, no stams', requiredAmount: 1, currentAmount: 0, targetNpcs: ['Zulrah'], conditions: { v: 1, gear: { banned: [...ids, VARROCK_TELEPORT] } } as TileConditions }],
  });
  assert.deepEqual(t.lim![0].bi, [STAMINA_4, VARROCK_TELEPORT]);
});

test('search covers every item, one hit per plugin id, gear by its gear id', () => {
  const all = [
    { id: STAMINA_4, name: 'Stamina potion(4)' },
    { id: STAMINA_3, name: 'Stamina potion(3)' },
    { id: STAMINA_2, name: 'Stamina potion(2)' },
    { id: STAMINA_1, name: 'Stamina potion(1)' },
    { id: VARROCK_TELEPORT, name: 'Varrock teleport' },
    { id: 999_999, name: 'Slayer helmet (i)' },
  ];
  const stams = searchItems(all, 'stamina potion');
  assert.equal(stams.filter((h) => /^Stamina potion/.test(h.name)).length, 1);
  assert.deepEqual(searchItems(all, 'varrock tele', 1), [{ id: VARROCK_TELEPORT, name: 'Varrock teleport' }]);
  assert.equal(pluginItemId(searchItems(all, 'slayer helmet (i)', 1)[0].id), SLAYER_HELMET);
  assert.notEqual(searchItems(all, 'slayer helmet (i)', 1)[0].id, 999_999);
  // The full list down: gear still searches.
  assert.equal(searchItems([], 'slayer helmet (i)', 1)[0].name, 'Slayer helmet (i)');
});
