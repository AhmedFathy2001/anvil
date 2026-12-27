// Members not on Anvil yet (lib/hiscoresMembers): who gets read, how often, what is kept, and who may
// see them. Pure: no database. Run: npx tsx --test tests/hiscores-members.test.ts

import { test } from 'node:test';
import assert from 'node:assert/strict';

import {
  agoWords,
  clanBusyness,
  competitionMayEnter,
  countedFrom,
  countingWeeks,
  fillerOrder,
  hiscoresOnlyDue,
  inviteText,
  maskHiddenNames,
  memberSource,
  outsiderMayName,
  readingsExpired,
  rosterSeatReadable,
  settingOn,
  sourceCounts,
  sourceSummary,
  thinToWeekly,
  trackedDue,
  weekOf,
} from '../src/lib/hiscoresMembers.ts';

const NOW = Date.parse('2026-12-20T12:00:00Z');
const daysAgo = (n: number) => new Date(NOW - n * 86_400_000).toISOString();

test('settings are on until the clan turns them off', () => {
  assert.equal(settingOn(null), true);
  assert.equal(settingOn(''), true);
  assert.equal(settingOn('true'), true);
  assert.equal(settingOn('false'), false);
  assert.equal(settingOn('0'), false);
});

test('member source: on Anvil, hiscores, not ranked, not read', () => {
  const base = { claimed: false, status: 'active', hasReading: true, clanReads: true, optedOut: false };
  assert.equal(memberSource({ ...base, claimed: true }), 'anvil');
  // On Anvil wins over everything: the clan switch is about names NOT on Anvil.
  assert.equal(memberSource({ ...base, claimed: true, clanReads: false, optedOut: true }), 'anvil');
  assert.equal(memberSource(base), 'hiscores');
  assert.equal(memberSource({ ...base, status: 'unranked' }), 'unranked');
  assert.equal(memberSource({ ...base, hasReading: false }), 'unranked');
  assert.equal(memberSource({ ...base, clanReads: false }), 'off');
  assert.equal(memberSource({ ...base, optedOut: true }), 'off');
});

test('counts and the header line', () => {
  const rows = [
    ...Array(112).fill({ source: 'anvil' }),
    ...Array(46).fill({ source: 'hiscores' }),
    ...Array(2).fill({ source: 'unranked' }),
  ];
  const c = sourceCounts(rows);
  assert.deepEqual(c, { total: 160, anvil: 112, hiscores: 46, unranked: 2, off: 0 });
  assert.equal(sourceSummary(c), '112 on Anvil, 46 from the hiscores, 2 not on the hiscores');
  assert.equal(sourceSummary({ total: 3, anvil: 3, hiscores: 0, unranked: 0, off: 0 }), '3 on Anvil');
});

test('counted from words', () => {
  assert.equal(countedFrom('anvil', null), 'Anvil, everything');
  assert.equal(countedFrom('hiscores', '2026-09-09'), 'Hiscores since Sep 9');
  assert.equal(countedFrom('unranked', null), 'Not ranked on the hiscores');
  assert.equal(agoWords(daysAgo(2), NOW), '2 days ago');
  assert.equal(agoWords(daysAgo(0.1), NOW), 'today');
  assert.equal(agoWords(null, NOW), null);
});

test('who gets read: roster members only, claimed always, unclaimed while the clan reads and they did not opt out', () => {
  const seat = { claimed: false, kind: 'member', left: false, clanReads: true, optedOut: false };
  assert.equal(rosterSeatReadable(seat), true);
  assert.equal(rosterSeatReadable({ ...seat, claimed: true, clanReads: false }), true);
  assert.equal(rosterSeatReadable({ ...seat, clanReads: false }), false);
  assert.equal(rosterSeatReadable({ ...seat, optedOut: true }), false);
  // Off the roster read: readings stop.
  assert.equal(rosterSeatReadable({ ...seat, left: true }), false);
  assert.equal(rosterSeatReadable({ ...seat, left: true, claimed: true }), false);
  // A guest or event seat is never roster filler: nobody is read for merely being seen.
  assert.equal(rosterSeatReadable({ ...seat, kind: 'guest' }), false);
  assert.equal(rosterSeatReadable({ ...seat, kind: 'event' }), false);
});

test('competitions: unclaimed names enter only while the clan allows it', () => {
  const s = { claimed: false, clanReads: true, clanCompetitions: true, optedOut: false };
  assert.equal(competitionMayEnter(s), true);
  assert.equal(competitionMayEnter({ ...s, clanCompetitions: false }), false);
  assert.equal(competitionMayEnter({ ...s, clanReads: false }), false);
  assert.equal(competitionMayEnter({ ...s, optedOut: true }), false);
  assert.equal(competitionMayEnter({ ...s, claimed: true, clanCompetitions: false }), true);
});

test('cadence: never read now, active on the ladder, quiet weekly at most', () => {
  // Never read.
  assert.equal(hiscoresOnlyDue({ ladderDue: true, polledAt: null, changedAt: null }, NOW), true);
  // The ladder says not yet: never overridden.
  assert.equal(hiscoresOnlyDue({ ladderDue: false, polledAt: null, changedAt: null }, NOW), false);
  // Active (moved 2 days ago), read 3 hours ago: the ladder decides.
  assert.equal(hiscoresOnlyDue({ ladderDue: true, polledAt: daysAgo(0.125), changedAt: daysAgo(2) }, NOW), true);
  // Quiet (moved 20 days ago), read 3 days ago: wait for the week.
  assert.equal(hiscoresOnlyDue({ ladderDue: true, polledAt: daysAgo(3), changedAt: daysAgo(20) }, NOW), false);
  // Quiet, read 8 days ago: due.
  assert.equal(hiscoresOnlyDue({ ladderDue: true, polledAt: daysAgo(8), changedAt: daysAgo(20) }, NOW), true);
  // Never moved at all, read yesterday: quiet.
  assert.equal(hiscoresOnlyDue({ ladderDue: true, polledAt: daysAgo(1), changedAt: null }, NOW), false);
  // Stored in the database's space format too.
  assert.equal(hiscoresOnlyDue({ ladderDue: true, polledAt: '2026-12-19 12:00:00', changedAt: null }, NOW), false);
});

test('order: never read, then active, then busier clans, then longest waiting', () => {
  const busy = clanBusyness(
    [
      { clanId: 1, changedAt: daysAgo(1) },
      { clanId: 1, changedAt: daysAgo(2) },
      { clanId: 2, changedAt: daysAgo(30) },
      { clanId: 2, changedAt: daysAgo(1) },
    ],
    NOW,
  );
  assert.equal(busy.get(1), 1);
  assert.equal(busy.get(2), 0.5);
  const rows = [
    { id: 'quietBusy', neverSeen: false, active: false, busy: 1, nextDueAt: '2026-12-01' },
    { id: 'quietIdle', neverSeen: false, active: false, busy: 0.1, nextDueAt: '2026-11-01' },
    { id: 'active', neverSeen: false, active: true, busy: 0, nextDueAt: '2026-12-10' },
    { id: 'new', neverSeen: true, active: false, busy: 0, nextDueAt: null },
  ];
  assert.deepEqual(rows.sort(fillerOrder).map((r) => r.id), ['new', 'active', 'quietBusy', 'quietIdle']);
});

test('retention: unclaimed, not read any more, last reading over 30 days old', () => {
  assert.equal(readingsExpired({ claimed: false, readNow: false, polledAt: daysAgo(31) }, NOW), true);
  assert.equal(readingsExpired({ claimed: false, readNow: false, polledAt: daysAgo(29) }, NOW), false);
  assert.equal(readingsExpired({ claimed: false, readNow: true, polledAt: daysAgo(90) }, NOW), false);
  // On Anvil: theirs, never deleted by this.
  assert.equal(readingsExpired({ claimed: true, readNow: false, polledAt: daysAgo(400) }, NOW), false);
  assert.equal(readingsExpired({ claimed: false, readNow: false, polledAt: null }, NOW), true);
});

test('one point a week: finished weeks fold into their last day, gains summed; recent weeks untouched', () => {
  assert.equal(weekOf('2026-12-20'), '2026-12-14'); // a Sunday belongs to the Monday before
  assert.equal(weekOf('2026-12-14'), '2026-12-14');
  const rows = [
    { id: 1, day: '2026-12-01', xpGained: 100, ehpMilliGained: 10, ehbMilliGained: 0, deltas: '{"skills":{"slayer":100}}' },
    { id: 2, day: '2026-12-03', xpGained: 50, ehpMilliGained: 5, ehbMilliGained: 2, deltas: '{"skills":{"slayer":20,"magic":30},"bosses":{"vorkath":3}}' },
    { id: 3, day: '2026-12-09', xpGained: 70, ehpMilliGained: 7, ehbMilliGained: 0, deltas: null },
    { id: 4, day: '2026-12-15', xpGained: 1, ehpMilliGained: 0, ehbMilliGained: 0, deltas: null },
    { id: 5, day: '2026-12-16', xpGained: 2, ehpMilliGained: 0, ehbMilliGained: 0, deltas: null },
  ];
  const plan = thinToWeekly(rows, '2026-12-20', 0);
  // With the default four weeks kept, all of these are recent.
  assert.deepEqual(thinToWeekly(rows, '2026-12-20'), { updates: [], deleteIds: [] });
  assert.equal(thinToWeekly(rows, '2027-01-25').deleteIds.length, 2);
  assert.deepEqual(plan.deleteIds, [1]);
  assert.equal(plan.updates.length, 1);
  const u = plan.updates[0];
  assert.equal(u.id, 2);
  assert.equal(u.xpGained, 150);
  assert.equal(u.ehpMilliGained, 15);
  assert.equal(u.ehbMilliGained, 2);
  assert.deepEqual(JSON.parse(u.deltas!), { skills: { slayer: 120, magic: 30 }, bosses: { vorkath: 3 } });
  // Nothing to do the second time round.
  const after = rows.filter((r) => r.id !== 1).map((r) => (r.id === 2 ? { ...r, ...u } : r));
  assert.deepEqual(thinToWeekly(after, '2026-12-20', 0), { updates: [], deleteIds: [] });
});

test('privacy: an outsider may name a character only once it is on Anvil', () => {
  assert.equal(outsiderMayName({ claimed: false }), false);
  assert.equal(outsiderMayName({ claimed: true }), true);
});

test('privacy: hidden names are masked in place, so nobody inherits a place', () => {
  const hidden = new Set(['elvarg slayer', 'gim muffin']);
  const view = {
    entries: [{ rsn: 'Elvarg_Slayer', gained: 9 }, { rsn: 'Bonbonmon', gained: 5 }, { rsn: 'Gim Muffin', gained: 1 }],
    dailyLeaders: ['Elvarg Slayer', null, 'Bonbonmon'],
    awards: [{ who: 'elvarg slayer', title: 'Early bird', blurb: 'Elvarg Slayer is not a name field' }],
    me: null,
    metricLabel: 'Slayer',
  };
  const out = maskHiddenNames(view, hidden);
  assert.deepEqual(out.entries.map((e) => e.rsn), ['Clan member 1', 'Bonbonmon', 'Clan member 2']);
  assert.deepEqual(out.entries.map((e) => e.gained), [9, 5, 1]);
  assert.deepEqual(out.dailyLeaders, ['Clan member 1', null, 'Bonbonmon']);
  assert.equal(out.awards[0].who, 'Clan member 1');
  assert.equal(out.metricLabel, 'Slayer');
  // Nothing hidden: the same object back.
  assert.equal(maskHiddenNames(view, new Set()), view);
});

test('when they join: whole weeks counted before the claim', () => {
  assert.equal(countingWeeks('2026-09-09', '2026-12-16T10:00:00Z'), 14);
  assert.equal(countingWeeks('2026-12-10', '2026-12-16T10:00:00Z'), null);
  assert.equal(countingWeeks(null, '2026-12-16T10:00:00Z'), null);
  assert.equal(countingWeeks('2026-09-09', null), null);
});

test('invite text names them, the clan and what is waiting', () => {
  const t = inviteText({ rsn: 'Elvarg Slayer', clanName: 'The AFK Spot', url: 'https://anvilosrs.com/c/afk', since: '2026-09-09' });
  assert.match(t, /Hey Elvarg Slayer, The AFK Spot/);
  assert.match(t, /https:\/\/anvilosrs\.com\/c\/afk/);
  assert.match(t, /since 9 September/);
  assert.doesNotMatch(t, / · /);
});

test('a looked-up name is read once a day while it plays, once a week while quiet', () => {
  const at = (h: number) => new Date(NOW - h * 3_600_000).toISOString();
  assert.equal(trackedDue({ ladderDue: true, polledAt: null, changedAt: null }, NOW), true);
  assert.equal(trackedDue({ ladderDue: true, polledAt: at(3), changedAt: at(3) }, NOW), false);
  assert.equal(trackedDue({ ladderDue: true, polledAt: at(21), changedAt: at(30) }, NOW), true);
  assert.equal(trackedDue({ ladderDue: true, polledAt: at(21), changedAt: daysAgo(20) }, NOW), false);
  assert.equal(trackedDue({ ladderDue: true, polledAt: daysAgo(8), changedAt: daysAgo(20) }, NOW), true);
  assert.equal(trackedDue({ ladderDue: false, polledAt: at(21), changedAt: at(30) }, NOW), false);
});
