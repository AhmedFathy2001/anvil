// Rank-ups (lib/rankLadders): cleaning ladders, checking needs, "any N of", who is ready, review day.
//
// Run: npx tsx --test tests/rank-ladders.test.ts

import { test } from 'node:test';
import assert from 'node:assert/strict';

import { checkNeeds, cleanLadder, cleanReq, emptyFacts, lastReviewAt, planSeat, reqWords, standingOf, type Ladder, type SeatFacts } from '../src/lib/rankLadders.ts';

function facts(p: Partial<SeatFacts> = {}): SeatFacts {
  return { ...emptyFacts(), ...p };
}

const ladder = cleanLadder({
  id: 'l1',
  name: 'Main',
  kind: 'ingame',
  ranks: [
    { id: 'r1', name: 'Recruit', needs: { all: [] } },
    { id: 'r2', name: 'Corporal', needs: { all: [{ id: 'a', type: 'total', n: 1500 }, { id: 'b', type: 'days', n: 14 }] }, keep: [{ id: 'k', type: 'streak', n: 2 }] },
    {
      id: 'r3',
      name: 'Sergeant',
      needs: {
        all: [{ id: 'c', type: 'total', n: 1800 }],
        any: [{ need: 2, of: [{ id: 'd', type: 'kc', key: 'vorkath', n: 100 }, { id: 'e', type: 'kc', key: 'zulrah', n: 100 }, { id: 'f', type: 'staff', label: 'Helped a new member' }] }],
      },
    },
    { id: 'r4', name: 'Captain', staffOnly: true, needs: { all: [] } },
  ],
}) as Ladder;

test('cleaning: bad needs are dropped, labels required where needed, discord-only auto', () => {
  assert.equal(cleanReq({ type: 'level', n: 150, key: 'attack' })?.n, 99);
  assert.equal(cleanReq({ type: 'level', n: 50 }), null); // no skill
  assert.equal(cleanReq({ type: 'staff' }), null); // no label
  assert.equal(cleanReq({ type: 'nope', n: 1 }), null);
  assert.equal(cleanReq({ type: 'events', n: 3 })?.days, 30);
  assert.equal(cleanLadder({ name: 'x', kind: 'ingame', auto: true })?.auto, false);
  assert.equal(cleanLadder({ name: 'x', kind: 'discord', auto: true })?.auto, true);
  assert.equal(cleanLadder({ name: '' }), null);
  assert.equal(ladder.ranks.length, 4);
});

test('any N of: staff checks can fill a group, and then it waits on staff', () => {
  const sgt = ladder.ranks[2].needs;
  const one = checkNeeds(sgt, facts({ skills: { overall: { level: 1900, xp: 0 } }, bosses: { vorkath: 150 } }));
  assert.equal(one.auto, true);
  assert.equal(one.met, false);
  assert.equal(standingOf(one), 'staff');
  const ticked = checkNeeds(sgt, facts({ skills: { overall: { level: 1900, xp: 0 } }, bosses: { vorkath: 150 }, ticks: new Set(['f']) }));
  assert.equal(standingOf(ticked), 'ready');
  const both = checkNeeds(sgt, facts({ skills: { overall: { level: 1900, xp: 0 } }, bosses: { vorkath: 150, zulrah: 120 } }));
  assert.equal(standingOf(both), 'ready');
  const short = checkNeeds(sgt, facts({ skills: { overall: { level: 1700, xp: 0 } }, bosses: { vorkath: 150, zulrah: 120 } }));
  assert.equal(short.missing, 1);
  assert.equal(standingOf(short), 'almost');
});

test('planning: jump to the highest rank they meet, never a staff-only one, slipped on keep rules', () => {
  const big = facts({ skills: { overall: { level: 2000, xp: 0 } }, daysInClan: 60, bosses: { vorkath: 200, zulrah: 200 } });
  const p = planSeat(ladder, 'Recruit', big);
  assert.equal(ladder.ranks[p.target!].name, 'Sergeant');
  assert.equal(p.standing, 'ready');

  const top = planSeat(ladder, 'Sergeant', big);
  assert.equal(top.target, null); // Captain is staff-only

  const newbie = planSeat(ladder, 'Recruit', facts({ skills: { overall: { level: 1600, xp: 0 } }, daysInClan: 3 }));
  assert.equal(ladder.ranks[newbie.target!].name, 'Corporal');
  assert.equal(newbie.standing, 'almost');

  const corp = planSeat(ladder, 'corporal', facts({ streakWeeks: 0 }));
  assert.equal(corp.slipped.length, 1);

  // A title the ladder doesn't know is left alone.
  assert.equal(planSeat(ladder, 'Deputy Owner', big).target, null);
  // Nobody on the ladder yet starts at the bottom.
  assert.equal(planSeat(ladder, null, big).target, 2);
});

test('PBs are times to beat', () => {
  const l = cleanLadder({ name: 'x', ranks: [{ name: 'A', needs: { all: [{ type: 'pb', key: 'vorkath', n: 90 }] } }] }) as Ladder;
  assert.equal(planSeat(l, null, facts({ pbs: { 'vorkath|0': 85 } })).standing, 'ready');
  assert.notEqual(planSeat(l, null, facts({ pbs: { 'vorkath|0': 95 } })).standing, 'ready');
  assert.equal(reqWords(l.ranks[0].needs.all[0]), 'vorkath under 1:30');
});

test('review day: the last one at or before now', () => {
  const l = { reviewDay: 0, reviewHour: 18 }; // Sunday 18:00 UTC
  const thu = Date.UTC(2026, 11, 10, 12); // Thursday
  assert.equal(new Date(lastReviewAt(l, thu)).toISOString(), '2026-12-06T18:00:00.000Z');
  const sunEarly = Date.UTC(2026, 11, 13, 10);
  assert.equal(new Date(lastReviewAt(l, sunEarly)).toISOString(), '2026-12-06T18:00:00.000Z');
  const sunLate = Date.UTC(2026, 11, 13, 19);
  assert.equal(new Date(lastReviewAt(l, sunLate)).toISOString(), '2026-12-13T18:00:00.000Z');
});
