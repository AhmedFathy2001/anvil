// Coin prizes on a challenge tile (lib/challengePrizes): how they ride in `tiles.places` beside the
// points, who is owed what at settle, and what the board says. No database.
//
// Run: npx tsx --test tests/challenge-prizes.test.ts

import { test } from 'node:test';
import assert from 'node:assert/strict';

import { CHALLENGE_PLACES, parsePlaces } from '@/lib/competeRules';
import { encodePlaces, normalizePlacePrize, parsePlacePrize, prizeAwards, prizeLine, prizeSlots, prizeTotal, samePrize, settledPlaces, tileDeleteNeedsTreasurer } from '@/lib/challengePrizes';
import { readFileSync } from 'node:fs';

test('a tile with no prize keeps the bare points list', () => {
  assert.equal(encodePlaces([5, 3, 1], null), '[5,3,1]');
  assert.equal(encodePlaces(null, null), null);
  assert.equal(parsePlacePrize('[5,3,1]'), null);
  assert.equal(parsePlacePrize(null), null);
});

test('a prize round-trips beside the points, and parsePlaces still reads the points', () => {
  const raw = encodePlaces([5, 3, 1], { gp: [10_000_000, 5_000_000], hold: true });
  assert.deepEqual(parsePlaces(raw), [5, 3, 1]);
  assert.deepEqual(parsePlacePrize(raw), { gp: [10_000_000, 5_000_000], hold: true });
});

test('a prize on the challenge default stores no points, and the default still applies', () => {
  const raw = encodePlaces(null, { gp: [1_000_000], hold: false });
  assert.equal(parsePlaces(raw), null);
  assert.deepEqual(parsePlacePrize(raw), { gp: [1_000_000], hold: false });
  assert.deepEqual(settledPlaces(parsePlaces(raw), { pointsBoard: true, challenge: true }), CHALLENGE_PLACES);
});

test('normalize: whole gp, junk to 0, trailing zeros dropped, nothing is null, hold defaults on', () => {
  assert.deepEqual(normalizePlacePrize({ gp: [1.9e6, -5, 'x', 2e6, 0, 0] }), { gp: [1_900_000, 0, 0, 2_000_000], hold: true });
  assert.equal(normalizePlacePrize({ gp: [0, 0] }), null);
  assert.equal(normalizePlacePrize({ gp: 'lots' }), null);
  assert.equal(normalizePlacePrize(null), null);
  assert.equal(normalizePlacePrize({ gp: Array(15).fill(1) })!.gp.length, 10);
});

test('total and sameness decide whether the coffer is asked anything', () => {
  assert.equal(prizeTotal({ gp: [10, 5, 1], hold: true }), 16);
  assert.equal(prizeTotal(null), 0);
  assert.ok(samePrize(null, null));
  assert.ok(samePrize({ gp: [1, 2], hold: true }, { gp: [1, 2], hold: true }));
  assert.ok(!samePrize({ gp: [1, 2], hold: true }, { gp: [1, 2], hold: false }));
  assert.ok(!samePrize({ gp: [1, 2], hold: true }, null));
});

test('settled places: a points board pays its list or the challenge default; otherwise the leader alone', () => {
  assert.deepEqual(settledPlaces([4, 2], { pointsBoard: true, challenge: true }), [4, 2]);
  assert.deepEqual(settledPlaces(null, { pointsBoard: true, challenge: true }), [5, 3, 1]);
  assert.equal(settledPlaces(null, { pointsBoard: true, challenge: false }), null);
  assert.equal(settledPlaces([4, 2], { pointsBoard: false, challenge: true }), null);
  assert.equal(prizeSlots([5, 3, 1]), 3);
  assert.equal(prizeSlots(null), 1);
});

test('each placed team takes its own place’s gp; a place worth nothing is left out', () => {
  const placed = [
    { teamId: 7, place: 1 },
    { teamId: 9, place: 2 },
    { teamId: 4, place: 3 },
  ];
  assert.deepEqual(prizeAwards(placed, { gp: [10, 0, 2], hold: true }), [
    { teamId: 7, place: 1, gp: 10 },
    { teamId: 4, place: 3, gp: 2 },
  ]);
  assert.deepEqual(prizeAwards(placed, null), []);
  // Fewer prize places than placed teams: the rest score points only.
  assert.deepEqual(prizeAwards(placed, { gp: [10], hold: false }), [{ teamId: 7, place: 1, gp: 10 }]);
});

test('the board line says each place’s points and coin prize, without middle dots', () => {
  assert.equal(prizeLine([5, 3, 1], { gp: [10_000_000, 5_000_000], hold: true }), '1st: 5 points and 10m gp, 2nd: 3 points and 5.0m gp, 3rd: 1 point');
  assert.equal(prizeLine([5, 3, 1], null), '1st: 5 points, 2nd: 3 points, 3rd: 1 point');
  // The leader alone (a board not scored by points): only the gp is said.
  assert.equal(prizeLine(null, { gp: [2_000_000], hold: true }), '1st: 2.0m gp');
  assert.equal(prizeLine(null, null), null);
  // A place worth 0 points takes no completion, so no prize either.
  assert.equal(prizeLine([5, 0, 1], { gp: [1_000, 1_000, 1_000], hold: true }), '1st: 5 points and 1k gp, 3rd: 1 point and 1k gp');
  assert.ok(!prizeLine([5, 3, 1], { gp: [1, 2, 3], hold: true })!.includes('·'));
});

test('deleting a tile that coffer money hangs on takes a treasurer', () => {
  assert.equal(tileDeleteNeedsTreasurer({ pool: false, awards: 0 }), false);
  assert.equal(tileDeleteNeedsTreasurer({ pool: true, awards: 0 }), true);
  assert.equal(tileDeleteNeedsTreasurer({ pool: false, awards: 2 }), true);
});

test('the tile delete route refuses an editor who is not a treasurer while money hangs on the tile', () => {
  const src = readFileSync(new URL('../src/app/api/events/[eventId]/tiles/[tileId]/route.ts', import.meta.url), 'utf8');
  const del = src.slice(src.indexOf('export async function DELETE'));
  const gate = del.indexOf('tileDeleteNeedsTreasurer(await tileCofferMoney(tId))');
  const treasurer = del.indexOf('verifyEventTreasurer(eId)', gate);
  const release = del.indexOf('releaseTilePool(tId');
  assert.ok(gate > 0 && treasurer > gate, 'the treasurer check follows the money check');
  assert.ok(release > treasurer, 'the hold is released only after the treasurer check');
  assert.ok(del.slice(treasurer, release).includes('TILE_DELETE_TREASURER_ERROR'), 'refused with the plain message');
});

test('a board rebuild releases its prize holds inside the rebuild transaction', () => {
  const src = readFileSync(new URL('../src/app/api/events/[eventId]/route.ts', import.meta.url), 'utf8');
  const tx = src.indexOf('const updated = await db.transaction(async (tx) => {');
  const release = src.indexOf('releaseEventTilePools(id, null, tx)');
  assert.ok(tx > 0 && release > tx && release - tx < 300);
});
