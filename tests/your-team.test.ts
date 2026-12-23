import { test } from 'node:test';
import assert from 'node:assert/strict';
import { closestToDone, leaderOf, lineNotes, ordinal, rivalOneAway, teamStanding } from '../src/lib/yourTeam.ts';

const teams = [
  { id: 1, name: 'Blue' },
  { id: 2, name: 'Red' },
  { id: 3, name: 'Gold' },
];
const scores = (m: Record<number, number>) => (id: number) => m[id] ?? 0;

test('ordinal handles the teens', () => {
  assert.deepEqual([1, 2, 3, 4, 11, 12, 13, 21, 22, 103, 111].map(ordinal), ['1st', '2nd', '3rd', '4th', '11th', '12th', '13th', '21st', '22nd', '103rd', '111th']);
});

test('nobody has a place before anyone scores', () => {
  assert.deepEqual(teamStanding(teams, scores({}), 2, false), { place: null, of: 3, gap: 'Nobody has scored yet' });
  assert.equal(teamStanding(teams, scores({}), 2, false, true)?.gap, 'Nobody scored');
});

test('the leader alone is told how far ahead, and of whom', () => {
  assert.deepEqual(teamStanding(teams, scores({ 1: 4, 2: 6, 3: 1 }), 2, false), { place: '1st', of: 3, gap: '2 ahead of Blue' });
  assert.equal(teamStanding(teams, scores({ 1: 4, 2: 6 }), 2, true)?.gap, '2 pts ahead of Blue');
  assert.equal(teamStanding([teams[1]], scores({ 2: 6 }), 2, false)?.gap, 'In the lead');
});

test('level teams share a place and say so', () => {
  assert.deepEqual(teamStanding(teams, scores({ 1: 6, 2: 6, 3: 5 }), 2, false), { place: 'Joint 1st', of: 3, gap: 'Level with Blue' });
  assert.equal(teamStanding(teams, scores({ 1: 6, 2: 6, 3: 6 }), 2, false)?.gap, 'Level with 2 others');
  assert.deepEqual(teamStanding(teams, scores({ 1: 6, 2: 2, 3: 2 }), 2, false), { place: 'Joint 2nd', of: 3, gap: '4 behind Blue' });
});

test('the gap is to the team directly above, in points on a points board', () => {
  assert.deepEqual(teamStanding(teams, scores({ 1: 24, 2: 2, 3: 22 }), 2, true), { place: '3rd', of: 3, gap: '20 pts behind Gold' });
  assert.equal(teamStanding(teams, scores({ 1: 6, 2: 5 }), 2, false)?.gap, '1 behind Blue');
});

test('a finished event says how it ended, not how it is going', () => {
  assert.equal(teamStanding(teams, scores({ 1: 4, 2: 6 }), 2, false, true)?.gap, 'Finished first');
  assert.equal(teamStanding(teams, scores({ 1: 6, 2: 6 }), 2, false, true)?.gap, 'Finished level with Blue');
  assert.equal(teamStanding(teams, scores({ 1: 6, 2: 5 }), 2, false, true)?.gap, 'Finished 1 behind Blue');
});

test('a team that is not on the board has no standing', () => {
  assert.equal(teamStanding(teams, scores({}), 9, false), null);
});

test('closest to done leaves out untouched and finished tiles', () => {
  const picked = closestToDone([
    { id: 1, current: 0, goal: 100 },
    { id: 2, current: 74, goal: 100 },
    { id: 3, current: 44, goal: 50 },
    { id: 4, current: 50, goal: 50 },
    { id: 5, current: 15, goal: 25 },
    { id: 6, current: 1, goal: 25 },
  ]);
  assert.deepEqual(picked.map((t) => t.id), [3, 2, 5]);
});

test('a tile that finishes a line says so, even when it also helps another', () => {
  const notes = lineNotes([
    { line: { name: 'Row 2' }, missing: [7, 9] },
    { line: { name: 'Column 3' }, missing: [7] },
  ]);
  assert.equal(notes.get(7), 'Finishes column 3');
  assert.equal(notes.get(9), 'Row 2 needs this and one more');
});

const coloured = teams.map((t, i) => ({ ...t, color: `#00000${i}` }));

test('a visitor sees who is in front, once somebody has scored', () => {
  assert.equal(leaderOf(coloured, scores({}), 'teams'), null);
  assert.equal(leaderOf(coloured.slice(0, 1), scores({ 1: 3 }), 'teams'), null);
  assert.deepEqual(leaderOf(coloured, scores({ 1: 3, 2: 5 }), 'teams'), { name: 'Red', color: '#000001', score: 5, line: 'In the lead' });
  assert.equal(leaderOf(coloured, scores({ 1: 3, 2: 5 }), 'teams', true)?.line, 'Finished first');
  assert.deepEqual(leaderOf(coloured, scores({ 1: 5, 2: 5 }), 'teams'), { name: 'Blue and Red', color: null, score: 5, line: 'Level at the top' });
  assert.equal(leaderOf(coloured, scores({ 1: 5, 2: 5, 3: 5 }), 'players')?.name, '3 players');
});

test('the rival to watch is the best placed one a single tile from a line', () => {
  const line = { name: 'Row 1' };
  assert.equal(rivalOneAway([{ name: 'Blue', score: 9, nearly: [{ line, missing: [1, 2] }] }]), null);
  assert.deepEqual(
    rivalOneAway([
      { name: 'Gold', score: 2, nearly: [{ line, missing: [4] }] },
      { name: 'Blue', score: 9, nearly: [{ line, missing: [1, 2] }, { line, missing: [7] }] },
    ]),
    { name: 'Blue', position: 7, line },
  );
});
