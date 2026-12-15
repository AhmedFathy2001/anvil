// Run: npx tsx --test tests/replay3d-render-cheap.test.ts (pure: no database, no cache on disk, no WebGL).
// The renderer's cheaper drawing: a merged block's chunks drawn in runs (the same vertices, in the same
// order, as the one draw when every chunk shows; a chunk left out only with no pixel to show), the
// frame cap's clock, and the picture levels below Full.
import { test } from 'node:test';
import assert from 'node:assert/strict';

import * as THREE from 'three';

import { drawParts, partedMeshes, type ChunkPart } from '../src/lib/replay3d/three/culling.ts';
import { CLIENT_FPS, framePace, mergedBlocks } from '../src/lib/replay3d/three/ReplayRenderer.ts';
import type { BuiltScene, MapChunk } from '../src/lib/replay3d/three/sceneMesh.ts';
import { canvasAntialiasAtStart, DEFAULT_PICTURE, QUALITY_LEVELS, qualityBadge } from '../src/lib/spectate/pictureRules.ts';

/** A chunk's geometry: `n` triangles inside the chunk's square (scene tiles, z south), each vertex tagged with its chunk. */
function chunkGeometry(cx: number, cy: number, n: number, tag: number, spill = 0): THREE.BufferGeometry {
  const pos = new Float32Array(n * 9);
  const t = new Float32Array(n * 3);
  for (let i = 0; i < n * 3; i++) {
    pos[i * 3] = cx - 4 + ((i * 7) % 9) - (i === 0 ? spill : 0);
    pos[i * 3 + 1] = 0;
    pos[i * 3 + 2] = -(cy - 4 + ((i * 5) % 9));
    t[i] = tag;
  }
  const g = new THREE.BufferGeometry();
  g.setAttribute('position', new THREE.BufferAttribute(pos, 3));
  g.setAttribute('tag', new THREE.BufferAttribute(t, 1));
  return g;
}

function builtOf(chunks: MapChunk[]): BuiltScene {
  return { scene: null as never, bounds: null as never, opaque: null, alpha: null, chunks, groundY: 0, animated: [] };
}

const chunk = (cx: number, cy: number, n: number, tag: number, spill = 0): MapChunk => ({
  centerX: cx,
  centerY: cy,
  level: 0,
  opaque: chunkGeometry(cx, cy, n, tag, spill),
  alpha: null,
  decal: null,
  decalAlpha: null,
});

test('merged block: each chunk a run of its vertices, in order, with its own bounds', () => {
  const cs = [chunk(4, 4, 3, 1), chunk(4, 12, 5, 2), chunk(12, 4, 2, 3), chunk(12, 12, 4, 4)];
  const [b] = mergedBlocks(builtOf(cs));
  assert.equal(b.opaqueParts.length, 4);
  const tags = b.opaque!.getAttribute('tag');
  let at = 0;
  for (const [i, p] of b.opaqueParts.entries()) {
    assert.equal(p.start, at);
    for (let v = p.start; v < p.start + p.count; v++) assert.equal(tags.getX(v), i + 1);
    at += p.count;
  }
  assert.equal(at, b.opaque!.getAttribute('position').count);
  assert.ok(b.opaqueParts[1].box.min.z <= -8 && b.opaqueParts[1].box.max.z >= -16);
});

/** A wide-open view (every box inside it) and one that sees only x < 7.5. */
const everywhere = new THREE.Frustum(...Array.from({ length: 6 }, (_, i) => new THREE.Plane(new THREE.Vector3(0, i % 2 ? 1 : -1, 0), 1e6)));
const westOf8 = new THREE.Frustum(new THREE.Plane(new THREE.Vector3(-1, 0, 0), 7.5), ...Array.from({ length: 5 }, () => new THREE.Plane(new THREE.Vector3(0, 1, 0), 1e6)));

function runsOf(parts: ChunkPart[], focus: THREE.Vector3, d: number, view: THREE.Frustum): [number, number][] {
  const g = new THREE.BufferGeometry();
  g.setAttribute('position', new THREE.BufferAttribute(new Float32Array((parts.at(-1)!.start + parts.at(-1)!.count) * 3), 3));
  const mesh = new THREE.Mesh(g);
  const all = partedMeshes(mesh, parts);
  assert.equal(all[0], mesh);
  assert.equal(mesh.visible, false, 'the whole mesh answers rays, never drawn');
  drawParts(mesh, focus, d, view);
  return all.slice(1).filter((m) => m.visible).map((m) => [m.geometry.drawRange.start, m.geometry.drawRange.count]);
}

test('runs: every chunk in view and in reach is one run, the whole range, the same order', () => {
  const cs = [chunk(4, 4, 3, 1), chunk(4, 12, 5, 2), chunk(12, 4, 2, 3), chunk(12, 12, 4, 4)];
  const [b] = mergedBlocks(builtOf(cs));
  assert.deepEqual(runsOf(b.opaqueParts, new THREE.Vector3(8, 0, -8), 25, everywhere), [[0, b.opaque!.getAttribute('position').count]]);
});

test('runs: chunks wholly past the draw distance or out of view are left out, the rest kept in order', () => {
  const cs = [chunk(4, 4, 3, 1), chunk(4, 12, 5, 2), chunk(12, 4, 2, 3), chunk(12, 12, 4, 4)];
  const [b] = mergedBlocks(builtOf(cs));
  const [p1, p2, p3, p4] = b.opaqueParts;
  // From the south-west corner, 6 tiles: only the first chunk (its square reaches 0..8) is in reach.
  assert.deepEqual(runsOf(b.opaqueParts, new THREE.Vector3(0, 0, 0), 6, everywhere), [[p1.start, p1.count]]);
  // Seen only west of x = 7.5: the first two chunks, one run.
  assert.deepEqual(runsOf(b.opaqueParts, new THREE.Vector3(8, 0, -8), 25, westOf8), [[p1.start, p1.count + p2.count]]);
  // From the south-east corner (16, 0), 9 tiles: chunks 1 and 3 (east squares within 9 of it, 2 just out): two runs.
  const r = runsOf(b.opaqueParts, new THREE.Vector3(16, 0, 0), 9, everywhere);
  assert.deepEqual(r, [
    [p1.start, p1.count],
    [p3.start, p3.count + p4.count],
  ]);
});

test('runs: a chunk whose model reaches past its square is kept while any of it is in reach', () => {
  // The fourth chunk's first vertex spills 20 tiles west of its square (a big loc on its edge).
  const cs = [chunk(4, 4, 3, 1), chunk(4, 12, 5, 2), chunk(12, 4, 2, 3), chunk(12, 12, 4, 4, 20)];
  const [b] = mergedBlocks(builtOf(cs));
  const p4 = b.opaqueParts[3];
  assert.ok(p4.box.min.x <= -10);
  const r = runsOf(b.opaqueParts, new THREE.Vector3(-12, 0, -12), 3, everywhere);
  assert.deepEqual(r, [[p4.start, p4.count]]);
});

test('frame cap: 50 a second on a 60 Hz screen draws five frames of six, evenly', () => {
  let due = 0;
  let drawn = 0;
  const gaps: number[] = [];
  let last = -1;
  for (let i = 0; i < 600; i++) {
    const now = 1000 + i * (1000 / 60);
    const d = framePace(due, now, CLIENT_FPS);
    if (d < 0) continue;
    due = d;
    drawn++;
    if (last >= 0) gaps.push(Math.round(now - last));
    last = now;
  }
  assert.equal(drawn, 500);
  assert.deepEqual([...new Set(gaps)].sort(), [17, 33]);
  // 30 a second on 60 Hz: every other frame; 60 on 60 Hz: every frame; none: every frame, nothing due.
  const count = (fps: number, hz: number, n: number) => {
    let d0 = 0;
    let k = 0;
    for (let i = 0; i < n; i++) {
      const r = framePace(d0, 1000 + i * (1000 / hz), fps);
      if (r < 0) continue;
      d0 = r;
      k++;
    }
    return k;
  };
  assert.equal(count(30, 60, 600), 300);
  assert.equal(count(60, 60, 600), 600);
  assert.equal(count(50, 144, 1440), 500);
  assert.equal(framePace(123, 124, 0), 0);
  // A long stall: the next frame draws at once and the count starts again from it.
  assert.equal(framePace(1020, 5000, 50), 5020);
});

test('picture levels: Full as before; Light at the game\'s own pixels without the extra 4x; Plain with neither', () => {
  assert.equal(QUALITY_LEVELS.full.baseAa, true);
  assert.equal(QUALITY_LEVELS.full.native, false);
  assert.equal(QUALITY_LEVELS.full.scale, 1);
  assert.equal(QUALITY_LEVELS.light.native, true);
  assert.equal(QUALITY_LEVELS.light.baseAa, false);
  assert.equal(QUALITY_LEVELS.plain.baseAa, false);
  assert.equal(QUALITY_LEVELS.plain.msaaMax, 0);
  // A native picture's badge says the height it draws at; the others go by their scale.
  assert.equal(qualityBadge(QUALITY_LEVELS.light, 900, 2, 503), 'Light, 480p');
  assert.equal(qualityBadge(QUALITY_LEVELS.light, 450, 2), 'Light, 540p');
  assert.equal(qualityBadge(QUALITY_LEVELS.full, 1080, 1, 503), 'Full, 1080p');
});

test('canvas antialiasing: made with it where the picture starts at Full, without where it starts lower', () => {
  const strong = { phone: false, memoryGb: 16, cores: 12 };
  const weak = { phone: false, memoryGb: 16, cores: 4 };
  assert.equal(canvasAntialiasAtStart(DEFAULT_PICTURE, strong), true);
  assert.equal(canvasAntialiasAtStart(DEFAULT_PICTURE, weak), false);
  assert.equal(canvasAntialiasAtStart(DEFAULT_PICTURE, { phone: true }), false);
  assert.equal(canvasAntialiasAtStart({ ...DEFAULT_PICTURE, quality: 'full' }, weak), true);
  assert.equal(canvasAntialiasAtStart({ ...DEFAULT_PICTURE, quality: 'plain' }, strong), false);
});
