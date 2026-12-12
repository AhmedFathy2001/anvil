/**
 * Turning decoded cache models (rs/model/Model, already lit: every face corner carries an HSL colour
 * with the light baked in) and terrain tiles into three.js geometry. The per-face rules (which faces
 * are drawn, which are see-through, how textured faces are coloured) follow rs-map-viewer's
 * SceneBuffer and its vertex shader (BSD-2-Clause, see THIRD_PARTY_NOTICES.md).
 *
 * Axes: the cache's scene units are 128 per tile with x east, y down and z north. Here one unit is
 * one tile, X east, Y up, Z south (X = x/128, Y = -y/128, Z = -z/128), a rotation, so nothing is
 * mirrored.
 */
import * as THREE from 'three';

import { getModelFaces, isModelFaceTransparent } from '../rs/model/ModelFaces';
import type { Model } from '../rs/model/Model';
import type { SceneTileModel } from '../rs/scene/SceneTileModel';
import type { TextureLoader } from '../rs/texture/TextureLoader';
import { HSL_RGB_MAP } from '../rs/util/ColorUtil';

export const UNITS_PER_TILE = 128;
const S = 1 / UNITS_PER_TILE;

/** Where a texture id sits in the texture array (see textures.ts), or -1 when it isn't loaded. */
export type TextureLayerOf = (textureId: number) => number;

/**
 * Grows flat vertex arrays; one per material pass (opaque, alpha). Typed arrays that double when full:
 * a raid room is a few hundred thousand vertices, and plain arrays of numbers (then copied into the
 * buffers) made building one take twice as long.
 */
export class GeometryBuilder {
  private n = 0;
  private cap = 0;
  private pos = new Float32Array(0);
  private col = new Float32Array(0);
  private uv = new Float32Array(0);
  private tex = new Float32Array(0);
  private alpha = new Float32Array(0);
  private prio = new Float32Array(0);
  private cull = new Float32Array(0);

  get vertexCount(): number {
    return this.n;
  }

  private grow(): void {
    const cap = Math.max(1024, this.cap * 2);
    const more = (a: Float32Array, k: number) => {
      const b = new Float32Array(cap * k);
      b.set(a);
      return b;
    };
    this.pos = more(this.pos, 3);
    this.col = more(this.col, 3);
    this.uv = more(this.uv, 2);
    this.tex = more(this.tex, 1);
    this.alpha = more(this.alpha, 1);
    this.prio = more(this.prio, 1);
    this.cull = more(this.cull, 1);
    this.cap = cap;
  }

  /**
   * One vertex, in cache scene units. `hsl` is the lit 16-bit colour; textured faces use only its
   * lightness. `priority` is the face's render priority (0-11: the client paints higher ones over
   * lower ones where they overlap); `cull` 1 drops the face when seen from behind, as the client
   * does for model faces (terrain is drawn from both sides).
   */
  vertex(x: number, y: number, z: number, hsl: number, alpha: number, u: number, v: number, layer: number, priority = 0, cull = 0): void {
    if (this.n === this.cap) this.grow();
    const i = this.n++;
    const i3 = i * 3;
    this.pos[i3] = x * S;
    this.pos[i3 + 1] = -y * S;
    this.pos[i3 + 2] = -z * S;
    if (layer >= 0) {
      const l = (hsl & 0x7f) / 127;
      this.col[i3] = l;
      this.col[i3 + 1] = l;
      this.col[i3 + 2] = l;
    } else {
      const rgb = HSL_RGB_MAP[hsl & 0xffff];
      this.col[i3] = ((rgb >> 16) & 0xff) / 255;
      this.col[i3 + 1] = ((rgb >> 8) & 0xff) / 255;
      this.col[i3 + 2] = (rgb & 0xff) / 255;
    }
    this.uv[i * 2] = u;
    this.uv[i * 2 + 1] = v;
    this.tex[i] = layer;
    this.alpha[i] = alpha / 255;
    this.prio[i] = priority;
    this.cull[i] = cull;
  }

  /**
   * The geometry written. `compact`: colour, alpha, texture layer, priority and culling in bytes and
   * shorts rather than floats (28 bytes a vertex, not 48), for geometry that is never changed after
   * (the map: a raid room is millions of vertices, kept in memory and on the GPU); the shaders read
   * them as floats all the same. Actors' meshes stay float (their alphas are animated in place).
   */
  build(compact = false): THREE.BufferGeometry | null {
    const n = this.n;
    if (n === 0) return null;
    const g = new THREE.BufferGeometry();
    // Trimmed to what was written (a copy, so the spare room is not kept for the map's life).
    const attr = (a: Float32Array, k: number) => new THREE.BufferAttribute(a.slice(0, n * k), k);
    g.setAttribute('position', attr(this.pos, 3));
    g.setAttribute('uv', attr(this.uv, 2));
    if (compact) {
      const bytes = (a: Float32Array, k: number, scale: number) => {
        const out = new Uint8Array(n * k);
        for (let i = 0; i < n * k; i++) out[i] = Math.round(a[i] * scale);
        return out;
      };
      const layers = new Int16Array(n);
      for (let i = 0; i < n; i++) layers[i] = this.tex[i];
      g.setAttribute('color', new THREE.BufferAttribute(bytes(this.col, 3, 255), 3, true));
      g.setAttribute('texLayer', new THREE.BufferAttribute(layers, 1));
      g.setAttribute('alpha', new THREE.BufferAttribute(bytes(this.alpha, 1, 255), 1, true));
      g.setAttribute('prio', new THREE.BufferAttribute(bytes(this.prio, 1, 1), 1));
      g.setAttribute('cull', new THREE.BufferAttribute(bytes(this.cull, 1, 1), 1));
    } else {
      g.setAttribute('color', attr(this.col, 3));
      g.setAttribute('texLayer', attr(this.tex, 1));
      g.setAttribute('alpha', attr(this.alpha, 1));
      g.setAttribute('prio', attr(this.prio, 1));
      g.setAttribute('cull', attr(this.cull, 1));
    }
    g.computeBoundingSphere();
    return g;
  }
}

/**
 * The map's geometry carries the plane it is painted on in its priority (MAP_LEVEL_PRIO a plane, plus
 * one, over the face's own 0 to 11; 0 for anything not in the map). The client paints the scene a plane
 * at a time, lowest first, so a plane's floor covers the one below even where they lie at the same
 * height (the Wardens' floor, a ToB platform over its room's own floor): materials.ts pushes each lower
 * plane a step deeper so the depth test settles it the same way.
 */
export const MAP_LEVEL_PRIO = 16;
export const mapLevelPrio = (level: number | undefined): number => (level !== undefined && level >= 0 ? MAP_LEVEL_PRIO * (Math.min(3, level) + 1) : 0);

/** Both passes of something being built: opaque faces and see-through ones. */
export interface GeometryPair {
  opaque: GeometryBuilder;
  alpha: GeometryBuilder;
}

export const newPair = (): GeometryPair => ({ opaque: new GeometryBuilder(), alpha: new GeometryBuilder() });

/**
 * Appends a lit model's drawn faces, offset by (ox, oy, oz) scene units. `useContour` takes the
 * model's ground-hugging heights (locs that follow the terrain) when it has them.
 */
export function addModel(
  out: GeometryPair,
  model: Model,
  textures: TextureLoader,
  layerOf: TextureLayerOf,
  ox = 0,
  oy = 0,
  oz = 0,
  useContour = false,
  level?: number,
): void {
  const lp = mapLevelPrio(level);
  const vx = model.verticesX;
  const vy = useContour && model.contourVerticesY ? model.contourVerticesY : model.verticesY;
  const vz = model.verticesZ;
  const uvs = model.uvs;
  for (const face of getModelFaces(model)) {
    const i = face.index;
    const target = isModelFaceTransparent(textures, face) ? out.alpha : out.opaque;
    const layer = face.textureId !== -1 ? layerOf(face.textureId) : -1;
    let hslA = model.faceColors1[i];
    let hslB = model.faceColors2[i];
    let hslC = model.faceColors3[i];
    if (hslC === -1) hslC = hslB = hslA;
    if (face.textureId !== -1 && layer < 0) {
      // Texture not loaded: draw it in its average colour, lit like the face.
      const avg = textures.getAverageHsl(face.textureId) & 0xff80;
      hslA = avg | (hslA & 0x7f);
      hslB = avg | (hslB & 0x7f);
      hslC = avg | (hslC & 0x7f);
    }
    const a = model.indices1[i];
    const b = model.indices2[i];
    const c = model.indices3[i];
    const t = i * 6;
    const u = (k: number) => (uvs && layer >= 0 ? uvs[t + k] : 0);
    target.vertex(ox + vx[a], oy + vy[a], oz + vz[a], hslA, face.alpha, u(0), u(1), layer, face.priority + lp, 1);
    target.vertex(ox + vx[b], oy + vy[b], oz + vz[b], hslB, face.alpha, u(2), u(3), layer, face.priority + lp, 1);
    target.vertex(ox + vx[c], oy + vy[c], oz + vz[c], hslC, face.alpha, u(4), u(5), layer, face.priority + lp, 1);
  }
}

/** Appends a terrain tile's faces (already in scene units, absolute within the scene), painted on plane `level`. */
export function addTile(out: GeometryPair, tile: SceneTileModel, textures: TextureLoader, layerOf: TextureLayerOf, level?: number): void {
  const lp = mapLevelPrio(level);
  for (const face of tile.faces) {
    for (const v of face.vertices) {
      let layer = v.textureId >= 0 ? layerOf(v.textureId) : -1;
      let hsl = v.hsl;
      if (v.textureId >= 0 && layer < 0) {
        hsl = (textures.getAverageHsl(v.textureId) & 0xff80) | (hsl & 0x7f);
        layer = -1;
      }
      out.opaque.vertex(v.x, v.y, v.z, hsl, 0xff, v.u, v.v, layer, lp);
    }
  }
}
