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

/** Grows flat vertex arrays; one per material pass (opaque, alpha). */
export class GeometryBuilder {
  private pos: number[] = [];
  private col: number[] = [];
  private uv: number[] = [];
  private tex: number[] = [];
  private alpha: number[] = [];
  private prio: number[] = [];
  private cull: number[] = [];

  get vertexCount(): number {
    return this.pos.length / 3;
  }

  /**
   * One vertex, in cache scene units. `hsl` is the lit 16-bit colour; textured faces use only its
   * lightness. `priority` is the face's render priority (0-11: the client paints higher ones over
   * lower ones where they overlap); `cull` 1 drops the face when seen from behind, as the client
   * does for model faces (terrain is drawn from both sides).
   */
  vertex(x: number, y: number, z: number, hsl: number, alpha: number, u: number, v: number, layer: number, priority = 0, cull = 0): void {
    this.pos.push(x * S, -y * S, -z * S);
    if (layer >= 0) {
      const l = (hsl & 0x7f) / 127;
      this.col.push(l, l, l);
    } else {
      const rgb = HSL_RGB_MAP[hsl & 0xffff];
      this.col.push(((rgb >> 16) & 0xff) / 255, ((rgb >> 8) & 0xff) / 255, (rgb & 0xff) / 255);
    }
    this.uv.push(u, v);
    this.tex.push(layer);
    this.alpha.push(alpha / 255);
    this.prio.push(priority);
    this.cull.push(cull);
  }

  build(): THREE.BufferGeometry | null {
    if (this.pos.length === 0) return null;
    const g = new THREE.BufferGeometry();
    g.setAttribute('position', new THREE.Float32BufferAttribute(this.pos, 3));
    g.setAttribute('color', new THREE.Float32BufferAttribute(this.col, 3));
    g.setAttribute('uv', new THREE.Float32BufferAttribute(this.uv, 2));
    g.setAttribute('texLayer', new THREE.Float32BufferAttribute(this.tex, 1));
    g.setAttribute('alpha', new THREE.Float32BufferAttribute(this.alpha, 1));
    g.setAttribute('prio', new THREE.Float32BufferAttribute(this.prio, 1));
    g.setAttribute('cull', new THREE.Float32BufferAttribute(this.cull, 1));
    g.computeBoundingSphere();
    return g;
  }
}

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
): void {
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
    target.vertex(ox + vx[a], oy + vy[a], oz + vz[a], hslA, face.alpha, u(0), u(1), layer, face.priority, 1);
    target.vertex(ox + vx[b], oy + vy[b], oz + vz[b], hslB, face.alpha, u(2), u(3), layer, face.priority, 1);
    target.vertex(ox + vx[c], oy + vy[c], oz + vz[c], hslC, face.alpha, u(4), u(5), layer, face.priority, 1);
  }
}

/** Appends a terrain tile's faces (already in scene units, absolute within the scene). */
export function addTile(out: GeometryPair, tile: SceneTileModel, textures: TextureLoader, layerOf: TextureLayerOf): void {
  for (const face of tile.faces) {
    for (const v of face.vertices) {
      let layer = v.textureId >= 0 ? layerOf(v.textureId) : -1;
      let hsl = v.hsl;
      if (v.textureId >= 0 && layer < 0) {
        hsl = (textures.getAverageHsl(v.textureId) & 0xff80) | (hsl & 0x7f);
        layer = -1;
      }
      out.opaque.vertex(v.x, v.y, v.z, hsl, 0xff, v.u, v.v, layer);
    }
  }
}
