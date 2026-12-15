/**
 * What is worth drawing each frame, decided just before three.js draws (Scene.onBeforeRender, so it
 * holds for whatever camera draws: the orbit camera live, the Director's when exporting):
 *  - A draw distance like the client's: around the point the camera looks at, map chunks and actors
 *    further than `distance` tiles are left out, and the materials' fog fades everything to the
 *    background over the last FOG_TILES before it, so the edge isn't a hard cut.
 *  - Roofs and upper floors over the player as the client leaves them out (roofs.ts): map chunks and
 *    the map's animated locs drawn from a level above the client's draw level are hidden.
 *  - Actors outside the view (or beyond the distance) are hidden, and their new animation frame is
 *    only written into their mesh when they are seen (ActorMesh.pose is deferred until `flushPose`).
 */
import * as THREE from 'three';

import { ALL_LEVELS, drawLevel } from '../roofs';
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
  /** The GPU plugin's anisotropic filtering level for textures (materials.ts setTextureFiltering; 1 when unset). */
  anisotropic?: number;
  /** The GPU plugin's MSAA samples (0 off; ReplayRenderer draws through a multisampled target past the canvas's own). */
  msaa?: number;
  /**
   * The recording player (their level, and their scene tile: x east, y north from the scene's south-west
   * corner) and the game's "Hide roofs" setting, for the levels drawn (roofs.ts). Unset: every level.
   */
  roofs?: { plane: number; tile: readonly [number, number]; hidden: boolean } | null;
  /** The client cycle (20 ms) shown, which flowing textures slide by (materials.ts). */
  cycle?: number;
}

/** One map chunk's share of a merged block's geometry: its vertices [start, start + count), and their bounds. */
export interface ChunkPart {
  start: number;
  count: number;
  box: THREE.Box3;
}

/** How far outside the draw distance (tiles) a chunk must lie to be left out: well over any rounding of the fog's distance. */
const PART_MARGIN = 0.05;

/**
 * A merged block's mesh drawn a run of its chunks at a time (`parts`, in the order they lie in its
 * geometry): the mesh itself, never drawn (it answers rays, which ignore that), then the meshes that draw
 * the runs, each over the same buffers with its own draw range (ranges set each frame by drawParts). The
 * runs keep the chunks' order, so they paint exactly as the one draw did; a chunk is left out only when
 * none of its pixels would show (wholly past the draw distance, where the fog discards every fragment, or
 * outside the view).
 */
export function partedMeshes(mesh: THREE.Mesh, parts: ChunkPart[]): THREE.Mesh[] {
  if (parts.length < 2) return [mesh];
  const g = mesh.geometry;
  if (!g.boundingSphere) g.computeBoundingSphere();
  // At most every other chunk shown apart: that many runs.
  const runs: THREE.Mesh[] = [];
  for (let i = 0; i < Math.ceil(parts.length / 2); i++) {
    const w = new THREE.BufferGeometry();
    for (const [n, a] of Object.entries(g.attributes)) w.setAttribute(n, a);
    w.boundingSphere = g.boundingSphere;
    w.boundingBox = g.boundingBox;
    const run = new THREE.Mesh(w, mesh.material);
    run.renderOrder = mesh.renderOrder;
    run.raycast = () => {};
    run.visible = i === 0;
    runs.push(run);
  }
  // Until the first cull: the whole mesh in the first run.
  runs[0].geometry.setDrawRange(0, parts[parts.length - 1].start + parts[parts.length - 1].count);
  mesh.visible = false;
  mesh.userData.parts = parts;
  mesh.userData.runs = runs;
  return [mesh, ...runs];
}

/** Sets a parted mesh's runs to the chunks seen from the focus `f` within `d` tiles and inside `frustum`. */
export function drawParts(mesh: THREE.Object3D, f: THREE.Vector3, d: number, view: THREE.Frustum): void {
  const parts = mesh.userData.parts as ChunkPart[];
  const runs = mesh.userData.runs as THREE.Mesh[];
  let n = 0;
  let start = -1;
  let end = -1;
  for (const p of parts) {
    const b = p.box;
    const dx = Math.max(b.min.x - f.x, 0, f.x - b.max.x);
    const dz = Math.max(b.min.z - f.z, 0, f.z - b.max.z);
    if (Math.hypot(dx, dz) > d + PART_MARGIN || !view.intersectsBox(b)) continue;
    if (start >= 0 && p.start === end) {
      end += p.count;
      continue;
    }
    if (start >= 0) runs[n++].geometry.setDrawRange(start, end - start);
    start = p.start;
    end = p.start + p.count;
  }
  if (start >= 0) runs[n++].geometry.setDrawRange(start, end - start);
  for (let i = 0; i < runs.length; i++) runs[i].visible = i < n;
}

/** Marks a group whose children carry `userData.level` (their minLevel): hidden above the draw level. */
export const LEVELLED = 'levelled';

const frustum = new THREE.Frustum();
const projScreen = new THREE.Matrix4();
const sphere = new THREE.Sphere();
const dir = new THREE.Vector3();
const focus = new THREE.Vector3();
const camAt = new THREE.Vector3();

/** Where the camera's view ray meets the ground (within reason); the draw distance centres on it. */
export function cameraFocus(camera: THREE.Camera, groundY: number, out = focus): THREE.Vector3 {
  camera.getWorldDirection(dir);
  const p = camera.getWorldPosition(out);
  let t = dir.y < -1e-3 ? (groundY - p.y) / dir.y : 30;
  t = Math.max(0, Math.min(120, t));
  return out.addScaledVector(dir, t);
}

/**
 * The height (scene units) the camera's look is measured to: the floor under the player, as the
 * client's camera looks at the player's own tile; without one, the map's middle height. A mean over
 * the whole plane put a raid room's floor far below where it is (Tekton's plane 3: 7.5 tiles), so the
 * focus fell past the room and its floor dropped out of the draw distance.
 */
export function focusGround(map: Pick<BuiltScene, 'scene' | 'groundY'>, roofs: CullingState['roofs']): number {
  const sc = map.scene;
  if (!roofs) return map.groundY;
  const [tx, ty] = roofs.tile;
  if (tx < 0 || ty < 0 || tx >= sc.sizeX || ty >= sc.sizeY) return map.groundY;
  let level = Math.max(0, Math.min(sc.levels - 1, roofs.plane));
  // A bridge: the tile's level-1 floor is drawn at level 0, so the player stands on the level above.
  if (level < 3 && (sc.tileRenderFlags[1][tx][ty] & 2) === 2) level++;
  return -sc.tileHeights[level][tx][ty] / 128;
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
    const f = cameraFocus(camera, focusGround(map, opts.state.roofs));
    mats.opaque.uniforms.fog.value.set(f.x, f.z, d - Math.max(0.01, opts.state.fog ?? FOG_TILES), d);
    // The client's palette is pow(colour, brightness): the scene's colours, built at 0.8, raised again.
    mats.opaque.uniforms.gamma.value = Math.max(0.6, Math.min(0.9, opts.state.brightness ?? 0.8)) / 0.8;
    mats.opaque.uniforms.cycle.value = opts.state.cycle ?? 0;
    const bg = scene.background instanceof THREE.Color ? scene.background : null;
    if (bg) mats.opaque.uniforms.fogColor.value.copy(bg);
    const top = levelsDrawn(camera, map, opts.state.roofs);
    camera.updateMatrixWorld();
    projScreen.multiplyMatrices(camera.projectionMatrix, camera.matrixWorldInverse);
    frustum.setFromProjectionMatrix(projScreen);
    for (const c of opts.mapGroup.children) {
      const chunk = c.userData.chunk as { x: number; z: number; level?: number; radius?: number } | undefined;
      if (chunk) c.visible = (chunk.level ?? 0) <= top && Math.hypot(chunk.x - f.x, chunk.z - f.z) - (chunk.radius ?? CHUNK_RADIUS) <= d;
      // A merged block's chunks: only those with a pixel to show.
      if (c.visible) for (const m of c.children) if (m.userData.parts) drawParts(m, f, d, frustum);
    }
    for (const o of scene.children) if (o.userData[LEVELLED]) for (const c of o.children) c.visible = ((c.userData.level as number | undefined) ?? 0) <= top;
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

/** The highest map level drawn through `camera` (roofs.ts), from where it stands and how low it looks. */
export function levelsDrawn(camera: THREE.Camera, map: Pick<BuiltScene, 'scene'>, roofs: CullingState['roofs']): number {
  if (!roofs) return ALL_LEVELS;
  camera.getWorldDirection(dir);
  const p = camera.getWorldPosition(camAt);
  // Scene units: x east, z south; the client's pitch is how far below level it looks, 2048 a turn.
  const pitch = (Math.asin(Math.max(-1, Math.min(1, -dir.y))) * 2048) / (Math.PI * 2);
  return drawLevel(map.scene, roofs.plane, roofs.tile, [Math.floor(p.x), Math.floor(-p.z)], pitch, roofs.hidden);
}
