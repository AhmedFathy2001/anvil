// lib/clanYearRules: Clan Wrapped. Who counts from when, totals, loot, events, PBs, slides.
//
// Run: npx tsx --test tests/clan-year-rules.test.ts

import { test } from 'node:test';
import assert from 'node:assert/strict';

import {
  MAX_FROM_LEVEL_3,
  bigWords,
  buildClanStory,
  clanTotals,
  countsFrom,
  daysSoFar,
  eventDays,
  eventHighlights,
  formatCounts,
  joinedInYear,
  longestWeekRun,
  marginWords,
  maxedAccounts,
  memberYear,
  pbHighlights,
  tallyNames,
  yearLoot,
  type ClanEventResult,
  type ClanStoryInput,
} from '../src/lib/clanYearRules';
import { pbsSetInPeriod } from '../src/lib/monthlyWrappedRules';
import type { StoryDayRow, StoryIcons } from '../src/lib/yearlyStoryRules';

const icons: StoryIcons = {
  skill: (k) => `/s/${k}`,
  boss: (k) => `/b/${k}`,
  item: (id) => `/i/${id}`,
  bossRender: (k) => `/r/${k}`,
};
const noHours = () => ({ skills: {}, bosses: {} });
const row = (day: string, xp: number, bosses: Record<string, number> = {}, skills: Record<string, number> = { slayer: xp }): StoryDayRow => ({
  day,
  xpGained: xp,
  ehbMilliGained: Object.keys(bosses).length ? 1000 : 0,
  deltas: JSON.stringify({ skills, bosses }),
});

test('a member counts from their in-game join day when it fell this year, else 1 January', () => {
  assert.equal(countsFrom('2026', '2026-11-03'), '2026-11-03');
  assert.equal(countsFrom('2026', '2024-05-01'), '2026-01-01');
  assert.equal(countsFrom('2026', null), '2026-01-01');
  assert.equal(countsFrom('2026', 'garbage'), '2026-01-01');
});

test('memberYear leaves out the days before they joined', () => {
  const m = memberYear({ accountId: 1, rsn: 'A', from: '2026-06-01' }, '2026', [row('2026-05-31', 50_000, { vorkath: 3 }), row('2026-06-02', 20_000, { vorkath: 2 })], '2026-12-20', noHours);
  assert.equal(m.xp, 20_000);
  assert.equal(m.kills, 2);
  assert.deepEqual(m.days.activeDays, ['2026-06-02']);
});

test('clanTotals adds members up and counts a day once however many played it', () => {
  const a = memberYear({ accountId: 1, rsn: 'A', from: '2026-01-01' }, '2026', [row('2026-03-01', 10_000, { vorkath: 2 })], '2026-12-20', () => ({ skills: { slayer: 2 }, bosses: { vorkath: 1 } }));
  const b = memberYear({ accountId: 2, rsn: 'B', from: '2026-01-01' }, '2026', [row('2026-03-01', 5_000, { zulrah: 4 }), row('2026-03-02', 3_000)], '2026-12-20', () => ({ skills: { slayer: 1 }, bosses: {} }));
  const t = clanTotals([a, b]);
  assert.equal(t.xp, 18_000);
  assert.equal(t.kills, 6);
  assert.equal(t.bosses, 2);
  assert.equal(t.daysPlayed, 2);
  assert.deepEqual(t.hours, { skills: { slayer: 3 }, bosses: { vorkath: 1 } });
  assert.equal(t.firstDay, '2026-03-01');
});

test('days and weeks so far, and the comparison', () => {
  assert.equal(daysSoFar('2026', '2026-01-01'), 1);
  assert.equal(daysSoFar('2026', '2026-12-20'), 354);
  assert.equal(daysSoFar('2025', '2026-12-20'), 365);
  assert.equal(maxedAccounts(MAX_FROM_LEVEL_3 * 31 + 5), 31);
  assert.equal(maxedAccounts(MAX_FROM_LEVEL_3 - 1), 0);
  assert.equal(bigWords(4_120_000_000), '4.1 billion');
  assert.equal(bigWords(312_400_000), '312 million');
  assert.equal(bigWords(84_000), '84,000');
});

test('streaks, joins', () => {
  assert.equal(longestWeekRun([true, true, false, true, true, true, false]), 3);
  assert.equal(longestWeekRun([]), 0);
  // A first roster sync logs everyone as "joined"; only an in-game join date in the year counts.
  assert.equal(joinedInYear([{ ingameJoinedOn: '2026-02-01' }, { ingameJoinedOn: '2025-12-31' }, { ingameJoinedOn: null }], '2026'), 1);
});

test('loot: rarest first, a drop sent twice counts once, megarares counted', () => {
  const l = yearLoot([
    { rsn: 'A', kind: 'unique', itemId: 1, itemName: 'Hydra’s claw', denominator: 1001, occurredAt: '2026-08-01 10:00:00' },
    { rsn: 'A', kind: 'unique', itemId: 1, itemName: 'Hydra’s claw', denominator: 1001, occurredAt: '2026-08-01 10:00:02' },
    { rsn: 'B', kind: 'unique', itemId: 2, itemName: 'Twisted bow', denominator: 34_500, occurredAt: '2026-03-01 10:00:00' },
    { rsn: 'C', kind: 'pet', itemId: 3, itemName: 'Ikkle hydra', denominator: 3000, occurredAt: '2026-04-01 10:00:00' },
    { rsn: 'D', kind: 'unique', itemId: 4, itemName: 'Common thing', denominator: 50, occurredAt: '2026-04-01 10:00:00' },
    { rsn: 'D', kind: 'loot', itemId: 5, itemName: 'A haul', denominator: 9000, occurredAt: '2026-04-01 10:00:00' },
  ]);
  assert.deepEqual(l.rare.map((d) => d.itemName), ['Twisted bow', 'Ikkle hydra', 'Hydra’s claw']);
  assert.equal(l.mega, 3);
  assert.equal(l.pets, 1);
});

const ev = (id: number, over: Partial<ClanEventResult> = {}): ClanEventResult => ({
  id,
  name: `Event ${id}`,
  mode: 'classic',
  startDate: '2026-03-01T18:00:00.000Z',
  endDate: '2026-03-08T18:00:00.000Z',
  players: 10,
  tilesFinished: 0,
  teams: [],
  accountIds: [],
  ...over,
});

test('events: counted by format, and the three worth remembering', () => {
  assert.equal(
    formatCounts([ev(1), ev(2), ev(3, { mode: 'battleship' })], [{ type: 'boss' }, { type: 'boss' }, { type: 'skill' }]),
    '2 bingos, 1 battleship, 2 boss weeks and 1 skill week',
  );
  assert.equal(formatCounts([ev(1)], []), '1 bingo');
  assert.equal(eventDays(ev(1)), 7);
  assert.equal(eventDays(ev(1, { endDate: null })), null);
  const h = eventHighlights([
    ev(1, { players: 94, teams: [{ name: 'A', rank: 1, score: 9000, unit: 'pts', mvp: null }, { name: 'B', rank: 2, score: 8960, unit: 'pts', mvp: null }] }),
    ev(2, { players: 20, endDate: '2026-03-10T18:00:00.000Z', teams: [{ name: 'A', rank: 1, score: 25, unit: 'tiles', mvp: null }, { name: 'B', rank: 2, score: 24, unit: 'tiles', mvp: null }] }),
  ]);
  assert.deepEqual(h.biggest, { name: 'Event 1', players: 94 });
  // 40 of 9,000 is closer than 1 of 25.
  assert.deepEqual(h.closest, { name: 'Event 1', gap: 40, unit: 'pts' });
  assert.deepEqual(h.longest, { name: 'Event 2', days: 9 });
  assert.equal(marginWords(1, 'tiles'), 'by 1 tile');
  assert.equal(marginWords(40, 'pts'), 'by 40 points');
});

test('tallyNames ignores case and blanks', () => {
  assert.deepEqual(tallyNames(['Red Wolves', 'red wolves', null, '', 'Blue']), [
    { name: 'Red Wolves', count: 2 },
    { name: 'Blue', count: 1 },
  ]);
});

test('PBs: the first push stays out, and the most shared activities are named with their fastest time', () => {
  const rows = [
    { achievedAt: '2026-02-01 10:00:00', activity: 'vorkath' },
    { achievedAt: '2026-02-01 10:20:00', activity: 'zulrah' },
    { achievedAt: '2026-07-01 10:00:00', activity: 'vorkath' },
  ];
  assert.deepEqual(pbsSetInPeriod(rows, '2026').map((r) => r.activity), ['vorkath']);
  const hi = pbHighlights([
    { rsn: 'A', activity: 'alchemical hydra', teamSize: 0, centis: 8100 },
    { rsn: 'B', activity: 'alchemical hydra', teamSize: 0, centis: 9000 },
    { rsn: 'C', activity: 'chambers of xeric', teamSize: 1, centis: 102_200 },
  ]);
  assert.deepEqual(hi[0], { label: 'Alchemical Hydra', rsn: 'A', time: '1:21' });
  assert.equal(hi[1].label, 'Chambers Of Xeric, solo');
});

function input(over: Partial<ClanStoryInput> = {}): ClanStoryInput {
  const members = [
    memberYear({ accountId: 1, rsn: 'Drenvox', from: '2026-01-01' }, '2026', [row('2026-03-01', 4_000_000, { alchemicalHydra: 40 }), row('2026-03-02', 2_000)], '2026-12-20', () => ({ skills: { slayer: 30, agility: 20 }, bosses: { alchemicalHydra: 50 } })),
    memberYear({ accountId: 2, rsn: 'Taurak', from: '2026-01-01' }, '2026', [row('2026-03-01', 1_000_000)], '2026-12-20', () => ({ skills: { slayer: 5 }, bosses: {} })),
  ];
  return {
    clanName: 'The AFK Spot',
    year: '2026',
    today: '2026-12-20',
    banner: null,
    members,
    totals: clanTotals(members),
    loot: yearLoot([]),
    events: [],
    weeklies: [],
    pbCount: 0,
    pbRows: [],
    joined: 0,
    rankChanges: 0,
    ...over,
  };
}

test('an empty year is the opening and the closing card, nothing else', () => {
  const s = buildClanStory(input({ members: [], totals: clanTotals([]) }), icons);
  assert.deepEqual(s.map((x) => x.id), ['opening', 'close']);
  assert.match(s[0].line, /^0 members, 50 weeks/);
});

test('slides only appear with something behind them, in story order', () => {
  const s = buildClanStory(input(), icons);
  assert.deepEqual(s.map((x) => x.id), ['opening', 'together', 'activities', 'people', 'close']);
  const together = s.find((x) => x.id === 'together')!;
  assert.equal(together.big, '5 million XP');
  assert.equal(together.foot, 'From the plugin and hiscores readings, members only');
  const acts = s.find((x) => x.id === 'activities')!;
  assert.equal(acts.rows[0].label, 'Alchemical Hydra');
  assert.equal(acts.foot, 'Hours are close, not exact');
  for (const x of s) {
    assert.ok(!/ · /.test(`${x.kicker}${x.big}${x.line}${x.rows.map((r) => `${r.label}${r.detail}${r.value}`).join('')}`), `no middle dots on ${x.id}`);
  }
});

test('the full story, with a member’s own slide and their way to their own Wrapped', () => {
  const s = buildClanStory(
    input({
      loot: yearLoot([{ rsn: 'Drenvox', kind: 'unique', itemId: 22966, itemName: 'Hydra’s claw', denominator: 1001, occurredAt: '2026-08-12 10:00:00' }]),
      events: [ev(1, { teams: [{ name: 'Red Wolves', rank: 1, score: 10, unit: 'tiles', mvp: 'Drenvox' }, { name: 'Blue', rank: 2, score: 9, unit: 'tiles', mvp: null }], accountIds: [1], tilesFinished: 19 }), ev(2, { teams: [{ name: 'red wolves', rank: 1, score: 5, unit: 'tiles', mvp: null }, { name: 'X', rank: 2, score: 1, unit: 'tiles', mvp: null }] })],
      weeklies: [{ id: 1, type: 'skill', title: 'Slayer week', winner: 'Taurak', accountIds: [2] }],
      pbCount: 3,
      pbRows: [{ label: 'Alchemical Hydra', rsn: 'Drenvox', time: '1:21' }],
      joined: 4,
      rankChanges: 2,
    }),
    icons,
    { rsn: 'Drenvox', accountIds: [1], wrappedHref: '/p/Drenvox/wrapped/2026' },
  );
  assert.deepEqual(s.map((x) => x.id), ['opening', 'together', 'activities', 'loot', 'events', 'winners', 'pbs', 'people', 'you', 'close']);
  const loot = s.find((x) => x.id === 'loot')!;
  assert.equal(loot.big, '1 megarare');
  assert.deepEqual(loot.rows[0], { label: 'Hydra’s claw', detail: 'Drenvox, in August', value: '1 in 1,001', icon: '/i/22966', gold: true });
  const events = s.find((x) => x.id === 'events')!;
  assert.equal(events.big, '3 events');
  assert.equal(events.line, '2 bingos and 1 skill week. 19 tiles finished.');
  assert.equal(s.find((x) => x.id === 'winners')!.big, 'Red Wolves won 2');
  const people = s.find((x) => x.id === 'people')!;
  assert.equal(people.big, '4 joined');
  assert.match(people.line, /^And 2 members got a new rank\./);
  const you = s.find((x) => x.id === 'you')!;
  assert.equal(you.kicker, 'Just for you, Drenvox');
  assert.match(you.line, /^80% of the clan’s XP, 1 event, and that Hydra’s claw\.$/);
  assert.equal(you.rows.find((r) => r.label === 'Your place in XP')!.value, '1st');
  assert.equal(you.rows.find((r) => r.label === 'Your Wrapped')!.href, '/p/Drenvox/wrapped/2026');
  const close = s.at(-1)!;
  assert.equal(close.line, 'See you in 2027.');
  assert.equal(close.big, '5M XP, 1 megarare, 3 events');
});

test('nobody outside the clan gets the member slide', () => {
  const s = buildClanStory(input(), icons, null);
  assert.ok(!s.some((x) => x.id === 'you'));
  const stranger = buildClanStory(input(), icons, { rsn: 'Nobody', accountIds: [99], wrappedHref: null });
  assert.ok(!stranger.some((x) => x.id === 'you'));
});
