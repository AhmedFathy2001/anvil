// Run: npx tsx --test tests/replay3d.test.ts (pure: no database, no cache on disk).
import { test } from 'node:test';
import assert from 'node:assert/strict';

import { cacheFileRelPath, groupUrl, OSRS_CACHE_ID, parseCacheFilePath } from '../src/lib/replay3d/cachePaths.ts';
import { FlatStore, MissingGroupError } from '../src/lib/replay3d/flatStore.ts';
import {
  configGroupsFor,
  frameArchiveIds,
  frameBaseId,
  locIdsInSquare,
  looksKitIds,
  looksObjIds,
  mapSquareGroup,
  mapSquaresFor,
  parseLooks,
  replayNeeds,
  sceneBoundsFor,
  skeletalBaseId,
  type ReplayActor,
} from '../src/lib/replay3d/planner.ts';

const seg = (p: string) => p.split('/');

test('cache paths: only <cacheId>/<served index>/<group>.dat parses', () => {
  assert.deepEqual(parseCacheFilePath(seg('2778/7/1234.dat')), { cacheId: 2778, index: 7, group: 1234 });
  assert.deepEqual(parseCacheFilePath(seg('2778/255/2.dat')), { cacheId: 2778, index: 255, group: 2 });
  assert.deepEqual(parseCacheFilePath(seg('2778/0/0.dat')), { cacheId: 2778, index: 0, group: 0 });
  assert.deepEqual(parseCacheFilePath(seg('2778/4/2500.dat')), { cacheId: 2778, index: 4, group: 2500 }, 'sound effects');
  assert.deepEqual(parseCacheFilePath(seg('2778/6/76.dat')), { cacheId: 2778, index: 6, group: 76 }, 'music');
  for (const bad of [
    '2778/7/../../etc.dat',
    '2778/../7/1.dat',
    '2778/7/1.dat/x',
    '2778/7',
    '2778/7/1',
    '2778/7/01.dat',
    '2778/7/-1.dat',
    '2778/7/1.DAT',
    '2778/7/1.json',
    '2778/7/%2e%2e.dat',
    '2778/10/1.dat', // index not served
    '2778/256/1.dat',
    '2778/07/1.dat',
    'x/7/1.dat',
    '2778/7/12345678901.dat',
    '2778/keys/12850.json',
    '',
    '2778//1.dat',
  ]) {
    assert.equal(parseCacheFilePath(seg(bad)), null, bad);
  }
});

test('cache paths: file and URL agree with the layout', () => {
  assert.equal(cacheFileRelPath({ cacheId: 2778, index: 5, group: 12850 }), '2778/5/12850.dat');
  assert.equal(groupUrl(7, 42), `/api/osrs-cache/${OSRS_CACHE_ID}/7/42.dat`);
  assert.equal(groupUrl(7, 42, 1, '/x'), '/x/1/7/42.dat');
});

test('planner: an area covers the map squares SceneBuilder will visit', () => {
  const b = sceneBoundsFor({ x: 3222, y: 3218, plane: 0, radius: 16 });
  assert.deepEqual(b, { baseX: 3200, baseY: 3196, sizeX: 45, sizeY: 45 });
  const squares = mapSquaresFor(b);
  assert.deepEqual(
    squares.map((s) => [s.mapX, s.mapY]),
    [
      [50, 49],
      [50, 50],
    ],
  );
  assert.equal(squares[1].group, (50 << 8) | 50);
  assert.equal(mapSquareGroup(50, 50), 12850);
  // A corner area touches four squares.
  assert.equal(mapSquaresFor(sceneBoundsFor({ x: 3200, y: 3200, plane: 0, radius: 4 })).length, 4);
});

test('planner: loc ids are read from a loc file and kept only inside the scene', () => {
  // id 10 at (5,7) level 0, then id 15 at (60,60); both position deltas need the two-byte smart.
  const bytes = Int8Array.from([11, 0x81, 0x48, 0x0a, 0, 5, 0x8f, 0x3d, 0x00, 0, 0].map((b) => (b << 24) >> 24));
  const sq = { mapX: 50, mapY: 50, group: mapSquareGroup(50, 50) };
  assert.deepEqual(locIdsInSquare(bytes, sq, { baseX: 3200, baseY: 3200, sizeX: 20, sizeY: 20 }).sort(), [10]);
  assert.deepEqual(locIdsInSquare(bytes, sq, { baseX: 3200, baseY: 3200, sizeX: 64, sizeY: 64 }).sort((a, b) => a - b), [10, 15]);
});

test('planner: looks split into items and body kits', () => {
  const look = [2048 + 1153, 0, 0, 2048 + 1323, 2048 + 1115, 2048 + 1191, 0, 2048 + 1067, 0, 256 + 33, 256 + 42, 0, 1, 3, 5, 2, 1, 0];
  const l = parseLooks(look);
  assert.ok(l);
  assert.equal(l.gender, 1);
  assert.deepEqual(l.colours, [3, 5, 2, 1, 0]);
  assert.deepEqual(looksObjIds(l).sort((a, b) => a - b), [1067, 1115, 1153, 1191, 1323]);
  assert.deepEqual(looksKitIds(l).sort((a, b) => a - b), [33, 42]);
  assert.equal(parseLooks([1, 2, 3]), null);
  assert.equal(parseLooks('nope'), null);
  assert.equal(parseLooks([...look.slice(0, 12), 0.5]), null);
});

test('planner: configs, frame archives and skeleton ids', () => {
  const C = { UNDERLAY: 1, IDK: 3, OVERLAY: 4, LOC: 6, NPC: 9, OBJ: 10, SEQ: 12, SPOTANIM: 13, VARBIT: 14 };
  assert.deepEqual(configGroupsFor({ npcIds: [], looks: [], seqIds: [], spotAnimIds: [] }, C), [1, 4, 6, 14, 12]);
  const look = parseLooks(new Array(18).fill(0))!;
  assert.deepEqual(configGroupsFor({ npcIds: [1], looks: [look], seqIds: [], spotAnimIds: [5] }, C).sort((a, b) => a - b), [1, 3, 4, 6, 9, 10, 12, 13, 14]);
  assert.deepEqual(frameArchiveIds([(3 << 16) | 1, (3 << 16) | 2, (70 << 16) | 0, -1]).sort((a, b) => a - b), [3, 70]);
  assert.equal(frameBaseId(Int8Array.from([0x01, 0x02, 9])), 0x0102);
  assert.equal(skeletalBaseId(Int8Array.from([1, 0x01, 0x02])), 0x0102);
});

test('planner: a replay frame says what to draw', () => {
  const actors: ReplayActor[] = [
    ['p3', -1, 3220 * 128, 3220 * 128, 0, -1, 808, -1, -1, 0],
    ['me', -1, 3222 * 128 + 64, 3218 * 128 + 64, 0, 422, 808, 100, -1, 0],
    ['n7', 3029, 3225 * 128, 3220 * 128, 512, -1, 6181, -1, 30, 30],
    ['n8', 3029, 3226 * 128, 3220 * 128, 512, -1, 6181, -1, 30, 30],
  ];
  const looks = { me: new Array(18).fill(0), p3: [1] };
  const n = replayNeeds({ plane: 1, actors }, looks, 10);
  assert.deepEqual(n.area, { x: 3222, y: 3218, plane: 1, radius: 10 });
  assert.deepEqual(n.npcIds, [3029]);
  assert.equal(n.looks.length, 1); // p3's look isn't a look
  assert.deepEqual(n.seqIds, []);
  const a = replayNeeds({ plane: 0, actors }, looks, 10, { animations: true });
  assert.deepEqual(a.seqIds.sort((x, y) => x - y), [422, 808, 6181]);
  assert.deepEqual(a.spotAnimIds, [100]);
});

test('flat store: fetches each group once, 404 reads as empty, unfetched throws', async () => {
  const asked: string[] = [];
  const fetchImpl = (async (url: string) => {
    asked.push(url);
    return url.endsWith('/9.dat') ? new Response('nope', { status: 404 }) : new Response(new Uint8Array([1, 2, 3]));
  }) as unknown as typeof fetch;
  const store = new FlatStore({ fetchImpl, concurrency: 2, batchSize: 0 });
  await store.fetchGroups([
    [7, 1],
    [7, 1],
    [7, 2],
    [5, 9],
  ]);
  await store.fetchGroups([[7, 1]]);
  assert.equal(asked.length, 3);
  assert.deepEqual([...store.read(7, 1)], [1, 2, 3]);
  assert.equal(store.read(5, 9).length, 0);
  assert.equal(store.holds(5, 9), false);
  assert.equal(store.holds(7, 2), true);
  assert.equal(store.bytesFetched, 6);
  assert.throws(() => store.read(7, 3), MissingGroupError);
});
