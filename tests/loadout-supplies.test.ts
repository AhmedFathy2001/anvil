import test from 'node:test';
import assert from 'node:assert/strict';

import { buildLoadout } from '../src/lib/loadout/engine.ts';
import { profileFor } from '../src/lib/loadout/profiles/index.ts';
import { atPace, guideSeconds, shareSlots, USE } from '../src/lib/loadout/supplyUse.ts';
import { idOf, idx, maxPlayer, midPlayer } from './fixtures/loadoutBanks.ts';

// Staminas too: without them Vile Vigour turns restores into run energy, and the guides' counts assume potions.
const withBook = () => ({ ...maxPlayer(), owned: [...maxPlayer().owned, idOf('Book of the dead')], supplies: [...maxPlayer().supplies!, { id: 12625, name: 'Stamina potion(4)', q: 50 }] });
const pack = (name: string, player = withBook(), preset: 'learner' | 'experienced' = 'experienced') => {
  const m = idx.monsters.find((x) => x.n === name)!;
  const l = buildLoadout({ profile: profileFor(`m:${m.v ? `${m.n}#${m.v}` : m.n}`, idx)!, preset, player, idx });
  const n = (re: RegExp) => l.inventory.filter((s) => s && re.test(s.name)).length;
  return { l, food: n(/anglerfish|shark|manta/i), prayer: n(/restore|prayer potion/i), brew: n(/brew/i), boost: n(/combat|ranging|magic potion/i), book: n(/book of the dead/i), pouch: n(/rune pouch/i) };
};

test('slots go to whatever would run out first', () => {
  const { counts, kills } = shareSlots(20, [{ kind: 'food', perKill: 2, min: 2, max: 99 }, { kind: 'prayer', perKill: 0.5, min: 1, max: 99 }]);
  assert.deepEqual(counts, { food: 16, prayer: 4 });
  assert.equal(kills, 8);
  assert.equal(shareSlots(20, [{ kind: 'food', perKill: 0, min: 2, max: 99 }, { kind: 'prayer', perKill: 1, min: 1, max: 5 }]).counts.prayer, 5, 'never more than owned');
});

// Within the spread of what the strategy guides pack (their example inventories): [food, prayer].
const GUIDES: [string, [number, number], [number, number]][] = [
  ['Cerberus', [11, 17], [6, 10]],
  ['Giant Mole', [0, 3], [10, 20]],
  ['Alchemical Hydra', [8, 17], [6, 12]],
  ["K'ril Tsutsaroth", [2, 16], [6, 12]],
  ['Sarachnis', [12, 20], [2, 9]],
  ['Vardorvis', [13, 22], [2, 4]],
  ['Thermonuclear smoke devil', [0, 3], [4, 20]],
];
for (const [name, food, prayer] of GUIDES) {
  test(`${name}: food and prayer as its guides pack them`, () => {
    const p = pack(name);
    assert.ok(p.food >= food[0] && p.food <= food[1], `food ${p.food}, guides ${food}`);
    assert.ok(p.prayer >= prayer[0] && p.prayer <= prayer[1], `prayer ${p.prayer}, guides ${prayer}`);
  });
}

test('brews come where players bring them, and only when owned', () => {
  assert.ok(pack('General Graardor').brew >= 2);
  const none = pack('General Graardor', midPlayer() as never);
  assert.equal(none.brew, 0);
  assert.ok(none.food > 5);
});

test('a thrall comes when the book is owned; not without it, and not on a monster dead in seconds', () => {
  const p = pack('Cerberus');
  assert.equal(p.book, 1);
  assert.equal(p.pouch, 1);
  assert.equal(p.l.spellbook, 'arceuus');
  assert.equal(pack('Cerberus', maxPlayer() as never).book, 0);
  assert.equal(pack('Abyssal demon').book, 0);
});

test('a learner takes more food', () => {
  assert.ok(pack('Cerberus', withBook(), 'learner').food > pack('Cerberus').food);
});

test('a slower kill costs more food and prayer; a faster one is left as its guide says', () => {
  const ref = guideSeconds('Vardorvis')!;
  assert.ok(ref > 60 && ref < 100, `${ref}`);
  assert.deepEqual(atPace('Vardorvis', ref / 2), USE.vardorvis);
  const twice = atPace('Vardorvis', ref * 2)!;
  assert.ok(Math.abs(twice.food - USE.vardorvis.food * 2) < 1e-9 && Math.abs(twice.prayer - USE.vardorvis.prayer * 2) < 1e-9);
  assert.ok(twice.kph < USE.vardorvis.kph);
  assert.equal(atPace('Vardorvis', ref * 50)!.food, USE.vardorvis.food * 3, 'capped');
  assert.deepEqual(atPace('Nex', 5000), USE.nex, 'a team’s kill says nothing about one player');
  // Bodyguards hit too: time on them softens what a slow boss kill adds.
  assert.ok(atPace("Kree'arra", 100, { own: 40, guide: 40 })!.food < atPace("Kree'arra", 100)!.food);
});

test('the weaker bank never lasts longer than the better one', () => {
  for (const n of ['Cerberus', 'Phantom Muspah', 'Alchemical Hydra', 'General Graardor', 'Venenatis'])
    assert.ok(pack(n, midPlayer() as never).l.killsPerTrip! < pack(n, maxPlayer() as never).l.killsPerTrip!, n);
});

test('an Awakened boss has more hitpoints, so a trip is fewer kills', () => {
  const run = (key: string) => buildLoadout({ profile: profileFor(key, idx)!, preset: 'experienced', player: withBook(), idx }).killsPerTrip!;
  assert.ok(run('m:Vardorvis#Awakened') < run('m:Vardorvis#Post-quest'));
});
