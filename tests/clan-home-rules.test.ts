import { test } from 'node:test';
import assert from 'node:assert/strict';
import {
  aroundChips,
  boardStandingText,
  foldFinished,
  onNowCta,
  seriesName,
  seriesPrefix,
  spanDays,
  streakLine,
  weekXpLine,
  weeklyStandingText,
  winnersLine,
  raceRows,
  raceNote,
  lootOrder,
  lootRarityText,
  lootTone,
  countdownParts,
  endsInText,
  type FinishedInput,
} from '../src/lib/clanHomeRules.ts';

const NOW = Date.parse('2026-12-19T20:00:00Z');
const day = (d: number) => `2026-12-${String(d).padStart(2, '0')}T21:00:00.000Z`;

function row(key: string, name: string, endedAt: string, winner: string | null, kind = 'hunt', entrants: number | null = 150): FinishedInput {
  return { key, href: `/weekly/${key}`, name, kind, sub: `${name} sub`, winner: winner ? { name: winner, text: '41 points' } : null, entrants, endedAt };
}

test('seriesName strips numbers, dates, weekdays and notes', () => {
  assert.equal(seriesName('The AFK Spot Bingo #7'), 'The AFK Spot Bingo');
  assert.equal(seriesName('Raid night (Fri)'), 'Raid night');
  assert.equal(seriesName('Boss Rush Dec 14'), 'Boss Rush');
  assert.equal(seriesName('Boss Rush, Friday'), 'Boss Rush');
  assert.equal(seriesName('Mass 2026-12-14'), 'Mass');
  assert.equal(seriesName('(EU)'), '(EU)', 'a name that is nothing but a tail keeps itself');
  assert.equal(seriesName('SOTW: Mining (upcoming)'), 'SOTW: Mining');
});

test('seriesPrefix takes the part before the colon', () => {
  assert.equal(seriesPrefix('Boss Rush: Chambers of Xeric and 4 more'), 'Boss Rush');
  assert.equal(seriesPrefix('November Bingo'), 'November Bingo');
});

test('daily runs with changing names fold into one line with their winners', () => {
  const rows = [13, 14, 15, 16, 17, 18, 19].map((d, i) =>
    row(`w${d}`, `Boss Rush: ${['CoX', 'ToB', 'ToA', 'Nex', 'CoX', 'ToB', 'ToA'][i]}`, day(d - 1), i < 4 ? 'Bonbonmon' : 'Taurak', 'hunt', 155 + (i % 3)),
  );
  const out = foldFinished(rows, NOW);
  assert.equal(out.length, 1);
  assert.equal(out[0].name, 'Boss Rush, daily');
  assert.equal(out[0].runs, 7);
  assert.equal(out[0].sub, '7 runs this week, 155 to 157 entered each');
  assert.equal(out[0].winner, 'Bonbonmon won 4, Taurak 3');
  assert.equal(out[0].when, 'Dec 12 to 18');
  assert.equal(out[0].href, '/weekly/w19', 'opens the newest run');
});

test('different SOTW skills a week apart stay apart', () => {
  const out = foldFinished([row('a', 'Skill of the Week: Agility', day(9), 'A', 'sotw'), row('b', 'Skill of the Week: Fishing', day(2), 'B', 'sotw')], NOW);
  assert.equal(out.length, 2);
  assert.deepEqual(out.map((l) => l.runs), [1, 1]);
  assert.equal(out[0].winner, 'A, 41 points');
});

test('the same name weekly folds, a month apart does not', () => {
  const weekly = foldFinished([row('a', 'Raid night #3', day(18), 'X', 'classic'), row('b', 'Raid night #2', day(11), 'Y', 'classic'), row('c', 'Raid night #1', day(4), 'X', 'classic')], NOW);
  assert.equal(weekly.length, 1);
  assert.equal(weekly[0].name, 'Raid night, weekly');
  assert.equal(weekly[0].winner, 'X won 2, Y 1');
  assert.match(weekly[0].sub, /^3 runs since Dec 4/);
  const monthly = foldFinished([row('a', 'Bingo #7', '2026-12-12T00:00:00Z', 'X', 'classic'), row('b', 'Bingo #6', '2026-11-12T00:00:00Z', 'Y', 'classic')], NOW);
  assert.equal(monthly.length, 2);
});

test('only the same kind folds', () => {
  const out = foldFinished([row('a', 'Boss Rush: CoX', day(18), 'X', 'hunt'), row('b', 'Boss Rush: ToB', day(17), 'Y', 'classic')], NOW);
  assert.equal(out.length, 2);
});

test('lines come newest first and stop at the limit', () => {
  const rows = [1, 3, 5, 7, 9, 11, 13, 15].map((d) => row(`k${d}`, `Thing ${String.fromCharCode(64 + d)}x`, day(d), null, `kind${d}`));
  const out = foldFinished(rows, NOW, 4);
  assert.deepEqual(out.map((l) => l.key), ['k15', 'k13', 'k11', 'k9']);
  assert.equal(out[0].winner, null);
});

test('space-form timestamps read the same as ISO', () => {
  const out = foldFinished([row('a', 'Boss Rush: CoX', '2026-12-18 21:00:00', 'X'), row('b', 'Boss Rush: ToB', '2026-12-17 21:00:00', 'X')], NOW);
  assert.equal(out.length, 1);
  assert.equal(out[0].winner, 'X won 2');
});

test('winnersLine', () => {
  assert.equal(winnersLine([null, null]), null);
  assert.equal(winnersLine(['A', 'B', 'C', 'D', 'A']), 'A won 2, B 1, 2 others');
  assert.equal(winnersLine(['A', 'B', 'C']), 'A won 1, B 1, 1 other');
});

test('spanDays', () => {
  assert.equal(spanDays(Date.parse('2026-11-28T00:00:00Z'), Date.parse('2026-12-03T00:00:00Z')), 'Nov 28 to Dec 3');
  assert.equal(spanDays(Date.parse('2026-12-14T01:00:00Z'), Date.parse('2026-12-14T23:00:00Z')), 'Dec 14');
});

test('weeklyStandingText', () => {
  assert.equal(weeklyStandingText({ person: { rank: 14, total: 155, scored: true, behind: 3, lead: null }, side: null }, true), '14th of 155');
  assert.equal(weeklyStandingText({ person: { rank: 3, total: 9, scored: false, behind: null, lead: null }, side: null }, true), 'In, nothing scored yet');
  assert.equal(weeklyStandingText({ person: null, side: { kind: 'team', name: 'Red Wolves', rank: 1, of: 3, scored: true, clearLead: true } }, true), 'Red Wolves, leading');
  assert.equal(weeklyStandingText({ person: null, side: { kind: 'team', name: 'Red Wolves', rank: 2, of: 3, scored: true, clearLead: false } }, true), 'Red Wolves, 2nd of 3');
  assert.equal(weeklyStandingText(undefined, false), null);
  assert.equal(weeklyStandingText(undefined, true), 'In, nothing scored yet');
});

test('boardStandingText', () => {
  const ranking = { teams: 4, scores: [{ teamId: 1, value: 50 }, { teamId: 2, value: 30 }] };
  assert.equal(boardStandingText({ teamNames: ['Iron'], teamIds: [2], signedUp: true }, ranking, false), 'Iron, 2nd of 4');
  assert.equal(boardStandingText({ teamNames: ['Taurak'], teamIds: [9], signedUp: true }, ranking, true), 'Playing as Taurak');
  assert.equal(boardStandingText({ teamNames: [], signedUp: true }, ranking, false), 'Signed up');
  assert.equal(boardStandingText(undefined, ranking, false), null);
});

test('onNowCta', () => {
  assert.equal(onNowCta({ signupOpen: true, standing: null }), 'Sign up');
  assert.equal(onNowCta({ signupOpen: true, standing: 'Signed up' }), 'Open');
  assert.equal(onNowCta({ signupOpen: false, standing: null }), 'Open');
});

test('aroundChips puts voice, then in game, first', () => {
  const people = [
    { name: 'zed', rsn: 'Zed', inGame: false },
    { name: 'amy', rsn: 'Amy', inGame: false },
    { name: 'bob', rsn: 'Bob', inGame: true },
    { name: 'cat', rsn: null, inGame: false, voiceChannel: 'Raids' },
  ];
  const { shown, more } = aroundChips(people, 3);
  assert.deepEqual(shown.map((p) => p.name), ['cat', 'bob', 'amy']);
  assert.equal(more, 1);
});

test('streakLine and weekXpLine', () => {
  assert.equal(streakLine({ pct: 29, on: 47, total: 160, top: [{ rsn: 'Bonbonmon', weeks: 19 }] }), '29% on a streak (47 of 160). Longest: Bonbonmon, 19 weeks.');
  assert.equal(streakLine({ pct: 0, on: 0, total: 160 }), null);
  assert.equal(weekXpLine(101_300_000, 25), '101.3M XP, up 25%');
  assert.equal(weekXpLine(5_000, -4), '5.0K XP, down 4%');
  assert.equal(weekXpLine(0, null), '0 XP');
});

test('raceRows: top four, then the viewer lower down; ties share a place', () => {
  const entries = [
    { name: 'Bonbonmon', value: 182, mine: false },
    { name: 'Taurak', value: 171, mine: false },
    { name: 'ATransformer', value: 150, mine: false },
    { name: 'Minyol', value: 150, mine: false },
    { name: 'Other', value: 60, mine: false },
    { name: 'You', value: 38, mine: true },
  ];
  const rows = raceRows(entries);
  assert.deepEqual(rows.map((r) => [r.rank, r.name]), [[1, 'Bonbonmon'], [2, 'Taurak'], [3, 'ATransformer'], [3, 'Minyol'], [6, 'You']]);
  assert.equal(rows[0].leader, true);
  assert.equal(rows[0].pct, 100);
  assert.equal(rows[4].pct, 21);
  assert.equal(raceNote(rows, entries, 'pts'), 'You’re 22 pts behind 5th.');
});

test('raceRows: nobody scored puts nobody first, the viewer included', () => {
  assert.deepEqual(raceRows([{ name: 'A', value: 0, mine: false }, { name: 'Me', value: 0, mine: true }]), []);
  const rows = raceRows([{ name: 'A', value: 5, mine: false }, { name: 'Me', value: 0, mine: true }]);
  assert.deepEqual(rows.map((r) => [r.rank, r.name]), [[1, 'A'], [2, 'Me']]);
});

test('two runs are not called daily, and a finished line carries the newest picture', () => {
  const run = (d: number) => ({ key: `e${d}`, href: '/', name: `Clan Bingo #${d}`, kind: 'classic', sub: '', winner: null, entrants: null, endedAt: day(d), icon: `i${d}` });
  const out = foldFinished([run(10), run(11)], NOW);
  assert.equal(out[0].name.includes('daily'), false);
  assert.equal(out[0].icon, 'i11');
  assert.equal(foldFinished([run(10), run(11), run(12)], NOW)[0].name.endsWith(', daily'), true);
});

test('loot order and text', () => {
  const base = { rsn: 'a', itemId: 1, itemName: 'x', valueGp: null, count: 1 };
  const out = lootOrder([
    { ...base, itemName: 'whip', pet: false, rarity: 512 },
    { ...base, itemName: 'pet', pet: true, rarity: 3000 },
    { ...base, itemName: 'tbow', pet: false, rarity: 34500 },
    { ...base, itemName: 'none', itemId: null, pet: false, rarity: 99999 },
  ]);
  assert.deepEqual(out.map((d) => d.itemName), ['pet', 'tbow', 'whip']);
  assert.equal(lootRarityText({ pet: true, rarity: 3000, valueGp: null }), 'Pet, 1 in 3,000');
  assert.equal(lootRarityText({ pet: false, rarity: null, valueGp: 12_400_000 }), '12.4M gp');
  assert.equal(lootRarityText({ pet: false, rarity: null, valueGp: null }), null);
  assert.equal(lootTone({ pet: false, rarity: 512 }), 'mid');
  assert.equal(lootTone({ pet: false, rarity: 1001 }), 'rare');
});

test('countdown and ends-in', () => {
  const ms = (6 * 1440 + 14 * 60 + 22) * 60_000 + 5_000;
  assert.deepEqual(countdownParts(ms), [{ v: 6, l: 'days' }, { v: 14, l: 'hours' }, { v: 22, l: 'min' }]);
  assert.deepEqual(countdownParts(61 * 60_000), [{ v: 1, l: 'hour' }, { v: 1, l: 'min' }]);
  assert.deepEqual(countdownParts(48 * 60_000), [{ v: 48, l: 'min' }]);
  assert.equal(countdownParts(-1), null);
  assert.equal(endsInText((1440 + 4 * 60) * 60_000), 'ends in 1 day 4 hours');
  assert.equal(endsInText(35 * 60_000), 'ends in 35 min');
});

test('raceRows: an event that places its own teams keeps those places over the points', () => {
  const entries = [{ name: 'Red', value: 9, mine: true, place: 2 }, { name: 'Blue', value: 3, mine: false, place: 1 }];
  const rows = raceRows(entries);
  assert.deepEqual(rows.map((r) => [r.rank, r.name, r.leader]), [[1, 'Blue', true], [2, 'Red', false]]);
  assert.equal(raceNote(rows, entries, 'pts'), null);
});
