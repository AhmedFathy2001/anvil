// Run: npx tsx --test tests/replay3d-runelite-extras.test.ts (pure: no database, no cache on disk).
import { test } from 'node:test';
import assert from 'node:assert/strict';

import { CHARGE_TYPES, FIXED_CHARGES, STORED_CHARGES } from '../src/lib/replay3d/overlays/itemCharges.ts';
import { barAnchor, parsePluginSettings, type StatusBars } from '../src/lib/replay3d/overlays/parse.ts';
import { hudObjIds, RUNE_ITEMS } from '../src/lib/replay3d/hud/plan.ts';
import { barColour, barFill, barRects, barsShown, barValue, chargeText, drawItemExtras, drawStatusBars, hudExtrasTimeline, outlinePixels, pouchAmount, pouchLayout, pouchRunes, shrinkIcon, type ExtrasAssets } from '../src/lib/replay3d/hud/runelite.ts';
import { applyHudPatch, EMPTY_HUD, parseOrbs, parseRunePouch } from '../src/lib/replay3d/hud/state.ts';
import { Surface } from '../src/lib/replay3d/hud/surface.ts';

const TELEPORT = CHARGE_TYPES.findIndex(([k]) => k === 'showTeleportCharges');
const POTION = CHARGE_TYPES.findIndex(([k]) => k === 'showPotionDoseCount');

test('item charges table: mirrors the client (types, defaults, fixed and stored items)', () => {
  assert.equal(CHARGE_TYPES.length, 21);
  // Potion doses are the one type off by default.
  assert.deepEqual(
    CHARGE_TYPES.filter(([, on]) => !on).map(([k]) => k),
    ['showPotionDoseCount'],
  );
  assert.deepEqual(FIXED_CHARGES.get(3853), [TELEPORT, 8]); // Games necklace(8)
  assert.deepEqual(FIXED_CHARGES.get(2434), [POTION, 4]); // Prayer potion(4)
  assert.deepEqual(STORED_CHARGES.get(21143), ['dodgyNecklace', CHARGE_TYPES.findIndex(([k]) => k === 'showDodgyCount')]);
  assert.equal(STORED_CHARGES.get(13660)?.[0], 'chronicle');
});

test("Item Charges Improved (hub): its potion doses show even with the core plugin off; only them", () => {
  const s = parsePluginSettings({ 'tictac7x-charges': 'on' });
  assert.equal(s.charges!.shown[POTION], true);
  assert.equal(s.charges!.shown[TELEPORT], false);
  const both = parsePluginSettings({ 'tictac7x-charges': 'on', itemCharge: 'on' });
  assert.equal(both.charges!.shown[POTION], true);
  assert.equal(both.charges!.shown[TELEPORT], true);
  assert.equal(parsePluginSettings({ 'tictac7x-charges': 'off' }).charges, null);
});

test('settings: absent plugins draw nothing, defaults fill in what was not stored', () => {
  const none = parsePluginSettings({ groundMarker: 'on' });
  assert.equal(none.tags, null);
  assert.equal(none.charges, null);
  assert.equal(none.pouch, null);
  assert.equal(none.bars, null);
  const s = parsePluginSettings({ inventorytags: 'on', itemCharge: 'on', runepouch: 'on', statusbars: 'on' });
  assert.deepEqual({ ...s.tags, colours: [...s.tags!.colours] }, { colours: [], outline: true, underline: false, fill: false, fillAlpha: 50 });
  assert.equal(s.charges!.shown[POTION], false);
  assert.equal(s.charges!.shown[TELEPORT], true);
  assert.equal(s.charges!.veryLow, 1);
  assert.equal(s.charges!.low, 2);
  assert.equal(s.charges!.veryLowColour, 0xffff0000);
  assert.equal(s.charges!.lowColour, 0xffffff00);
  assert.deepEqual(s.pouch, { colour: 0xffffff00, mode: 'BOTH' });
  assert.deepEqual(s.bars, { left: 'HITPOINTS', right: 'PRAYER', counter: false, icons: true, restore: true, hideAfter: 0, width: 20, anchor: null });
});

test('settings: tags, charges and bars read and clamped; junk ignored', () => {
  const s = parsePluginSettings({
    inventorytags: 'on',
    'inventorytags.tag_4151': '{"color":"#FFFF0000"}',
    'inventorytags.tag_11802': '{"color":"#8000FF00"}',
    'inventorytags.tag_1': '{"nocolor":1}',
    'inventorytags.tag_2': 'not json',
    'inventorytags.tag_abc': '{"color":"#FFFF0000"}',
    'inventorytags.migrated': '1',
    'inventorytags.showTagFill': 'true',
    'inventorytags.fillOpacity': '9999',
    itemCharge: 'on',
    'itemCharge.showPotionDoseCount': 'true',
    'itemCharge.dodgyNecklace': '7',
    'itemCharge.bindingNecklace': 'lots',
    'itemCharge.lowWarningColor': '-16711936',
    runepouch: 'on',
    'runepouch.runePouchOverlayMode': 'NOPE',
    statusbars: 'on',
    'statusbars.leftBarMode': 'SPECIAL_ATTACK',
    'statusbars.rightBarMode': 'BOGUS',
    'statusbars.barWidth': '400',
    'statusbars.hideAfterCombatDelay': '-5',
    sb: '1500,600,190,10551369',
  });
  assert.deepEqual([...s.tags!.colours], [
    [4151, 0xffff0000],
    [11802, 0x8000ff00],
  ]);
  assert.equal(s.tags!.fill, true);
  assert.equal(s.tags!.fillAlpha, 255);
  assert.equal(s.charges!.shown[POTION], true);
  assert.deepEqual([...s.charges!.stored], [['dodgyNecklace', 7]]);
  assert.equal(s.charges!.lowColour, 0xff00ff00);
  assert.equal(s.pouch!.mode, 'BOTH');
  assert.equal(s.bars!.left, 'SPECIAL_ATTACK');
  assert.equal(s.bars!.right, 'PRAYER');
  assert.equal(s.bars!.width, 40);
  assert.equal(s.bars!.hideAfter, 0);
  assert.deepEqual(s.bars!.anchor, { x: 1500, y: 600, w: 190, widget: 10551369 });
});

test('bar anchor: only the known widgets, sane numbers', () => {
  assert.equal(barAnchor('1,2,3,4'), null);
  assert.equal(barAnchor('1,2,3'), null);
  assert.equal(barAnchor('1e3,2,3,10551369'), null);
  assert.equal(barAnchor('99999,2,3,10551369'), null);
  assert.deepEqual(barAnchor('-4,2,0,983043'), { x: -4, y: 2, w: 0, widget: 983043 });
  assert.equal(barAnchor(undefined), null);
});

test('tags: capped', () => {
  const rl: Record<string, string> = { inventorytags: 'on' };
  for (let i = 0; i < 2500; i++) rl[`inventorytags.tag_${i}`] = '{"color":"#FFFF0000"}';
  assert.equal(parsePluginSettings(rl).tags!.colours.size, 2000);
});

test('charges: text and warning colours, unknown stored charges as a red "?"', () => {
  const c = parsePluginSettings({ itemCharge: 'on', 'itemCharge.showPotionDoseCount': 'true', 'itemCharge.dodgyNecklace': '2' }).charges!;
  assert.deepEqual(chargeText(c, 3853), { text: '8', colour: 0xffffffff });
  assert.deepEqual(chargeText(c, 21143), { text: '2', colour: 0xffffff00 });
  assert.deepEqual(chargeText(c, 5521), { text: '?', colour: 0xffff0000 });
  assert.equal(chargeText(c, 4151), null);
  const off = parsePluginSettings({ itemCharge: 'on' }).charges!;
  assert.equal(chargeText(off, 2434), null);
  assert.equal(chargeText(c, 2434)?.text, '4');
});

test('rune pouch: varbits parsed, runes listed in slot order', () => {
  assert.equal(parseRunePouch([1, 2, 3]), null);
  assert.equal(parseRunePouch([1, 2, 3, 0, 0, 0, 10, 20, 30, 0, 0, 'x']), null);
  assert.deepEqual(parseRunePouch([1, 999, -3, 0, 0, 0, 10, 20, -5, 0, 0, 1e12]), [1, 255, 0, 0, 0, 0, 10, 20, 0, 0, 0, 2147483647]);
  assert.deepEqual(pouchRunes([8, 0, 14, 0, 0, 99, 500, 7, 1200, 0, 0, 3]), [
    [565, 500],
    [9075, 1200],
  ]);
  assert.equal(RUNE_ITEMS[23], 30843);
  assert.equal(pouchAmount(999), '999');
  assert.equal(pouchAmount(16_000), '16k');
  assert.equal(pouchAmount(1999), '1k');
});

test('rune pouch layout: a list for up to three, a grid for more', () => {
  const list = pouchLayout(100, 200, [
    [565, 500],
    [9075, 12_345],
  ]);
  assert.deepEqual(list, [
    { kind: 'list', item: 565, icon: [99, 199], text: '500', at: [111, 212] },
    { kind: 'list', item: 9075, icon: [99, 211], text: '12k', at: [111, 223] },
  ]);
  const four = pouchLayout(100, 200, [
    [556, 50],
    [555, 1500],
    [557, 20_000],
    [554, 999],
  ]);
  assert.deepEqual(
    four.map((p) => (p.kind === 'grid' ? [p.icon, p.bar] : null)),
    [
      [[102, 205], { x: 113, y: 216, h: 0, colour: 0xff0000 }],
      [[117, 205], { x: 128, y: 215, h: 1, colour: 0x00ff00 }],
      [[102, 218], { x: 113, y: 219, h: 10, colour: 0x00ff00 }],
      [[117, 218], { x: 128, y: 220, h: 9, colour: 0xff0000 }],
    ],
  );
  const six = pouchLayout(0, 0, Array.from({ length: 6 }, () => [556, 100] as [number, number]));
  assert.deepEqual(
    six.map((p) => p.icon),
    [
      [2, -1],
      [17, -1],
      [2, 10],
      [17, 10],
      [2, 21],
      [17, 21],
    ],
  );
});

test('status bars: places, fill, colours', () => {
  assert.deepEqual(barRects({ x: 1000, y: 500, w: 190, widget: 10551369 }, 30), { left: { x: 980, y: 504, w: 20, h: 252 }, right: { x: 1190, y: 504, w: 20, h: 252 } });
  assert.deepEqual(barRects({ x: 1000, y: 500, w: 190, widget: 10747974 }, 30), { left: { x: 929, y: 500, w: 30, h: 272 }, right: { x: 965, y: 500, w: 30, h: 272 } });
  assert.deepEqual(barRects({ x: 1000, y: 500, w: 190, widget: 10747974 }, 20), { left: { x: 949, y: 500, w: 20, h: 272 }, right: { x: 975, y: 500, w: 20, h: 272 } });
  assert.equal(barFill(99, 99, 252), 252);
  assert.equal(barFill(120, 99, 252), 252);
  assert.equal(barFill(50, 99, 252), 127);
  assert.equal(barFill(0, 0, 252), 0);
  const o = parseOrbs([50, 99, 40, 70, 64, 100])!;
  assert.deepEqual(barValue('HITPOINTS', o), [50, 99]);
  assert.deepEqual(barValue('RUN_ENERGY', o), [64, 100]);
  assert.equal(barValue('WARMTH', o), null);
  assert.deepEqual(barColour('HITPOINTS', o, false), [0xe12300, 125]);
  assert.deepEqual(barColour('HITPOINTS', parseOrbs([1, 1, 1, 1, 1, 1, 5]), false), [0x009100, 150]);
  assert.deepEqual(barColour('HITPOINTS', parseOrbs([1, 1, 1, 1, 1, 1, 1_000_000]), false), [0x004100, 150]);
  assert.deepEqual(barColour('PRAYER', o, true), [0x39ffba, 225]);
  assert.deepEqual(barColour('PRAYER', o, false), [0x32c8c8, 175]);
  assert.deepEqual(barColour('SPECIAL_ATTACK', o, false), [0x039900, 195]);
  const b = { hideAfter: 5, anchor: { x: 0, y: 0, w: 1, widget: 983043 } } as StatusBars;
  assert.equal(barsShown(b, 4), true);
  assert.equal(barsShown(b, 5), false);
  assert.equal(barsShown({ ...b, hideAfter: 0 }, Infinity), true);
  assert.equal(barsShown({ ...b, anchor: null }, 0), false);
});

test('orbs: the poison varp is optional', () => {
  assert.equal(parseOrbs([1, 2, 3, 4, 5, 6])!.poison, undefined);
  assert.equal(parseOrbs([1, 2, 3, 4, 5, 6, 7])!.poison, 7);
});

test('state: the rune pouch is kept per tick, unchanged values keep their array', () => {
  const a = applyHudPatch(EMPTY_HUD, { rp: [1, 0, 0, 0, 0, 0, 100, 0, 0, 0, 0, 0] } as never);
  assert.deepEqual(a.rp, [1, 0, 0, 0, 0, 0, 100, 0, 0, 0, 0, 0]);
  const b = applyHudPatch(a, { rp: [1, 0, 0, 0, 0, 0, 100, 0, 0, 0, 0, 0] } as never);
  assert.equal(b.rp, a.rp);
  assert.equal(applyHudPatch(a, { rp: 'junk' } as never).rp, null);
});

test('prefetch: the pouch runes are fetched with the items', () => {
  const ids = hudObjIds([[0, 0, [], [], [], { rp: [8, 14, 99, 0, 0, 0, 1, 1, 1, 0, 0, 0] }]]);
  assert.deepEqual(ids.sort(), [565, 9075]);
});

test('extras timeline: none without the plugins, hits counted from the player', () => {
  assert.equal(hudExtrasTimeline([[0, 0, [], [], [], { rl: { groundMarker: 'on' } }]]), null);
  const frames = [
    [0, 0, [], [], [], { rl: { statusbars: 'on' } }],
    [0, 0, [], [['me', 3, 1]], [], {}],
    [0, 0, [], [['n1', 3, 1]], [], {}],
    [0, 0, [], [], [], {}],
  ];
  const tl = hudExtrasTimeline(frames)!;
  assert.deepEqual(
    tl.map((e) => e.sinceHit),
    [Infinity, 0, 1, 2],
  );
});

test('icon helpers: outline ring and shrunk icon', () => {
  const p = { width: 4, height: 4, pixels: new Int32Array(16) };
  p.pixels[5] = 0xff0000;
  assert.deepEqual(outlinePixels(p).sort((a, b) => a - b), [1, 4, 6, 9]);
  const s = shrinkIcon(p, 2);
  assert.equal(s.width, 2);
  assert.ok(s.rgba.some((v, i) => i % 4 === 3 && v > 0));
});

/** Assets for drawing without a cache: a 2x2 icon at the slot's corner, a font whose glyphs are 1 pixel. */
function fakeAssets(): ExtrasAssets & { texts: [string, number, number, number][] } {
  const icon = { width: 36, height: 32, pixels: new Int32Array(36 * 32) };
  icon.pixels[1 * 36 + 1] = 0x123456;
  icon.pixels[1 * 36 + 2] = 0x123456;
  const texts: [string, number, number, number][] = [];
  return {
    texts,
    font: () => ({ draw: (_s, text, x, y, rgb) => void texts.push([text, x, y, rgb]), width: (t) => t.length * 5 }),
    sprite: () => undefined,
    icon: () => icon,
    bareIcon: () => icon,
  };
}

test('drawing: tag outline, underline and charges land where RuneLite puts them', () => {
  const ex = {
    settings: parsePluginSettings({ inventorytags: 'on', 'inventorytags.tag_3853': '{"color":"#FFFF0000"}', 'inventorytags.showTagUnderline': 'true', itemCharge: 'on' }),
    sinceHit: Infinity,
  };
  const sf = new Surface(80, 80);
  const a = fakeAssets();
  drawItemExtras(sf, a, ex, EMPTY_HUD, 149, 3853, 1, 10, 10);
  const px = (x: number, y: number) => [...sf.data.slice((y * 80 + x) * 4, (y * 80 + x) * 4 + 4)];
  // Outline: left of the icon's first pixel (slot 10,10 + icon 1,1 - 1).
  assert.deepEqual(px(10, 11), [255, 0, 0, 255]);
  assert.deepEqual(px(11, 11), [0, 0, 0, 0]);
  // Underline: 2 below the slot, 37 wide.
  assert.deepEqual(px(10, 44), [255, 0, 0, 255]);
  assert.deepEqual(px(46, 44), [255, 0, 0, 255]);
  assert.deepEqual(px(47, 44), [0, 0, 0, 0]);
  assert.deepEqual(a.texts, [['8', 9, 25, 0xffffff]]);
  // Not on a bank item.
  a.texts.length = 0;
  drawItemExtras(sf, a, ex, EMPTY_HUD, 12, 3853, 1, 10, 10);
  assert.deepEqual(a.texts, []);
});

test('drawing: Item Charges Improved writes its charges at the bottom left, from the tape\'s ich, inventory, worn and bank', () => {
  const frames = [
    [0, 0, [], [], [], { rl: { 'tictac7x-charges': 'on' }, ich: ['eye_of_ayak', 5400, 'kharedsts_memoirs', 141] }],
    [600, 0, [], [], [], { ich: ['eye_of_ayak', 5399] }],
  ];
  const tl = hudExtrasTimeline(frames as never)!;
  assert.ok(tl[1].settings.charges?.improved);
  assert.equal(tl[1].ich?.get('eye_of_ayak'), 5399);
  assert.equal(tl[1].ich?.get('kharedsts_memoirs'), 141);
  const a = fakeAssets();
  for (const g of [149, 387, 12]) drawItemExtras(new Surface(80, 80), a, tl[1], EMPTY_HUD, g, 31113, 1, 10, 10);
  assert.deepEqual(a.texts, [
    ['5.4K', 10, 42, 0xffffff],
    ['5.4K', 10, 42, 0xffffff],
    ['5.4K', 10, 42, 0xffffff],
  ]);
  // A tape without ich (older Reel): nothing.
  a.texts.length = 0;
  drawItemExtras(new Surface(80, 80), a, tl[0].ich ? { ...tl[0], ich: undefined } : tl[0], EMPTY_HUD, 149, 31113, 1, 10, 10);
  assert.deepEqual(a.texts, []);
});

test('drawing: the rune pouch, in the inventory and the bank, not on hover-only', () => {
  const st = applyHudPatch(EMPTY_HUD, { rp: [8, 14, 0, 0, 0, 0, 500, 1200, 0, 0, 0, 0] } as never);
  const a = fakeAssets();
  const ex = { settings: parsePluginSettings({ runepouch: 'on' }), sinceHit: Infinity };
  drawItemExtras(new Surface(80, 80), a, ex, st, 12, 12791, 1, 10, 10);
  assert.deepEqual(a.texts, [
    ['500', 21, 22, 0xffff00],
    ['1k', 21, 33, 0xffff00],
  ]);
  a.texts.length = 0;
  drawItemExtras(new Surface(80, 80), a, { ...ex, settings: parsePluginSettings({ runepouch: 'on', 'runepouch.runePouchOverlayMode': 'MOUSE_HOVER' }) }, st, 149, 12791, 1, 10, 10);
  assert.deepEqual(a.texts, []);
});

test('drawing: status bars around the anchor, with the counter', () => {
  const st = applyHudPatch(EMPTY_HUD, { orbs: [50, 100, 10, 10, 100, 100] });
  const ex = { settings: parsePluginSettings({ statusbars: 'on', 'statusbars.enableCounter': 'true', 'statusbars.enableSkillIcon': 'false', sb: '100,50,190,10551369' }), sinceHit: Infinity };
  const a = fakeAssets();
  const r = drawStatusBars(a, ex, st, (w, h) => new Surface(w, h))!;
  assert.deepEqual([r.x, r.y, r.surface.width, r.surface.height], [80, 54, 230, 252]);
  // Counters: centred in each bar, 18 down.
  assert.deepEqual(a.texts, [
    ['50', 80 - 80 + 10 - 5, 18, 0xffffff],
    ['10', 210 + 10 - 5, 18, 0xffffff],
  ]);
  // The hitpoints bar is half full: its top half only the background.
  const alpha = (x: number, y: number) => r.surface.data[(y * r.surface.width + x) * 4 + 3];
  assert.ok(alpha(10, 20) < alpha(10, 200));
  assert.equal(drawStatusBars(a, { ...ex, settings: parsePluginSettings({ statusbars: 'on' }) }, st, (w, h) => new Surface(w, h)), null);
});


test('rune pouch: RuneLite\'s own 11x11 rune icons, by rune item, drawn unscaled', async () => {
  const { runePouchIcon } = await import('../src/lib/replay3d/hud/runelite.ts');
  const air = runePouchIcon(556);
  assert.equal(air?.length, 11 * 11 * 4);
  // Round: the corners clear, the middle solid.
  assert.equal(air![3], 0);
  assert.equal(air![(5 * 11 + 5) * 4 + 3], 255);
  assert.ok(runePouchIcon(30843), 'aether, the last');
  assert.equal(runePouchIcon(995), null);
});
