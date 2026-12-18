// Run: npx tsx --test tests/replay3d-outline-equal.test.ts (pure: no database, no cache on disk).
// The outline path's cheaper code (NPC Indicators, Interact Highlight) gives exactly what the code it
// replaced gave: projected corners, the silhouette and the distance transform, on random input.
import { test } from 'node:test';
import assert from 'node:assert/strict';

import * as THREE from 'three';

import { outlinePixels, projectedTriangles, silhouetteMask, squaredDistances, squaredDistancesWithin } from '../src/lib/replay3d/overlays/npcs.ts';

/** A seeded generator (mulberry32), so a failure can be run again. */
function rng(seed: number): () => number {
  return () => {
    seed |= 0;
    seed = (seed + 0x6d2b79f5) | 0;
    let t = Math.imul(seed ^ (seed >>> 15), 1 | seed);
    t = (t + Math.imul(t ^ (t >>> 7), 61 | t)) ^ t;
    return ((t ^ (t >>> 14)) >>> 0) / 4294967296;
  };
}

// ── the code replaced, as it was ──

const wp = new THREE.Vector3();
const MAX_POINTS = 60_000;
function oldProjected(cam: THREE.Camera, obj: THREE.Object3D, w: number, h: number): Float32Array {
  obj.traverse((o) => (o.userData.flushPose as (() => void) | undefined)?.());
  obj.updateWorldMatrix(true, true);
  const out: number[] = [];
  obj.traverse((o) => {
    if (!(o instanceof THREE.Mesh) || !o.visible || out.length > MAX_POINTS * 2) return;
    const pos = o.geometry.getAttribute('position') as THREE.BufferAttribute | undefined;
    if (!pos) return;
    const index = o.geometry.getIndex();
    const n = index ? index.count : pos.count;
    const tri: number[] = [];
    for (let i = 0; i + 2 < n; i += 3) {
      tri.length = 0;
      for (let k = 0; k < 3; k++) {
        wp.fromBufferAttribute(pos, index ? index.getX(i + k) : i + k).applyMatrix4(o.matrixWorld).project(cam);
        if (wp.z > 1 || wp.z < -1) break;
        tri.push((wp.x * 0.5 + 0.5) * w, (-wp.y * 0.5 + 0.5) * h);
      }
      if (tri.length === 6) out.push(...tri);
    }
  });
  return Float32Array.from(out);
}

function oldSilhouette(tris: Float32Array, s: number, gx: number, gy: number, mw: number, mh: number): Uint8Array {
  const mask = new Uint8Array(mw * mh);
  for (let i = 0; i + 5 < tris.length; i += 6) {
    let ax = tris[i] / s - gx;
    let ay = tris[i + 1] / s - gy;
    let bx = tris[i + 2] / s - gx;
    let by = tris[i + 3] / s - gy;
    const cx = tris[i + 4] / s - gx;
    const cy = tris[i + 5] / s - gy;
    let area = (bx - ax) * (cy - ay) - (by - ay) * (cx - ax);
    if (!(area !== 0)) continue;
    // One winding for all (swap a and b): the inside is where every edge function is >= 0.
    if (area < 0) {
      [ax, bx] = [bx, ax];
      [ay, by] = [by, ay];
      area = -area;
    }
    const x0 = Math.max(0, Math.floor(Math.min(ax, bx, cx)));
    const x1 = Math.min(mw - 1, Math.ceil(Math.max(ax, bx, cx)));
    const y0 = Math.max(0, Math.floor(Math.min(ay, by, cy)));
    const y1 = Math.min(mh - 1, Math.ceil(Math.max(ay, by, cy)));
    for (let y = y0; y <= y1; y++) {
      const py = y + 0.5;
      for (let x = x0; x <= x1; x++) {
        const px = x + 0.5;
        if ((bx - ax) * (py - ay) - (by - ay) * (px - ax) < 0) continue;
        if ((cx - bx) * (py - by) - (cy - by) * (px - bx) < 0) continue;
        if ((ax - cx) * (py - cy) - (ay - cy) * (px - cx) < 0) continue;
        mask[y * mw + x] = 1;
      }
    }
  }
  return mask;
}


test('projected corners: the same numbers as Vector3.project, indexed and not, corners behind dropped', () => {
  const r = rng(7);
  const cam = new THREE.PerspectiveCamera(45, 16 / 9, 0.1, 500);
  for (let round = 0; round < 20; round++) {
    cam.position.set(r() * 40 - 20, 2 + r() * 20, r() * 40 - 20);
    cam.lookAt(r() * 4, 0, r() * 4);
    cam.updateMatrixWorld();
    const root = new THREE.Group();
    root.position.set(r() * 6 - 3, r(), r() * 6 - 3);
    root.rotation.y = r() * 6;
    for (let m = 0; m < 3; m++) {
      const n = 3 * (50 + Math.floor(r() * 400));
      const pos = new Float32Array(n * 3);
      for (let i = 0; i < pos.length; i++) pos[i] = (r() - 0.5) * (round % 4 === 0 ? 80 : 6);
      const g = new THREE.BufferGeometry();
      g.setAttribute('position', new THREE.BufferAttribute(pos, 3));
      if (m === 1) g.setIndex(new THREE.BufferAttribute(Uint32Array.from({ length: n }, (_, i) => n - 1 - i), 1));
      const mesh = new THREE.Mesh(g);
      mesh.position.set(r(), r(), r());
      mesh.visible = m !== 2 || round % 2 === 0;
      root.add(mesh);
    }
    const w = 300 + Math.floor(r() * 1600);
    const h = 200 + Math.floor(r() * 900);
    const a = projectedTriangles(cam, root, w, h);
    const b = oldProjected(cam, root, w, h);
    assert.equal(a.length, b.length);
    assert.deepEqual(a, b);
  }
});

test('silhouette: the same pixels as testing every pixel of every triangle', () => {
  const r = rng(11);
  for (let round = 0; round < 300; round++) {
    const mw = 5 + Math.floor(r() * 120);
    const mh = 5 + Math.floor(r() * 120);
    const s = [1, 1.5, 2, 2.37, 0.75][round % 5];
    const n = 1 + Math.floor(r() * 60);
    const tris = new Float32Array(n * 6);
    for (let i = 0; i < tris.length; i += 2) {
      // Some corners on exact pixel centres and edges (the ties), some off the grid, some far off it.
      const snap = r() < 0.3;
      const far = r() < 0.05 ? 1e4 : 1;
      tris[i] = snap ? (Math.floor(r() * mw) + 0.5) * s : (r() * (mw + 20) - 10) * s * far;
      tris[i + 1] = snap ? Math.floor(r() * mh) * s : (r() * (mh + 20) - 10) * s * far;
    }
    if (round % 7 === 0) tris.set([2 * s, 2 * s, 2 * s, 2 * s, 9 * s, 9 * s], 0);
    if (round % 11 === 0) tris[3] = NaN;
    const gx = Math.floor(r() * 5) - 2;
    const gy = Math.floor(r() * 5) - 2;
    assert.deepEqual(silhouetteMask(tris, s, gx, gy, mw, mh), oldSilhouette(tris, s, gx, gy, mw, mh), `round ${round}`);
  }
});

test('distances within the width: what the two-pass transform gives, wherever an outline uses them', () => {
  const r = rng(5);
  for (let round = 0; round < 200; round++) {
    const mw = 3 + Math.floor(r() * 90);
    const mh = 3 + Math.floor(r() * 90);
    const mask = new Uint8Array(mw * mh);
    const density = [0, 0.002, 0.02, 0.3, 0.9][round % 5];
    for (let k = 0; k < mask.length; k++) mask[k] = r() < density ? 1 : 0;
    const width = Math.floor(r() * 13);
    const all = squaredDistances(mask, mw, mh);
    const near = squaredDistancesWithin(mask, mw, mh, width);
    for (let k = 0; k < mask.length; k++) {
      if (mask[k]) continue;
      if (all[k] <= width * width) assert.equal(near[k], all[k], `round ${round} pixel ${k}`);
      else assert.equal(near[k], Infinity, `round ${round} pixel ${k}`);
    }
    // And the outline drawn from them, feathered or not.
    const ref = refOutline(mask, mw, mh, width, round % 5, 0xc8ff8000, all);
    assert.deepEqual(outlinePixels(mask, mw, mh, width, round % 5, 0xc8ff8000), ref);
  }
});

/** outlinePixels as it was (the two-pass transform's distances). */
function refOutline(mask: Uint8Array, mw: number, mh: number, width: number, feather: number, argb: number, d2: Float64Array): Uint8ClampedArray {
  width = Math.max(0, Math.min(50, Math.trunc(width)));
  const faded = (Math.max(0, Math.min(4, feather)) / 4) * (width - 0.5);
  const out = new Uint8ClampedArray(mw * mh * 4);
  const a0 = argb >>> 24;
  const w2 = width * width;
  for (let k = 0; k < mw * mh; k++) {
    if (mask[k] || d2[k] > w2) continue;
    const d = Math.sqrt(d2[k]);
    const outer = width - d + 0.5;
    out[k * 4] = (argb >> 16) & 0xff;
    out[k * 4 + 1] = (argb >> 8) & 0xff;
    out[k * 4 + 2] = argb & 0xff;
    out[k * 4 + 3] = Math.round(a0 * (outer < faded ? outer / faded : 1));
  }
  return out;
}
