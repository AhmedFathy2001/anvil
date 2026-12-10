/**
 * The recorded mouse and click crosses when the viewer turns the camera away from the player's own.
 * They were drawn on the player's screen: the cursor means nothing over a scene seen from elsewhere,
 * so it is left out; a click on the scene landed on a spot in the world, so its cross is drawn there,
 * as the viewer's camera sees it (found by casting the click through the recorded camera at its time).
 */
import * as THREE from 'three';

import type { Rect } from '../clientFrame';

/** The recorded camera at a moment: where it stood, which way it looked, its vertical field of view (degrees). */
export interface RecordedEye {
  position: THREE.Vector3;
  forward: THREE.Vector3;
  fov: number;
}

export interface Pointer {
  x: number;
  y: number;
  crosses: { x: number; y: number; red: boolean; age: number }[];
}

export interface FreePointerOptions {
  /** The recorded camera at `ms` (null when unknown). */
  eyeAt: (ms: number) => RecordedEye | null;
  /** The first map surface along a ray, or null. */
  hit: (origin: THREE.Vector3, direction: THREE.Vector3) => THREE.Vector3 | null;
  /** The 3D view's rectangle on the recorded client (client pixels). */
  view: Rect;
}

/** Client pixel to the view's normalised device coordinates, and back. */
const toNdc = (v: Rect, x: number, y: number): [number, number] => [((x - v.x) / v.w) * 2 - 1, 1 - ((y - v.y) / v.h) * 2];
const fromNdc = (v: Rect, nx: number, ny: number): [number, number] => [v.x + ((nx + 1) / 2) * v.w, v.y + ((1 - ny) / 2) * v.h];

/**
 * Makes `p` (recorded at `ms`) right for `camera`, the viewer's own: no cursor, and each cross on the
 * scene where it landed in the world (crosses that hit nothing, or now sit behind the camera or off the
 * view, are left out). `seen` keeps each click's world spot between frames.
 */
export function freePointer(p: Pointer | null, ms: number, camera: THREE.PerspectiveCamera, o: FreePointerOptions, seen: Map<string, THREE.Vector3 | null>): Pointer | null {
  if (!p) return null;
  const crosses: Pointer['crosses'] = [];
  for (const c of p.crosses) {
    const t = ms - c.age;
    const key = `${Math.round(t)}:${c.x}:${c.y}`;
    if (!seen.has(key)) seen.set(key, clickSpot(c.x, c.y, t, o));
    const at = seen.get(key);
    if (!at) continue;
    const v = at.clone().project(camera);
    if (v.z < -1 || v.z > 1 || Math.abs(v.x) > 1 || Math.abs(v.y) > 1) continue;
    const [x, y] = fromNdc(o.view, v.x, v.y);
    crosses.push({ ...c, x, y });
  }
  if (seen.size > 64) for (const k of [...seen.keys()].slice(0, seen.size - 64)) seen.delete(k);
  return { x: -1, y: -1, crosses };
}

/** Where on the map a click at client pixel (x, y) at `ms` landed, through the recorded camera; null off the view or on nothing. */
export function clickSpot(x: number, y: number, ms: number, o: FreePointerOptions): THREE.Vector3 | null {
  const [nx, ny] = toNdc(o.view, x, y);
  if (Math.abs(nx) > 1 || Math.abs(ny) > 1) return null;
  const eye = o.eyeAt(ms);
  if (!eye) return null;
  const cam = new THREE.PerspectiveCamera(eye.fov, o.view.w / o.view.h, 0.05, 1000);
  cam.position.copy(eye.position);
  cam.lookAt(eye.position.clone().add(eye.forward));
  cam.updateMatrixWorld();
  const through = new THREE.Vector3(nx, ny, 0.5).unproject(cam);
  return o.hit(eye.position, through.sub(eye.position));
}
