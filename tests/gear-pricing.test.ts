// Gear-budget pricing: untradeable copies of tradeable items (lib/gearWorth) and prices frozen when a
// tile opened (lib/frozenPrices). Pure: no database.
//
// Run: npm run test:gearpricing

import { test } from 'node:test';
import assert from 'node:assert/strict';

import { frozenPrices, snapshotMap, tileOpenedAt } from '@/lib/frozenPrices';
import { formKey, kitNamesFor, makeWorth, routeFor, worthNotes, type RouteData } from '@/lib/gearWorth';
import { gearValue, judgeGear, type GearLookup } from '@/lib/gearRules';
import { kitOf } from '@/lib/competeKit';
import { baseItem } from '@/lib/itemFamilies';
import { withItemVariants } from '@/lib/itemVariants';
import { trackedTileIds } from '@/lib/pluginFacts/match';

// A small world. Market names are what the price API calls an item; gear names the wiki's.
const ITEMS: Record<number, { name: string; gear?: true; price?: number }> = {
  1: { name: 'Amulet of torture', gear: true, price: 16_000_000 },
  2: { name: 'Amulet of torture (or)', gear: true },
  3: { name: 'Torture ornament kit', price: 30_000 },
  10: { name: 'Scythe of Vitur', gear: true },
  11: { name: 'Scythe of Vitur (uncharged)', price: 990_000_000 },
  20: { name: 'Holy scythe of vitur', gear: true },
  21: { name: 'Holy ornament kit' },
  30: { name: 'Avernic defender', gear: true },
  31: { name: 'Avernic defender hilt', price: 33_000_000 },
  40: { name: 'Fire cape', gear: true },
  50: { name: 'Humphrey Dumphrey', gear: true },
  51: { name: 'Egg', price: 24 },
  60: { name: 'Archers ring (i)', gear: true },
  61: { name: 'Archers ring', gear: true, price: 1_900_000 },
  70: { name: 'Armadyl godsword (Deadman)', gear: true },
  71: { name: 'Armadyl godsword', gear: true, price: 6_600_000 },
  72: { name: 'Armadyl godsword ornament kit', price: 55_000 },
  80: { name: 'Rune kiteshield (Zamorak)', gear: true },
  81: { name: 'Rune kiteshield', gear: true, price: 32_000 },
};
const FAMILY: Record<number, number> = { 2: 1, 20: 10, 70: 71, 80: 81 };
const FORMS: Record<number, number[]> = { 10: [11], 11: [10], 20: [], 50: [51], 51: [50] };
const UPGRADE: Record<number, number> = { 60: 61 };

const data: RouteData = {
  gearName: (id) => (ITEMS[id]?.gear ? ITEMS[id].name : undefined),
  nameOf: (id) => ITEMS[id]?.name,
  idsByName: (n) => Object.entries(ITEMS).filter(([, v]) => v.name.toLowerCase() === n.toLowerCase()).map(([k]) => Number(k)),
  forms: (id) => FORMS[id] ?? [],
  familyBase: (id) => FAMILY[id] ?? null,
  upgradeBase: (id) => UPGRADE[id] ?? null,
};
const market = new Map(Object.entries(ITEMS).flatMap(([k, v]) => (v.price ? [[Number(k), v.price] as [number, number]] : [])));
const worth = makeWorth({ price: (id) => market.get(id) }, (id) => routeFor(id, data));
const name = (id: number) => ITEMS[id]?.name ?? `#${id}`;

test('an item with its own price counts that price', () => {
  assert.deepEqual(worth(1), { gp: 16_000_000, how: 'market' });
});

test('an ornament-kitted copy counts its base plus the kit', () => {
  const w = worth(2);
  assert.equal(w.how, 'kit');
  assert.equal(w.gp, 16_030_000);
  assert.deepEqual(worthNotes(w, name), ['priced as Amulet of torture plus Torture ornament kit']);
});

test('a charged copy counts its uncharged, tradeable form', () => {
  const w = worth(10);
  assert.equal(w.how, 'form');
  assert.equal(w.gp, 990_000_000);
  assert.deepEqual(worthNotes(w, name), ['priced as Scythe of Vitur (uncharged)']);
});

test('a kit with no market price: the base alone, said as kit not counted', () => {
  const w = worth(20);
  assert.equal(w.how, 'noKit');
  assert.equal(w.gp, 990_000_000);
  assert.deepEqual(worthNotes(w, name), ['priced as Scythe of Vitur, kit not counted']);
});

test('an untradeable made from a tradeable part counts the part', () => {
  const w = worth(30);
  assert.equal(w.how, 'made');
  assert.equal(w.gp, 33_000_000);
});

test('untradeable with no tradeable form stays 0 and says no market price', () => {
  assert.deepEqual(worth(40), { gp: 0, how: 'none' });
  assert.deepEqual(worthNotes(worth(40), name), ['no market price']);
});

test('a namesake in the variant group (another item under the same id name) is not used', () => {
  assert.equal(worth(50).how, 'none');
});

test('an imbued copy counts the plain item, upgrade not counted', () => {
  const w = worth(60);
  assert.equal(w.how, 'upgrade');
  assert.equal(w.gp, 1_900_000);
  assert.deepEqual(worthNotes(w, name), ['priced as Archers ring, upgrade not counted']);
});

test('a copy tag (Deadman) adds no kit, a heraldic tag is a kit not counted', () => {
  assert.equal(worth(70).gp, 6_600_000);
  assert.equal(worth(70).how, 'form');
  assert.equal(worth(80).how, 'noKit');
});

test('kit names the game uses', () => {
  assert.deepEqual(kitNamesFor('Amulet of torture'), ['amulet of torture ornament kit', 'torture ornament kit', 'amulet ornament kit']);
  assert.ok(kitNamesFor('Occult necklace').includes('occult ornament kit'));
  assert.equal(formKey('Volatile Nightmare staff (Deadman)'), 'volatile nightmare staff');
});

test('gear value uses the worth; the untradeable rule still reads the real item', () => {
  const look: GearLookup = { price: (id) => market.get(id), name, worth };
  const enc = { g: [2, 40] };
  // The kitted amulet costs 16m now; before it counted nothing.
  assert.equal(gearValue(enc, look), 16_030_000);
  assert.equal(gearValue(enc, { price: look.price, name }), 0);
  // A 10m cap fails it.
  const capped = judgeGear({ maxGp: 10_000_000 }, enc, look, String);
  assert.equal(capped.ok, false);
  // Untradeable-only: the kitted copy is untradeable in game, so it passes.
  assert.equal(judgeGear({ untradeable: true }, enc, look, String).ok, true);
  assert.equal(judgeGear({ untradeable: true }, { g: [1] }, look, String).ok, false);
});

test('frozen prices: the snapshot wins, a missing item falls back to today and is marked', () => {
  const snap = new Map([[1, 15_000_000]]);
  const now = new Map([[1, 20_000_000], [3, 30_000]]);
  const p = frozenPrices(snap, now);
  assert.equal(p.price(1), 15_000_000);
  assert.equal(p.live(1), false);
  assert.equal(p.price(3), 30_000);
  assert.equal(p.live(3), true);
  const w = makeWorth(p, (id) => routeFor(id, data))(2);
  assert.equal(w.gp, 15_030_000);
  assert.equal(w.live, true);
  assert.deepEqual(worthNotes(w, name), ['priced as Amulet of torture plus Torture ornament kit', 'priced on the day of the run']);
  assert.deepEqual(worthNotes(w, name, { live: false }), ['priced as Amulet of torture plus Torture ornament kit']);
});

test('no snapshot: every price is today’s', () => {
  const p = frozenPrices(null, new Map([[1, 5]]));
  assert.equal(p.price(1), 5);
  assert.equal(p.live(1), true);
});

test('two runs a day apart are judged on the same prices', () => {
  const snap = new Map([[1, 9_000_000]]);
  const day1 = frozenPrices(snap, new Map([[1, 9_500_000]]));
  const day2 = frozenPrices(snap, new Map([[1, 60_000_000]])); // a spike mid-event
  const look = (p: ReturnType<typeof frozenPrices>): GearLookup => ({ price: p.price, name, worth: makeWorth(p, (id) => routeFor(id, data)) });
  const r1 = judgeGear({ maxGp: 10_000_000 }, { g: [1] }, look(day1), String);
  const r2 = judgeGear({ maxGp: 10_000_000 }, { g: [1] }, look(day2), String);
  assert.equal(r1.ok, true);
  assert.equal(r2.ok, true);
  assert.equal(r1.gp, r2.gp);
});

test('a tile opens at its event start, or later when revealed later', () => {
  const start = '2026-11-01 12:00:00';
  const startMs = Date.UTC(2026, 10, 1, 12);
  assert.equal(tileOpenedAt({ eventStart: start }), startMs);
  assert.equal(tileOpenedAt({ eventStart: '2026-11-01T12:00:00.000Z' }), startMs);
  assert.equal(tileOpenedAt({ eventStart: start, revealedAt: '2026-11-03T00:00:00.000Z' }), Date.UTC(2026, 10, 3));
  // Revealed before the start (a pre-start draw): the start.
  assert.equal(tileOpenedAt({ eventStart: start, revealedAt: '2026-10-30T00:00:00.000Z' }), startMs);
  // A combo part or an easier option opens with its board tile.
  assert.equal(tileOpenedAt({ eventStart: start, revealedAt: null, parentRevealedAt: '2026-11-02T00:00:00.000Z' }), Date.UTC(2026, 10, 2));
  assert.equal(tileOpenedAt({ eventStart: null }), null);
});

test('a stored snapshot reads back as a map, junk left out', () => {
  const m = snapshotMap({ '1': 5, '2': 'x', '-3': 4, '4': 0 });
  assert.deepEqual([...m], [[1, 5]]);
  assert.equal(snapshotMap(null).size, 0);
});

test('the kit list shows each item with how it was priced', () => {
  const look: GearLookup = { price: (id) => market.get(id), name, worth };
  const k = kitOf({ g: [2, 40, 1] }, look)!;
  assert.deepEqual(k.gear.map((g) => [g.name, g.gp, g.notes ?? null]), [
    ['Amulet of torture (or)', 16_030_000, ['priced as Amulet of torture plus Torture ornament kit']],
    ['Amulet of torture', 16_000_000, null],
    ['Fire cape', null, null],
  ]);
  for (const g of k.gear) for (const n of g.notes ?? []) assert.ok(!n.includes('·'));
});

test('every tracked tile id is found for pricing', () => {
  assert.deepEqual(trackedTileIds({ trackedKills: [{ tileId: 4, label: 'a', requiredAmount: 1, currentAmount: 0 }], trackedRaids: [{ tileId: 9 } as never], completedTiles: [{ tileId: 7 }] }).sort(), [4, 9]);
});

// The real data: a charged weapon finds its uncharged form, and a cosmetic recolour its base.
test('real data: Scythe of Vitur and Volcanic abyssal whip find their tradeable item', () => {
  // 22325 Scythe of Vitur (charged), 22486 its uncharged form.
  assert.ok(withItemVariants([22325]).includes(22486));
  // 12773 Volcanic abyssal whip → 4151 Abyssal whip.
  assert.equal(baseItem(12773)?.id, 4151);
});
