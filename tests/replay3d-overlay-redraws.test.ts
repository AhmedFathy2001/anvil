import { test } from 'node:test';
import assert from 'node:assert/strict';

import '../src/lib/replay3d/overlays/catalog.ts';
import { parsePluginSettings } from '../src/lib/replay3d/overlays/parse.ts';
import { hudShowsNpc, opponentBoxes } from '../src/lib/replay3d/overlays/health.ts';
import { decodeRow, formatNumber, loadItemStatsTable, statBonusText, subtract, UNARMED, type ItemStatsRow } from '../src/lib/replay3d/overlays/itemEquipStats.ts';
import { ITEM_STAT_DEFAULTS, itemStatTooltips, type StatSource } from '../src/lib/replay3d/overlays/itemStats.ts';
import { itemStatChanges } from '../src/lib/replay3d/overlays/itemStatsTable.ts';

// ── Opponent Information: what its box reads and keeps ────────────────────────────────────────

/** An NPC row: key, id, then the health bar's ratio and scale at 8 and 9 (-1, -1: no bar). */
const npc = (key: string, id: number, ratio = -1, scale = -1) => [key, id, 0, 0, 0, -1, -1, -1, ratio, scale];
const frame = (ms: number, ...acts: unknown[][]) => [ms, 0, acts, [], [], null];

test('opponent box: read only while the opponent shows a bar, kept after (a kill reads 0.0%)', () => {
  const frames = [
    frame(0, npc('n1', 11778)),
    frame(600, npc('n1', 11778, 20, 30)),
    frame(1200, npc('n1', 11778, 0, 30)),
    frame(1800, npc('n1', 11778)),
    frame(2400),
  ];
  const keys = ['n1', 'n1', 'n1', 'n1', 'n1'];
  const b = opponentBoxes(frames, (i) => keys[i]);
  assert.equal(b[0], null, 'no bar seen yet: no box (the plugin has no name for it)');
  assert.deepEqual(b[1], { key: 'n1', npcId: 11778, ratio: 20, scale: 30 });
  assert.deepEqual(b[2], { key: 'n1', npcId: 11778, ratio: 0, scale: 30 });
  assert.deepEqual(b[3], b[2], 'the bar gone: the dead boss stays at 0');
  assert.deepEqual(b[4], b[2], 'despawned too');
});

test('opponent box: a new opponent without a bar yet still shows the one before; following no one empties it', () => {
  const frames = [
    frame(0, npc('n1', 11709, 0, 30), npc('n2', 11706)),
    frame(600, npc('n2', 11706)),
    frame(1200, npc('n2', 11706, 25, 30)),
    frame(1800),
    frame(2400, npc('n2', 11706, 25, 30)),
  ];
  const keys = ['n1', 'n2', 'n2', null, 'n2'];
  const b = opponentBoxes(frames, (i) => keys[i]);
  assert.deepEqual(b[1], { key: 'n2', npcId: 11709, ratio: 0, scale: 30 }, "Baboon Thrall's 0.0% while the Thrower shows no bar");
  assert.deepEqual(b[2], { key: 'n2', npcId: 11706, ratio: 25, scale: 30 });
  assert.equal(b[3], null);
  assert.deepEqual(b[4], { key: 'n2', npcId: 11706, ratio: 25, scale: 30 });
});

test('hasHpHud from the recorded vars: varp 1683 names the NPC id, varbit 12389 off hides the hud', () => {
  assert.equal(hudShowsNpc(null, 1), undefined, 'no vars');
  assert.equal(hudShowsNpc([[2176, 0]], 1), undefined, 'varp 1683 not recorded: the hud text stands in');
  assert.equal(hudShowsNpc([[~1683, 14176]], 14176), true);
  assert.equal(hudShowsNpc([[~1683, -1]], 14176), false, 'the hud no longer names it (a kill)');
  assert.equal(hudShowsNpc([[~1683, 14176]], 14157), false, 'another NPC');
  assert.equal(hudShowsNpc([[~1683, 14176], [12389, 1]], 14176), false, 'the boss health overlay switched off');
});

// ── Item Stats: the weight and equipment bonuses tooltip ──────────────────────────────────────

/** The tooltip's lines, colours dropped. */
const strip = (s: string) => s.replace(/<\/br>/g, '\n').replace(/<[^>]*>/g, '');
const S = { weight: true, alwaysBase: false, worse: 0xffee3333, better: 0xff33ee33 };
const AVERNIC = decodeRow([0.453, 5, 30, 29, 28, -5, -4, 30, 29, 28, -5, -4, 8])!;
const SHADOW = decodeRow([5, 3, 0, 0, 0, 35, 0, 0, 0, 0, 20, 0, 0, 0, 0, 1, 5, 1])!;

test('item rows decode: a weight alone, or the gear row with trailing zeros cut', () => {
  assert.deepEqual(decodeRow(0.035), { weight: 0.035, equipment: null });
  assert.equal(AVERNIC.equipment!.slot, 5);
  assert.equal(AVERNIC.equipment!.str, 8);
  assert.equal(AVERNIC.equipment!.aspeed, 0);
  assert.equal(SHADOW.equipment!.is2h, true);
  assert.equal(SHADOW.equipment!.aspeed, 5);
  assert.equal(decodeRow(null), null);
});

test('formatNumber: English grouping, at most three decimals', () => {
  assert.equal(formatNumber(0.453), '0.453');
  assert.equal(formatNumber(-1), '-1');
  assert.equal(formatNumber(1234.5), '1,234.5');
  assert.equal(formatNumber(2.26799), '2.268');
});

test('equipment tooltip: a shield against a worn two-hander (Tumeken\'s shadow): the clip off the capture', () => {
  const worn = (slot: number): ItemStatsRow | null => (slot === 3 ? SHADOW : null);
  const t = statBonusText(S, AVERNIC, worn);
  // The real client's lines, colours aside.
  assert.equal(
    strip(t),
    [
      'Weight: +0.453',
      'Prayer: -1',
      'Speed: -1',
      'Melee Str: +8',
      'Attack Bonus',
      'Stab: +30',
      'Slash: +29',
      'Crush: +28',
      'Magic: -40',
      'Range: -4',
      'Defence Bonus',
      'Stab: +30',
      'Slash: +29',
      'Crush: +28',
      'Magic: -25',
      'Range: -4',
    ].join('\n'),
  );
  assert.ok(t.startsWith('Weight: <col=ee3333>+0.453</col>'), 'more weight is worse');
  assert.ok(t.includes('Speed: <col=33ee33>-1</col>'), 'faster is better');
  assert.ok(t.includes('<col=ff9040>Attack Bonus</br></col>'), 'headers in the menu target colour');
  assert.ok(!t.endsWith('</br>'));
});

test('equipment tooltip: an empty weapon slot is unarmed; a two-hander also weighs the shield', () => {
  const t = statBonusText(S, SHADOW, (slot) => (slot === 5 ? AVERNIC : null));
  // Speed against unarmed's 4; magic against the defender's -5 too.
  assert.match(strip(t), /^Speed: \+1$/m);
  assert.match(strip(t), /^Magic: \+40$/m);
  assert.match(strip(t), /^Melee Str: -8$/m);
  assert.deepEqual(subtract(UNARMED, null), UNARMED);
});

test('equipment tooltip: hovering what is worn shows its weight only; base stats on show "base (change)"', () => {
  assert.equal(strip(statBonusText(S, AVERNIC, () => AVERNIC)), 'Weight: +0.453');
  const base = statBonusText({ ...S, alwaysBase: true }, AVERNIC, () => null);
  assert.match(strip(base), /^Weight: 0\.453 \(\+0\.453\)\nMelee Str: 8 \(\+8\)\n/);
  assert.equal(statBonusText({ ...S, weight: false }, decodeRow(0.035)!, () => null), '', 'not gear and no weight: nothing');
  assert.equal(strip(statBonusText(S, decodeRow(0.035)!, () => null)), 'Weight: +0.035', 'any item: its weight');
});

test('Item Stats: the equipment tooltip follows the consumables, behind its switch; the vendored table reads', async () => {
  const table = await loadItemStatsTable();
  assert.deepEqual(table.get(22322)?.equipment?.str, 8, 'Avernic defender');
  const src: StatSource = { boosted: Array(24).fill(99), real: Array(24).fill(99), energy: 100, worn: Array(14).fill(-1), inv: [] };
  const shark = itemStatTooltips(ITEM_STAT_DEFAULTS, 385, src, itemStatChanges(), table);
  assert.equal(shark.length, 2, 'the heal, then the weight');
  assert.match(strip(shark[1]), /^Weight: /);
  assert.deepEqual(itemStatTooltips({ ...ITEM_STAT_DEFAULTS, equipment: false }, 385, src, itemStatChanges(), table).length, 1);
  assert.deepEqual(itemStatTooltips({ ...ITEM_STAT_DEFAULTS, consumable: false }, 385, src, itemStatChanges(), table).length, 1, 'consumables off: the weight still');
  const s = parsePluginSettings({ itemstat: 'on', 'itemstat.equipmentStats': 'false', 'itemstat.showWeight': 'false', 'itemstat.alwaysShowBaseStats': 'true' }).itemStats!;
  assert.deepEqual([s.equipment, s.weight, s.alwaysBase], [false, false, true]);
  const old = parsePluginSettings({ itemstat: 'on' }).itemStats!;
  assert.deepEqual([old.equipment, old.weight, old.alwaysBase], [true, true, false], 'older tapes: the plugin defaults');
});

test('Item Stats reads the item off the menu entry: no tooltip while the mouse is off an item within the tick', async () => {
  const { hoveredItemTooltips, menuTargetIsItem } = await import('../src/lib/replay3d/overlays/itemStatsTable.ts');
  assert.equal(menuTargetIsItem(['Wear', '<col=ff9040>Twisted buckler</col>']), true);
  assert.equal(menuTargetIsItem(['Walk here', '']), false);
  assert.equal(menuTargetIsItem(['Cast', '<col=00ff00>Death Charge</col>']), false);
  assert.equal(menuTargetIsItem(null), false);
  await loadItemStatsTable();
  const tick = { hovered: 21000, levels: Array(48).fill(99) };
  const worn = Array.from({ length: 14 }, () => ({ id: -1 }));
  assert.ok(hoveredItemTooltips(ITEM_STAT_DEFAULTS, tick, 100, worn, [], false, true).length > 0, 'over the buckler');
  assert.deepEqual(hoveredItemTooltips(ITEM_STAT_DEFAULTS, tick, 100, worn, [], false, false), [], '"Walk here" on top: the mouse is off it');
});
