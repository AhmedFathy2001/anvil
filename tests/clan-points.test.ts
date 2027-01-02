// Clan points and splits: the pure rules (lib/clanPoints) and the two rank needs they add.
//
// Run: npm run test:clanpoints

import { test } from 'node:test';
import assert from 'node:assert/strict';

import { cleanPointsConfig, creditedSeat, leastGain, mutualThanks, parseGp, pointTotals, shareOf, thanksRefusal, tilePoints, tookPart, weekOf } from '../src/lib/clanPoints.ts';
import { checkReq, cleanReq, emptyFacts, reqWords } from '../src/lib/rankLadders.ts';

test('settings: defaults fill in, numbers are clamped, off unless switched on', () => {
  const d = cleanPointsConfig({});
  assert.equal(d.on, false);
  assert.equal(d.windowDays, 90);
  assert.deepEqual(d.thanks, { on: true, points: 5, perWeek: 3 });
  const c = cleanPointsConfig({ on: true, windowDays: 3, auto: { event: -5, top3: 9999 }, thanks: { perWeek: 100 }, splits: { on: false, minValue: 5e6 } });
  assert.equal(c.on, true);
  assert.equal(c.windowDays, 7);
  assert.equal(c.auto.event, 0);
  assert.equal(c.auto.top3, 500);
  assert.equal(c.thanks.perWeek, 20);
  assert.deepEqual(c.splits, { on: false, minValue: 5_000_000 });
});

test('weeks start on Monday (UTC), tile points cap per event', () => {
  assert.equal(weekOf(Date.parse('2026-12-10T23:00:00Z')), '2026-12-07'); // a Thursday
  assert.equal(weekOf(Date.parse('2026-12-07T00:00:00Z')), '2026-12-07'); // the Monday itself
  assert.equal(weekOf(Date.parse('2026-12-13T23:59:59Z')), '2026-12-07'); // the Sunday after
  const cfg = cleanPointsConfig({ on: true });
  assert.equal(tilePoints(cfg, 3), 6);
  assert.equal(tilePoints(cfg, 50), 20);
  assert.equal(tilePoints(cfg, 0), 0);
});

test('/thanks: members only, never yourself or your alts, a few a week, the same person once', () => {
  const me = [{ id: 1, kind: 'member', playerId: 10 }, { id: 2, kind: 'member', playerId: 10 }];
  const kev = { id: 5, kind: 'member', playerId: 50 };
  const base = { giverSeats: me, target: kev, sentThisWeek: [], perWeek: 3 };
  assert.equal(thanksRefusal(base), null);
  assert.equal(thanksRefusal({ ...base, giverSeats: [{ id: 1, kind: 'guest', playerId: 10 }] }), 'not_member');
  assert.equal(thanksRefusal({ ...base, target: null }), 'no_target');
  assert.equal(thanksRefusal({ ...base, target: { id: 2, kind: 'member', playerId: 10 } }), 'self');
  assert.equal(thanksRefusal({ ...base, target: { id: 9, kind: 'member', playerId: 10 } }), 'self', 'an alt not seated under the giver is still them');
  assert.equal(thanksRefusal({ ...base, target: { id: 7, kind: 'guest', playerId: 70 } }), null, 'guests can be thanked');
  assert.equal(thanksRefusal({ ...base, sentThisWeek: [{ seatId: 5, playerId: 50 }] }), 'same_person');
  assert.equal(thanksRefusal({ ...base, sentThisWeek: [{ seatId: 6, playerId: 50 }] }), 'same_person', 'their other character counts as them');
  assert.equal(thanksRefusal({ ...base, sentThisWeek: [{ seatId: 3, playerId: 30 }, { seatId: 4, playerId: 40 }, { seatId: 8, playerId: 80 }] }), 'used_up');
});

test('mutual thanks: flagged only when both mostly thank each other', () => {
  const rows = (from: string, to: string, n: number) => Array.from({ length: n }, () => ({ from, to }));
  assert.deepEqual(mutualThanks([...rows('a', 'b', 4), ...rows('b', 'a', 3)]), [['a', 'b']]);
  assert.deepEqual(mutualThanks([...rows('a', 'b', 4), ...rows('b', 'a', 2)]), [], 'under the minimum one way');
  assert.deepEqual(mutualThanks([...rows('a', 'b', 4), ...rows('b', 'a', 3), ...rows('b', 'c', 5)]), [], 'b thanks lots of people');
});

test('points: the window and lifetime, never below zero', () => {
  const now = Date.parse('2026-12-10T00:00:00Z');
  const t = pointTotals([{ points: 10, at: now - 10 * 86_400_000 }, { points: 25, at: now - 100 * 86_400_000 }, { points: -5, at: now }], 90, now);
  assert.deepEqual(t, { recent: 5, lifetime: 30 });
  assert.deepEqual(pointTotals([{ points: -50, at: now }], 90, now), { recent: 0, lifetime: 0 });
});

test('splits: shares include the dropper, gp reads like players write it', () => {
  assert.equal(shareOf(1_200_000_000, 2), 400_000_000);
  assert.equal(shareOf(100, 0), 0);
  assert.equal(parseGp('1.2b'), 1_200_000_000);
  assert.equal(parseGp('350m'), 350_000_000);
  assert.equal(parseGp('75K'), 75_000);
  assert.equal(parseGp('1,500,000'), 1_500_000);
  assert.equal(parseGp('lots'), null);
  assert.equal(parseGp('-5m'), null);
});

test('rank needs: clan points and splits', () => {
  const pts = cleanReq({ type: 'points', n: 100 })!;
  const spl = cleanReq({ type: 'splits', key: 'gp', n: 500_000_000, days: 90 })!;
  const def = cleanReq({ type: 'splits', n: 3 })!;
  assert.equal(def.key, 'given');
  assert.equal(def.days, 0);
  assert.equal(cleanReq({ type: 'splits', key: 'nonsense', n: 1 })!.key, 'given');
  const f = emptyFacts();
  f.points = 120;
  f.splits['gp:90'] = 400_000_000;
  f.splits['given:0'] = 3;
  assert.equal(checkReq(pts, f).met, true);
  assert.equal(checkReq(spl, f).met, false);
  assert.equal(checkReq(def, f).met, true);
  assert.equal(reqWords(pts), '100 clan points');
  assert.equal(reqWords(spl), '500m gp given in splits the plugin saw in the last 90 days');
  assert.equal(reqWords(def), '3 drops split');
});

test('taking part: a drop, or enough XP or kills on tiles the hiscores count', () => {
  const cfg = cleanPointsConfig({ on: true, min: { xp: 50_000, kills: 5 } });
  const none = { submissions: 0, activeDays: 0, xpGained: 0, kcGained: 0 };
  assert.equal(tookPart(cfg, none), false);
  assert.equal(tookPart(cfg, { ...none, submissions: 1 }), true);
  assert.equal(tookPart(cfg, { ...none, xpGained: 49_999, kcGained: 4 }), false);
  assert.equal(tookPart(cfg, { ...none, xpGained: 50_000 }), true);
  assert.equal(tookPart(cfg, { ...none, kcGained: 5 }), true);
  assert.deepEqual([leastGain(cfg, 'skill'), leastGain(cfg, 'boss'), leastGain(cfg, 'efficiency')], [50_000, 5, 1]);
  assert.deepEqual(cleanPointsConfig({ min: { xp: 0, kills: -3 } }).min, { xp: 1, kills: 1 });
});

test('an event several clans run pays one seat: the clan they played for, the character they played', () => {
  const seat = (id: number, clanId: number, accountId: number, kind = 'member') => ({ id, clanId, accountId, kind });
  const seats = [seat(1, 10, 100, 'guest'), seat(2, 20, 100), seat(3, 20, 101)];
  assert.equal(creditedSeat(seats, 101, [20, 10])?.id, 3);
  assert.equal(creditedSeat(seats, 100, [10, 20])?.id, 1);
  assert.equal(creditedSeat(seats, 100, [30, 20])?.id, 2, 'not in the clan they filled in for: their own');
  assert.equal(creditedSeat(seats, 999, [10, 20].reverse())?.id, 2, 'an unlisted alt pays the person’s own seat');
  assert.equal(creditedSeat([], 100, [10]), null);
});
