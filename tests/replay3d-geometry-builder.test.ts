// Run: npx tsx --test tests/replay3d-geometry-builder.test.ts (pure: no database, no browser).
import { test } from 'node:test';
import assert from 'node:assert/strict';

import { GeometryBuilder, UNITS_PER_TILE } from '../src/lib/replay3d/three/geometry.ts';

test('geometry builder: grows past its first room and keeps every vertex, trimmed to what was written', () => {
  const b = new GeometryBuilder();
  assert.equal(b.build(), null);
  const n = 5_000;
  for (let i = 0; i < n; i++) b.vertex(i * UNITS_PER_TILE, 2 * UNITS_PER_TILE, 3 * UNITS_PER_TILE, i & 0x7f, 128, 0.25, 0.75, i % 2 ? 4 : -1, 7, 1);
  assert.equal(b.vertexCount, n);
  const g = b.build()!;
  const pos = g.getAttribute('position');
  assert.equal(pos.count, n);
  assert.equal(pos.array.length, n * 3);
  assert.deepEqual([pos.getX(4321), pos.getY(4321), pos.getZ(4321)], [4321, -2, -3]);
  assert.equal(g.getAttribute('uv').getY(n - 1), 0.75);
  assert.equal(g.getAttribute('texLayer').getX(1), 4);
  assert.equal(g.getAttribute('texLayer').getX(2), -1);
  assert.ok(Math.abs(g.getAttribute('alpha').getX(0) - 128 / 255) < 1e-6);
  assert.equal(g.getAttribute('prio').getX(10), 7);
  assert.equal(g.getAttribute('cull').getX(10), 1);
  // A textured vertex is coloured by its lightness only.
  const l = (4321 & 0x7f) / 127;
  const c = g.getAttribute('color');
  assert.ok(Math.abs(c.getX(4321) - l) < 1e-6 && Math.abs(c.getZ(4321) - l) < 1e-6);
});

test('geometry builder: compact keeps the same values in bytes and shorts (the map), float otherwise (actors)', () => {
  const b = new GeometryBuilder();
  b.vertex(0, 0, 0, 0x7f, 255, 0.5, 0.5, 3, 11, 1);
  b.vertex(0, 0, 0, 0, 128, 0, 0, -1, 0, 0);
  const g = b.build(true)!;
  const col = g.getAttribute('color');
  assert.ok(col.array instanceof Uint8Array && col.normalized);
  assert.equal(col.array[0], 255);
  assert.ok(g.getAttribute('texLayer').array instanceof Int16Array);
  assert.deepEqual([g.getAttribute('texLayer').getX(0), g.getAttribute('texLayer').getX(1)], [3, -1]);
  assert.ok(Math.abs(g.getAttribute('alpha').getX(1) - 128 / 255) < 1e-6);
  assert.deepEqual([g.getAttribute('prio').getX(0), g.getAttribute('cull').getX(0), g.getAttribute('cull').getX(1)], [11, 1, 0]);
  assert.ok(g.getAttribute('position').array instanceof Float32Array);
  const f = b.build()!;
  assert.ok(f.getAttribute('alpha').array instanceof Float32Array);
});
