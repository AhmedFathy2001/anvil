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

/** The comparator sort clientFaceOrder used before its packed-key sort: the order must not change. */
function reference(depth: Int32Array, prios: Int8Array | null): number[] {
  const n = depth.length;
  const order = Array.from({ length: n }, (_, i) => i);
  order.sort((a, b) => depth[b] - depth[a] || a - b);
  if (!prios) return order;
  const lists: number[][] = Array.from({ length: 12 }, () => []);
  const sums = new Array<number>(12).fill(0);
  for (const f of order) {
    const p = Math.min(11, Math.max(0, prios[f]));
    lists[p].push(f);
    sums[p] += depth[f];
  }
  const avg = (a: number, b: number) => (lists[a].length + lists[b].length > 0 ? Math.trunc((sums[a] + sums[b]) / (lists[a].length + lists[b].length)) : 0);
  const bars = [avg(1, 2), Infinity, Infinity, avg(3, 4), Infinity, avg(6, 8), Infinity, Infinity, Infinity, Infinity];
  const late = [...lists[10], ...lists[11]];
  const out: number[] = [];
  let li = 0;
  for (let p = 0; p < 10; p++) {
    while (li < late.length && depth[late[li]] > bars[p]) out.push(late[li++]);
    out.push(...lists[p]);
  }
  return [...out, ...late.slice(li)];
}

test('the packed-key sort paints in the same order as the comparator sort it replaced', () => {
  let s = 11;
  const r = () => ((s = (s * 1664525 + 1013904223) >>> 0) / 2 ** 32);
  for (let round = 0; round < 400; round++) {
    const n = 1 + Math.floor(r() * 300);
    const spread = [3, 50, 5000, 2_000_000][round % 4];
    const depth = Int32Array.from({ length: n }, () => Math.floor(r() * spread) - (spread >> 1));
    const prios = round % 3 === 0 ? null : Int8Array.from({ length: n }, () => Math.floor(r() * 14) - 1);
    const out = new Uint32Array(n);
    clientFaceOrder(depth, prios, out);
    assert.deepEqual([...out], reference(depth, prios), `round ${round}`);
  }
});
