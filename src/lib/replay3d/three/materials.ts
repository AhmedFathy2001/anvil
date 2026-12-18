/**
 * The one material everything is drawn with: pre-lit vertex colours, optionally multiplied by a layer
 * of the texture array (as rs-map-viewer's main shader does: texture × face lightness), and per-vertex
 * alpha. Unlit on purpose: the cache's models carry their own baked light.
 */
import * as THREE from 'three';

import type { TextureLoader } from '../rs/texture/TextureLoader';
import { MAP_LEVEL_PRIO, type TextureLayerOf } from './geometry';
import { noteProblem } from '../problems';

const TEXTURE_SIZE = 128;

export interface TextureArray {
  texture: THREE.DataArrayTexture;
  layerOf: TextureLayerOf;
  /** Texture ids loaded, in layer order (layer 0 is plain white). */
  ids: number[];
  /**
   * How far each layer's texture slides a client cycle (u, v; texture widths), as the client animates
   * flowing textures (lava, water, flames): `animationSpeed` texels a cycle along `animationDirection`.
   */
  anims: Float32Array;
}

/**
 * A texture array of every texture in `ids` whose sprite can be read (prefetch fetched the sprites of
 * the textures a scene uses; the rest stay out and draw in their average colour).
 */
/**
 * `everyLayer`: each id keeps its place in the list (layer i + 1) even if it can't be read (a plain
 * layer then), so maps built against an earlier, shorter list of the same order draw right with this
 * one (lib/replay3d builtFor shares built maps between a session's viewers).
 */
export function buildTextureArray(textures: TextureLoader, ids: Iterable<number>, everyLayer = false): TextureArray {
  const loaded: { id: number; pixels: Int32Array; opaque: boolean }[] = [];
  for (const id of ids) {
    try {
      loaded.push({ id, pixels: textures.getPixelsArgb(id, TEXTURE_SIZE, true, 1.0), opaque: !textures.isTransparent(id) });
    } catch (e) {
      // sprite not fetched or unreadable: falls back to the average colour
      noteProblem('texture_failed', `texture ${id}`, e);
      if (everyLayer) loaded.push({ id, pixels: new Int32Array(TEXTURE_SIZE * TEXTURE_SIZE).fill(-1), opaque: true });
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
  const anims = new Float32Array((loaded.length + 1) * 2);
  loaded.forEach(({ id }, i) => {
    // The direction's unit step times the speed (texels a cycle), as RuneLite's GPU plugin slides it.
    const [u, v] = textures.getAnimationUv(id);
    anims[(i + 1) * 2] = u / TEXTURE_SIZE;
    anims[(i + 1) * 2 + 1] = v / TEXTURE_SIZE;
  });
  const texture = new THREE.DataArrayTexture(data, TEXTURE_SIZE, TEXTURE_SIZE, loaded.length + 1);
  texture.format = THREE.RGBAFormat;
  texture.type = THREE.UnsignedByteType;
  texture.wrapS = texture.wrapT = THREE.RepeatWrapping;
  texture.generateMipmaps = true;
  setTextureFiltering(texture, DEFAULT_ANISOTROPIC);
  return { texture, layerOf: (id) => layers.get(id) ?? -1, ids: loaded.map((l) => l.id), anims };
}

/** The GPU plugin's default anisotropic filtering level (1: mipmaps, no anisotropy). */
export const DEFAULT_ANISOTROPIC = 1;

/**
 * Texture filtering as RuneLite's GPU plugin sets it (TextureManager): texels drawn nearest up close
 * (the game's crisp pixels, never smeared), mipmaps blended far off from level 1 (level 0: none), and
 * anisotropic filtering at the player's level above that (capped by the GPU, `maxAnisotropy`).
 * Re-uploads the array when it changes: call only when the level does.
 */
export function setTextureFiltering(texture: THREE.Texture, level: number, maxAnisotropy = 1): void {
  texture.magFilter = THREE.NearestFilter;
  texture.minFilter = level > 0 ? THREE.NearestMipmapLinearFilter : THREE.NearestFilter;
  texture.anisotropy = Math.max(1, Math.min(level, maxAnisotropy));
  texture.needsUpdate = true;
}

/**
 * Face render priority. The client paints a model's faces in priority order (0 to 9, higher over
 * lower, whatever their depth), and fits priorities 10 and 11 in by depth: behind the body they go
 * under, in front they go over everything. So where two parts lie on each other (a necklace a few
 * units inside a platebody, an emblem on a shield) the higher priority shows.
 *
 * With a depth buffer this is a depth pull toward the camera of PRIORITY_DEPTH_STEP tiles a priority
 * step (on actors; priorities 10 and 11 get the full pull only on the half of the model nearer the
 * camera than its origin, none behind). Only the depth moves: the vertex stays exactly where it is
 * on screen, so faces of different priorities that share an edge never open a crack between them.
 * Locs (merged into map chunks, no model origin) get a hair of pull, enough to settle coplanar faces.
 */
const PRIORITY_DEPTH_STEP = 2 / 128;

/**
 * The client draws each actor whole, back to front (players and NPCs are painted by tile, not depth
 * tested against each other), so two models never cut into each other: the nearer one covers the
 * other. Here an actor's depth is squeezed into a thin slab at its anchor (where it stands): its own
 * faces still sort among themselves, but against other actors and the world it sits at one depth.
 * ACTOR_DEPTH_SQUEEZE is the slab's share of the model's real depth.
 */
export const ACTOR_DEPTH_SQUEEZE = 0.05;

/**
 * The depth an actor's vertex is drawn at, as the vertex shader works it out: `d` its real distance,
 * `anchor` its anchor's, `drawnAt` where its slab is drawn (with the layer playback gave it), `ownAt`
 * where it is drawn with no layer, `pull` its priority nudge. A slab pushed back (behind someone in its
 * footprint, a pet under its owner) never takes a vertex deeper than it really is, so the floor in front
 * of where it stands never covers what lies on that floor (a dead titan's block of ice, cut in half).
 */
export function actorSlabDepth(d: number, anchor: number, drawnAt: number, ownAt: number, pull = 0, overhang = false): number {
  const own = (d - anchor - pull) * ACTOR_DEPTH_SQUEEZE;
  const target = drawnAt + own;
  const slab = ownAt + own;
  const at = target > slab ? Math.min(target, Math.max(d, slab)) : target;
  // A model far bigger than the tiles it is painted over (actorMesh.ts overhangs: Yama's throne, one
  // tile with a seven-tile rock) never goes deeper than it really is: squeezed back to its tile, the
  // floor in front of that tile covered the rock's whole front.
  return overhang ? Math.min(at, d) : at;
}
const LOC_PRIORITY_DEPTH_STEP = 0.0015;
/** The palette brightness texels are drawn at before the recorded brightness is applied (rs/util/ColorUtil's 0.8). */
export const TEXTURE_BRIGHTNESS = 0.8;
/**
 * How much deeper each plane below the top one is drawn (tiles along the view ray), for the map's
 * geometry (its priority carries the plane: geometry.ts MAP_LEVEL_PRIO). The client paints plane by
 * plane, so a floor laid at the same height as the one under it covers it; with a depth test the two
 * fight for the pixels (the Wardens' floor showed the plane below in squares). More than a plane's
 * largest face-priority pull (11 steps), and more than the depth buffer resolves 100 tiles out.
 */
const LEVEL_DEPTH_STEP = 0.025;

const vertexShader = /* glsl */ `
  in float texLayer;
  // Each layer's slide a cycle (TextureArray.anims, one texel a layer), and the client cycle now.
  uniform sampler2D texAnim;
  uniform float cycle;
  in float alpha;
  in float prio;
  in float cull;
  uniform float actorMode;
  // Actors: the anchor's distance from the camera, the distance it is drawn at (with its layer), and
  // the distance it is drawn at with no layer.
  uniform vec3 actorAnchor;
  // 1: the model reaches far past its tiles (actorSlabDepth's overhang).
  uniform float actorOverhang;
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
    if (texLayer > 0.5) vUv += fract(texelFetch(texAnim, ivec2(int(texLayer + 0.5), 0), 0).xy * cycle);
    vLayer = texLayer;
    vAlpha = alpha;
    vCull = cull;
    vec4 mv = modelViewMatrix * vec4(position, 1.0);
    gl_Position = projectionMatrix * mv;
    float pull = 0.0;
    if (actorMode > 0.5) {
      if (prio >= 10.0) {
        vec4 origin = modelViewMatrix * vec4(0.0, 0.0, 0.0, 1.0);
        if (mv.z > origin.z) pull = 10.0 * ${PRIORITY_DEPTH_STEP.toFixed(6)};
      } else {
        pull = prio * ${PRIORITY_DEPTH_STEP.toFixed(6)};
      }
    } else {
      // The map's plane (1 + plane in prio's upper part; 0: not the map) and the face's own priority.
      float lvl = floor(prio / ${MAP_LEVEL_PRIO.toFixed(1)});
      pull = (prio - lvl * ${MAP_LEVEL_PRIO.toFixed(1)}) * ${LOC_PRIORITY_DEPTH_STEP.toFixed(6)};
      if (lvl > 0.5) pull -= (4.0 - lvl) * ${LEVEL_DEPTH_STEP.toFixed(6)};
    }
    float d = length(mv.xyz);
    if (actorMode > 0.5 && actorAnchor.x > 0.0 && d > 0.001) {
      // The priority nudge squeezed like the model's own depth: unsqueezed it outweighed the gap
      // between an arm and the torso in front of it, and the arm showed through.
      float own = (d - actorAnchor.x - pull) * ${ACTOR_DEPTH_SQUEEZE.toFixed(4)};
      float target = actorAnchor.y + own;
      // Pushed back, never deeper than it really is (actorSlabDepth, the same in TypeScript).
      float slab = actorAnchor.z + own;
      if (target > slab) target = min(target, max(d, slab));
      if (actorOverhang > 0.5) target = min(target, d);
      vec4 squeezed = projectionMatrix * vec4(mv.xyz * max(0.01, target / d), 1.0);
      gl_Position.z = squeezed.z / squeezed.w * gl_Position.w;
    } else if (pull != 0.0 && d > 0.001) {
      vec4 pulled = projectionMatrix * vec4(mv.xyz * max(0.05, 1.0 - pull / d), 1.0);
      gl_Position.z = pulled.z / pulled.w * gl_Position.w;
    }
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
  uniform float gamma;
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
    c.rgb = pow(c.rgb, vec3(gamma));
    c.rgb = mix(c.rgb, fogColor, fogAmount);
    outColor = c;
  }
`;

export interface SceneMaterials {
  /** Terrain and locs: both sides drawn. */
  opaque: THREE.ShaderMaterial;
  alpha: THREE.ShaderMaterial;
  /**
   * Floor decorations: like `opaque` and `alpha`, but never over an actor. The client paints a tile's
   * floor decoration before the actors standing there, so rubble and splashes stay under feet and
   * legs; here every actor marks its solid pixels in the stencil buffer and floor decorations, drawn
   * after the actors, skip the marked pixels (walls and scenery still cover actors by depth as before).
   */
  decal: THREE.ShaderMaterial;
  decalAlpha: THREE.ShaderMaterial;
  /**
   * Locs drawn apart from the map (ones that come and go, animated ones): like `opaque` and `alpha`,
   * pulled a little towards the camera. The client paints a tile's locs after its floor, so a pressure
   * plate or glyph lying flat on the floor shows over it; drawn level with the floor here, it would
   * fight the floor for the same pixels.
   */
  locOpaque: THREE.ShaderMaterial;
  locAlpha: THREE.ShaderMaterial;
  /**
   * Floor decorations drawn apart from the map (animated ones, ones that come mid-play): like `decal`
   * (never over an actor: the client paints a tile's floor decoration before the actors on it) and
   * pulled over the floor like `locOpaque`. drawOrder.ts underActors.
   */
  locDecal: THREE.ShaderMaterial;
  locDecalAlpha: THREE.ShaderMaterial;
  /**
   * Actors (players, NPCs, spot animations): the client draws only the faces that face the camera,
   * so the insides of armour and the backs of capes don't show through each other.
   */
  actorOpaque: THREE.ShaderMaterial;
  actorAlpha: THREE.ShaderMaterial;
  /**
   * Scenery painted in order with the actors (drawOrder.ts orderWithActors): like `locOpaque` and
   * `locAlpha`, drawn after the actors, and not over an actor the client paints after it. Every actor
   * leaves its paint rank (playback.ts, nearer higher) in the stencil buffer where it lands; scenery
   * draws only over lower ranks (stencilRef: its own rank, set before each draw).
   */
  sceneryOpaque: THREE.ShaderMaterial;
  sceneryAlpha: THREE.ShaderMaterial;
}

/** The opaque and the see-through materials over one texture array. */
export function sceneMaterials(textures: TextureArray): SceneMaterials {
  // One uniforms object for every material, so the draw distance (culling.ts) is set once a frame.
  // fog: focus x, z (scene tiles), fade start, fade end (tiles from the focus); off until set.
  const uniforms = {
    textures: { value: textures.texture },
    // Texels are uploaded as the cache has them (brightness 1.0); the client lights them through its
    // palette, pow(texel, brightness), as it does every other colour. Here at the 0.8 the face colours
    // were built at, so `gamma` then takes both to the recorded brightness. At 1.0 every textured
    // surface (lava, ice, water, most floors) showed darker and redder than the client's.
    brightness: { value: TEXTURE_BRIGHTNESS },
    fog: { value: new THREE.Vector4(0, 0, 1e6, 2e6) },
    fogColor: { value: new THREE.Color(0, 0, 0) },
    // The recorded brightness against the 0.8 the colours were built at (culling.ts sets it).
    gamma: { value: 1.0 },
    // Flowing textures: each layer's slide a cycle, and the client cycle (CullingState.cycle).
    texAnim: { value: animTexture(textures.anims) },
    cycle: { value: 0 },
  };
  const make = (transparent: boolean, actor: boolean, decal = false) => {
    const m = new THREE.ShaderMaterial({
      glslVersion: THREE.GLSL3,
      vertexShader,
      fragmentShader,
      // Its own actorMode; the rest are the same uniform objects (so fog is still set once).
      uniforms: { ...uniforms, actorMode: { value: actor ? 1 : 0 }, actorAnchor: { value: new THREE.Vector3(0, 0, 0) }, actorOverhang: { value: 0 } },
      vertexColors: true,
      side: actor ? ACTOR_SIDE : THREE.DoubleSide,
      transparent,
      depthWrite: !transparent,
    });
    if (actor && !transparent) {
      // Every solid actor pixel that lands (passes the depth test) is marked. See-through faces are
      // drawn after floor decorations and depth-tested as before, so what lies behind them still shows.
      m.stencilWrite = true;
      m.stencilFunc = THREE.AlwaysStencilFunc;
      m.stencilRef = ACTOR_STENCIL;
      m.stencilZPass = THREE.ReplaceStencilOp;
    } else if (decal) {
      // Floor decorations skip marked pixels and leave the marks as they are.
      m.stencilWrite = true;
      m.stencilFunc = THREE.EqualStencilFunc;
      m.stencilRef = 0;
      m.stencilWriteMask = 0;
    }
    return m;
  };
  return {
    opaque: make(false, false),
    alpha: make(true, false),
    decal: make(false, false, true),
    decalAlpha: make(true, false, true),
    locOpaque: overFloor(make(false, false)),
    locAlpha: overFloor(make(true, false)),
    locDecal: overFloor(make(false, false, true)),
    locDecalAlpha: overFloor(make(true, false, true)),
    actorOpaque: make(false, true),
    actorAlpha: make(true, true),
    sceneryOpaque: overScenery(overFloor(make(false, false))),
    sceneryAlpha: overScenery(overFloor(make(true, false))),
  };
}

/** The layers' slides as a one-row float texture the vertex shader reads (any number of layers). */
function animTexture(anims: Float32Array): THREE.DataTexture {
  const n = Math.max(1, anims.length >> 1);
  const data = new Float32Array(n * 4);
  for (let i = 0; i < n; i++) {
    data[i * 4] = anims[i * 2] ?? 0;
    data[i * 4 + 1] = anims[i * 2 + 1] ?? 0;
  }
  const t = new THREE.DataTexture(data, n, 1, THREE.RGBAFormat, THREE.FloatType);
  t.needsUpdate = true;
  return t;
}

function overFloor(m: THREE.ShaderMaterial): THREE.ShaderMaterial {
  m.polygonOffset = true;
  m.polygonOffsetFactor = -1;
  m.polygonOffsetUnits = -4;
  return m;
}

/** Scenery: only over pixels whose actor rank (stencil) is below its own; the marks left as they are. */
function overScenery(m: THREE.ShaderMaterial): THREE.ShaderMaterial {
  m.stencilWrite = true;
  m.stencilFunc = THREE.GreaterStencilFunc;
  m.stencilRef = ACTOR_STENCIL;
  m.stencilWriteMask = 0;
  return m;
}

/**
 * The stencil value actors leave where they are drawn, unless given their paint rank (drawOrder.ts):
 * floor decorations skip every marked pixel, scenery the ones of actors painted after it.
 */
export const ACTOR_STENCIL = 0xff;

/**
 * Draw order: the map's terrain and locs first, then actors (and the models placed like them), then
 * floor decorations (after the actors, so they can skip actor pixels), then everything see-through.
 */
export const RENDER_ORDER_MAP = -1;
export const RENDER_ORDER_DECAL = 0.5;
/** Scenery painted with the actors: after them (it skips the pixels of actors painted after it), before floor decorations. */
export const RENDER_ORDER_SCENERY = 0.25;

/** Which winding the client's front faces have once in three.js axes (geometry.ts). */
const ACTOR_SIDE: THREE.Side = THREE.FrontSide;
