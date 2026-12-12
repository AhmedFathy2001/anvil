// Run: npx tsx --test tests/replay3d-runelite-plugins.test.ts (pure: no database, no cache, no WebGL).
import { test } from 'node:test';
import assert from 'node:assert/strict';

import { groundEntriesByTick, groundItemLabel, groundItemsSettings, itemThreshold, listMatch, recordedPrices, stackSize } from '../src/lib/replay3d/overlays/groundItems.ts';

const defaults = groundItemsSettings(new Map())!;
const potion = { itemId: 20993, name: 'Revitalisation (+)(4)', ha: 24, ge: 0, tradeable: false };

test('ground items: the client text, quantity then values (QuantityFormatter)', () => {
  assert.equal(stackSize(2), '2');
  assert.equal(stackSize(9999), '9,999');
  assert.equal(stackSize(10_000), '10K');
  assert.equal(stackSize(12_345), '12.3K');
  assert.equal(stackSize(1_234_567), '1.23M');
  assert.equal(stackSize(150_000_000), '150M');
  // A raid potion: no GE price, its high alchemy value (one dose 24 gp; two of them 48 gp).
  assert.deepEqual(groundItemLabel(defaults, { id: 20993, qty: 1, x: 0, y: 0, plane: 0 }, potion), { text: 'Revitalisation (+)(4) (HA: 24 gp)', colour: 0xffffffff });
  assert.equal(groundItemLabel(defaults, { id: 20993, qty: 2, x: 0, y: 0, plane: 0 }, potion)!.text, 'Revitalisation (+)(4) (2) (HA: 48 gp)');
  // GE and HA both, coloured by the higher (over 100K: medium).
  const whip = { itemId: 4151, name: 'Abyssal whip', ha: 72_000, ge: 1_500_000, tradeable: true };
  assert.deepEqual(groundItemLabel(defaults, { id: 4151, qty: 1, x: 0, y: 0, plane: 0 }, whip), { text: 'Abyssal whip (GE: 1.5M gp) (HA: 72K gp)', colour: 0xffff9600 });
  // Coins: no values, and hidden by the default list.
  assert.equal(groundItemLabel(defaults, { id: 995, qty: 500, x: 0, y: 0, plane: 0 }, { itemId: 995, name: 'Coins', ha: 0, ge: 0, tradeable: true }), null);
});

test('ground items: highlighted and hidden lists, exact before wildcard, quantity thresholds', () => {
  assert.deepEqual(itemThreshold('Coins>1000'), { name: 'Coins', pattern: null, quantity: 1000, lessThan: false, wildcard: false });
  assert.equal(itemThreshold('Bones <5')!.lessThan, true);
  const t = [itemThreshold('*potion*')!, itemThreshold('Bones')!];
  assert.equal(listMatch(t, 'bones', 1), 2);
  assert.equal(listMatch(t, 'Prayer potion(4)', 1), 1);
  assert.equal(listMatch(t, 'Ashes', 1), 0);
  const cfg = groundItemsSettings(new Map([['grounditems', 'on'], ['grounditems.highlightedItems', 'Revitalisation*'], ['grounditems.hiddenItems', 'Revitalisation (+)(4)']]))!;
  // The exact hidden entry wins over the highlighted wildcard.
  assert.equal(groundItemLabel(cfg, { id: 1, qty: 1, x: 0, y: 0, plane: 0 }, potion), null);
  assert.equal(groundItemLabel(cfg, { id: 1, qty: 1, x: 0, y: 0, plane: 0 }, { ...potion, name: 'Revitalisation (+)(1)' })!.colour, 0xffaa00ff);
  assert.equal(groundItemsSettings(new Map([['grounditems', 'off']])), null);
});

test('ground items: one entry per tile and id, oldest first, quantities summed', () => {
  const frames = [
    [0, 0, [], [], [], { gi: [20993, 1, 10, 10, 0, 20957, 1, 10, 10, 0, 20957, 1, 10, 10, 0] }],
    [600, 0, [], [], [], { gi: [20800, 1, 10, 10, 0, 20957, 1, 10, 10, 0, 20993, 1, 10, 10, 0], gip: { '4151': 1500000 } }],
    [1200, 0, [], [], [], null],
  ];
  const t = groundEntriesByTick(frames);
  assert.deepEqual(t[0].map((e) => [e.id, e.qty]), [[20993, 1], [20957, 2]]);
  // Kept in the order first seen; the new one last.
  assert.deepEqual(t[1].map((e) => e.id), [20993, 20957, 20800]);
  assert.equal(t[2], t[1]);
  assert.equal(recordedPrices(frames).get(4151), 1500000);
});

import { opponentsByTick } from '../src/lib/replay3d/overlays/health.ts';

test('opponent information: follows the recorded target, kept 5 s after we stop', () => {
  const me = (tg?: string) => (tg ? ['me', -1, 0, 0, 0, -1, 808, -1, -1, -1, null, 0, 0, null, null, null, tg] : ['me', -1, 0, 0, 0, -1, 808]);
  const f = (ms: number, tg?: string) => [ms, 0, [me(tg)], [], [], null];
  assert.equal(opponentsByTick([f(0), f(600)]), null, 'not recorded: the hits stand in');
  const t = opponentsByTick([f(0, 'n7'), f(600), f(1200), f(5600), f(6000), f(6600, 'n9'), f(7200, 'n4')])!;
  // n7 until a tick finds over 5 s since we stopped (600 + 5000 < 6000).
  assert.deepEqual(t, ['n7', 'n7', 'n7', 'n7', null, 'n9', 'n4']);
});
