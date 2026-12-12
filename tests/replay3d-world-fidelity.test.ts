// Run: npx tsx --test tests/replay3d-world-fidelity.test.ts (pure: no database, no browser). The world as the
// client draws it: a plane's floor over the one below at the same height, the void black, and ground out to
// the recorded draw distance.
import { test } from 'node:test';
import assert from 'node:assert/strict';

import { MAP_LEVEL_PRIO, addTile, mapLevelPrio, newPair } from '../src/lib/replay3d/three/geometry.ts';
import { VOID_COLOUR } from '../src/lib/replay3d/three/ReplayRenderer.ts';
import { AREA_BORDER, CLIENT_DRAW_TILES, CLIENT_SCENE_HALF, MAX_VIEW_REACH, sceneAreas, viewReachByTick, type ReplayActor } from '../src/lib/replay3d/planner.ts';
import { gpuSettingsOf } from '../src/lib/replay3d/overlays/parse.ts';

const A = (x: number, y: number, plane = 0): ReplayActor => ['me', -1, x << 7, y << 7, plane, -1, 808, -1, -1, -1];
const gpu = (dd: number, chunks?: number) => ({ gpu: 'on', 'gpu.drawDistance': String(dd), ...(chunks === undefined ? {} : { 'gpu.expandedMapLoadingChunks': String(chunks) }) });

test('map planes: the map geometry carries its plane above the face priority, nothing else does', () => {
  assert.equal(mapLevelPrio(undefined), 0);
  assert.equal(mapLevelPrio(-1), 0);
  assert.deepEqual([0, 1, 2, 3].map(mapLevelPrio), [16, 32, 48, 64]);
  // The highest face priority (11) never reaches the next plane's step.
  assert.ok(11 < MAP_LEVEL_PRIO);
  // A tile painted on plane 1 (the Wardens' floor, at the same height as plane 0's).
  const tile = { faces: [{ vertices: [0, 1, 2].map((i) => ({ x: i * 128, y: 0, z: 0, hsl: 0x7f, u: 0, v: 0, textureId: -1 })) }] };
  const pair = newPair();
  addTile(pair, tile as never, { getAverageHsl: () => 0 } as never, () => -1, 1);
  const g = pair.opaque.build(true)!;
  assert.equal(g.getAttribute('prio').getX(0), 32);
  const plain = newPair();
  addTile(plain, tile as never, { getAverageHsl: () => 0 } as never, () => -1);
  assert.equal(plain.opaque.build()!.getAttribute('prio').getX(0), 0);
});

test('void: the game view clears to pure black, as the client does', () => {
  assert.equal(VOID_COLOUR, 0x000000);
});

test('view reach: the client 25 tiles, the GPU plugin its draw distance within the scene it loaded', () => {
  assert.equal(gpuSettingsOf(gpu(150, 3))!.expandedChunks, 3);
  assert.equal(gpuSettingsOf({ gpu: 'on' })!.expandedChunks, 3);
  assert.equal(gpuSettingsOf({}), null);
  const frames = [
    [0, 0, [], [], [], null],
    [600, 0, [], [], [], { rl: gpu(150, 3) }],
    [1200, 0, [], [], [], null],
    [1800, 0, [], [], [], { rl: gpu(40, 3) }],
    [2400, 0, [], [], [], { rl: gpu(184, 5) }],
    [3000, 0, [], [], [], { rl: gpu(184, 0) }],
    [3600, 0, [], [], [], { rl: { runelite: 'x' } }],
  ];
  assert.deepEqual(viewReachByTick(frames), [CLIENT_DRAW_TILES, 76, 76, 40, MAX_VIEW_REACH, CLIENT_SCENE_HALF, CLIENT_DRAW_TILES]);
});

test('view reach: an open-world map is built out to the recorded draw distance', () => {
  const near = [0, 600, 1200].map((t, i) => [t, 0, [A(3200 + i, 3200)], [], [], i === 0 ? { rl: gpu(150, 3) } : null]);
  const { areas } = sceneAreas(near as never, undefined);
  assert.equal(areas.length, 1);
  const b = areas[0].bounds;
  // 76 tiles each side of the centre (the 104-tile scene plus 3 chunks a side), not the 16 + border round where they walked.
  assert.equal(b.sizeX, 76 * 2 + 1);
  assert.ok(b.baseX <= 3201 - 76 && b.baseX + b.sizeX >= 3201 + 76);
  // Without the GPU plugin: as before (the client draws 25 tiles).
  const plain = sceneAreas(near.map((f) => [...f.slice(0, 5), null]) as never, undefined);
  assert.ok(plain.areas[0].bounds.sizeX < (CLIENT_DRAW_TILES + AREA_BORDER) * 2 + 1);
});
