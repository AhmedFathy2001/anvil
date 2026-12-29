// The bank filter is the card, slot for slot: the doll on the left, the 28 inventory slots as the
// game's 4 x 7 on the right (repeats included), the pouch's runes under the doll.

import test from 'node:test';
import assert from 'node:assert/strict';

import { layoutBanks, type LayoutItem, type TripLayout } from '../src/lib/tripLayout.ts';

const N: Record<number, string> = {
  1: 'Void ranger helm', 2: 'Scorching bow', 3: 'Zaryte crossbow', 4: 'Scythe of vitur', 5: 'Divine rune pouch',
  10: 'Super restore(4)', 11: 'Super restore(3)', 12: 'Manta ray', 20: 'Fire rune', 21: 'Soul rune',
};
const SLOT: Record<number, string> = { 1: 'head', 2: 'weapon', 3: 'weapon', 4: 'weapon' };
const bankOf = (ids: number[]) => ({
  bank: ids.map((id) => ({ id, q: 100 })),
  holds: (id: number) => [id],
  needs: (id: number) => [id],
  nameOf: (id: number) => N[id] ?? `Item ${id}`,
  isRunePouch: (id: number) => id === 5,
  slotOf: (id: number) => SLOT[id] ?? null,
  isQuiver: () => false,
});
const at = (id: number, have: LayoutItem['have'] = 'bank'): LayoutItem => ({ id, have });
/** The bank position of inventory slot i: columns 5 to 8, a row per four. */
const inv = (i: number) => Math.floor(i / 4) * 8 + 4 + (i % 4);

const card = (over: Partial<TripLayout> = {}): TripLayout => ({
  worn: { head: at(1), weapon: at(2) },
  inventory: [at(3), at(4), null, at(5), ...Array.from({ length: 5 }, () => at(10)), ...Array.from({ length: 19 }, () => at(12))],
  pouch: [at(20), at(21)],
  quiver: null,
  inBank: 9,
  notOwned: 0,
  ...over,
});

test('the whole setup: every inventory slot where the card draws it, repeats and gaps kept', () => {
  const l = card();
  const { setup } = layoutBanks(l, bankOf([1, 2, 3, 4, 5, 10, 12, 20, 21]));
  l.inventory.forEach((it, i) => assert.equal(setup.layout[inv(i)] ?? -1, it?.id ?? -1, `slot ${i + 1}`));
  assert.equal(setup.layout[1], 1, 'helm on the doll');
  assert.equal(setup.layout[16], 2, 'weapon on the doll');
  assert.equal(setup.layout[24] ?? -1, -1, 'the spec weapon is in the inventory, not under the weapon');
  assert.deepEqual(setup.layout.slice(48, 50), [20, 21], 'runes under the doll');
  assert.equal(new Set(setup.ids).size, setup.ids.length, 'each id once in the filter');
});

test('what is missing keeps its own slots: packed ones are left blank', () => {
  const l = card();
  l.inventory[0] = at(3, 'here');
  l.inventory[4] = at(10, 'here');
  const { missing, bank } = layoutBanks(l, bankOf([1, 2, 4, 5, 10, 12, 20, 21]));
  assert.equal(missing.layout[inv(0)], -1);
  assert.equal(missing.layout[inv(4)], -1);
  assert.equal(missing.layout[inv(5)], 10, 'the next restore stays in its slot');
  assert.ok(!bank.includes(3));
});

test('another dose stands in where the bank has no exact one', () => {
  const { setup } = layoutBanks(card(), bankOf([1, 2, 3, 4, 5, 11, 12, 20, 21]));
  assert.equal(setup.layout[inv(4)], 11);
  assert.equal(setup.layout[inv(8)], 11);
});
