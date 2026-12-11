// Pure tests for territory war's map picture (lib/gameModes/territoryMapPost): when a day's picture is
// due, who held what at an instant, the standings strip's order, and the post's words.
//
// Run: npx tsx --test tests/territory-map-post.test.ts

import { test } from 'node:test';
import assert from 'node:assert/strict';

import { MAP_POST_DAY_MS, MAP_POST_END_GAP_MS, dueMapDay, holdingsAt, mapPostText, mapStandings } from '@/lib/gameModes/territoryMapPost';

const H = 3_600_000;
const start = Date.UTC(2026, 11, 1, 18);
const end = start + 7 * MAP_POST_DAY_MS;

test('dueMapDay: one picture a day from the start, none before a day has passed or near the end', () => {
  assert.equal(dueMapDay(start - 1, start, end), null);
  assert.equal(dueMapDay(start + 23 * H, start, end), null);
  assert.equal(dueMapDay(start + MAP_POST_DAY_MS, start, end), 1);
  assert.equal(dueMapDay(start + MAP_POST_DAY_MS + 5 * H, start, end), 1);
  assert.equal(dueMapDay(start + 3 * MAP_POST_DAY_MS + 1, start, end), 3);
  // Day 7 is the end itself: the final picture covers it.
  assert.equal(dueMapDay(end - MAP_POST_END_GAP_MS, start, end), null);
  assert.equal(dueMapDay(end + H, start, end), null);
  // No end date: it keeps counting.
  assert.equal(dueMapDay(start + 10 * MAP_POST_DAY_MS, start, null), 10);
});

test('holdingsAt: a hold covers from its start up to (not including) its end', () => {
  const holds = [
    { regionKey: 'kandarin', teamId: 1, fromMs: 0, toMs: 100 },
    { regionKey: 'kandarin', teamId: 2, fromMs: 100, toMs: null },
    { regionKey: 'desert', teamId: 3, fromMs: 50, toMs: 80 },
    { regionKey: 'nowhere', teamId: 9, fromMs: 0, toMs: null },
  ];
  assert.equal(holdingsAt(holds, 99).kandarin, 1);
  assert.equal(holdingsAt(holds, 100).kandarin, 2);
  assert.equal(holdingsAt(holds, 60).desert, 3);
  assert.equal(holdingsAt(holds, 80).desert, null);
  assert.equal(Object.keys(holdingsAt(holds, 0)).length, 11);
  assert.ok(!('nowhere' in holdingsAt(holds, 10)));
});

test('mapStandings: points, then regions, then name; teams with nothing still listed', () => {
  const teams = [
    { id: 1, name: 'Bravo', color: '#111' },
    { id: 2, name: 'Alpha', color: '#222' },
    { id: 3, name: 'Charlie', color: '#333' },
  ];
  const holdings = { kandarin: 1, asgarnia: 1, desert: 2, kourend: null };
  const s = mapStandings(teams, holdings, new Map([[1, { points: 10 }], [2, { points: 10 }]]));
  assert.deepEqual(s.map((t) => [t.name, t.regions, t.points]), [['Bravo', 2, 10], ['Alpha', 1, 10], ['Charlie', 0, 0]]);
});

test('mapPostText: plain words, the leader named, ties and empty maps said plainly', () => {
  const row = (name: string, regions: number, points: number) => ({ teamId: points, name, color: '#000', regions, points });
  const day = mapPostText(2, [row('Wolves', 4, 120), row('Vipers', 3, 90)]);
  assert.equal(day.title, 'The map after day 2');
  assert.match(day.description, /Wolves lead with 120 points and 4 regions\./);
  assert.match(mapPostText(1, [row('A', 1, 5), row('B', 1, 5)]).description, /level at the top on 5 points/);
  assert.match(mapPostText(1, [row('A', 0, 0)]).description, /Nobody holds a region yet/);
  const final = mapPostText(null, [row('Wolves', 1, 300)]);
  assert.equal(final.title, 'The final map');
  assert.match(final.description, /Wolves earned the most from the map: 300 points, with 1 region held at the end\./);
  for (const t of [day, final]) assert.ok(!`${t.title}${t.description}`.includes(' · '));
});
