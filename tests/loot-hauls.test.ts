import { test } from 'node:test';
import assert from 'node:assert/strict';

import { groupLootHauls } from '../src/lib/lootHauls';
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
