// "May be the same person" (lib/duplicatePeople): what counts as a sign, and what must not. Pure.
import { test, before } from 'node:test';
import assert from 'node:assert/strict';

process.env.DATABASE_URL ??= 'postgres://unused:unused@127.0.0.1:1/unused';
let maybeSamePeople: typeof import('../src/lib/duplicatePeople.ts').maybeSamePeople;
before(async () => {
  ({ maybeSamePeople } = await import('../src/lib/duplicatePeople.ts'));
});
type P = import('../src/lib/duplicatePeople.ts').NamedPerson;

const person = (playerId: number, hasLogin: boolean, names: [P['names'][number]['kind'], string][]): P => ({ playerId, label: `P${playerId}`, hasLogin, names: names.map(([kind, name]) => ({ kind, name })) });
const pairs = (...people: P[]) => [...maybeSamePeople(people)].map(([id, m]) => [id, m.playerId]).sort((a, b) => a[0] - b[0]);

test('a synced character named like somebody’s Discord points both ways, and says why', () => {
  const a = person(1, true, [['discord', 'cagri'], ['character', 'cagri-im']]);
  const b = person(2, false, [['character', 'Cagri']]);
  assert.deepEqual(pairs(a, b), [[1, 2], [2, 1]]);
  assert.equal(maybeSamePeople([a, b]).get(2)!.why, 'P1 is on Discord as cagri, and this person plays as Cagri.');
});

test('a past name that is another person’s character is a sign', () => {
  assert.deepEqual(pairs(person(1, false, [['character', 'New Name'], ['past', 'Old Name']]), person(2, false, [['character', 'Old_Name']])), [[1, 2], [2, 1]]);
});

test('two logins are never pointed at: that merge is refused', () => {
  assert.deepEqual(pairs(person(1, true, [['discord', 'sam']]), person(2, true, [['discord', 'Sam']])), []);
});

test('two characters that only look alike are two names in game', () => {
  assert.deepEqual(pairs(person(1, false, [['character', 'HC Ferry']]), person(2, false, [['character', 'HCFerry']])), []);
});

test('short names and names many people share say nothing', () => {
  assert.deepEqual(pairs(person(1, true, [['discord', 'Al']]), person(2, false, [['character', 'Al']])), []);
  const crowd = [1, 2, 3, 4].map((i) => person(i, false, [['past', 'Zezima']]));
  assert.deepEqual(pairs(...crowd, person(5, false, [['character', 'Zezima']])), []);
});
