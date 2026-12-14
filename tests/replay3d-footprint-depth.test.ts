import { test } from 'node:test';
import assert from 'node:assert/strict';

import { footprintDistance } from '../src/lib/replay3d/three/actorMesh.ts';
import { ACTOR_DEPTH_SQUEEZE, actorSlabDepth } from '../src/lib/replay3d/three/materials.ts';

const close = (a: number, b: number) => assert.ok(Math.abs(a - b) < 1e-9, `${a} vs ${b}`);

test('an actor is drawn at the front edge of the square the client paints it over (60 units out for size 1)', () => {
  close(footprintDistance({ x: 0, y: 0, z: 0 }, 1, { x: 0, y: 4, z: 3 }), Math.hypot(4, 3 - 60 / 128));
});

test('a big NPC is drawn at the front of its tiles, so the floor it covers stays under it (Tekton, size 4)', () => {
  const cam = { x: 0, y: 10, z: 20 };
  const small = footprintDistance({ x: 0, y: 0, z: 0 }, 1, cam);
  const big = footprintDistance({ x: 0, y: 0, z: 0 }, 4, cam);
  close(big, Math.hypot(10, 20 - (3 * 64 + 60) / 128));
  assert.ok(big < small);
  // A camera over its tiles: only the height counts.
  assert.equal(footprintDistance({ x: 0, y: 0, z: 0 }, 4, { x: 1, y: 7, z: -1 }), 7);
});

test('a slab pushed back never takes a vertex deeper than it really is (the floor in front of a dead titan cut its ice block in half)', () => {
  // A big npc's anchor 20 out, its footprint's front 18.5, pushed 0.75 behind a thrall in its footprint.
  const anchor = 20;
  const own = 18.5;
  const pushed = own + 0.75;
  // Its block's near edge lies on the floor 18.6 out: drawn there, not 19.3 (under the floor at 18.6).
  close(actorSlabDepth(18.6, anchor, pushed, own), 18.6);
  // Its far side stays pushed: still behind the thrall.
  close(actorSlabDepth(21, anchor, pushed, own), pushed + 0.05);
  // Never nearer than the unpushed slab.
  close(actorSlabDepth(17, anchor, pushed, own), own + (17 - anchor) * ACTOR_DEPTH_SQUEEZE);
  // Not pushed (or pulled forward): the slab as before.
  close(actorSlabDepth(18.6, anchor, own, own), own + (18.6 - anchor) * ACTOR_DEPTH_SQUEEZE);
  close(actorSlabDepth(18.6, anchor, own - 0.3, own), own - 0.3 + (18.6 - anchor) * ACTOR_DEPTH_SQUEEZE);
});
