// The one list on Ranks & points (lib/rankList): each rank's roles and needs joined, and written back.
//
// Run: npx tsx --test tests/rank-list.test.ts

import { test } from 'node:test';
import assert from 'node:assert/strict';

import { cleanLadder, emptyFacts, planSeat, type Ladder } from '../src/lib/rankLadders.ts';
import { asksAnything, getsFromBelow, isUnused, mainLadder, needWords, rankKeys, rankRows, withRank } from '../src/lib/rankList.ts';
import { parseRankRules } from '../src/lib/rankRules.ts';

const order = ['owner', 'officer', 'champion', 'sergeant', 'recruit'];
const roster = [{ name: 'Owner', count: 1 }, { name: 'Officer', count: 2 }, { name: 'Sergeant', count: 4 }, { name: 'Recruit', count: 9 }];
const rules = parseRankRules([{ id: 'a', rank: 'officer', mode: 'up', roleId: '12345' }, { id: 'b', rank: 'recruit', mode: 'eq', roleId: '67890' }]);
const cap = (k: string) => k[0].toUpperCase() + k.slice(1);
let n = 0;
const id = () => `n${++n}`;
const rowsFor = (l: Ladder | null) => rankRows(order, roster, rules, l, cap);
const total = (v: number) => ({ staffOnly: false, keep: [], needs: { all: [{ id: 't', type: 'total' as const, n: v }], any: [] } });

test('a row holds who has the rank, its own rules and its place on the ladder', () => {
  const rows = rowsFor(null);
  assert.deepEqual(rows.map((r) => r.key), order);
  assert.equal(rows[1].count, 2);
  assert.deepEqual(rows[1].rules.map((r) => r.id), ['a']);
  assert.ok(isUnused(rows[2]) && !isUnused(rows[3]));
});

test('the first need makes a ladder holding every held rank, lowest first', () => {
  const l = withRank(null, rowsFor(null), 'officer', total(1500), id);
  assert.deepEqual(l.ranks.map((r) => r.name), ['Recruit', 'Sergeant', 'Officer', 'Owner']);
  assert.deepEqual(l.ranks.map((r) => r.staffOnly), [true, true, false, true]);
  assert.deepEqual(cleanLadder(l), l, 'the server keeps it as sent');
  assert.ok(asksAnything(l));
});

test('ranks nobody set needs on are never listed as earned', () => {
  const l = withRank(null, rowsFor(null), 'officer', total(1500), id);
  const strong = { ...emptyFacts(), skills: { overall: { level: 2000, xp: 0 } } };
  assert.equal(planSeat(l, 'Sergeant', emptyFacts()).standing === 'ready', false);
  assert.equal(l.ranks[planSeat(l, 'Sergeant', strong).target!].name, 'Officer');
  assert.equal(planSeat(l, 'Officer', strong).target, null, 'Owner is given by staff');
});

test('changing one rank keeps the others, and puts an old ladder in the game’s order', () => {
  const old = cleanLadder({ id: 'x', name: 'Mine', kind: 'ingame', reviewDay: 3, ranks: [{ id: 'o', name: 'Officer', needs: { all: [{ id: 'q', type: 'days', n: 60 }] } }, { id: 's', name: 'Sergeant', needs: { all: [{ id: 'w', type: 'days', n: 7 }] } }] })!;
  const l = withRank(old, rowsFor(old), 'sergeant', total(900), id);
  assert.deepEqual(l.ranks.map((r) => r.name), ['Recruit', 'Sergeant', 'Officer', 'Owner']);
  assert.equal(l.reviewDay, 3);
  assert.equal(l.ranks[1].id, 's');
  assert.equal(l.ranks[2].needs.all[0].n, 60);
});

test('a ladder rank the clan renamed away stays visible beside its neighbours, and can be taken off', () => {
  const old = cleanLadder({ id: 'x', name: 'Mine', kind: 'ingame', ranks: [{ id: 'r', name: 'Recruit' }, { id: 'g', name: 'Goon', needs: { all: [{ id: 'q', type: 'days', n: 60 }] } }, { id: 'o', name: 'Officer' }] })!;
  assert.deepEqual(rankKeys(order, old), ['owner', 'officer', 'champion', 'sergeant', 'goon', 'recruit']);
  const row = rowsFor(old).find((r) => r.key === 'goon')!;
  assert.ok(row.gone && !isUnused(row));
  assert.ok(!withRank(old, rowsFor(old), 'goon', null, id).ranks.some((r) => r.name === 'Goon'));
});

test('once the game has sent every rank, one it doesn’t have and nobody holds is gone', () => {
  const game = ['owner', 'officer', 'sergeant', 'recruit'];
  const rows = rankRows(order, roster, parseRankRules([{ id: 'c', rank: 'champion', roleId: '12345' }]), null, cap, game);
  assert.deepEqual(rows.filter((r) => r.gone).map((r) => r.key), ['champion']);
  assert.ok(rankRows(order, roster, parseRankRules([{ id: 'm', rank: 'mage', roleId: '12345' }]), null, cap).at(-1)!.gone, 'a rule on a rank nothing lists still shows');
  assert.ok(!rowsFor(null).some((r) => r.gone), 'an older plugin only sends held ranks, so nothing can be called gone');
});

test('words, and what comes from below', () => {
  const req = (n: number) => ({ id: `d${n}`, type: 'days' as const, n });
  assert.deepEqual(needWords({ all: [req(3)], any: [{ need: 1, of: [req(4), req(5)] }] }), ['3 days in the clan', 'any 1 of these: 4 days in the clan, 5 days in the clan']);
  assert.ok(getsFromBelow(rules, order, 'owner'));
  assert.ok(!getsFromBelow(rules, order, 'sergeant'), 'an exact rule stays with its rank');
});

test('the main ladder is the first in-game one', () => {
  const d = cleanLadder({ name: 'D', kind: 'discord' })!;
  const g = cleanLadder({ name: 'G', kind: 'ingame' })!;
  assert.equal(mainLadder([d, g]), g);
  assert.equal(mainLadder([d]), null);
});
