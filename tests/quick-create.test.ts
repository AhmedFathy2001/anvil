import { test } from 'node:test';
import assert from 'node:assert/strict';
import { QUICK_FORMATS, clanSlugFrom, eliminationRoundHours, nextSaturdayNoon, quickCreateBody, quickFormat, setForYou } from '../src/lib/quickCreate.ts';
import { eliminationLengthHours } from '../src/lib/gameModes/elimination.ts';

test('next Saturday noon is always ahead, never today', () => {
  const thu = new Date(2026, 11, 10, 9, 0); // Thursday 10 Dec 2026
  const sat = nextSaturdayNoon(thu);
  assert.equal(sat.getDay(), 6);
  assert.equal(sat.getDate(), 12);
  assert.equal(sat.getHours(), 12);
  assert.equal(nextSaturdayNoon(new Date(2026, 11, 12, 8, 0)).getDate(), 19);
});

test('clan links and bare slugs read as slugs', () => {
  assert.equal(clanSlugFrom('https://anvilosrs.com/c/iron-wolves/events'), 'iron-wolves');
  assert.equal(clanSlugFrom('anvilosrs.com/c/Iron-Wolves'), 'iron-wolves');
  assert.equal(clanSlugFrom('ash-vipers'), 'ash-vipers');
  assert.equal(clanSlugFrom('not a clan'), null);
  assert.equal(clanSlugFrom(''), null);
});

test('battleship: a 7 by 7 points board with its rules key, teams split into 4', () => {
  const f = quickFormat('battleship');
  const start = '2026-12-12T12:00:00.000Z';
  const body = quickCreateBody({ f, name: ' Fleet Week ', who: 'clan', startIso: start, lengthHours: 168, tileLabels: null, friends: false });
  assert.deepEqual(body, {
    name: 'Fleet Week',
    boardSize: 49,
    format: 'bingo',
    scoringMode: 'points',
    rules: { battleship: {} },
    teamPlacement: 'auto',
    teamCount: 4,
    startDate: start,
    endDate: '2026-12-19T12:00:00.000Z',
  });
});

test('us against other clans is a per-clan invited board; anyone is public', () => {
  const f = quickFormat('territory');
  const clans = quickCreateBody({ f, name: 'War', who: 'clans', startIso: null, lengthHours: null, tileLabels: null, friends: false });
  assert.equal(clans.teamFormation, 'per_clan');
  assert.equal(clans.visibility, 'invited');
  assert.equal(clans.teamPlacement, undefined);
  assert.equal(clans.startDate, undefined);
  const open = quickCreateBody({ f: quickFormat('classic'), name: 'Open', who: 'anyone', startIso: null, lengthHours: null, tileLabels: null, friends: false });
  assert.equal(open.visibility, 'public');
  const friends = quickCreateBody({ f: quickFormat('classic'), name: 'Mates', who: 'anyone', startIso: null, lengthHours: null, tileLabels: null, friends: true });
  assert.equal(friends.visibility, undefined);
});

test('elimination rounds fill the length, and the end is when the rounds run out', () => {
  const f = quickFormat('elimination');
  const hours = eliminationRoundHours(f.teamCount, 48);
  const rounds = eliminationLengthHours(f.teamCount, { cuts: [], roundHours: 1 });
  assert.ok(hours * rounds <= 48 && (hours + 1) * rounds > 48);
  const start = '2026-12-12T12:00:00.000Z';
  const body = quickCreateBody({ f, name: 'Cut', who: 'clan', startIso: start, lengthHours: 48, tileLabels: null, friends: false });
  assert.deepEqual(body.rules, { revealPolicy: 'scheduled', elimination: { roundHours: hours } });
  assert.equal(Date.parse(body.endDate as string) - Date.parse(start), hours * rounds * 3_600_000);
  // A pool big enough for every round's tiles.
  assert.ok(f.boardSize >= rounds * 5);
});

test('every kind says what is set for it, with no middot joins', () => {
  for (const f of QUICK_FORMATS) {
    const chips = setForYou(f, 'clan', 168);
    assert.ok(chips.length >= 3, f.key);
    for (const c of chips) assert.doesNotMatch(c, / · /);
  }
  assert.ok(setForYou(quickFormat('battleship'), 'clans', 168).includes('One team per clan'));
});
