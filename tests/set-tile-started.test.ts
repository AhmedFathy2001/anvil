import { test } from 'node:test';
import assert from 'node:assert/strict';
import { dropProgressFor } from '../src/hooks/useDropProgress';

// Six brothers, four pieces each, grouped into sets: one whole set completes the tile.
const barrows = Array.from({ length: 24 }, (_, i) => ({ itemId: 4700 + i, name: `piece ${i}`, requiredAmount: 1, group: `brother ${Math.floor(i / 4)}` }));
// eslint-disable-next-line @typescript-eslint/no-explicit-any
const tile = { id: 1, tileType: 'drop', requiredAmount: null, itemRequirements: JSON.stringify(barrows), groupMode: null, setsRequired: 1 } as any;
// eslint-disable-next-line @typescript-eslint/no-explicit-any
const sub = (itemId: number) => ({ tileId: 1, itemId, amount: 1, goal: null }) as any;

test('a set tile with pieces in but no set done reads as started', () => {
  const { dropProgress } = dropProgressFor([tile], [0, 1, 2, 4, 5, 6, 8].map((i) => sub(barrows[i].itemId)));
  const p = dropProgress.get(1)!;
  assert.equal(p.current, 0); // seven pieces, still no whole set
  assert.equal(p.started, true);
});

test('a set tile with nothing in is not started', () => {
  const { dropProgress } = dropProgressFor([tile], []);
  assert.equal(dropProgress.get(1)!.started, false);
});
