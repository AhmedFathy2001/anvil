// The ways the God Wars generals are fought: which one your gear is fastest with, what a picked one brings, and teams.
//
// Run: npx tsx --test tests/loadout-ways.test.ts

import { test } from 'node:test';
import assert from 'node:assert/strict';

import { buildLoadout } from '../src/lib/loadout/engine.ts';
import { profileFor } from '../src/lib/loadout/profiles/index.ts';
import { hornHits, iceSlows, takenBy, waysOf } from '../src/lib/loadout/ways.ts';
import { idOf, idx, maxPlayer, midPlayer } from './fixtures/loadoutBanks.ts';
import type { PlayerInput, Preset } from '../src/lib/loadout/types.ts';

const plus = (p: PlayerInput, ...names: string[]): PlayerInput => ({ ...p, owned: [...p.owned, ...names.map(idOf)] });
const MAX = plus(maxPlayer(), 'Scorching bow', 'Soulflame horn', 'Justiciar faceguard', 'Justiciar chestguard', 'Justiciar legguards', 'Elysian spirit shield');
const build = (name: string, player: PlayerInput, team = 1, role?: string, preset: Preset = 'experienced') => {
  const l = buildLoadout({ profile: profileFor(`m:${name}`, idx)!, preset, player: { ...player, mode: { team, ...(role ? { role } : {}) } }, idx });
  return { l, weapon: idx.item(l.worn.weapon)?.n ?? '', names: l.inventory.map((s) => s?.name ?? ''), worn: Object.values(l.worn).map((id) => idx.item(id)!.n), notes: (l.notes ?? []).join(' / ') };
};

test('Kree’arra: more than one kill a trip on a mid bank, and nothing to kite or freeze', () => {
  assert.ok(build("Kree'arra", midPlayer()).l.killsPerTrip! >= 2);
  assert.deepEqual(waysOf("Kree'arra").filter((w) => w.teams.includes(1)).map((w) => w.key), ['range']);
});

test('Kree’arra in a duo: the Noxious halberd and the horn, when both are owned', () => {
  const duo = build("Kree'arra", MAX, 2);
  assert.equal(duo.weapon, 'Noxious halberd');
  assert.ok(duo.names.includes('Soulflame horn'));
  assert.notEqual(build("Kree'arra", MAX, 1).weapon, 'Noxious halberd');
  assert.notEqual(build("Kree'arra", MAX, 4).weapon, 'Noxious halberd');
  assert.notEqual(build("Kree'arra", maxPlayer(), 2).weapon, 'Noxious halberd', 'no horn owned');
  const asked = build("Kree'arra", maxPlayer(), 2, 'horn');
  assert.equal(asked.weapon, 'Noxious halberd', 'picked: a teammate has the horn');
  assert.match(asked.notes, /someone in the team has to bring one/);
});

test('freezing packs a staff, the runes and Ancient Magicks, and is slower than kiting', () => {
  for (const n of ['General Graardor', "K'ril Tsutsaroth", 'Commander Zilyana']) {
    const ice = build(n, MAX, 1, 'freeze');
    assert.equal(ice.l.spellbook, 'ancient', n);
    assert.ok(ice.l.casts!.includes('Ice Barrage'), n);
    assert.ok(ice.l.runePouch!.some((r) => /water/i.test(r.rune)) || ice.names.some((x) => /water rune/i.test(x)), n);
    assert.ok([...ice.names, ...ice.worn].some((x) => /kodai|ancient s/i.test(x)), n);
    assert.ok(ice.l.expectedTime > build(n, MAX, 1, 'kite').l.expectedTime, n);
  }
  assert.ok(iceSlows(0.3, 5, true) > iceSlows(0.9, 5, true));
});

test('kiting leaves time to move: no blowpipe, and a learner isn’t sent to kite Graardor', () => {
  for (const n of ['General Graardor', "K'ril Tsutsaroth", 'Commander Zilyana']) assert.doesNotMatch(build(n, midPlayer(), 1, 'kite').weapon, /blowpipe|dart/i, n);
  assert.doesNotMatch(build('General Graardor', midPlayer(), 1, undefined, 'learner').notes, /Kite him/);
});

test('K’ril: the Scorching bow holds him; without one that way says so', () => {
  assert.equal(build("K'ril Tsutsaroth", MAX, 1, 'bind').weapon, 'Scorching bow');
  assert.match(build("K'ril Tsutsaroth", midPlayer(), 1, 'bind').notes, /Nothing you own can do it as “Bind/);
});

test('only Bandos and Zamorak have a tank, who wears defence and is never picked unasked', () => {
  for (const n of ['General Graardor', "K'ril Tsutsaroth"]) {
    const tank = build(n, MAX, 3, 'tank');
    assert.ok(tank.worn.includes('Justiciar chestguard') && tank.worn.includes('Elysian spirit shield'), n);
    assert.ok(!build(n, MAX, 3).worn.includes('Justiciar chestguard'), n);
  }
  for (const n of ["Kree'arra", 'Commander Zilyana']) assert.ok(!waysOf(n).some((w) => w.key === 'tank'), n);
});

test('every way of every general in every team size builds and fits', () => {
  for (const n of ["Kree'arra", 'General Graardor', "K'ril Tsutsaroth", 'Commander Zilyana'])
    for (const w of waysOf(n))
      for (const team of w.teams) {
        const { l } = build(n, MAX, team, w.key);
        assert.deepEqual(l.requirementsUnmet, [], `${n} ${w.key} ${team}`);
        assert.equal(l.inventory.length, 28);
        assert.ok(l.killsPerTrip! >= 1);
      }
});

test('standing up to him costs more than keeping away; a horn’s bar goes further in a duo', () => {
  const g = waysOf('General Graardor');
  const of = (k: string, s: 'melee' | 'ranged') => takenBy(g.find((w) => w.key === k)!, s, 1).boss;
  assert.ok(of('face', 'melee') > of('kite', 'ranged'));
  assert.ok(hornHits(2, 100, true) > hornHits(3, 100, true));
});
