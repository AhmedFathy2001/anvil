import { test } from 'node:test';
import assert from 'node:assert/strict';

import { groupLootHauls, memberHauls } from '../src/lib/lootHauls';
import type { MomentRow } from '../src/lib/momentsStore';

let id = 0;
const row = (over: Partial<MomentRow>): MomentRow => ({
  id: ++id, rsn: 'Me', kind: 'loot', itemId: 1, itemName: 'Item', quantity: 1, valueGp: 100, source: 'Zezima',
  kc: null, rarityDenominator: null, tier: null, sourceKind: 'pvp', teamId: null, occurredAt: '2026-12-08T10:00:00Z', ...over,
});

test('one kill pile becomes one haul, totalled, priciest first', () => {
  const { hauls, rest } = groupLootHauls([
    row({ itemName: 'Ancestral robe top', valueGp: 70_000_000 }),
    row({ itemName: 'Shark', quantity: 5, valueGp: 4_000, occurredAt: '2026-12-08T10:00:01Z' }),
    row({ kind: 'unique', itemName: 'Twisted bow', sourceKind: 'npc', source: 'Great Olm' }),
  ]);
  assert.equal(hauls.length, 1);
  assert.equal(hauls[0].totalGp, 70_004_000);
  assert.equal(hauls[0].items[0].name, 'Ancestral robe top');
  assert.equal(rest.length, 1);
});

test('loot keys are hauls; separate kills stay separate', () => {
  const { hauls } = groupLootHauls([
    row({ source: 'Loot key', sourceKind: 'event' }),
    row({ source: 'Loot key', sourceKind: 'event', occurredAt: '2026-12-08T10:00:02Z' }),
    row({ source: 'Zezima', occurredAt: '2026-12-08T10:05:00Z' }),
    row({ source: 'Zezima', occurredAt: '2026-12-08T10:20:00Z' }),
  ]);
  assert.deepEqual(hauls.map((h) => [h.lootKey, h.items.length]), [[true, 2], [false, 1], [false, 1]]);
});

test('the clan week: one key is one line per member, a single item stays a drop', () => {
  const key = { source: 'Loot key', sourceKind: 'event' };
  const { hauls, rest } = memberHauls([
    row({ ...key, itemId: 5, itemName: 'Voidwaker', valueGp: 31_000_000 }),
    // Someone else's loot landing in the middle neither joins the pile nor splits it.
    row({ rsn: 'Other', sourceKind: 'npc', source: 'Zulrah', kind: 'unique', itemName: 'Tanzanite fang' }),
    row({ ...key, itemId: 6, itemName: 'Hydra leather', valueGp: 7_000_000 }),
    row({ ...key, rsn: 'Third', itemName: 'Coins' }),
  ]);
  assert.deepEqual(hauls.map((h) => [h.rsn, h.itemName, h.itemId, h.valueGp, h.haulItems]), [['Me', 'Loot key', 5, 38_000_000, 2]]);
  assert.deepEqual(rest.map((r) => r.itemName).sort(), ['Coins', 'Tanzanite fang']);
});
