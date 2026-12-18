/**
 * A model drawn so it can be re-posed every frame without rebuilding: the faces are laid out once
 * (the same face rules as geometry.ts addModel), remembering which model vertex every corner is, and
 * a pose only rewrites the position attribute (and, for see-through effects, the alpha attribute).
 * Animations move vertices (and sometimes fade faces); they never add or drop faces, so one layout
 * serves every frame of every seq of the model.
 */
import * as THREE from 'three';

import { getModelFaces, isModelFaceTransparent } from '../rs/model/ModelFaces';
import type { Model } from '../rs/model/Model';
import type { TextureLoader } from '../rs/texture/TextureLoader';
import { GeometryBuilder, UNITS_PER_TILE } from './geometry';
import type { sceneMaterials, TextureArray } from './materials';

const S = 1 / UNITS_PER_TILE;

/** The vertex positions (and face alphas, when they changed) of one posed frame. */
export interface Pose {
  vx: Int32Array;
  vy: Int32Array;
  vz: Int32Array;
  /** Face transparency (0 opaque … 255 clear) when the frame changes it. */
  faceAlphas?: Int8Array;
  /** Highest point of this frame above the feet, in tiles (see modelTop). */
  height?: number;
}

/**
 * Highest point of a model above its origin, in tiles: the client's model height (the most any
 * vertex sits above the feet, never below 0). The client takes it from the model as posed in this
 * frame (an actor's overhead icons, health bar and hitsplats hang off it), so they sink with a
 * player who kneels or dies and rise with one who jumps.
 */
export function modelTop(vy: ArrayLike<number>, count = vy.length): number {
  let top = 0;
  for (let v = 0; v < count; v++) if (vy[v] < top) top = vy[v];
  return top < 0 ? -top * S : 0;
}

/**
 * How far a model reaches out from its origin across the ground, in tiles (the larger of its x and z
 * reach: the square the client's tiles make).
 */
export function modelReach(vx: ArrayLike<number>, vz: ArrayLike<number>, count = vx.length): number {
  let reach = 0;
  for (let v = 0; v < count; v++) reach = Math.max(reach, Math.abs(vx[v]), Math.abs(vz[v]));
  return reach * S;
}

/**
 * How far past the square it is painted over (footprintDistance) a model must reach, in tiles, to be
 * drawn at its own depth in front of that square (materials.ts actorSlabDepth `overhang`). Players and
 * most NPCs (a raised arm, a weapon swung over the next tile) stay well inside it.
 */
export const OVERHANG_TILES = 1;

/** Whether a model reaching `reach` tiles from its origin hangs out of the square an actor of `size` is painted over. */
export function overhangs(reach: number, size: number): boolean {
  return reach > footprintHalf(size) + OVERHANG_TILES;
}

export function poseOf(model: Model, withAlpha = false): Pose {
  return {
    vx: model.verticesX,
    vy: model.verticesY,
    vz: model.verticesZ,
    faceAlphas: withAlpha && model.faceAlphas ? model.faceAlphas : undefined,
    height: modelTop(model.verticesY, model.verticesCount),
  };
}

interface Pass {
  mesh: THREE.Mesh;
  /** Model vertex of each corner. */
  verts: Uint32Array;
  /** Model face of each corner (for alpha). */
  faces: Uint32Array;
  /** The corner's alpha when drawn from the base model (textured faces keep theirs). */
  textured: Uint8Array;
  /** The see-through pass (blended); the solid one draws a face or leaves it out. */
  blend: boolean;
  /** Each corner's alpha as built (what a pose without face alphas goes back to). */
  base: Float32Array;
  /** Blended passes: each drawn face's render priority, for painting them in the client's order. */
  prios?: Int8Array;
  /** For the solid pass: the see-through copy of it that draws its faces a frame leaves part way faded. */
  fadeCopy?: Pass;
  /** This pass is such a copy. */
  isFadeCopy?: boolean;
}

export interface ActorMeshResources {
  textures: TextureLoader;
  tex: TextureArray;
  mats: ReturnType<typeof sceneMaterials>;
}

const anchorAt = new THREE.Vector3();
const camPos = new THREE.Vector3();

/**
 * Before an actor's mesh is drawn: where it stands (the nearest ancestor marked `drawAnchor`, else the
 * mesh itself) and the layer playback gave it (`drawLayer`, tiles: its tile tie and the push off the
 * actors it overlaps, drawOrder.ts layerSlabs), for the depth squeeze (materials.ts).
 */
function setActorAnchor(this: THREE.Mesh, _r: THREE.WebGLRenderer, _s: THREE.Scene, camera: THREE.Camera, _g: unknown, material: THREE.Material): void {
  let p = this.parent;
  while (p && !p.userData.drawAnchor) p = p.parent;
  const o: THREE.Object3D = p ?? this;
  anchorAt.setFromMatrixPosition(o.matrixWorld);
  camPos.setFromMatrixPosition(camera.matrixWorld);
  const d = anchorAt.distanceTo(camPos);
  const u = (material as THREE.ShaderMaterial).uniforms?.actorAnchor;
  if (!u) return;
  // Drawn at the front of the span the client paints it over, not its middle (footprintDistance).
  const near = footprintDistance(anchorAt, (o.userData.drawSize as number | undefined) ?? 1, camPos);
  // A layer playback gave it (actors sharing a spot each drawn whole, one over the next), else its own.
  const layer = o.userData.drawLayer as number | undefined;
  u.value.set(d, Math.max(0.05, near + (layer ?? 0)), Math.max(0.05, near));
  // A model far bigger than its tiles (Yama's throne: one tile, seven across) is drawn at its own depth in front of them.
  const over = (material as THREE.ShaderMaterial).uniforms.actorOverhang;
  if (over) over.value = overhangs((this.parent?.userData.drawReach as number | undefined) ?? 0, (o.userData.drawSize as number | undefined) ?? 1) ? 1 : 0;
  (material as THREE.ShaderMaterial).uniformsNeedUpdate = true;
  // Its paint rank where it lands, for scenery painted after it (drawOrder.ts, materials.ts sceneryOpaque).
  const rank = o.userData.drawRank as number | undefined;
  if (rank !== undefined) material.stencilRef = rank;
}

/**
 * How far an actor of `size` tiles a side standing at `at` is from the camera for drawing: to the
 * nearest point of the square the client adds it to the scene over, (size - 1) * 64 + 60 units
 * (1/128 tile) out from its middle. The client paints an actor after the floor of every tile in
 * that square, so nothing of the floor under it covers its feet; drawn at its middle's depth, the
 * floor between its middle and its front covered them: Tekton's lower half, Muttadiles, thralls
 * and pets sunk into the ground (session 8).
 */
export function footprintDistance(at: { x: number; y: number; z: number }, size: number, cam: { x: number; y: number; z: number }): number {
  const half = footprintHalf(size);
  const dx = Math.max(0, Math.abs(cam.x - at.x) - half);
  const dz = Math.max(0, Math.abs(cam.z - at.z) - half);
  return Math.hypot(dx, cam.y - at.y, dz);
}

/** The client's reach of a size-1 actor over the tiles around it (units, 1/128 tile). */
const ACTOR_SPAN = 60;

/** Half the side of the square an actor of `size` is painted over, in tiles. */
function footprintHalf(size: number): number {
  return (Math.max(1, size) * 64 - 64 + ACTOR_SPAN) / 128;
}

/** Face alphas within this of fully clear or fully solid count as that (a fade's ends). */
const FADE_EDGE = 0.04;

export class ActorMesh {
  readonly object = new THREE.Group();
  private readonly passes: Pass[] = [];
  /** Highest point of the base (unposed) model above its origin, in tiles. */
  readonly baseHeight: number;
  /** Highest point of the frame last posed (the base model's until one is). */
  private posedHeight: number;
  private readonly seeThrough: boolean;

  private readonly fadeMat: THREE.Material;

  /**
   * `allSeeThrough` puts every face in the see-through pass, so faces an animation fades in from
   * nothing still have a place (spot animations and projectiles).
   */
  constructor(model: Model, res: ActorMeshResources, allSeeThrough = false) {
    this.seeThrough = allSeeThrough;
    this.fadeMat = res.mats.actorAlpha;
    this.object.userData.flushPose = () => this.flushPose();
    const opaque = { b: new GeometryBuilder(), verts: [] as number[], faces: [] as number[], textured: [] as number[], prios: [] as number[] };
    const alpha = { b: new GeometryBuilder(), verts: [] as number[], faces: [] as number[], textured: [] as number[], prios: [] as number[] };
    const vx = model.verticesX;
    const vy = model.verticesY;
    const vz = model.verticesZ;
    const uvs = model.uvs;
    this.baseHeight = this.posedHeight = modelTop(vy, model.verticesCount);
    // Read when drawn (setActorAnchor): a model far past its tiles is drawn at its own depth.
    this.object.userData.drawReach = modelReach(vx, vz, model.verticesCount);
    const faces = allSeeThrough ? allDrawnFaces(model) : getModelFaces(model);
    for (const face of faces) {
      const i = face.index;
      const target = allSeeThrough || isModelFaceTransparent(res.textures, face) ? alpha : opaque;
      const layer = face.textureId !== -1 ? res.tex.layerOf(face.textureId) : -1;
      let hslA = model.faceColors1[i];
      let hslB = model.faceColors2[i];
      let hslC = model.faceColors3[i];
      if (hslC === -1) hslC = hslB = hslA;
      if (face.textureId !== -1 && layer < 0) {
        const avg = res.textures.getAverageHsl(face.textureId) & 0xff80;
        hslA = avg | (hslA & 0x7f);
        hslB = avg | (hslB & 0x7f);
        hslC = avg | (hslC & 0x7f);
      }
      // The priority the client paints it by (spot animations draw theirs without the depth pull).
      target.prios.push(model.faceRenderPriorities ? model.faceRenderPriorities[i] : 0);
      const corners = [model.indices1[i], model.indices2[i], model.indices3[i]];
      const hsl = [hslA, hslB, hslC];
      for (let k = 0; k < 3; k++) {
        const v = corners[k];
        const u = uvs && layer >= 0 ? uvs[i * 6 + k * 2] : 0;
        const w = uvs && layer >= 0 ? uvs[i * 6 + k * 2 + 1] : 0;
        target.b.vertex(vx[v], vy[v], vz[v], hsl[k], face.alpha, u, w, layer, face.priority, 1);
        target.verts.push(v);
        target.faces.push(i);
        target.textured.push(face.textureId !== -1 ? 1 : 0);
      }
    }
    for (const [p, mat, order] of [
      [opaque, res.mats.actorOpaque, 0],
      [alpha, res.mats.actorAlpha, 1],
    ] as const) {
      const g = p.b.build();
      if (!g) continue;
      const mesh = new THREE.Mesh(g, mat);
      mesh.renderOrder = order;
      mesh.frustumCulled = false;
      const blend = order === 1;
      const pass: Pass = { mesh, verts: Uint32Array.from(p.verts), faces: Uint32Array.from(p.faces), textured: Uint8Array.from(p.textured), blend, base: new Float32Array(0) };
      pass.base = Float32Array.from((g.getAttribute('alpha') as THREE.BufferAttribute).array as Float32Array);
      if (blend) {
        // Blended faces don't write depth: painted in the client's order (back to front by priority),
        // or a model's inner faces cover its outer ones (Olm's orb came out white, crystals flat).
        pass.prios = Int8Array.from(p.prios);
        const n = pass.verts.length / 3;
        const index = new THREE.BufferAttribute(new Uint32Array(n * 3), 1);
        for (let c = 0; c < n * 3; c++) index.array[c] = c;
        g.setIndex(index);
        const sorter = new FaceSorter(n);
        mesh.onBeforeRender = function (this: THREE.Mesh, r, sc, camera, geo, material) {
          setActorAnchor.call(this, r, sc, camera, geo, material);
          sorter.sort(this, camera, pass.prios!);
        };
      } else {
        mesh.onBeforeRender = setActorAnchor;
      }
      this.object.add(mesh);
      this.passes.push(pass);
    }
  }

  private pending: Pose | (() => Pose | null) | null = null;

  /**
   * Highest point of the model as posed now, in tiles (for overhead icons, health bars and
   * hitsplats, as the client hangs them off the posed model). Poses a pending frame first.
   */
  get height(): number {
    this.flushPose();
    return this.posedHeight;
  }

  /**
   * Moves every corner to a posed frame's vertices (the same model, posed: same vertex order). The
   * write happens when the mesh is about to be drawn (culling.ts calls flushPose), so actors out of
   * view cost nothing; `flushPose()` forces it. Given a function, the pose itself is only worked
   * out then too.
   */
  pose(p: Pose | (() => Pose | null)): void {
    this.pending = p;
  }

  flushPose(): void {
    const next = this.pending;
    if (!next) return;
    this.pending = null;
    const p = typeof next === 'function' ? next() : next;
    if (!p) return;
    this.posedHeight = p.height ?? this.baseHeight;
    for (const pass of this.passes) {
      const pos = pass.mesh.geometry.getAttribute('position') as THREE.BufferAttribute;
      const arr = pos.array as Float32Array;
      const verts = pass.verts;
      for (let c = 0, o = 0; c < verts.length; c++, o += 3) {
        const v = verts[c];
        arr[o] = p.vx[v] * S;
        arr[o + 1] = -p.vy[v] * S;
        arr[o + 2] = -p.vz[v] * S;
      }
      pos.needsUpdate = true;
    }
    this.fade(p.faceAlphas);
  }

  /** The face alphas last written (undefined: the model's own). */
  private alphas: Int8Array | undefined;

  /**
   * Fades faces as a frame says (an animation that fades its actor out, as a Lizardman shaman's
   * jump does once it is high up, or in, as a Muttadile rising out of the water). Spot animations
   * blend every face and an actor's see-through faces blend. Its solid faces are drawn whole or left
   * out, except those a frame leaves part way: the client draws them see-through, so they fade over
   * the frames instead of popping in at half. Those go to a see-through copy of the solid pass
   * (made the first time a frame needs it), the rest stay solid.
   */
  private fade(alphas: Int8Array | undefined): void {
    if (alphas === this.alphas) return;
    this.alphas = alphas;
    for (const pass of [...this.passes]) {
      if (pass.isFadeCopy) continue;
      const al = pass.mesh.geometry.getAttribute('alpha') as THREE.BufferAttribute;
      const a = al.array as Float32Array;
      if (!alphas) {
        a.set(pass.base);
        if (pass.fadeCopy) pass.fadeCopy.mesh.visible = false;
      } else if (this.seeThrough || pass.blend) {
        for (let c = 0; c < pass.verts.length; c++) if (!pass.textured[c]) a[c] = (0xff - (alphas[pass.faces[c]] & 0xff)) / 255;
      } else {
        let partway = false;
        for (let c = 0; c < pass.verts.length; c++) {
          if (pass.textured[c]) continue;
          const v = (0xff - (alphas[pass.faces[c]] & 0xff)) / 255;
          if (v > FADE_EDGE && v < 1 - FADE_EDGE) partway = true;
        }
        const copy = partway ? this.fadeCopyOf(pass) : pass.fadeCopy;
        const ca = copy ? ((copy.mesh.geometry.getAttribute('alpha') as THREE.BufferAttribute).array as Float32Array) : null;
        for (let c = 0; c < pass.verts.length; c++) {
          if (pass.textured[c]) continue;
          const v = (0xff - (alphas[pass.faces[c]] & 0xff)) / 255;
          const mid = v > FADE_EDGE && v < 1 - FADE_EDGE;
          a[c] = mid || v < 0.5 ? 0 : 1;
          if (ca) ca[c] = mid ? v : 0;
        }
        if (copy) {
          copy.mesh.visible = partway;
          (copy.mesh.geometry.getAttribute('alpha') as THREE.BufferAttribute).needsUpdate = true;
        }
      }
      al.needsUpdate = true;
    }
  }

  /** The solid pass's see-through copy (same corners, posed with it), made on first use. */
  private fadeCopyOf(pass: Pass): Pass {
    if (pass.fadeCopy) return pass.fadeCopy;
    const mesh = new THREE.Mesh(pass.mesh.geometry.clone(), this.fadeMat);
    mesh.renderOrder = 1;
    mesh.frustumCulled = false;
    mesh.onBeforeRender = setActorAnchor;
    this.object.add(mesh);
    const copy: Pass = { mesh, verts: pass.verts, faces: pass.faces, textured: pass.textured, blend: true, base: pass.base, isFadeCopy: true };
    pass.fadeCopy = copy;
    this.passes.push(copy);
    return copy;
  }

  dispose(): void {
    for (const p of this.passes) p.mesh.geometry.dispose();
  }
}

/**
 * The order the client paints a model's faces in (Model.draw): back to front by the depth of each
 * face's middle (whole units; faces at the same depth in their own order), and, when the model has
 * render priorities, priority 0 to 9 in turn, each back to front, with priority 10 and 11 faces fitted
 * in by depth: before priority 0 the ones deeper than priorities 1 and 2 on average, before 3 those
 * deeper than 3 and 4, before 5 those deeper than 6 and 8, the rest last.
 * `depth[f]` is face f's depth (larger is further), `out` gets the faces in paint order.
 */
export function clientFaceOrder(depth: Int32Array, prios: Int8Array | null, out: Uint32Array): void {
  const n = depth.length;
  if (!n) return;
  // Back to front, ties in face order: one numeric key per face, (deepest - depth) * n + face, sorted by
  // the typed array's own sort (no comparator to call: this runs for every see-through model, every frame
  // the camera moves). Exact while the keys stay whole numbers under 2^53.
  let lo = depth[0];
  let hi = depth[0];
  for (let i = 1; i < n; i++) {
    const d = depth[i];
    if (d < lo) lo = d;
    else if (d > hi) hi = d;
  }
  if ((hi - lo + 1) * n >= Number.MAX_SAFE_INTEGER) return clientFaceOrderSlow(depth, prios, out);
  if (sortKeys.length < n) sortKeys = new Float64Array(Math.max(n, sortKeys.length * 2));
  const keys = sortKeys.subarray(0, n);
  for (let i = 0; i < n; i++) keys[i] = (hi - depth[i]) * n + i;
  keys.sort();
  if (!prios) {
    for (let i = 0; i < n; i++) out[i] = keys[i] % n;
    return;
  }
  // The faces by priority, each priority's run back to front (a counting pass, then a stable fill).
  if (byPrio.length < n) byPrio = new Uint32Array(Math.max(n, byPrio.length * 2));
  const start = new Int32Array(13);
  const sums = new Float64Array(12);
  const prioOf = (f: number) => Math.min(11, Math.max(0, prios[f]));
  for (let i = 0; i < n; i++) start[prioOf(i) + 1]++;
  for (let p = 0; p < 12; p++) start[p + 1] += start[p];
  const at = start.slice(0, 12);
  for (let i = 0; i < n; i++) {
    const f = keys[i] % n;
    const p = prioOf(f);
    byPrio[at[p]++] = f;
    sums[p] += depth[f];
  }
  const count = (p: number) => start[p + 1] - start[p];
  const avg = (a: number, b: number) => (count(a) + count(b) > 0 ? Math.trunc((sums[a] + sums[b]) / (count(a) + count(b))) : 0);
  const avg12 = avg(1, 2);
  const avg34 = avg(3, 4);
  const avg68 = avg(6, 8);
  // Priorities 10 and 11 follow each other in byPrio: together they are the late faces, in order.
  let li = start[10];
  const lateEnd = start[12];
  const lateDepth = () => (li < lateEnd ? depth[byPrio[li]] : -Infinity);
  let o = 0;
  for (let p = 0; p < 10; p++) {
    const bar = p === 0 ? avg12 : p === 3 ? avg34 : p === 5 ? avg68 : Infinity;
    while (lateDepth() > bar) out[o++] = byPrio[li++];
    for (let k = start[p]; k < start[p + 1]; k++) out[o++] = byPrio[k];
  }
  while (li < lateEnd) out[o++] = byPrio[li++];
}

/** Scratch for clientFaceOrder (grown as needed, never shrunk). */
let sortKeys = new Float64Array(0);
let byPrio = new Uint32Array(0);

/** clientFaceOrder for depths too far apart to pack into one key (never seen in a real model). */
function clientFaceOrderSlow(depth: Int32Array, prios: Int8Array | null, out: Uint32Array): void {
  const n = depth.length;
  const order = Array.from({ length: n }, (_, i) => i);
  order.sort((a, b) => depth[b] - depth[a] || a - b);
  if (!prios) {
    for (let i = 0; i < n; i++) out[i] = order[i];
    return;
  }
  const lists: number[][] = Array.from({ length: 12 }, () => []);
  const sums = new Array<number>(12).fill(0);
  for (const f of order) {
    const p = Math.min(11, Math.max(0, prios[f]));
    lists[p].push(f);
    sums[p] += depth[f];
  }
  const avg = (a: number, b: number) => (lists[a].length + lists[b].length > 0 ? Math.trunc((sums[a] + sums[b]) / (lists[a].length + lists[b].length)) : 0);
  const avg12 = avg(1, 2);
  const avg34 = avg(3, 4);
  const avg68 = avg(6, 8);
  const late = [...lists[10], ...lists[11]];
  let li = 0;
  const lateDepth = () => (li < late.length ? depth[late[li]] : -Infinity);
  let o = 0;
  for (let p = 0; p < 10; p++) {
    const bar = p === 0 ? avg12 : p === 3 ? avg34 : p === 5 ? avg68 : Infinity;
    while (lateDepth() > bar) out[o++] = late[li++];
    for (const f of lists[p]) out[o++] = f;
  }
  while (li < late.length) out[o++] = late[li++];
}

const mv = new THREE.Matrix4();

/**
 * How often see-through faces are put in paint order again while the camera or the pose moves: every
 * frame (0) at Full; a lighter picture (lib/spectate/pictureRules Light, Plain) keeps an order this
 * many ms, its faces still drawn, their order at most that stale. Set by the viewer's picture.
 */
export const faceSorting = { everyMs: 0 };

/** Re-orders a blended pass's index buffer into the client's paint order as seen from the camera. */
class FaceSorter {
  private readonly depth: Int32Array;
  private readonly order: Uint32Array;
  private readonly last = new Float32Array(16).fill(NaN);
  private lastPositions = -1;
  private sortedAt = -Infinity;

  constructor(n: number) {
    this.depth = new Int32Array(n);
    this.order = new Uint32Array(n);
  }

  sort(mesh: THREE.Mesh, camera: THREE.Camera, prios: Int8Array): void {
    const g = mesh.geometry;
    const pos = g.getAttribute('position') as THREE.BufferAttribute;
    const index = g.index;
    if (!index) return;
    mv.multiplyMatrices(camera.matrixWorldInverse, mesh.matrixWorld);
    const e = mv.elements;
    // Nothing moved (camera, mesh or pose): the order stands.
    let same = pos.version === this.lastPositions;
    for (let k = 0; k < 16 && same; k++) if (e[k] !== this.last[k]) same = false;
    if (same) return;
    if (faceSorting.everyMs > 0) {
      const now = performance.now();
      if (now - this.sortedAt < faceSorting.everyMs) return;
      this.sortedAt = now;
    }
    this.last.set(e);
    this.lastPositions = pos.version;
    const p = pos.array as Float32Array;
    const n = this.depth.length;
    for (let f = 0; f < n; f++) {
      let z = 0;
      for (let k = 0; k < 3; k++) {
        const o = (f * 3 + k) * 3;
        z += e[2] * p[o] + e[6] * p[o + 1] + e[10] * p[o + 2] + e[14];
      }
      // View space looks down -z: depth grows away from the camera, in the client's units (1/128 tile).
      this.depth[f] = Math.round((-z / 3) * UNITS_PER_TILE);
    }
    clientFaceOrder(this.depth, prios, this.order);
    const idx = index.array as Uint32Array;
    for (let i = 0; i < n; i++) {
      const f = this.order[i] * 3;
      idx[i * 3] = f;
      idx[i * 3 + 1] = f + 1;
      idx[i * 3 + 2] = f + 2;
    }
    index.needsUpdate = true;
  }
}

/** Every face that isn't hidden, fully transparent ones included (they may fade in). */
function allDrawnFaces(model: Model) {
  const out: { index: number; alpha: number; priority: number; textureId: number }[] = [];
  for (let index = 0; index < model.faceCount; index++) {
    if (model.faceColors3[index] === -2) continue;
    const textureId = model.faceTextures ? model.faceTextures[index] : -1;
    let alpha = 0xff;
    if (model.faceAlphas && textureId === -1) alpha = 0xff - (model.faceAlphas[index] & 0xff);
    out.push({ index, alpha, priority: 0, textureId });
  }
  return out;
}
