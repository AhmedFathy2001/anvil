import { test } from 'node:test';
import assert from 'node:assert/strict';

import { footprintDistance } from '../src/lib/replay3d/three/actorMesh.ts';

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
