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
 * mesh itself) and its bias toward the camera (`drawBias`, tiles), for the depth squeeze (materials.ts).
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
  u.value.set(d, Math.max(0.05, near - ((o.userData.drawBias as number) ?? 0) + (layer ?? 0)));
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
  const half = (Math.max(1, size) * 64 - 64 + ACTOR_SPAN) / 128;
  const dx = Math.max(0, Math.abs(cam.x - at.x) - half);
  const dz = Math.max(0, Math.abs(cam.z - at.z) - half);
  return Math.hypot(dx, cam.y - at.y, dz);
}

/** The client's reach of a size-1 actor over the tiles around it (units, 1/128 tile). */
const ACTOR_SPAN = 60;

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
    const opaque = { b: new GeometryBuilder(), verts: [] as number[], faces: [] as number[], textured: [] as number[] };
    const alpha = { b: new GeometryBuilder(), verts: [] as number[], faces: [] as number[], textured: [] as number[] };
    const vx = model.verticesX;
    const vy = model.verticesY;
    const vz = model.verticesZ;
    const uvs = model.uvs;
    this.baseHeight = this.posedHeight = modelTop(vy, model.verticesCount);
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
      mesh.onBeforeRender = setActorAnchor;
      this.object.add(mesh);
      const base = Float32Array.from((g.getAttribute('alpha') as THREE.BufferAttribute).array as Float32Array);
      this.passes.push({ mesh, verts: Uint32Array.from(p.verts), faces: Uint32Array.from(p.faces), textured: Uint8Array.from(p.textured), blend: order === 1, base });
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
