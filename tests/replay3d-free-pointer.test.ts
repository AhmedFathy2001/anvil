import { test } from 'node:test';
import assert from 'node:assert/strict';
import * as THREE from 'three';

import { clickSpot, freePointer, type FreePointerOptions } from '../src/lib/replay3d/three/freePointer.ts';

// A flat ground at y = 0 and the player's camera 10 up and 10 back, looking at the origin.
const view = { x: 4, y: 4, w: 512, h: 334 };
const eye = { position: new THREE.Vector3(0, 10, 10), forward: new THREE.Vector3(0, -10, -10).normalize(), fov: 60 };
const ground = (o: THREE.Vector3, d: THREE.Vector3) => (d.y < 0 ? o.clone().addScaledVector(d, -o.y / d.y) : null);
const opts: FreePointerOptions = { eyeAt: () => eye, hit: ground, view };
const camAt = (p: THREE.Vector3, at = new THREE.Vector3(0, 0, 0)) => {
  const c = new THREE.PerspectiveCamera(eye.fov, view.w / view.h, 0.05, 1000);
  c.position.copy(p);
  c.lookAt(at);
  c.updateMatrixWorld();
  return c;
};

test('a click on the scene lands on the ground under it', () => {
  const centre = clickSpot(view.x + view.w / 2, view.y + view.h / 2, 0, opts)!;
  assert.ok(centre.length() < 1e-6);
  assert.equal(clickSpot(1000, 10, 0, opts), null, 'off the 3D view');
});

test('free camera: no cursor, and the cross is drawn where the click landed', () => {
  const p = { x: 200, y: 250, crosses: [{ x: 200, y: 250, red: true, age: 100 }] };
  // The player's own camera: the cross stays where it was.
  const same = freePointer(p, 500, camAt(eye.position), opts, new Map())!;
  assert.equal(same.x, -1);
  assert.ok(Math.abs(same.crosses[0].x - 200) < 0.5 && Math.abs(same.crosses[0].y - 250) < 0.5);
  // Seen from the other side: the same spot on the ground, somewhere else on screen.
  const spot = clickSpot(200, 250, 400, opts)!;
  const other = camAt(new THREE.Vector3(0, 10, -10));
  const moved = freePointer(p, 500, other, opts, new Map())!;
  const v = spot.clone().project(other);
  assert.ok(Math.abs(moved.crosses[0].x - (view.x + ((v.x + 1) / 2) * view.w)) < 0.5);
  assert.ok(Math.abs(moved.crosses[0].x - 200) > 50);
  // A cross that now sits behind the camera is left out.
  assert.equal(freePointer(p, 500, camAt(new THREE.Vector3(0, 10, 10), new THREE.Vector3(0, 10, 20)), opts, new Map())!.crosses.length, 0);
});
