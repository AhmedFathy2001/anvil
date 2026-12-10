/**
 * What is worth drawing each frame, decided just before three.js draws (Scene.onBeforeRender, so it
 * holds for whatever camera draws: the orbit camera live, the Director's when exporting):
 *  - A draw distance like the client's: around the point the camera looks at, map chunks and actors
 *    further than `distance` tiles are left out, and the materials' fog fades everything to the
 *    background over the last FOG_TILES before it, so the edge isn't a hard cut.
 *  - Actors outside the view (or beyond the distance) are hidden, and their new animation frame is
 *    only written into their mesh when they are seen (ActorMesh.pose is deferred until `flushPose`).
 */
import * as THREE from 'three';

import type { SceneMaterials } from './materials';
import { CHUNK_TILES, type BuiltScene } from './sceneMesh';

/** Tiles from the camera's focus the client draws the scene to. */
export const DRAW_DISTANCE = 25;
/** Tiles over which the edge of the draw distance fades out. */
export const FOG_TILES = 6;
/** Largest reach of an actor or its spot animation from its feet, in tiles (bounding sphere). */
const ACTOR_RADIUS = 3;
const CHUNK_RADIUS = (CHUNK_TILES / 2) * Math.SQRT2;

/** Marks an object as a deferred pose: `userData.flushPose` is called when it is about to be drawn. */
export type PoseFlush = () => void;

export interface CullingState {
  /** Tiles; Infinity draws everything. */
  distance: number;
  /** Tiles the edge fades over (FOG_TILES when unset; 0 a hard edge). */
  fog?: number;
  /** The palette brightness to show the scene in (built at 0.8; sceneLook.ts). */
  brightness?: number;
}

const frustum = new THREE.Frustum();
const projScreen = new THREE.Matrix4();
const sphere = new THREE.Sphere();
const dir = new THREE.Vector3();
const focus = new THREE.Vector3();

/** Where the camera's view ray meets the ground (within reason); the draw distance centres on it. */
export function cameraFocus(camera: THREE.Camera, groundY: number, out = focus): THREE.Vector3 {
  camera.getWorldDirection(dir);
  const p = camera.getWorldPosition(out);
  let t = dir.y < -1e-3 ? (groundY - p.y) / dir.y : 30;
  t = Math.max(0, Math.min(120, t));
  return out.addScaledVector(dir, t);
}

export function createCuller(opts: {
  state: CullingState;
  mapGroup: THREE.Object3D;
  actorRoots: () => Iterable<THREE.Object3D>;
  map: () => BuiltScene | null;
  mats: () => SceneMaterials | null;
}): (renderer: THREE.WebGLRenderer, scene: THREE.Scene, camera: THREE.Camera) => void {
  return (_renderer, scene, camera) => {
    const map = opts.map();
    const mats = opts.mats();
    if (!map || !mats) return;
    const d = opts.state.distance;
    const f = cameraFocus(camera, map.groundY);
    mats.opaque.uniforms.fog.value.set(f.x, f.z, d - Math.max(0.01, opts.state.fog ?? FOG_TILES), d);
    // The client's palette is pow(colour, brightness): the scene's colours, built at 0.8, raised again.
    mats.opaque.uniforms.gamma.value = Math.max(0.6, Math.min(0.9, opts.state.brightness ?? 0.8)) / 0.8;
    const bg = scene.background instanceof THREE.Color ? scene.background : null;
    if (bg) mats.opaque.uniforms.fogColor.value.copy(bg);
    for (const c of opts.mapGroup.children) {
      const chunk = c.userData.chunk as { x: number; z: number } | undefined;
      if (chunk) c.visible = Math.hypot(chunk.x - f.x, chunk.z - f.z) - CHUNK_RADIUS <= d;
    }
    camera.updateMatrixWorld();
    projScreen.multiplyMatrices(camera.projectionMatrix, camera.matrixWorldInverse);
    frustum.setFromProjectionMatrix(projScreen);
    for (const root of opts.actorRoots()) {
      const p = root.position;
      sphere.center.set(p.x, p.y + 1, p.z);
      sphere.radius = ACTOR_RADIUS * Math.max(1, root.scale.x);
      root.visible = Math.hypot(p.x - f.x, p.z - f.z) <= d + 1 && frustum.intersectsSphere(sphere);
    }
    // Deferred poses of everything still drawn (actors, their spot animations, projectiles).
    for (const o of scene.children) {
      if (o === opts.mapGroup) continue;
      o.traverseVisible((x) => (x.userData.flushPose as PoseFlush | undefined)?.());
    }
  };
}
