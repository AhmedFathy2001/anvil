import { test } from 'node:test';
import assert from 'node:assert/strict';

import * as THREE from 'three';

import { DRAW_BIAS_SCENERY, drawPointOf, keepBehindStandersIn, orderWithActors, paintRank, reachOf, underActors, type DrawSize, type OrderEntry } from '../src/lib/replay3d/three/drawOrder.ts';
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
