import { test } from 'node:test';
import assert from 'node:assert/strict';

import * as THREE from 'three';

import { applyTileTies, DRAW_BIAS_SCENERY, drawPointOf, keepBehindStandersIn, layerSlabs, orderWithActors, paintRank, reachOf, underActors, type DrawSize, type OrderEntry, type SlabEntry } from '../src/lib/replay3d/three/drawOrder.ts';
import type { SceneMaterials } from '../src/lib/replay3d/three/materials.ts';

const v = (x: number, y: number, z: number) => new THREE.Vector3(x, y, z);

test('draw point: a size-1 actor is drawn from where it stands', () => {
  const p = drawPointOf(v(48.5, 6, -77.5), 1, v(39, 17, -78), new THREE.Vector3());
  assert.deepEqual(p.toArray(), [48.5, 6, -77.5]);
});

test('draw point: a big NPC from the tile of its footprint nearest the camera, at its own height', () => {
  // Olm's right claw (size 5, middle 51.5,-78.5) with the camera to the west: its west column.
  const p = drawPointOf(v(51.5, 6.25, -78.5), 5, v(39.4, 17.6, -78), new THREE.Vector3());
  assert.deepEqual(p.toArray(), [49.5, 6.25, -78]);
  // A player one tile west of the claw now sorts nearer than the claw.
  const cam = v(39.4, 17.6, -78);
  const player = v(48.5, 6.25, -77.5);
  assert.ok(player.distanceTo(cam) < p.distanceTo(cam));
});

test('draw point: the nearest corner from a diagonal, the middle from straight above', () => {
  const corner = drawPointOf(v(10, 0, -10), 3, v(0, 10, 0), new THREE.Vector3());
  assert.deepEqual(corner.toArray(), [9, 0, -9]);
  const above = drawPointOf(v(10, 0, -10), 3, v(10.2, 10, -9.7), new THREE.Vector3());
  assert.deepEqual(above.toArray(), [10.2, 0, -9.7]);
});

test('draw point: a turned loc footprint moves each way by its own size', () => {
  const p = drawPointOf(v(10, 0, -10), [5, 1], v(0, 10, 0), new THREE.Vector3());
  assert.deepEqual(p.toArray(), [8, 0, -10]);
});

test('scenery ordered with actors: scenery materials, drawn after the actors, under an actor on its tile', () => {
  const m = (name: string) => Object.assign(new THREE.MeshBasicMaterial(), { name });
  const mats = { locOpaque: m('locOpaque'), locAlpha: m('locAlpha'), opaque: m('opaque'), alpha: m('alpha'), sceneryOpaque: m('sceneryOpaque'), sceneryAlpha: m('sceneryAlpha') } as unknown as SceneMaterials;
  const g = new THREE.Group();
  const solid = new THREE.Mesh(new THREE.BufferGeometry(), mats.locOpaque);
  const glass = new THREE.Mesh(new THREE.BufferGeometry(), mats.locAlpha);
  g.add(solid, glass);
  orderWithActors(g, mats, [5, 5]);
  assert.equal(solid.material, mats.sceneryOpaque);
  assert.equal(glass.material, mats.sceneryAlpha);
  assert.equal(solid.renderOrder, 0.25);
  assert.equal(typeof solid.onBeforeRender, 'function');
  assert.equal(g.userData.drawScenery, true);
  assert.equal(g.userData.drawAnchor, undefined);
  assert.deepEqual(g.userData.drawSize, [5, 5]);
  assert.equal(g.userData.drawEdge, true);
  assert.ok(DRAW_BIAS_SCENERY < 0);
});

test('draw point: scenery from its footprint\'s near edge, over what is set in its own tiles', () => {
  const p = drawPointOf(v(51.5, 6.25, -78.5), 5, v(39.4, 17.6, -78), new THREE.Vector3(), true);
  assert.deepEqual(p.toArray(), [49, 6.25, -78]);
  // A 1-tile loc reaches its tile's edge too.
  assert.deepEqual(drawPointOf(v(10.5, 0, -10.5), 1, v(0, 5, -10.5), new THREE.Vector3(), true).toArray(), [10, 0, -10.5]);
});

test('the farther-reaching of overlapping footprints goes behind: whoever stands inside, a boss on its platform', () => {
  const cam = v(39.4, 17.6, -78);
  const e = (x: number, z: number, size: DrawSize, key: number): OrderEntry => ({ pos: v(x, 6, z), size, key, reach: reachOf(v(x, 6, z), size, cam) });
  // Olm's head (8 by 5, its front column where a player stands) and the claw beside it; a player
  // just outside the claw's footprint.
  const head = e(52, -83.5, [8, 5], 13);
  const inside = e(48.5, -82.5, 1, 13.6);
  const outside = e(47.5, -78.5, 1, 13.4);
  const claw = e(52, -78.5, [8, 5], 12.9);
  keepBehindStandersIn([head, inside, outside, claw], 0.12);
  assert.ok(Math.abs(head.key - 13.72) < 1e-9);
  assert.equal(claw.key, 12.9);
  assert.equal(inside.key, 13.6);
  assert.equal(outside.key, 13.4);
  // A 5-tile boss on a 6-tile platform: the platform behind the boss, the boss behind a player on its
  // front tile; a scarab on its far side (inside the footprint, but painted before it) left alone.
  const platform = e(60, -60, [6, 6], 20);
  const boss = e(60, -60, 5, 20.5);
  const player = e(58.5, -58.5, 1, 21);
  const scarab = e(61.5, -61.5, 1, 24);
  keepBehindStandersIn([platform, boss, player, scarab], 0.12);
  assert.ok(Math.abs(boss.key - 21.12) < 1e-9);
  assert.ok(Math.abs(platform.key - 21.24) < 1e-9);
  assert.equal(scarab.key, 24);
});

test('paint ranks: nearest 255, one less each farther, never below 1', () => {
  assert.deepEqual([0, 1, 2].map((i) => paintRank(i, 3)), [253, 254, 255]);
  assert.equal(paintRank(0, 400), 1);
  assert.equal(paintRank(399, 400), 255);
});

test('scenery mesh takes its group rank as stencil ref before drawing', () => {
  const m = (name: string) => Object.assign(new THREE.MeshBasicMaterial(), { name });
  const mats = { locOpaque: m('locOpaque'), locAlpha: m('locAlpha'), opaque: m('opaque'), alpha: m('alpha'), sceneryOpaque: m('sceneryOpaque'), sceneryAlpha: m('sceneryAlpha') } as unknown as SceneMaterials;
  const g = new THREE.Group();
  const solid = new THREE.Mesh(new THREE.BufferGeometry(), mats.locOpaque);
  g.add(solid);
  orderWithActors(g, mats, 3);
  g.userData.drawRank = 42;
  solid.onBeforeRender(null as never, null as never, null as never, null as never, solid.material as THREE.Material, null as never);
  assert.equal((solid.material as THREE.Material).stencilRef, 42);
});

test('floor decorations drawn apart from the map go under the actors on their tile, as the map\'s own', () => {
  const m = (name: string) => Object.assign(new THREE.MeshBasicMaterial(), { name });
  const mats = { locOpaque: m('locOpaque'), locAlpha: m('locAlpha'), opaque: m('opaque'), alpha: m('alpha'), locDecal: m('locDecal'), locDecalAlpha: m('locDecalAlpha') } as unknown as SceneMaterials;
  const g = new THREE.Group();
  const solid = new THREE.Mesh(new THREE.BufferGeometry(), mats.locOpaque);
  const glass = Object.assign(new THREE.Mesh(new THREE.BufferGeometry(), mats.locAlpha), { renderOrder: 1 });
  g.add(solid, glass);
  underActors(g, mats);
  assert.equal(solid.material, mats.locDecal);
  assert.equal(glass.material, mats.locDecalAlpha);
  assert.equal(solid.renderOrder, 0.5, 'drawn after the actors (whose pixels it skips)');
  assert.equal(glass.renderOrder, 1);
  underActors(g, mats);
  assert.equal(solid.material, mats.locDecal, 'twice is the same (posed frames are kept and shown again)');
});

// --- slab layering (applyTileTies, layerSlabs) -------------------------------------------------

const slab = (x: number, z: number, d: number, tie = 0, size: DrawSize = 1): SlabEntry => ({ pos: v(x, 0, z), size, key: d, own: d, tie, reach: d + 1 });

test('tile ties: our player goes over only actors on its own tile', () => {
  const me = slab(10.5, -10.5, 5, 0.15);
  const onTile = slab(10.6, -10.4, 5.05);
  applyTileTies([me, onTile]);
  assert.equal(me.key, 4.85);
  // Another player one tile nearer: no bias, it stays in front (it showed through ours before).
  const me2 = slab(10.5, -10.5, 5, 0.15);
  const nearer = slab(10.5, -9.5, 4.9);
  applyTileTies([me2, nearer]);
  assert.equal(me2.key, 5);
  assert.ok(nearer.key < me2.key);
});

test('tile ties: a pet goes under its owner only on a shared tile; scenery never counts', () => {
  const pet = slab(3.5, -3.5, 7, -0.15);
  const owner = slab(3.4, -3.6, 7);
  const rock = { ...slab(3.5, -3.5, 7), scenery: true };
  applyTileTies([pet, owner, rock]);
  assert.equal(pet.key, 7.15);
  const alone = slab(3.5, -3.5, 7, -0.15);
  applyTileTies([alone, { ...slab(3.5, -3.5, 7), scenery: true }]);
  assert.equal(alone.key, 7);
});

test('layering: only actors overlapping on the ground push each other forward', () => {
  // A party spread across the room, each a little nearer than the last: nobody overlaps, nobody moves.
  const party = [0, 1, 2, 3, 4, 5].map((i) => slab(10 + i * 2, -10, 8 - i * 0.05));
  layerSlabs(party, 0.12, 0.6);
  for (const e of party) assert.equal(e.at, e.key);
});

test('layering: a stack on one tile is drawn one over the next, at most max forward', () => {
  const stack = [0, 1, 2, 3, 4, 5, 6].map((i) => slab(10.5, -10.5, 8 - i * 0.01));
  layerSlabs(stack, 0.12, 0.6);
  for (let i = 1; i < stack.length; i++) assert.ok(stack[i].at! <= stack[i - 1].at! || stack[i].at === stack[i].key - 0.6);
  assert.ok(Math.abs(stack[1].at! - (stack[0].at! - 0.12)) < 1e-9);
  for (const e of stack) assert.ok(e.key - e.at! <= 0.6 + 1e-9);
});

test('layering: our player at the front of a party is not pulled over the wall in front of it', () => {
  // Wall on the near edge of our tile, 0.5 tiles in front; the party behind within a slab of each other.
  const behind = [0, 1, 2, 3].map((i) => slab(8 + i * 1.5, -12, 6.3 - i * 0.1));
  const me = slab(14.5, -12.5, 5.9, 0.15);
  const list = [...behind, me];
  applyTileTies(list);
  list.sort((p, q) => q.key - p.key);
  layerSlabs(list, 0.12, 0.6);
  assert.equal(me.at, 5.9);
});
