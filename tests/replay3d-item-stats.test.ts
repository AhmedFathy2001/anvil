import { test } from 'node:test';
import assert from 'node:assert/strict';

import '../src/lib/replay3d/overlays/catalog.ts';
import { parsePluginSettings } from '../src/lib/replay3d/overlays/parse.ts';
import {
  BETTER_CAPPED,
  BETTER_UNCAPPED,
  ITEM_STAT_DEFAULTS,
  NO_CHANGE,
  WORSE,
  durationText,
  food,
  itemStatTimeline,
  itemStatTooltips,
  perc,
  range,
  rangeText,
  statChangeLine,
  type StatSource,
} from '../src/lib/replay3d/overlays/itemStats.ts';
import { hoveredItemTooltips, itemStatChanges } from '../src/lib/replay3d/overlays/itemStatsTable.ts';
import { tooltipLines, tooltipStack } from '../src/lib/replay3d/overlays/tooltip.ts';

const DIVINE_SUPER_COMBAT_3 = 23688;
const SHARK = 385;
const SUPER_RESTORE_4 = 3024;
const SARADOMIN_BREW_4 = 6685;
const STAMINA_4 = 12625;
const ANTIVENOM_PLUS_4 = 12913;
const ANTIPOISON_4 = 2446;

/** Levels: all 99 real, boosted as given (Skill index to level). */
function src(boosted: Record<number, number> = {}, extra: Partial<StatSource> = {}): StatSource {
  const b = new Array(24).fill(99);
  for (const [k, v] of Object.entries(boosted)) b[Number(k)] = v;
  return { boosted: b, real: new Array(24).fill(99), energy: 50, worn: new Array(14).fill(-1), inv: new Array(28).fill(-1), ...extra };
}
const tips = (id: number, s: StatSource, set = ITEM_STAT_DEFAULTS) => itemStatTooltips(set, id, s, itemStatChanges());

test('DeltaPercentage: a share of the level, truncated, plus or minus the flat amount', () => {
  assert.equal(perc(0.15, 5)(99), 19);
  assert.equal(perc(0.1, 3)(75), 10);
  assert.equal(perc(0.1, -2)(99), -11);
  assert.equal(perc(0, 8)(99), 8);
});

test('divine super combat drunk while boosted: capped boosts show +0, hitpoints -10 (the recorded client)', () => {
  // Attack, strength and defence at 118 (99 + 19), hitpoints 50.
  const s = src({ 0: 118, 1: 118, 2: 118, 3: 50 });
  assert.deepEqual(tips(DIVINE_SUPER_COMBAT_3, s), [
    ['<col=eeeeee>+0 (118) Attack', '<col=eeeeee>+0 (118) Strength', '<col=eeeeee>+0 (118) Defence', '<col=ee3333>-10 (40) Hitpoints'].join('</br>'),
  ]);
});

test('super combat from base levels is uncapped; partly boosted is capped', () => {
  const changes = itemStatChanges().get(DIVINE_SUPER_COMBAT_3)!.calculate(src({ 1: 110 }));
  assert.deepEqual(changes.map((c) => [c.stat.name, c.relative, c.theoretical, c.absolute, c.positivity]), [
    ['Attack', 19, 19, 118, BETTER_UNCAPPED],
    ['Strength', 19, 19, 118, BETTER_UNCAPPED],
    ['Defence', 8, 19, 118, BETTER_CAPPED],
    ['Hitpoints', -10, -10, 89, WORSE],
  ]);
});

test('food heals to the real level, never past it', () => {
  assert.deepEqual(tips(SHARK, src({ 3: 70 })), ['<col=33ee33>+20 (90) Hitpoints']);
  assert.deepEqual(tips(SHARK, src({ 3: 90 })), ['<col=eeee33>+9 (99) Hitpoints']);
  assert.deepEqual(tips(SHARK, src()), ['<col=eeeeee>+0 (99) Hitpoints']);
  // Sunlight cuffs (worn) double healing.
  const cuffs = new Array(14).fill(-1);
  cuffs[9] = 30386;
  assert.equal(food(20).effect(src({ 3: 40 }, { worn: cuffs })).relative, 40);
});

test('super restore lists prayer, then only the stats below their level', () => {
  const lines = tips(SUPER_RESTORE_4, src({ 5: 50, 0: 80, 16: 90 }))[0].split('</br>');
  // Prayer: 99 * .25 + 8 = 32; attack 99 * .25 + 8 = 32 (capped at 99); agility likewise.
  assert.deepEqual(lines, ['<col=33ee33>+32 (82) Prayer', '<col=eeee33>+19 (99) Attack', '<col=eeee33>+9 (99) Agility']);
  // A holy wrench in the inventory adds 2%.
  const inv = new Array(28).fill(-1);
  inv[3] = 6714;
  assert.equal(tips(SUPER_RESTORE_4, src({ 5: 1 }, { inv }))[0].split('</br>')[0], '<col=33ee33>+34 (35) Prayer');
});

test('saradomin brew boosts hitpoints and defence, drains the rest from current levels', () => {
  const lines = tips(SARADOMIN_BREW_4, src())[0].split('</br>');
  assert.deepEqual(lines, [
    '<col=33ee33>+16 (115) Hitpoints',
    '<col=33ee33>+21 (120) Defence',
    '<col=ee3333>-11 (88) Attack',
    '<col=ee3333>-11 (88) Strength',
    '<col=ee3333>-11 (88) Ranged',
    '<col=ee3333>-11 (88) Magic',
  ]);
});

test('stamina potion restores run energy, twice with the ring of endurance', () => {
  assert.deepEqual(tips(STAMINA_4, src()), ['<col=33ee33>+20 (70) Run Energy']);
  const worn = new Array(14).fill(-1);
  worn[12] = 24736;
  assert.deepEqual(tips(STAMINA_4, src({}, { worn })), ['<col=33ee33>+40 (90) Run Energy']);
});

test('range boosts show both ends', () => {
  assert.equal(rangeText(5, 7), '+5~7');
  assert.equal(rangeText(-3, 3), '±3');
  assert.equal(rangeText(-5, -2), '-5~2');
  assert.equal(rangeText(-2, 4), '-2~+4');
  assert.equal(rangeText(4, 4), '+4');
  const r = range(food(5), food(7)).effect(src({ 3: 50 }));
  assert.equal(statChangeLine(ITEM_STAT_DEFAULTS, r), '<col=33ee33>+5~7 (57) Hitpoints');
});

test('relative, theoretical and absolute switches', () => {
  const ch = itemStatChanges().get(DIVINE_SUPER_COMBAT_3)!.calculate(src({ 0: 118 }))[0];
  const set = (o: Partial<typeof ITEM_STAT_DEFAULTS>) => ({ ...ITEM_STAT_DEFAULTS, ...o });
  assert.equal(statChangeLine(set({ theoretical: true }), ch), '<col=eeeeee>+0/+19 (118) Attack');
  assert.equal(statChangeLine(set({ relative: false, theoretical: true }), ch), '<col=eeeeee>+19 (118) Attack');
  assert.equal(statChangeLine(set({ absolute: false }), ch), '<col=eeeeee>+0 Attack');
  assert.equal(statChangeLine(set({ relative: false }), ch), '<col=eeeeee>118 Attack');
  assert.deepEqual(tips(DIVINE_SUPER_COMBAT_3, src(), set({ relative: false, absolute: false })), []);
  assert.deepEqual(tips(DIVINE_SUPER_COMBAT_3, src(), set({ consumable: false })), []);
});

test('potion durations', () => {
  assert.equal(durationText(ANTIPOISON_4), 'Duration: 1:30');
  assert.equal(durationText(ANTIVENOM_PLUS_4), 'Anti-venom: 3:00</br>Anti-poison: 15:00');
  assert.equal(durationText(12905), 'Anti-venom: 0:18~0:36</br>Anti-poison: 12:00');
  assert.equal(durationText(SHARK), null);
  assert.deepEqual(tips(ANTIPOISON_4, src()), ['Duration: 1:30']);
});

test('the table covers the combat potions, restores, brews and food', () => {
  const t = itemStatChanges();
  for (const id of [2436, 2440, 2442, 12695, 23685, 23688, 23691, 23694, 2434, 139, 3024, 6685, 12625, 385, 391, 13441, 11936, 3144, 22461, 20724]) assert.ok(t.has(id), `item ${id}`);
  assert.ok(t.size > 600);
});

test('settings read from the recording, defaults otherwise', () => {
  assert.equal(parsePluginSettings({ runelite: 'on' }).itemStats ?? null, null);
  assert.deepEqual(parsePluginSettings({ itemstat: 'on' }).itemStats, ITEM_STAT_DEFAULTS);
  const s = parsePluginSettings({ itemstat: 'on', 'itemstat.theoretical': 'true', 'itemstat.absolute': 'false', 'itemstat.colorWorse': String(0xff112233 | 0) }).itemStats!;
  assert.equal(s.theoretical, true);
  assert.equal(s.absolute, false);
  assert.equal(s.colours[WORSE] >>> 0, 0xff112233);
  assert.equal(s.colours[NO_CHANGE], ITEM_STAT_DEFAULTS.colours[NO_CHANGE]);
});

test('the hovered item and levels carry from the tick they change on', () => {
  const lv = [...new Array(24).fill(99), ...new Array(24).fill(99)];
  const f = (ui: Record<string, unknown> | null) => [0, 0, [], [], 0, ui ?? undefined, 0];
  const tl = itemStatTimeline([f({ lv }), f({ hi: DIVINE_SUPER_COMBAT_3 }), f(null), f({ hi: -1 })]);
  assert.deepEqual(tl.map((t) => t.hovered), [-1, DIVINE_SUPER_COMBAT_3, DIVINE_SUPER_COMBAT_3, -1]);
  assert.equal(tl[2].levels, lv);
  const items = (n: number) => new Array(n).fill({ id: -1 });
  assert.equal(hoveredItemTooltips(ITEM_STAT_DEFAULTS, tl[2], 100, items(14), items(28), false).length, 1);
  assert.deepEqual(hoveredItemTooltips(ITEM_STAT_DEFAULTS, tl[2], 100, items(14), items(28), true), []);
  assert.deepEqual(hoveredItemTooltips(ITEM_STAT_DEFAULTS, tl[3], 100, items(14), items(28), false), []);
  assert.deepEqual(hoveredItemTooltips(null, tl[2], 100, items(14), items(28), false), []);
});

test('tooltips stack under the mouse 2 px apart, the stack kept on the canvas', () => {
  assert.deepEqual(tooltipLines('a</br>b</br>'), ['a', 'b']);
  const st = tooltipStack([[100, 1], [80, 4]], 300, 100, [765, 503], false);
  assert.deepEqual(st, { x: 300, y: 124, w: 108, h: 20 + 2 + 56, boxes: [{ y: 0, w: 108, h: 20 }, { y: 22, w: 88, h: 56 }] });
  // Near the right and bottom edges: moved in by the whole stack.
  const edge = tooltipStack([[100, 1], [80, 4]], 700, 480, [765, 503], false);
  assert.equal(edge.x, 765 - 108);
  assert.equal(edge.y, 503 - 80);
  // Above the cursor: the whole stack above.
  assert.equal(tooltipStack([[100, 1], [80, 4]], 300, 100, [765, 503], true).y, 100 - 80);
});
