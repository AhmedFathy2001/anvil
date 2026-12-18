// Run: npx tsx --test tests/replay3d-scene-edge.test.ts. Locs at the scene's edges: the client builds an
// instance's 104-tile scene 40 tiles into its 184-tile extended one and keeps a loc whose footprint fits
// that, so a big loc on the last rows reaches past the scene (the Ocellus arena's floor wedge 62926 left
// a hole in the floor, and its 8 x 8 corner cave walls 62905/62906 black sky, while they were dropped).
import { test } from 'node:test';
import assert from 'node:assert/strict';

import { encodeLocFile, type MapLoc } from '../src/lib/replay3d/instance.ts';
import { Scene } from '../src/lib/replay3d/rs/scene/Scene.ts';
import { SceneBuilder, LocLoadType } from '../src/lib/replay3d/rs/scene/SceneBuilder.ts';
import { EntityType, calculateEntityTag } from '../src/lib/replay3d/rs/scene/entity/EntityTag.ts';
import type { Entity } from '../src/lib/replay3d/rs/scene/entity/Entity.ts';

const entity = {} as Entity;
const tag = calculateEntityTag(0, 0, EntityType.LOC, false, 1);
const place = (s: Scene, x: number, y: number, sx: number, sy: number) => s.newLoc(1, x, y, 0, sx, sy, entity, 0, tag, 10);

test('an instance\'s loc may reach locOverhang tiles past the far edges, kept on the tiles inside', () => {
  const s = new Scene(2, 10, 10, 1);
  // A 3x4 loc on tiles 7..9 x 7..10: one row past the top.
  assert.equal(place(s, 7, 7, 3, 4), true);
  assert.equal(s.tiles[1][9][9].locs.length, 1);
  assert.equal(s.tiles[1][7][7].locs[0], s.tiles[1][9][9].locs[0]);
  // One column and one row past both far edges at once.
  assert.equal(place(s, 8, 8, 3, 3), true);
  assert.equal(s.tiles[1][9][9].locs.length, 2);
});

test('a loc reaching further, or starting outside, is still turned away', () => {
  const s = new Scene(2, 10, 10, 1);
  assert.equal(place(s, 7, 7, 3, 5), false);
  assert.equal(place(s, 8, 2, 4, 1), false);
  assert.equal(place(s, -1, 2, 2, 2), false);
  assert.equal(s.tiles[1][9]?.[9], undefined);
});

test('the open world keeps no overhang: its loc stays inside the scene', () => {
  const s = new Scene(2, 10, 10);
  assert.equal(s.locOverhang, 0);
  assert.equal(place(s, 7, 7, 3, 4), false);
  assert.equal(place(s, 7, 6, 3, 4), true);
  assert.equal(s.tileHeights[0].length, 11);
});

test('the height maps run as far as a loc may reach, at 0 out there', () => {
  const s = new Scene(2, 10, 10, Scene.INSTANCE_LOC_OVERHANG);
  assert.equal(Scene.INSTANCE_LOC_OVERHANG, 40);
  assert.equal(s.tileHeights[1].length, 51);
  assert.equal(s.tileHeights[1][50].length, 51);
  assert.equal(s.tileHeights[1][50][50], 0);
  // An 8 x 8 corner wall on the scene's last rows is placed whole (its tiles out there not kept).
  assert.equal(place(s, 6, 9, 8, 8), true);
  assert.equal(s.tiles[1][9][9].locs.length, 1);
});

test('five locs to a tile, counted on the tiles inside', () => {
  const s = new Scene(2, 10, 10, 1);
  for (let i = 0; i < 5; i++) assert.equal(place(s, 9, 9, 2, 2), true);
  assert.equal(place(s, 9, 9, 2, 2), false);
  assert.equal(s.tiles[1][9][9].locs.length, 5);
});

test('every loc standing in the scene is read, its edge rows and columns included', () => {
  const locs: MapLoc[] = [
    { id: 5, level: 1, x: 0, y: 0, type: 10, rotation: 0 },
    { id: 6, level: 1, x: 9, y: 4, type: 10, rotation: 2 },
    { id: 7, level: 1, x: 4, y: 9, type: 10, rotation: 0 },
    // Outside the 10-tile scene.
    { id: 8, level: 1, x: 10, y: 4, type: 10, rotation: 0 },
  ];
  const s = new Scene(2, 10, 10);
  const added: number[][] = [];
  const builder = { addLoc: (_s: Scene, level: number, x: number, y: number, id: number) => added.push([id, level, x, y]) };
  const steps = SceneBuilder.prototype.decodeLocs.call(builder as unknown as SceneBuilder, s, encodeLocFile(locs), 0, 0, LocLoadType.MODELS);
  while (!steps.next().done);
  assert.deepEqual(added, [
    [5, 1, 0, 0],
    [6, 1, 9, 4],
    [7, 1, 4, 9],
  ]);
});

test('the light occlusion grid runs as far as a loc may reach (a CoX room\'s edge loc threw building the scene)', () => {
  const s = new Scene(2, 10, 10, Scene.INSTANCE_LOC_OVERHANG);
  assert.equal(s.tileLightOcclusions[1].length, 51);
  assert.equal(s.tileLightOcclusions[1][50].length, 51);
});

test('a loc that throws while placed is left out, the scene goes on (one bad loc never kills the whole picture)', () => {
  const locs: MapLoc[] = [
    { id: 5, level: 1, x: 0, y: 0, type: 10, rotation: 0 },
    { id: 6, level: 1, x: 9, y: 4, type: 10, rotation: 2 },
    { id: 7, level: 1, x: 4, y: 9, type: 10, rotation: 0 },
  ];
  const s = new Scene(2, 10, 10);
  const added: number[] = [];
  const builder = {
    addLoc: (_s: Scene, _l: number, _x: number, _y: number, id: number) => {
      if (id === 6) throw new TypeError("Cannot read properties of undefined (reading '50')");
      added.push(id);
    },
  };
  const warn = console.warn;
  console.warn = () => undefined;
  try {
    const steps = SceneBuilder.prototype.decodeLocs.call(builder as unknown as SceneBuilder, s, encodeLocFile(locs), 0, 0, LocLoadType.MODELS);
    while (!steps.next().done);
  } finally {
    console.warn = warn;
  }
  assert.deepEqual(added, [5, 7]);
});
