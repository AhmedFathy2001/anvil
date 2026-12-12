// Run: npx tsx --test tests/replay3d-face-order.test.ts (pure: no database, no cache on disk).
import assert from 'node:assert/strict';
import { test } from 'node:test';

import { clientFaceOrder } from '../src/lib/replay3d/three/actorMesh';

const order = (depth: number[], prios: number[] | null) => {
  const out = new Uint32Array(depth.length);
  clientFaceOrder(Int32Array.from(depth), prios ? Int8Array.from(prios) : null, out);
  return [...out];
};

test('faces are painted back to front, ties in face order', () => {
  assert.deepEqual(order([10, 30, 20, 30], null), [1, 3, 2, 0]);
});

test('render priorities: 0 to 9 in turn whatever their depth, each back to front', () => {
  // Olm's falling crystal: its outer shell (priority 4) over its lighter inner one (priority 0),
  // even where the inner face is nearer. Drawn by index, the inner shell came out on top: a flat crystal.
  assert.deepEqual(order([50, 40, 60, 10], [4, 4, 0, 0]), [2, 3, 0, 1]);
});

test('priorities 10 and 11 fit in by depth before 0, 3 and 5, the rest last', () => {
  // Priorities 1 and 2 average depth 50: the priority-10 face at 80 goes first, the one at 20 last.
  assert.deepEqual(order([80, 50, 50, 20, 90], [10, 1, 2, 10, 0]), [0, 4, 1, 2, 3]);
  // Deeper than priorities 3 and 4 on average (but not than 1 and 2): just before priority 3.
  assert.deepEqual(order([10, 60, 40, 30, 36], [0, 1, 3, 4, 11]), [0, 1, 4, 2, 3]);
  // No priority 1 or 2 faces: their average is 0, so every 10/11 face deeper than that goes first.
  assert.deepEqual(order([10, 40, 30, 35], [0, 3, 4, 11]), [3, 0, 1, 2]);
});
