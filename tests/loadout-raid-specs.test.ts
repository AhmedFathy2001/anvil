// Which specials a raid is worth (lib/loadout/raidSpecs): each boss on its own bar, every weapon against
// the slot it takes.

import test from 'node:test';
import assert from 'node:assert/strict';
import { chooseSpecs, type RoomPhase, type SpecUse } from '../src/lib/loadout/raidSpecs';

const HIT = 1;
const DRAIN = 2;
const hit = (damage: number, cost = 50): SpecUse => ({ cost, swing: 2.4, damage, left: [] });
const drain = (left: number[]): SpecUse => ({ cost: 50, swing: 3.6, damage: 20, left });
// 10 damage a second.
const boss = (seconds: number, uses: [number, SpecUse][]): RoomPhase => ({ seconds, damage: seconds * 10, uses: new Map(uses) });
const opts = { most: 3, slotWorth: 5, barSeconds: 300, free: new Set<number>() };

test('a full bar at every boss: two hits each, more once the bar comes back', () => {
  const rooms = [1, 2].map((n) => ({ name: `Boss ${n}`, phases: [boss(60, [[HIT, hit(74)]])] }));
  const got = chooseSpecs(rooms, opts);
  assert.deepEqual(got.picks, [{ id: HIT, why: 'spec: big hits on Boss 1 and Boss 2' }]);
  // 7.4 seconds of damage less the 2.4 it takes, twice a boss.
  assert.ok(Math.abs(got.saved - 20) < 1e-6);
  assert.ok(chooseSpecs(rooms.map((r) => ({ ...r, phases: [boss(300, [[HIT, hit(74)]])] })), opts).saved > 35);
});

test('a weapon that saves less than its slot stays home', () => {
  const rooms = [{ name: 'Boss', phases: [boss(60, [[HIT, hit(45)]])] }];
  assert.deepEqual(chooseSpecs(rooms, opts), { picks: [], saved: 0 });
  assert.equal(chooseSpecs(rooms, { ...opts, slotWorth: 3 }).picks.length, 1);
  assert.deepEqual(chooseSpecs(rooms, { ...opts, slotWorth: 3, most: 0 }).picks, []);
});

test('a drain opens a long fight; a short one gets the hard hits alone', () => {
  const at = (seconds: number) => chooseSpecs([{ name: 'Boss', phases: [boss(seconds, [[HIT, hit(74)], [DRAIN, drain([0.85, 0.83, 0.82].map((x) => x * seconds))]])] }], { ...opts, slotWorth: 2 });
  assert.deepEqual(at(250).picks.map((p) => p.id), [DRAIN, HIT]);
  assert.match(at(250).picks[0].why, /^spec: a Defence drain on Boss$/);
  assert.deepEqual(at(30).picks.map((p) => p.id), [HIT]);
});
