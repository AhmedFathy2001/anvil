import test from 'node:test';
import assert from 'node:assert/strict';

import { applyInv, editsArg, keepPlaces, parseEdits, putAt, swapSlots, type Cell } from '../src/lib/tripEdits.ts';
import { buildLoadout } from '../src/lib/loadout/engine.ts';
import { profileFor } from '../src/lib/loadout/profiles/index.ts';
import { idOf, idx, maxPlayer } from './fixtures/loadoutBanks.ts';

const cells: Cell[] = [{ id: 1 }, { id: 2, q: 500 }, null, { id: 4 }, { id: 4 }];

test('the string round-trips, and rubbish in it is dropped', () => {
  assert.equal(editsArg(parseEdits('weapon:26219,i4:385,i9:0')), 'weapon:26219,i4:385,i9:0');
  assert.deepEqual(parseEdits('i28:5,i-1:5,WEAPON:1,i3:abc,<b>:1,,i3'), { gear: {}, inv: {} });
});

test('moving swaps the two slots, a stack keeps its count, an empty slot takes the item', () => {
  const s = swapSlots('', cells, 0, 1);
  const moved = applyInv(cells, parseEdits(s).inv);
  assert.deepEqual(moved.slice(0, 2), [{ id: 2, q: 500 }, { id: 1 }]);
  // A second move over the first.
  const again = applyInv(cells, parseEdits(swapSlots(s, moved, 1, 2)).inv);
  assert.deepEqual(again.slice(0, 3), [{ id: 2, q: 500 }, null, { id: 1 }]);
  assert.equal(again.length, 28);
});

test('remove empties, put replaces', () => {
  assert.equal(applyInv(cells, parseEdits(putAt('', 0, 0)).inv)[0], null);
  assert.deepEqual(applyInv(cells, parseEdits(putAt('', 2, 99)).inv)[2], { id: 99 });
});

test('a rebuild puts kept items back where the player had them and loses nothing', () => {
  const out = keepPlaces([{ id: 1 }, { id: 2 }, { id: 3 }], { 2: 1 });
  assert.deepEqual(out.slice(0, 3).map((c) => c?.id), [3, 2, 1]);
  assert.deepEqual(keepPlaces([{ id: 1 }], { 5: 9 })[5], { id: 9 }, 'one it did not pack is still there');
});

test('the engine builds the rest around what is kept', () => {
  const profile = profileFor('m:Cerberus', idx)!;
  const helm = idOf('Serpentine helm');
  const claws = idOf('Dragon claws');
  const run = (keep?: object) => buildLoadout({ profile, preset: 'experienced', player: { ...maxPlayer(), ...(keep ? { keep } : {}) }, idx });
  const free = run();
  const kept = run({ worn: { head: helm, weapon: idOf("Osmumten's fang") }, packed: [claws] });
  assert.equal(kept.worn.head, helm);
  assert.equal(idx.item(kept.worn.weapon)?.n, "Osmumten's fang");
  assert.ok(kept.worn.shield != null, 'a one-hander gets an off-hand');
  assert.equal(kept.inventory.filter((s) => s?.id === claws).length, 1);
  assert.equal(kept.inventory.length, 28);
  const supplies = (l: typeof free) => l.inventory.filter((s) => s?.kind === 'supply').length;
  assert.ok(supplies(kept) <= supplies(free), 'nothing is packed on top for it');
  assert.ok(kept.expectedTime >= free.expectedTime);
});
