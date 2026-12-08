/**
 * The one material everything is drawn with: pre-lit vertex colours, optionally multiplied by a layer
 * of the texture array (as rs-map-viewer's main shader does: texture × face lightness), and per-vertex
 * alpha. Unlit on purpose: the cache's models carry their own baked light.
 */
import * as THREE from 'three';

import type { TextureLoader } from '../rs/texture/TextureLoader';
import type { TextureLayerOf } from './geometry';

const TEXTURE_SIZE = 128;

export interface TextureArray {
  texture: THREE.DataArrayTexture;
  layerOf: TextureLayerOf;
  /** Texture ids loaded, in layer order (layer 0 is plain white). */
  ids: number[];
}

/**
 * A texture array of every texture in `ids` whose sprite can be read (prefetch fetched the sprites of
 * the textures a scene uses; the rest stay out and draw in their average colour).
 */
export function buildTextureArray(textures: TextureLoader, ids: Iterable<number>): TextureArray {
  const loaded: { id: number; pixels: Int32Array; opaque: boolean }[] = [];
  for (const id of ids) {
    try {
      loaded.push({ id, pixels: textures.getPixelsArgb(id, TEXTURE_SIZE, true, 1.0), opaque: !textures.isTransparent(id) });
    } catch {
      // sprite not fetched or unreadable: falls back to the average colour
    }
  }
  const px = TEXTURE_SIZE * TEXTURE_SIZE;
  const data = new Uint8Array((loaded.length + 1) * px * 4);
  data.fill(0xff, 0, px * 4);
  const layers = new Map<number, number>();
  loaded.forEach(({ id, pixels, opaque }, i) => {
    layers.set(id, i + 1);
    let o = (i + 1) * px * 4;
    for (let p = 0; p < px; p++) {
      const argb = pixels[p];
      data[o++] = (argb >> 16) & 0xff;
      data[o++] = (argb >> 8) & 0xff;
      data[o++] = argb & 0xff;
      // An opaque texture's black pixels are black, not holes (only see-through textures cut out).
      data[o++] = opaque ? 0xff : (argb >>> 24) & 0xff;
    }
  });
  const texture = new THREE.DataArrayTexture(data, TEXTURE_SIZE, TEXTURE_SIZE, loaded.length + 1);
  texture.format = THREE.RGBAFormat;
  texture.type = THREE.UnsignedByteType;
  texture.wrapS = texture.wrapT = THREE.RepeatWrapping;
  texture.magFilter = THREE.LinearFilter;
  texture.minFilter = THREE.LinearMipmapLinearFilter;
  texture.generateMipmaps = true;
  texture.needsUpdate = true;
  return { texture, layerOf: (id) => layers.get(id) ?? -1, ids: loaded.map((l) => l.id) };
}

/**
 * How far (tiles) each step of face render priority pulls a face toward the camera. The client paints
 * a model's faces in priority order, so where two parts lie on each other (a platebody over the
 * chest, an emblem on a shield) the higher one wins; with a depth buffer the same faces would fight.
 * Moving along the view ray changes only depth, never where the face lands on screen; 11 steps stay
 * under 1/50 tile, far less than any gap between real layers.
 */
const PRIORITY_DEPTH_STEP = 0.0015;

const vertexShader = /* glsl */ `
  in float texLayer;
  in float alpha;
  in float prio;
  in float cull;
  out vec3 vColor;
  out vec2 vUv;
  flat out float vLayer;
  out float vAlpha;
  flat out float vCull;
  out vec2 vWorld;
  void main() {
    vWorld = (modelMatrix * vec4(position, 1.0)).xz;
    vColor = color;
    vUv = uv;
    vLayer = texLayer;
    vAlpha = alpha;
    vCull = cull;
    vec4 mv = modelViewMatrix * vec4(position, 1.0);
    float d = length(mv.xyz);
    if (prio > 0.0 && d > 0.001) mv.xyz *= max(0.0, 1.0 - prio * ${PRIORITY_DEPTH_STEP.toFixed(6)} / d);
    gl_Position = projectionMatrix * mv;
  }
`;

const fragmentShader = /* glsl */ `
  precision highp sampler2DArray;
  uniform sampler2DArray textures;
  uniform float brightness;
  in vec3 vColor;
  in vec2 vUv;
  flat in float vLayer;
  in float vAlpha;
  flat in float vCull;
  in vec2 vWorld;
  uniform vec4 fog;
  uniform vec3 fogColor;
  layout(location = 0) out vec4 outColor;
  void main() {
    if (vCull > 0.5 && !gl_FrontFacing) discard;
    float fogAmount = smoothstep(fog.z, fog.w, distance(vWorld, fog.xy));
    if (fogAmount >= 1.0) discard;
    vec4 c = vec4(vColor, vAlpha);
    if (vLayer >= 0.0) {
      vec4 t = texture(textures, vec3(vUv, vLayer));
      if (t.a < 0.5) discard;
      c.rgb *= pow(t.rgb, vec3(brightness));
    }
    if (c.a < 0.01) discard;
    c.rgb = mix(c.rgb, fogColor, fogAmount);
    outColor = c;
  }
`;

export interface SceneMaterials {
  /** Terrain and locs: both sides drawn. */
  opaque: THREE.ShaderMaterial;
  alpha: THREE.ShaderMaterial;
  /**
   * Actors (players, NPCs, spot animations): the client draws only the faces that face the camera,
   * so the insides of armour and the backs of capes don't show through each other.
   */
  actorOpaque: THREE.ShaderMaterial;
  actorAlpha: THREE.ShaderMaterial;
}

/** The opaque and the see-through materials over one texture array. */
export function sceneMaterials(textures: TextureArray): SceneMaterials {
  // One uniforms object for every material, so the draw distance (culling.ts) is set once a frame.
  // fog: focus x, z (scene tiles), fade start, fade end (tiles from the focus); off until set.
  const uniforms = {
    textures: { value: textures.texture },
    brightness: { value: 1.0 },
    fog: { value: new THREE.Vector4(0, 0, 1e6, 2e6) },
    fogColor: { value: new THREE.Color(0, 0, 0) },
  };
  const make = (transparent: boolean, side: THREE.Side) =>
    new THREE.ShaderMaterial({
      glslVersion: THREE.GLSL3,
      vertexShader,
      fragmentShader,
      uniforms,
      vertexColors: true,
      side,
      transparent,
      depthWrite: !transparent,
    });
  return {
    opaque: make(false, THREE.DoubleSide),
    alpha: make(true, THREE.DoubleSide),
    actorOpaque: make(false, ACTOR_SIDE),
    actorAlpha: make(true, ACTOR_SIDE),
  };
}

/** Which winding the client's front faces have once in three.js axes (geometry.ts). */
const ACTOR_SIDE: THREE.Side = THREE.FrontSide;
