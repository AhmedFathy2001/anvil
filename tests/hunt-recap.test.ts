import { test } from 'node:test';
import assert from 'node:assert/strict';
import { buildHuntRecap, huntDays, type HuntRecapRow } from '../src/lib/competitionRecap.ts';

const days = ['2026-11-10', '2026-11-11', '2026-11-12'];
let id = 0;
const at = (day: number, hour = 10) => `${days[day]}T${String(hour).padStart(2, '0')}:00:00.000Z`;
const drop = (day: number, itemName = 'Tanzanite fang', over: Partial<HuntRecapRow['drops'][number]> = {}) => ({
  id: ++id, itemName, source: 'Zulrah', occurredAt: at(day), rarity: null, kc: null, pet: false, ...over,
});
/** A drops hunt row: each drop scores one, on its day. */
const hunter = (rsn: string, dropDays: number[], over: Partial<HuntRecapRow> = {}): HuntRecapRow => {
  const drops = dropDays.map((d) => drop(d));
  return { rsn, isMe: false, count: drops.length, kills: null, events: drops.map((d) => ({ at: d.occurredAt, pts: 1 })), drops, decidedAt: null, ...over };
};
const hunt = (rows: HuntRecapRow[], over: Partial<Parameters<typeof buildHuntRecap>[0]> = {}) =>
  buildHuntRecap({ rule: 'most', endsAll: false, floorZero: false, days, rows, deaths: [], together: [], ...over });

test('day by day adds up to the final score, whatever the times cannot place landing last', () => {
  const [d] = huntDays([{ count: 10, events: [{ at: at(0), pts: 3 }, { at: '', pts: 2 }, { at: at(2), pts: 1 }] }], days, false);
  // The untimed 2 counts from the start; the 4 the events do not explain (staff) is the last day's.
  assert.deepEqual(d, [5, 0, 5]);
});

test('a rush that never goes below zero is played in order', () => {
  // Two deaths at 0 cost nothing; the kill after them counts in full.
  const events = [{ at: at(0, 1), pts: -1 }, { at: at(0, 2), pts: -1 }, { at: at(1), pts: 5 }, { at: at(2), pts: -2 }];
  assert.deepEqual(huntDays([{ count: 3, events }], days, true)[0], [0, 5, -2]);
  assert.deepEqual(huntDays([{ count: 1, events }], days, false)[0], [-2, 5, -2]);
});

test('a drops hunt: the lead changing hands, the winner since their last take, the biggest day', () => {
  // Ann leads day 1, Bob takes it on day 2, Cat finishes ahead on day 3.
  const rows = [hunter('Cat', [2, 2, 2, 2]), hunter('Bob', [1, 1, 1]), hunter('Ann', [0])];
  const r = hunt(rows);
  assert.equal(r.leadChanges, 2);
  assert.deepEqual(r.leader, { rsn: 'Cat', sinceDay: 2 });
  assert.deepEqual(r.biggestDay, { rsn: 'Cat', value: 4, day: 2 });
  assert.deepEqual(r.winner, { rsn: 'Cat', count: 4 });
  assert.equal(r.drops, 8);
  assert.equal(r.total, 8);
  assert.equal(r.pointsLost, null);
  assert.equal(r.deathBoard, null);
  assert.equal(r.together, null);
});

test('first to get it: no lead changes, the winner in first from the day they got it', () => {
  const rows = [hunter('Bob', [1], { decidedAt: at(1) }), hunter('Ann', [2, 2], { decidedAt: at(2) })];
  const r = hunt(rows, { rule: 'first' });
  assert.equal(r.leadChanges, null);
  assert.deepEqual(r.leader, { rsn: 'Bob', sinceDay: 1 });
});

test('luck needs kills: shown when the hunt knows them, left out when it does not', () => {
  const rows = [
    hunter('Ann', [0, 1], { kills: 400 }),
    hunter('Bob', [1], { kills: 100 }),
    hunter('Cat', [], { kills: 900 }),
    hunter('Dee', [], { kills: null }),
  ];
  rows[0].drops[0] = { ...rows[0].drops[0], itemName: 'Pet snakeling', rarity: 4000, pet: true };
  const r = hunt(rows);
  assert.equal(r.pets, 1);
  assert.equal(r.luck?.rarest?.itemName, 'Pet snakeling');
  assert.deepEqual(r.luck?.luckiest, { rsn: 'Bob', drops: 1, kills: 100 });
  assert.deepEqual(r.luck?.driest, { rsn: 'Cat', kills: 900 });

  const blind = hunt(rows.map((row) => ({ ...row, kills: null })));
  assert.equal(blind.luck?.luckiest, null);
  assert.equal(blind.luck?.driest, null);
  assert.equal(blind.luck?.list.length, 3);
});

test('a rush: who died most and what it cost, cleanest, kills together', () => {
  const rush = (rsn: string, count: number, kills: number, deaths: number, pointsLost: number, isMe = false): HuntRecapRow => ({
    rsn, isMe, count, kills, events: [{ at: at(1), pts: count }], drops: [], decidedAt: null, deaths, pointsLost,
  });
  const rows = [rush('Ann', 300, 310, 2, 10), rush('Bob', 250, 270, 4, 20, true), rush('Cat', 100, 120, 0, 0)];
  const r = hunt(rows, {
    rule: 'rush',
    floorZero: true,
    deaths: [
      { rsn: 'Bob', source: 'Vorkath', at: at(1, 1) },
      { rsn: 'Bob', source: 'Vorkath', at: at(1, 2) },
      { rsn: 'Bob', source: 'Zulrah', at: at(1, 3) },
      { rsn: 'Ann', source: 'Zulrah', at: at(0) },
    ],
    together: [
      { target: 'Nex', at: at(0), who: ['Ann', 'Bob'] },
      { target: 'Nex', at: at(2), who: ['Ann', 'Bob', 'Cat'] },
    ],
  });
  // Bob's fourth death had no time kept: it still counts, nowhere in particular.
  assert.equal(r.deaths, 6);
  assert.deepEqual(r.deathBoard?.top.map((t) => `${t.rsn} ${t.count} -${t.lost}`), ['Bob 4 -20', 'Ann 2 -10']);
  assert.deepEqual(r.deathBoard?.top[0].split, [{ source: 'Vorkath', count: 2 }, { source: 'somewhere unnamed', count: 1 }, { source: 'Zulrah', count: 1 }]);
  assert.deepEqual(r.deathBoard?.worstDay, { rsn: 'Bob', count: 3, source: null, day: days[1] });
  assert.deepEqual(r.deathBoard?.cleanest, { rsn: 'Cat', kills: 120, deaths: 0 });
  assert.equal(r.pointsLost, 30);
  assert.equal(r.killsPerDeath, Math.round(700 / 6));
  assert.equal(r.together?.count, 2);
  assert.deepEqual(r.together?.most, { rsn: 'Ann', count: 2 });
  assert.equal(r.together?.latest[0].who.length, 3);
  assert.deepEqual(r.mine, { bestDay: { value: 250, day: 1 }, drops: 0, deaths: 4, killsPerDeath: 68 });
});

test('the viewer gets their own hunt and their rarest drop, nobody else does', () => {
  const rows = [hunter('Ann', [0, 1]), hunter('Me', [1, 2], { isMe: true })];
  rows[1].drops[1] = { ...rows[1].drops[1], itemName: 'Magic fang', rarity: 1024 };
  const r = hunt(rows);
  assert.deepEqual(r.mine, { bestDay: { value: 1, day: 1 }, drops: 2, deaths: 0, killsPerDeath: null });
  assert.equal(r.myBest?.itemName, 'Magic fang');
  assert.equal(hunt([hunter('Ann', [0])]).mine, null);
  assert.equal(hunt([hunter('Ann', [0])]).myBest, null);
});
