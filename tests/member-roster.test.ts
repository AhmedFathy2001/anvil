// The Members page's roster rules: one player with several characters, ranks in game order, sorting,
// paging, and nothing printed for a stat nobody has.
//
// Run: npx tsx --test tests/member-roster.test.ts (no database).

import { test } from 'node:test';
import assert from 'node:assert/strict';

import {
  defaultSort, foldsFromParam, foldsToParam, headcounts, linkAlts, pageButtons, pageOf, rankGroups, rosterUnits, sortUnits,
  statColumns, statOf, type CharacterOwner, type RosterPlayer,
} from '../src/lib/memberRoster.ts';
import { clanRankIcon, clanRankTitle } from '../src/lib/clanRankIcons.ts';

const p = (id: number, rsn: string, o: Partial<RosterPlayer> = {}): RosterPlayer => ({
  id, accountId: id + 1000, rsn, rank: null, isGuest: false, overallXp: null, ehp: null, ehb: null, ...o,
});
const owner = (id: number, rsn: string, playerId: number | null, o: Partial<CharacterOwner> = {}): CharacterOwner => ({
  id, rsn, playerId, isPrimary: false, isGuest: false, overallXp: null, mayLink: true, ...o,
});
const none = { movement: {}, streaks: {} };
const names = (units: { player: RosterPlayer }[]) => units.map((u) => u.player.rsn);

const roster = [
  p(1, 'Main', { rank: 'Captain', mine: true, overallXp: 50 }),
  p(2, 'Mainalt', { rank: 'Recruit', altOf: 1, altWords: 'Alt of Main', mine: true, overallXp: 999 }),
  p(3, 'Boss', { rank: 'Deputy_Owner', overallXp: 10 }),
  p(4, 'Newbie', { notOnAnvil: true }),
  p(5, 'Visitor', { isGuest: true, rank: 'banana' }),
  p(6, 'aaron', { rank: 'captain', overallXp: 30 }),
];
const order = ['owner', 'deputy owner', 'captain', 'recruit'];

test('a player is listed as their main, and the rest are alts of it', () => {
  const alts = linkAlts([owner(1, 'Second', 7, { overallXp: 900 }), owner(2, 'First', 7, { isPrimary: true }), owner(3, 'Other', 8), owner(4, 'Nobody', null), owner(5, 'Nobody2', null)]);
  assert.deepEqual([...alts], [[1, { of: 2, words: 'Alt of First' }]]);
});

test('a clan member whose main is only a guest is listed as the member', () => {
  const alts = linkAlts([owner(1, 'GuestMain', 7, { isPrimary: true, isGuest: true }), owner(2, 'ClanAlt', 7)]);
  assert.deepEqual([...alts], [[1, { of: 2, words: 'Main of ClanAlt' }]]);
});

test('characters this viewer may not be told belong together stay apart', () => {
  assert.equal(linkAlts([owner(1, 'A', 7, { mayLink: false }), owner(2, 'B', 7, { mayLink: false })]).size, 0);
  assert.equal(linkAlts([owner(1, 'A', 7, { mayLink: false }), owner(2, 'B', 7)]).size, 0);
});

test('an alt is not another person in any count', () => {
  assert.deepEqual(headcounts(roster), { all: 5, members: 4, guests: 1 });
});

test('by rank: highest first, then no rank, then guests, alts beside their player', () => {
  const groups = rankGroups(sortUnits(rosterUnits(roster, null, ''), { key: 'name', desc: false }, none, order), order);
  assert.deepEqual(groups.map((g) => [g.kind, g.key, names(g.units)]), [
    ['rank', 'deputy owner', ['Boss']],
    ['rank', 'captain', ['aaron', 'Main']],
    ['none', '', ['Newbie']],
    ['guests', '*', ['Visitor']],
  ]);
  assert.deepEqual(groups[1].units[1].alts.map((a) => a.rsn), ['Mainalt']);
});

test('a search reaches alts, with their player or alone', () => {
  const both = rosterUnits(roster, null, 'MAIN');
  assert.deepEqual([names(both), both[0].alts.length], [['Main'], 1]);
  const alone = rosterUnits(roster, null, 'mainalt');
  assert.deepEqual([names(alone), alone[0].alts.length], [['Mainalt'], 0]);
});

test('a filter keeps an alt only when the alt itself passes, with or without its player', () => {
  const big = rosterUnits(roster, (p) => (p.overallXp ?? 0) >= 50, '');
  assert.deepEqual([names(big), big[0].alts.length], [['Main'], 1]);
  const small = rosterUnits(roster, (p) => p.overallXp === 50, '');
  assert.deepEqual([names(small), small[0].alts.length], [['Main'], 0]);
  assert.deepEqual(names(rosterUnits(roster, (p) => p.overallXp === 999, '')), ['Mainalt']);
  assert.deepEqual(rosterUnits(roster, (p) => p.isGuest, 'main'), []);
});

test('sorting places a player by their own numbers, and a blank last both ways', () => {
  const units = rosterUnits(roster, null, '');
  assert.deepEqual(names(sortUnits(units, { key: 'xp', desc: true }, none, order)).slice(0, 3), ['Main', 'aaron', 'Boss']);
  assert.deepEqual(names(sortUnits(units, { key: 'xp', desc: false }, none, order)), ['Boss', 'aaron', 'Main', 'Newbie', 'Visitor']);
});

test('no figure, zero, and what would print as 0.0 are all blank', () => {
  const s = { movement: { 1: { week: 0, delta: 0 }, 2: { week: 0.04, delta: 0 }, 3: { week: 2, delta: 0 } }, streaks: { a: 3 } };
  assert.equal(statOf(p(1, 'x', { ehp: 0, overallXp: 0 }), 'week', s), null);
  assert.equal(statOf(p(1, 'x', { ehp: 0, overallXp: 0 }), 'ehp', s), null);
  assert.equal(statOf(p(1, 'x', { overallXp: 0 }), 'xp', s), null);
  assert.equal(statOf(p(2, 'x'), 'week', s), null);
  assert.equal(statOf(p(3, 'a'), 'week', s), 2);
  assert.equal(statOf(p(3, 'a'), 'streak', s), 3);
});

test('only columns somebody has a figure for are drawn', () => {
  assert.deepEqual(statColumns(roster, none), ['xp']);
  assert.deepEqual(statColumns([p(1, 'a')], none), []);
  assert.equal(defaultSort(roster, none), 'xp');
  assert.equal(defaultSort(roster, { movement: { 6: { week: 1, delta: 0 } }, streaks: {} }), 'week');
  assert.equal(defaultSort([p(1, 'a', { overallXp: 0 })], none), 'rank');
});

test('pages of 30, and an address asking for one that is not there', () => {
  const rows = Array.from({ length: 499 }, (_, i) => i);
  const last = pageOf(rows, 17);
  assert.deepEqual([last.from, last.to, last.total, last.pages], [481, 499, 499, 17]);
  assert.equal(pageOf(rows, 99).page, 17);
  assert.equal(pageOf(rows, NaN).page, 1);
  assert.deepEqual([pageOf([], 3).from, pageOf([], 3).pages], [0, 1]);
  assert.deepEqual(pageButtons(1, 17), [1, 2, null, 17]);
  assert.deepEqual(pageButtons(9, 17), [1, null, 8, 9, 10, null, 17]);
  assert.deepEqual(pageButtons(2, 3), [1, 2, 3]);
});

test('folded ranks survive the address', () => {
  const folds = { 'deputy owner': 'shut', captain: 'full', 'guests*': 'open' } as const;
  assert.deepEqual(foldsFromParam(foldsToParam(folds)), folds);
  assert.equal(foldsToParam({}), null);
  assert.deepEqual(foldsFromParam('nonsense,,x-a'), {});
});

test('rank icons follow the title however the roster spells it', () => {
  assert.equal(clanRankIcon('deputy_owner'), '/img/wiki/Clan_icon_-_Deputy_owner.png');
  assert.equal(clanRankIcon('TZKAL'), '/img/wiki/Clan_icon_-_TzKal.png');
  assert.equal(clanRankIcon('not a rank'), null);
  assert.equal(clanRankTitle('red_topaz'), 'Red Topaz');
  assert.equal(clanRankTitle('not_a rank'), 'Not a rank');
});
