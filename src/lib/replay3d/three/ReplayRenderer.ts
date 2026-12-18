/**
 * The 3D replay view: a three.js renderer, the map meshes, one Object3D per actor and an orbit
 * camera. Everything is in tile units with the scene's south-west corner at the origin (see
 * geometry.ts for the axes); `worldToScene` converts a replay position.
 *
 * Usage (and what later steps build on):
 *   const r = new ReplayRenderer(canvas);
 *   r.setMap(built, textureArray);                       // built: buildSceneGeometry(...)
 *   const a = r.setActor('me', model);                    // model: rs Model (npc/player loaders)
 *   r.placeActor('me', x, y, orientation);               // replay units: 1/128 tile, 0-2047
 *   r.lookAt(x, y);  r.start();  ...  r.dispose();
 * To animate, call setActor again with a posed model (playerModel.animate / NpcModelLoader.getModel
 * with a seq and frame); the actor's transform is kept.
 */
import * as THREE from 'three';
import { HITCH_MS, paceMean } from './pace';
import { OrbitControls } from 'three/addons/controls/OrbitControls.js';
import { mergeGeometries } from 'three/addons/utils/BufferGeometryUtils.js';

import { canvasAntialiasAtStart, parsePicture, PICTURE_KEY } from '../../spectate/pictureRules';
import { viewPixelScale, type GameView } from '../gameView';
import type { Model } from '../rs/model/Model';
import type { TextureLoader } from '../rs/texture/TextureLoader';
import { addModel, newPair, UNITS_PER_TILE } from './geometry';
import { createCuller, DRAW_DISTANCE, partedMeshes, type ChunkPart, type CullingState } from './culling';
import { DEFAULT_ANISOTROPIC, RENDER_ORDER_DECAL, RENDER_ORDER_MAP, sceneMaterials, setTextureFiltering, type TextureArray } from './materials';
import { CHUNK_TILES, type BuiltScene } from './sceneMesh';

/** What the client clears its game view to (pure black), so the void round a raid room and past the draw distance shows it. */
export const VOID_COLOUR = 0x000000;

/** The samples a pixel the canvas's own antialiasing gave (`antialias: true`: 4 in every browser), now drawn through a target. */
export const CANVAS_SAMPLES = 4;

/** The client's frame rate when the recording doesn't say: a game cycle (20 ms) a frame. */
export const CLIENT_FPS = 50;

/**
 * Whether a new canvas gets the browser's own antialiasing: as the viewer's picture starts on this
 * device (lib/spectate/pictureRules canvasAntialiasAtStart, from the saved settings); yes off a browser.
 */
function canvasAntialias(): boolean {
  if (typeof window === 'undefined') return true;
  let saved: unknown = null;
  try {
    saved = window.localStorage.getItem(PICTURE_KEY);
  } catch {
    saved = null;
  }
  const nav = navigator as Navigator & { deviceMemory?: number };
  return canvasAntialiasAtStart(parsePicture(saved), {
    phone: window.matchMedia?.('(max-width: 639px)').matches ?? false,
    memoryGb: nav.deviceMemory ?? null,
    cores: nav.hardwareConcurrency ?? null,
  });
}

/**
 * A frame cap's clock: whether an animation frame at `now` is drawn under a cap of `fps` (0: none), given
 * when the next frame was due (0: none yet). -1: not drawn; else when the one after is due (0 with no
 * cap). Each due time is one interval after the last, so 50 a second on a 60 Hz screen draws five
 * frames of every six (waiting a whole interval from the last one drawn would draw every other one);
 * a frame more than an interval late (a stall, a hidden tab) starts the count again from it.
 */
export function framePace(due: number, now: number, fps: number): number {
  if (!(fps > 0)) return 0;
  const every = 1000 / fps;
  if (due && now < due - 1) return -1;
  return due && now - due < every ? due + every : now + every;
}

/** One full turn in the client's angle units. */
const ANGLE_UNITS = 2048;

let webgl2: boolean | null = null;

/**
 * Whether the browser draws WebGL2. Asked once a page: each ask makes a drawing context, which costs
 * a GPU process round trip and is never given back (a session page asks once per stretch).
 */
/**
 * Whether this browser draws WebGL without the graphics card (hardware acceleration off: Chrome's or
 * Discord's setting, or a blocked driver), when it says. A replay then plays at a few frames a second.
 */
let software: boolean | null = null;
export function softwareWebgl(): boolean {
  if (typeof document === 'undefined') return false;
  if (software !== null) return software;
  try {
    const gl = document.createElement('canvas').getContext('webgl2');
    const ext = gl?.getExtension('WEBGL_debug_renderer_info');
    const r = ext ? String(gl!.getParameter(ext.UNMASKED_RENDERER_WEBGL)) : '';
    gl?.getExtension('WEBGL_lose_context')?.loseContext();
    software = /swiftshader|llvmpipe|softpipe|software|microsoft basic/i.test(r);
  } catch {
    software = false;
  }
  return software;
}

export function webgl2Supported(): boolean {
  if (typeof document === 'undefined') return false;
  if (webgl2 !== null) return webgl2;
  try {
    const gl = document.createElement('canvas').getContext('webgl2');
    gl?.getExtension('WEBGL_lose_context')?.loseContext();
    webgl2 = !!gl;
  } catch {
    webgl2 = false;
  }
  return webgl2;
}

/** Lit model → an Object3D holding its opaque and see-through meshes, centred on the model origin. */
/**
 * Pixel ratio while playing in the page: the screen's, up to 2 (sharp on a high-density screen).
 * The render loop steps it down while frames run slow and back up when they recover (start()).
 * Exports set their own size at ratio 1 (export/clip.ts).
 */
export const LIVE_PIXEL_RATIO_MAX = 2;
/** The lowest the loop lowers it to, and how far a step goes. */
const LIVE_PIXEL_RATIO_MIN = 1;
const PIXEL_RATIO_STEP = 0.25;
/**
 * Frames per check (or, on a slow machine, a second's worth: 45 frames at 10 fps would be 4.5 s of
 * stutter before anything steps down), and the mean frame times (ms) that step the ratio down and back up.
 */
const PACE_FRAMES = 45;
const PACE_MIN_FRAMES = 8;
const PACE_MAX_MS = 1_000;
const SLOW_FRAME_MS = 26;
const FAST_FRAME_MS = 15;
export function livePixelRatio(): number {
  return Math.min(typeof window === 'undefined' ? 1 : window.devicePixelRatio || 1, LIVE_PIXEL_RATIO_MAX);
}

/** `loc`: a loc drawn apart from the map (contoured to the ground, drawn over the floor it lies on). */
export function modelObject(model: Model, textures: TextureLoader, tex: TextureArray, mats: ReturnType<typeof sceneMaterials>, loc = false): THREE.Group {
  const pair = newPair();
  addModel(pair, model, textures, tex.layerOf, 0, 0, 0, loc);
  const g = new THREE.Group();
  const opaque = pair.opaque.build();
  const alpha = pair.alpha.build();
  if (opaque) g.add(new THREE.Mesh(opaque, loc ? mats.locOpaque : mats.opaque));
  if (alpha) {
    const m = new THREE.Mesh(alpha, loc ? mats.locAlpha : mats.alpha);
    m.renderOrder = 1;
    g.add(m);
  }
  return g;
}

/** Whether `o` is part of the map (under `map`). */
function isInMap(o: THREE.Object3D, map: THREE.Object3D): boolean {
  for (let p: THREE.Object3D | null = o; p; p = p.parent) if (p === map) return true;
  return false;
}

function disposeObject(o: THREE.Object3D): void {
  o.traverse((c) => {
    if (c instanceof THREE.Mesh) c.geometry.dispose();
  });
}

export interface ActorHandle {
  root: THREE.Group;
  /** The current model's meshes (replaced by setActor). */
  body: THREE.Group | null;
}

/** Chunks merged into one draw per side of a block (8-tile chunks: 32 tiles a block). */
export const MERGE_CHUNKS = 4;

interface MapBlock {
  x: number;
  z: number;
  level: number;
  radius: number;
  opaque: THREE.BufferGeometry | null;
  decal: THREE.BufferGeometry | null;
  /** Where each merged chunk's vertices lie in `opaque` and `decal`, and its bounds (culling.ts partedMeshes). */
  opaqueParts: ChunkPart[];
  decalParts: ChunkPart[];
}

/** A built map's merged blocks, made once per map (a map shown again reuses them). */
const blocksOf = new WeakMap<BuiltScene, MapBlock[]>();

/**
 * The map's opaque and decal geometry merged per MERGE_CHUNKS x MERGE_CHUNKS block of chunks and per
 * level (the level the roofs rule hides by), centred where the block's chunks are, with the radius
 * that covers them (culling.ts).
 */
export function mergedBlocks(built: BuiltScene): MapBlock[] {
  const hit = blocksOf.get(built);
  if (hit) return hit;
  // Finishes a merge already under way (warmMap), else does it all now.
  const steps = merging.get(built) ?? mergedBlocksSteps(built);
  for (;;) {
    const r = steps.next();
    if (r.done) return r.value;
  }
}

/** Merges going on a block at a time (warmMap, a map built ahead), by map. */
const merging = new WeakMap<BuiltScene, Generator<void, MapBlock[], void>>();

/** mergedBlocks a block at a time: yields after each merge, so a map built ahead is merged over several frames. */
export function* mergedBlocksSteps(built: BuiltScene): Generator<void, MapBlock[], void> {
  const groups = new Map<string, { level: number; chunks: BuiltScene['chunks'] }>();
  const span = CHUNK_TILES * MERGE_CHUNKS;
  for (const c of built.chunks) {
    if (!c.opaque && !c.decal) continue;
    const k = `${Math.floor(c.centerX / span)},${Math.floor(c.centerY / span)},${c.level}`;
    let g = groups.get(k);
    if (!g) groups.set(k, (g = { level: c.level, chunks: [] }));
    g.chunks.push(c);
  }
  const out: MapBlock[] = [];
  for (const { level, chunks } of groups.values()) {
    const xs = chunks.map((c) => c.centerX);
    const ys = chunks.map((c) => c.centerY);
    const x0 = Math.min(...xs) - CHUNK_TILES / 2;
    const x1 = Math.max(...xs) + CHUNK_TILES / 2;
    const y0 = Math.min(...ys) - CHUNK_TILES / 2;
    const y1 = Math.max(...ys) + CHUNK_TILES / 2;
    // The chunks' geometry one after another (mergeGeometries keeps the order), each chunk's run and bounds noted.
    const merge = (geos: (THREE.BufferGeometry | null)[]): [THREE.BufferGeometry | null, ChunkPart[]] => {
      const list = geos.filter((g): g is THREE.BufferGeometry => !!g);
      const parts: ChunkPart[] = [];
      let start = 0;
      for (const g of list) {
        const count = g.getAttribute('position').count;
        g.computeBoundingBox();
        parts.push({ start, count, box: g.boundingBox!.clone() });
        start += count;
      }
      if (list.length <= 1) return [list[0] ?? null, parts];
      const g = mergeGeometries(list, false) ?? null;
      // Its bounds now, a block a step (else the first draw, or each copy made of it, works them all out).
      g?.computeBoundingSphere();
      return [g, g ? parts : []];
    };
    const [opaque, opaqueParts] = merge(chunks.map((c) => c.opaque));
    const [decal, decalParts] = merge(chunks.map((c) => c.decal));
    out.push({
      x: (x0 + x1) / 2,
      z: -(y0 + y1) / 2,
      level,
      radius: Math.hypot(x1 - x0, y1 - y0) / 2,
      opaque,
      decal,
      opaqueParts,
      decalParts,
    });
    yield;
  }
  // The chunks' own opaque and decal geometry is in the blocks now: let it go (it is never drawn again).
  for (const c of built.chunks) {
    for (const b of [c.opaque, c.decal]) if (b && !out.some((o) => o.opaque === b || o.decal === b)) b.dispose();
    c.opaque = null;
    c.decal = null;
  }
  blocksOf.set(built, out);
  merging.delete(built);
  return out;
}

/** Another BufferGeometry over the same buffers (a renderer frees only its own uploads when it lets go of it). */
function sameBuffers(g: THREE.BufferGeometry | null): THREE.BufferGeometry | null {
  if (!g) return null;
  if (!g.boundingSphere) g.computeBoundingSphere();
  const w = new THREE.BufferGeometry();
  w.setIndex(g.index);
  for (const [n, a] of Object.entries(g.attributes)) w.setAttribute(n, a);
  for (const gr of g.groups) w.addGroup(gr.start, gr.count, gr.materialIndex);
  w.setDrawRange(g.drawRange.start, g.drawRange.count);
  w.boundingSphere = g.boundingSphere;
  w.boundingBox = g.boundingBox;
  w.userData = g.userData;
  return w;
}

/**
 * A built map for one more renderer, sharing its vertex buffers (made and merged once, kept for every
 * stretch of a session: lib/replay3d builtFor). Each viewer has its own WebGL context and so its own
 * uploads; with its own geometry objects, a viewer letting go of its copy frees only its uploads, never
 * another's. The map passed in is merged first (if it wasn't) and never drawn itself. `groundY`: the
 * copy's (the plane it is shown from).
 */
export function shareBuilt(built: BuiltScene, groundY = built.groundY): BuiltScene {
  const blocks = mergedBlocks(built);
  const copy: BuiltScene = {
    ...built,
    groundY,
    opaque: sameBuffers(built.opaque),
    alpha: sameBuffers(built.alpha),
    chunks: built.chunks.map((c) => ({ ...c, opaque: sameBuffers(c.opaque), alpha: sameBuffers(c.alpha), decal: sameBuffers(c.decal), decalAlpha: sameBuffers(c.decalAlpha) })),
  };
  blocksOf.set(
    copy,
    blocks.map((b) => ({ ...b, opaque: sameBuffers(b.opaque), decal: sameBuffers(b.decal) })),
  );
  return copy;
}

/** Bytes of vertex data a built map holds (merged), what keeping it costs (and, per viewer showing it, its GPU copy). */
export function builtBytes(built: BuiltScene): number {
  const of = (g: THREE.BufferGeometry | null) => {
    if (!g) return 0;
    let n = g.index?.array.byteLength ?? 0;
    for (const a of Object.values(g.attributes)) n += (a as THREE.BufferAttribute).array.byteLength;
    return n;
  };
  let n = 0;
  for (const b of mergedBlocks(built)) n += of(b.opaque) + of(b.decal);
  for (const c of built.chunks) n += of(c.alpha) + of(c.decalAlpha);
  return n;
}

/** Lets go of a map that will not be shown (built ahead, then passed by): its geometry, merged or not, leaves the GPU. */
export function disposeBuilt(built: BuiltScene): void {
  merging.delete(built);
  for (const b of blocksOf.get(built) ?? []) for (const g of [b.opaque, b.decal]) g?.dispose();
  blocksOf.delete(built);
  for (const c of built.chunks) for (const g of [c.opaque, c.alpha, c.decal, c.decalAlpha]) g?.dispose();
}

export class ReplayRenderer {
  readonly renderer: THREE.WebGLRenderer;
  readonly scene = new THREE.Scene();
  readonly camera: THREE.PerspectiveCamera;
  readonly controls: OrbitControls;
  private map: BuiltScene | null = null;
  private tex: TextureArray | null = null;
  private mats: ReturnType<typeof sceneMaterials> | null = null;
  private textures: TextureLoader | null = null;
  private mapGroup = new THREE.Group();
  /** Of each map being sent to the GPU ahead (warmMap), how many of its meshes (blocks, then see-through chunks) are there. */
  private warmed = new WeakMap<BuiltScene, number>();
  private warmTarget: THREE.WebGLRenderTarget | null = null;
  private readonly warmScene = new THREE.Scene();
  readonly actors = new Map<string, ActorHandle>();
  private frame = 0;
  /** Not drawn while set (a view built ahead, off screen): the loop keeps running but draws nothing. */
  paused = false;
  /**
   * The viewer's own picture (components/spectate/usePicture, lib/spectate/pictureRules): a share of the
   * screen's pixel ratio to draw at (1: all of it; the pace loop works under it), and a frame rate cap
   * (0: none). Only this browser's drawing; the recording and every other viewer are untouched.
   */
  renderScale = 1;
  maxFps = 0;
  /**
   * The mean frame time (ms) of the last pace check, frames a second drawn then (0 before the first), the
   * frame cap's own frame time, and the mean time a frame's drawing took on the page's thread (its work,
   * apart from waiting for the screen). `n` counts the checks.
   */
  readonly pacing = { meanMs: 0, fps: 0, capMs: 0, workMs: 0, n: 0 };

  /** Draws at most `fps` frames a second from now on (0: as many as the screen shows, up to the client's). */
  setMaxFps(fps: number): void {
    this.maxFps = Number.isFinite(fps) && fps > 0 ? Math.min(240, fps) : 0;
  }

  /**
   * The client's own frame rate (playback sets it: the recording's FPS when it says, else CLIENT_FPS).
   * Nothing the client showed changes between its frames, so frames drawn faster only repeat the work.
   * 0: no cap of its own.
   */
  clientFps = CLIENT_FPS;

  /** Frames a second drawn at most now (0: no cap). */
  frameCap(): number {
    const own = this.clientFps > 0 ? this.clientFps : 0;
    if (this.maxFps > 0) return own > 0 ? Math.min(own, this.maxFps) : this.maxFps;
    return own;
  }

  /** Draws at `scale` of the screen's pixel ratio from now on (the viewer's Plain or Light picture). */
  setRenderScale(scale: number): void {
    const s = Math.max(0.25, Math.min(1, Number.isFinite(scale) ? scale : 1));
    if (s === this.renderScale) return;
    this.renderScale = s;
    this.renderer.setPixelRatio(this.topRatio());
    this.fit();
  }

  /**
   * The client's game view (its viewport, in game pixels) the canvas shows now, when the recording says
   * (playback sets it each frame): what a native picture draws at.
   */
  gameView: GameView | null = null;
  /** Drawn at the game's own pixels (setNativeView): the client's view size, never past the screen's. */
  private nativeView = false;

  /**
   * Draws the scene at the game's own pixels from now on (the viewer's Light picture): the canvas's
   * drawing buffer as big as the client's game view where the canvas shows it bigger (the page stretches
   * it), as the client itself drew that view; the screen's pixels where it shows it smaller.
   */
  setNativeView(on: boolean): void {
    if (on === this.nativeView) return;
    this.nativeView = on;
    this.renderer.setPixelRatio(this.topRatio());
    this.fit();
  }

  /** The pixel ratio the picture draws at, at most (the pace loop works under it). */
  private topRatio(): number {
    const screen = livePixelRatio();
    const gv = this.nativeView ? this.gameView : null;
    if (gv && gv.width > 0 && gv.height > 0) {
      const s = viewPixelScale(gv, this.canvas.clientHeight || 450, this.canvas.clientWidth || 800);
      if (s > 0) return Math.min(screen, 1 / s);
    }
    return screen * this.renderScale;
  }

  /** Stops drawing (a view off screen), or starts again; drawn once first, so its models are on the GPU when it shows. */
  setPaused(on: boolean): void {
    if (on && !this.paused) this.renderOnce();
    this.paused = on;
  }
  private resize: ResizeObserver | null = null;
  /** The draw distance (tiles around where the camera looks; Infinity for all). */
  readonly culling: CullingState = { distance: DRAW_DISTANCE };
  /** Called every animation frame before drawing (playback.ts advances the replay here). */
  readonly beforeRender = new Set<(now: number) => void>();
  /** Called every frame once the camera has its final place for that frame (2D overlays project here). */
  readonly afterCamera = new Set<(now: number) => void>();
  /** Run before any draw of the scene with `camera` (the live view's, or a studio/export camera). */
  readonly beforeDraw = new Set<(camera: THREE.Camera) => void>();

  constructor(readonly canvas: HTMLCanvasElement) {
    // The fast GPU where there are two (a laptop's, or Discord's app, would otherwise pick the low-power one).
    // The canvas's own multisampling where the picture starts at Full (canvasAntialias); else none, and
    // draw() multisamples through a target as many times as the picture calls for (CANVAS_SAMPLES as the
    // canvas did, more for the player's MSAA, none at Plain).
    this.canvasAa = canvasAntialias();
    this.renderer = new THREE.WebGLRenderer({ canvas, antialias: this.canvasAa, preserveDrawingBuffer: true, stencil: true, powerPreference: 'high-performance' });
    this.renderer.setPixelRatio(livePixelRatio());
    // The client clears the game view to black: every void (round a raid room, past the draw distance) is black.
    this.scene.background = new THREE.Color(VOID_COLOUR);
    this.camera = new THREE.PerspectiveCamera(45, 1, 0.1, 500);
    this.camera.position.set(10, 12, 14);
    this.controls = new OrbitControls(this.camera, canvas);
    this.controls.enableDamping = true;
    this.controls.maxPolarAngle = Math.PI * 0.49;
    this.controls.minDistance = 2;
    this.controls.maxDistance = 80;
    this.scene.add(this.mapGroup);
    // Before every draw (live, studio or export): the texture filtering the recording calls for.
    this.beforeDraw.add(() => this.applyTextureFiltering());
    this.scene.onBeforeRender = createCuller({
      state: this.culling,
      mapGroup: this.mapGroup,
      actorRoots: () => [...this.actors.values()].map((a) => a.root),
      map: () => this.map,
      mats: () => this.mats,
    });
    this.fit();
    this.resize = new ResizeObserver(() => this.fit());
    this.resize.observe(canvas);
  }

  private fit(): void {
    const w = this.canvas.clientWidth || 800;
    const h = this.canvas.clientHeight || 450;
    this.renderer.setSize(w, h, false);
    this.camera.aspect = w / h;
    this.camera.updateProjectionMatrix();
  }

  /** The map (terrain + locs) and the textures every later model is drawn with. */
  setMap(built: BuiltScene, tex: TextureArray, textures: TextureLoader): void {
    this.tex = tex;
    this.filterLevel = DEFAULT_ANISOTROPIC;
    this.textures = textures;
    this.mats = sceneMaterials(tex);
    this.replaceMap(built);
  }

  /** Hides the map (a stretch with no map of its own) or shows it again; actors still draw. */
  setMapShown(shown: boolean): void {
    this.mapGroup.visible = shown;
  }

  /** Another map in the same place (an instance rebuilt), drawn with the textures and materials set. */
  replaceMap(built: BuiltScene): void {
    if (!this.mats) throw new Error('setMap first');
    this.map = built;
    disposeObject(this.mapGroup);
    this.mapGroup.clear();
    // Opaque terrain and locs (and their decals) merged a block of chunks at a time, per level: a few
    // dozen draws instead of hundreds. See-through meshes stay per chunk (they are sorted by distance).
    for (const b of mergedBlocks(built)) {
      const g = new THREE.Group();
      g.userData.chunk = { x: b.x, z: b.z, level: b.level, radius: b.radius };
      // Each drawn a run of its chunks at a time, leaving out those the draw distance or the view has
      // no pixel of (culling.ts); the whole mesh stays for rays (groundHit, clickHit, blocked).
      const meshes = this.blockMeshes(b);
      for (const m of meshes) for (const x of partedMeshes(m, m.material === this.mats.decal ? b.decalParts : b.opaqueParts)) g.add(x);
      if (g.children.length) this.mapGroup.add(g);
    }
    for (const c of built.chunks) {
      if (!c.alpha && !c.decalAlpha) continue;
      // A chunk's meshes sit in one group the draw distance shows or hides (culling.ts).
      const g = new THREE.Group();
      g.userData.chunk = { x: c.centerX, z: -c.centerY, level: c.level };
      for (const m of this.alphaMeshes(c)) g.add(m);
      this.mapGroup.add(g);
    }
    // The map never moves: its matrices are worked out once, not again for every object every frame.
    this.mapGroup.traverse((o) => {
      o.updateMatrix();
      o.matrixAutoUpdate = false;
    });
    this.mapGroup.matrixWorldNeedsUpdate = true;
  }

  /** A merged block's meshes (opaque, decal), as replaceMap draws them. */
  private blockMeshes(b: MapBlock): THREE.Mesh[] {
    const mats = this.mats!;
    const out: THREE.Mesh[] = [];
    if (b.opaque) out.push(Object.assign(new THREE.Mesh(b.opaque, mats.opaque), { renderOrder: RENDER_ORDER_MAP }));
    if (b.decal) out.push(Object.assign(new THREE.Mesh(b.decal, mats.decal), { renderOrder: RENDER_ORDER_DECAL }));
    return out;
  }

  /** A chunk's see-through meshes (kept per chunk: they are sorted by distance). */
  private alphaMeshes(c: BuiltScene['chunks'][number]): THREE.Mesh[] {
    const mats = this.mats!;
    const out: THREE.Mesh[] = [];
    if (c.alpha) out.push(Object.assign(new THREE.Mesh(c.alpha, mats.alpha), { renderOrder: 1 }));
    if (c.decalAlpha) out.push(Object.assign(new THREE.Mesh(c.decalAlpha, mats.decalAlpha), { renderOrder: 1 }));
    return out;
  }

  /**
   * Readies a map for replaceMap before it is shown, a piece at a time until `until`
   * (performance.now()): true once it is all done. First its blocks are merged (mergedBlocks, one
   * block a step), then each mesh replaceMap will draw (the blocks', then each chunk's see-through
   * ones) goes to the GPU: drawn once with nothing to draw (no vertices, into a 1x1 target), which is
   * when the renderer uploads its buffers and sets up how they are read. replaceMap's meshes share
   * that geometry, so they draw at once.
   */
  warmMap(built: BuiltScene, until: number): boolean {
    if (!this.mats) return true;
    if (!blocksOf.has(built)) {
      let steps = merging.get(built);
      if (!steps) merging.set(built, (steps = mergedBlocksSteps(built)));
      for (;;) {
        if (steps.next().done) break;
        if (performance.now() >= until) return false;
      }
    }
    const blocks = blocksOf.get(built)!;
    const see = built.chunks.filter((c) => c.alpha || c.decalAlpha);
    const total = blocks.length + see.length;
    let i = this.warmed.get(built) ?? 0;
    if (i >= total) return true;
    if (!this.warmTarget) {
      this.warmTarget = new THREE.WebGLRenderTarget(1, 1);
      // Drawn as for the canvas (a render target's own colour space would make the renderer build other shaders).
      this.warmTarget.texture.colorSpace = this.renderer.outputColorSpace;
    }
    const before = this.renderer.getRenderTarget();
    this.renderer.setRenderTarget(this.warmTarget);
    try {
      do {
        const meshes = i < blocks.length ? this.blockMeshes(blocks[i]) : this.alphaMeshes(see[i - blocks.length]);
        i++;
        const counts = meshes.map((m) => m.geometry.drawRange.count);
        for (const m of meshes) {
          m.frustumCulled = false;
          m.geometry.drawRange.count = 0;
          this.warmScene.add(m);
        }
        try {
          this.renderer.render(this.warmScene, this.camera);
        } finally {
          meshes.forEach((m, k) => (m.geometry.drawRange.count = counts[k]));
          this.warmScene.clear();
        }
      } while (i < total && performance.now() < until);
    } finally {
      this.renderer.setRenderTarget(before);
      this.warmed.set(built, i);
    }
    return i >= total;
  }

  /**
   * Sends everything else in the scene (actors, their spot animations, projectiles, the map's moving
   * locs) to the GPU ahead, a few meshes at a time until `until` (performance.now()), as warmMap does
   * for the map: true once all are. For a view built behind the one playing, so its first draw (and
   * the switch to it) uploads nothing.
   */
  warmRest(until: number): boolean {
    if (!this.mats) return true;
    const todo: THREE.Mesh[] = [];
    this.scene.traverse((o) => {
      if (o === this.mapGroup) return;
      if (o instanceof THREE.Mesh && !this.warmedGeos.has(o.geometry) && !isInMap(o, this.mapGroup)) todo.push(o);
    });
    if (!todo.length) return true;
    if (!this.warmTarget) {
      this.warmTarget = new THREE.WebGLRenderTarget(1, 1);
      this.warmTarget.texture.colorSpace = this.renderer.outputColorSpace;
    }
    const before = this.renderer.getRenderTarget();
    this.renderer.setRenderTarget(this.warmTarget);
    let i = 0;
    try {
      do {
        const m = todo[i++];
        this.warmedGeos.add(m.geometry);
        // Drawn alone with nothing to draw (its buffers upload, its shader compiles), where it is.
        const stand = new THREE.Mesh(m.geometry, m.material);
        stand.frustumCulled = false;
        const count = m.geometry.drawRange.count;
        m.geometry.drawRange.count = 0;
        this.warmScene.add(stand);
        try {
          this.renderer.render(this.warmScene, this.camera);
        } finally {
          m.geometry.drawRange.count = count;
          this.warmScene.clear();
        }
      } while (i < todo.length && performance.now() < until);
    } finally {
      this.renderer.setRenderTarget(before);
    }
    return i >= todo.length;
  }
  private readonly warmedGeos = new WeakSet<THREE.BufferGeometry>();

  /** What models are drawn with, for code that builds its own actor meshes (playback's ActorMesh). */
  modelResources(): { textures: TextureLoader; tex: TextureArray; mats: ReturnType<typeof sceneMaterials> } {
    if (!this.tex || !this.mats || !this.textures) throw new Error('setMap first');
    return { textures: this.textures, tex: this.tex, mats: this.mats };
  }

  /** Where a ray (scene units) first meets the map's ground, walls and objects; null if it misses. */
  groundHit(origin: THREE.Vector3, direction: THREE.Vector3): THREE.Vector3 | null {
    const ray = new THREE.Raycaster(origin, direction.clone().normalize(), 0, 400);
    const hit = ray.intersectObject(this.mapGroup, true).find((h) => (h.object as THREE.Mesh).material === this.mats?.opaque);
    return hit ? hit.point.clone() : null;
  }

  /**
   * What a click along a ray (scene units) landed on: the nearest drawn actor's model, else the map's
   * ground, walls and objects. An actor's hit comes with its key and the spot relative to its feet, so a
   * cross on it can move with it. Null if the ray meets nothing.
   */
  clickHit(origin: THREE.Vector3, direction: THREE.Vector3): { at: THREE.Vector3; key?: string; offset?: THREE.Vector3 } | null {
    const ray = new THREE.Raycaster(origin, direction.clone().normalize(), 0, 400);
    let best: { at: THREE.Vector3; key?: string; offset?: THREE.Vector3; d: number } | null = null;
    for (const [key, a] of this.actors) {
      // The model the playback hangs on the actor (its root's meshes), or one set here (body).
      if (!a.root.visible || !a.root.children.length) continue;
      // Posed in place (actorMesh rewrites positions): the bounds three tests the ray against first, as posed now.
      a.root.traverse((o) => {
        if ((o as THREE.Mesh).isMesh) (o as THREE.Mesh).geometry.computeBoundingSphere();
      });
      const h = ray.intersectObject(a.root, true).find((x) => (x.object as THREE.Mesh).isMesh);
      if (h && (!best || h.distance < best.d)) best = { at: h.point.clone(), key, offset: h.point.clone().sub(a.root.position), d: h.distance };
    }
    const ground = ray.intersectObject(this.mapGroup, true).find((h) => (h.object as THREE.Mesh).material === this.mats?.opaque);
    if (ground && (!best || ground.distance < best.d)) return { at: ground.point.clone() };
    return best ? { at: best.at, key: best.key, offset: best.offset } : null;
  }

  /** Whether the map's ground, walls or objects stand between two points (scene units): a camera there would not see the first. */
  blocked(from: { x: number; y: number; z: number }, to: { x: number; y: number; z: number }): boolean {
    const o = new THREE.Vector3(from.x, from.y, from.z);
    const d = new THREE.Vector3(to.x - from.x, to.y - from.y, to.z - from.z);
    const len = d.length();
    if (len < 0.5) return false;
    // A little short of the camera (it may stand right on a wall's face) and clear of the subject's own spot.
    const ray = new THREE.Raycaster(o, d.normalize(), 0.4, len + 0.3);
    return ray.intersectObject(this.mapGroup, true).some((h) => (h.object as THREE.Mesh).material === this.mats?.opaque);
  }

  /** The built map (scene heights, bounds). */
  get builtMap(): BuiltScene | null {
    return this.map;
  }

  /** A model as a standalone object with the map's own materials (`loc`: a loc drawn apart from the map). */
  modelGroup(model: Model, loc = false): THREE.Group | null {
    if (!this.tex || !this.mats || !this.textures) return null;
    return modelObject(model, this.textures, this.tex, this.mats, loc);
  }

  /** The decoded scene and where it lies, once set (for the HUD's minimap). */
  get builtScene(): BuiltScene | null {
    return this.map;
  }

  /** A client point (world 1/128 tile, height `h` with down +) in scene units, off the ground. */
  clientToScene(x: number, y: number, h: number): THREE.Vector3 {
    if (!this.map) throw new Error('setMap first');
    const { bounds } = this.map;
    return new THREE.Vector3((x - bounds.baseX * UNITS_PER_TILE) / UNITS_PER_TILE, -h / UNITS_PER_TILE, -(y - bounds.baseY * UNITS_PER_TILE) / UNITS_PER_TILE);
  }

  /** A replay position (1/128 tile, world) in scene units: [x, groundHeight, z], with three's axes. */
  worldToScene(x: number, y: number, plane: number): THREE.Vector3 {
    if (!this.map) throw new Error('setMap first');
    const { scene, bounds } = this.map;
    const sx = x - bounds.baseX * UNITS_PER_TILE;
    const sz = y - bounds.baseY * UNITS_PER_TILE;
    const tx = sx >> 7;
    const ty = sz >> 7;
    let level = plane;
    // A bridge: the tile's level-1 floor is drawn at level 0, so stand on the level above.
    if (level < 3 && tx >= 0 && ty >= 0 && tx < scene.sizeX && ty < scene.sizeY && (scene.tileRenderFlags[1][tx][ty] & 2) === 2) level++;
    const h = scene.getHeightInterpolated(level, sx, sz);
    return new THREE.Vector3(sx / UNITS_PER_TILE, -h / UNITS_PER_TILE, -sz / UNITS_PER_TILE);
  }

  /** Puts (or replaces) an actor's model. Its placement is kept. */
  setActor(key: string, model: Model | undefined): ActorHandle {
    if (!this.tex || !this.mats || !this.textures) throw new Error('setMap first');
    let a = this.actors.get(key);
    if (!a) {
      a = { root: new THREE.Group(), body: null };
      a.root.name = key;
      this.scene.add(a.root);
      this.actors.set(key, a);
    }
    if (a.body) {
      a.root.remove(a.body);
      disposeObject(a.body);
      a.body = null;
    }
    if (model) {
      a.body = modelObject(model, this.textures, this.tex, this.mats);
      a.root.add(a.body);
    }
    return a;
  }

  /** Moves an actor to a replay position and facing (0 south, 512 west, 1024 north, 1536 east). */
  placeActor(key: string, x: number, y: number, orientation: number, plane: number): void {
    const a = this.actors.get(key);
    if (!a) return;
    a.root.position.copy(this.worldToScene(x, y, plane));
    a.root.rotation.y = (-orientation / ANGLE_UNITS) * Math.PI * 2;
  }

  removeActor(key: string): void {
    const a = this.actors.get(key);
    if (!a) return;
    this.scene.remove(a.root);
    disposeObject(a.root);
    this.actors.delete(key);
  }

  /** Points the orbit camera at a replay position, keeping its current offset. */
  lookAt(x: number, y: number, plane: number): void {
    const target = this.worldToScene(x, y, plane);
    target.y += 1;
    const offset = this.camera.position.clone().sub(this.controls.target);
    this.controls.target.copy(target);
    this.camera.position.copy(target).add(offset);
    this.controls.update();
  }

  /** The texture filtering level the texture array was last set to (it starts at the default). */
  private filterLevel = DEFAULT_ANISOTROPIC;

  /** The player's texture filtering (culling.anisotropic, from their GPU plugin), set when it changes. */
  private applyTextureFiltering(): void {
    const level = this.culling.anisotropic ?? DEFAULT_ANISOTROPIC;
    if (!this.tex || level === this.filterLevel) return;
    this.filterLevel = level;
    setTextureFiltering(this.tex.texture, level, this.renderer.capabilities.getMaxAnisotropy());
  }

  /**
   * The multisampling every frame gets whatever the recording says: CANVAS_SAMPLES, what the canvas's own
   * antialiasing gave (`antialias: true`, 4 in every browser), unless the viewer's picture turns it off
   * (Plain: setBaseSamples(0)).
   */
  private baseSamples = CANVAS_SAMPLES;
  /** Made with the browser's own antialiasing (CANVAS_SAMPLES a pixel, whatever the picture asks). */
  private readonly canvasAa: boolean;
  /** The most samples the loop lets the player's MSAA have: halved while frames run slow at the lowest pixel ratio. */
  private msaaCap = Infinity;

  /** The multisampling every frame gets (0: none; the player's own MSAA past it is culling.msaa's). */
  setBaseSamples(n: number): void {
    this.baseSamples = Math.max(0, Math.min(CANVAS_SAMPLES, Math.trunc(n) || 0));
  }
  private msaa: { rt: THREE.WebGLRenderTarget; scene: THREE.Scene; cam: THREE.OrthographicCamera; mat: THREE.ShaderMaterial } | null = null;
  private readonly size = new THREE.Vector2();
  private readonly clearAs = new THREE.Color();
  private readonly rgb = { r: 0, g: 0, b: 0 };

  /** The recording's MSAA (GPU plugin) the drawn frame gets, within the device's and the loop's caps. */
  private msaaSamples(): number {
    const max = this.renderer.capabilities.maxSamples;
    return Math.min(this.culling.msaa ?? 0, max, this.msaaCap);
  }

  /**
   * The scene through `camera` onto the canvas, multisampled as the picture calls for: drawn into a
   * multisampled target with that many samples (the base CANVAS_SAMPLES, the player's MSAA when more:
   * RuneLite's GPU plugin goes to 16x), resolved, and copied onto the canvas as it is; with none (Plain),
   * straight onto the canvas. `ownMsaa` false: the base samples only (exports, which drew with the
   * canvas's own antialiasing).
   */
  drawScene(camera: THREE.Camera, ownMsaa = true): void {
    this.draw(camera, ownMsaa);
  }

  private draw(camera: THREE.Camera, ownMsaa = true): void {
    const samples = Math.min(Math.max(this.baseSamples, ownMsaa ? this.msaaSamples() : 0), this.renderer.capabilities.maxSamples);
    // No more than the canvas's own gives: straight onto it (a target would only add the copy's cost).
    if (samples <= 0 || (this.canvasAa && samples <= CANVAS_SAMPLES)) {
      if (this.msaa) this.dropMsaa();
      this.renderer.render(this.scene, camera);
      return;
    }
    this.renderer.getDrawingBufferSize(this.size);
    const w = Math.max(1, this.size.x);
    const h = Math.max(1, this.size.y);
    if (!this.msaa || this.msaa.rt.samples !== samples) {
      this.dropMsaa();
      // With a stencil, as the canvas has: floor decorations stay under actors and scenery keeps its
      // paint order with them by stencil marks (materials.ts), which a target without one would drop.
      const rt = new THREE.WebGLRenderTarget(w, h, { samples, depthBuffer: true, stencilBuffer: true, minFilter: THREE.NearestFilter, magFilter: THREE.NearestFilter, generateMipmaps: false });
      const mat = new THREE.ShaderMaterial({
        uniforms: { map: { value: rt.texture } },
        vertexShader: 'varying vec2 vUv; void main() { vUv = uv; gl_Position = vec4(position.xy, 0.0, 1.0); }',
        // Copied as it is: the scene's shaders already wrote the colours the canvas shows.
        fragmentShader: 'uniform sampler2D map; varying vec2 vUv; void main() { gl_FragColor = texture2D(map, vUv); }',
        depthTest: false,
        depthWrite: false,
      });
      const scene = new THREE.Scene();
      const quad = new THREE.Mesh(new THREE.PlaneGeometry(2, 2), mat);
      quad.frustumCulled = false;
      scene.add(quad);
      this.msaa = { rt, scene, cam: new THREE.OrthographicCamera(-1, 1, 1, -1, 0, 1), mat };
    } else if (this.msaa.rt.width !== w || this.msaa.rt.height !== h) this.msaa.rt.setSize(w, h);
    const { rt } = this.msaa;
    // three clears a target in its working (linear) colours and the canvas in sRGB: the background is
    // given as its sRGB values, so the copy shows the colour the canvas would have cleared to.
    const bg = this.scene.background;
    if (bg instanceof THREE.Color) {
      bg.getRGB(this.rgb, THREE.SRGBColorSpace);
      this.scene.background = this.clearAs.setRGB(this.rgb.r, this.rgb.g, this.rgb.b, THREE.LinearSRGBColorSpace);
    }
    this.renderer.setRenderTarget(rt);
    try {
      this.renderer.render(this.scene, camera);
    } finally {
      this.renderer.setRenderTarget(null);
      this.scene.background = bg;
    }
    this.renderer.render(this.msaa.scene, this.msaa.cam);
  }

  private dropMsaa(): void {
    if (!this.msaa) return;
    this.msaa.rt.dispose();
    this.msaa.mat.dispose();
    this.msaa.scene.traverse((o) => {
      if (o instanceof THREE.Mesh) o.geometry.dispose();
    });
    this.msaa = null;
  }

  renderOnce(now = performance.now()): void {
    for (const f of this.beforeRender) f(now);
    // Only while the orbit controls drive the camera: switched off, something else placed it this frame
    // (the player's recorded camera, a studio shot), and their update would turn it to face their
    // target and pull it within their distance limits.
    if (this.controls.enabled) this.controls.update();
    this.camera.updateMatrixWorld();
    for (const f of this.afterCamera) f(now);
    for (const f of this.beforeDraw) f(this.camera);
    this.draw(this.camera);
  }

  start(): void {
    // Pixel ratio by pace: frames slow for a whole check step it down; three fast checks in a row
    // step it back up, never above where it last ran slow (so it settles instead of see-sawing).
    let last = 0;
    let sum = 0;
    let count = 0;
    let hitchSum = 0;
    let hitches = 0;
    let work = 0;
    let worked = 0;
    let fastChecks = 0;
    let ceiling = livePixelRatio();
    /** When the next frame is due under the frame cap (0: none yet). */
    let drawnAt = 0;
    const pace = (now: number) => {
      // Not while an export drives the renderer (it sets its own size on the instance).
      if (Object.hasOwn(this, 'renderOnce') || document.hidden) {
        last = 0;
        return;
      }
      if (last) {
        const ms = Math.min(250, now - last);
        if (ms >= HITCH_MS) {
          hitchSum += ms;
          hitches++;
        } else {
          sum += ms;
          count++;
        }
      }
      last = now;
      const n = count + hitches;
      if (n < PACE_FRAMES && (n < PACE_MIN_FRAMES || sum + hitchSum < PACE_MAX_MS)) return;
      const mean = paceMean(sum, count, hitchSum, hitches);
      sum = count = hitchSum = hitches = 0;
      this.pacing.workMs = worked ? work / worked : 0;
      this.pacing.n++;
      work = worked = 0;
      this.pacing.meanMs = mean;
      this.pacing.fps = mean > 0 ? 1000 / mean : 0;
      this.pacing.capMs = this.frameCap() > 0 ? 1000 / this.frameCap() : 0;
      // A frame cap makes every frame long on purpose: only time past it counts as slow.
      const slowMs = Math.max(SLOW_FRAME_MS, this.pacing.capMs * 1.2);
      // The viewer's own render scale bounds the ratio (1 leaves it as it was).
      const top = this.topRatio();
      const bottom = Math.min(LIVE_PIXEL_RATIO_MIN, top);
      if (this.nativeView) {
        // The game's own pixels, whatever the pace (Auto steps the picture down instead).
        if (Math.abs(this.renderer.getPixelRatio() - top) > 0.01) {
          this.renderer.setPixelRatio(top);
          this.fit();
        }
        return;
      }
      if (this.renderScale < 1) {
        const ratio = this.renderer.getPixelRatio();
        if (Math.abs(ratio - top) > 0.01 && ratio > top) {
          this.renderer.setPixelRatio(top);
          this.fit();
        }
        if (mean > slowMs && ratio > bottom + 0.01) {
          this.renderer.setPixelRatio(Math.max(bottom, ratio - PIXEL_RATIO_STEP));
          this.fit();
        }
        return;
      }
      const ratio = this.renderer.getPixelRatio();
      // Fast: frames well under FAST_FRAME_MS, or (under a frame cap, which holds every frame to it) at
      // the cap with the drawing's own work a small share of it.
      const fast = mean < FAST_FRAME_MS || (this.pacing.capMs > 0 && mean < this.pacing.capMs * 1.1 && this.pacing.workMs < this.pacing.capMs / 3);
      // Slow at the lowest ratio already, with more MSAA than the base: halve the samples.
      if (mean > SLOW_FRAME_MS && ratio <= LIVE_PIXEL_RATIO_MIN && this.msaaSamples() > this.baseSamples) {
        this.msaaCap = Math.max(this.baseSamples, this.msaaSamples() >> 1);
        fastChecks = 0;
      } else if (mean > SLOW_FRAME_MS && ratio > LIVE_PIXEL_RATIO_MIN) {
        ceiling = ratio - PIXEL_RATIO_STEP;
        this.renderer.setPixelRatio(Math.max(LIVE_PIXEL_RATIO_MIN, ceiling));
        this.fit();
        fastChecks = 0;
      } else if (fast && ratio < Math.min(ceiling, livePixelRatio())) {
        if (++fastChecks >= 3) {
          this.renderer.setPixelRatio(Math.min(ceiling, livePixelRatio(), ratio + PIXEL_RATIO_STEP));
          this.fit();
          fastChecks = 0;
        }
      } else fastChecks = 0;
    };
    const loop = (now: number) => {
      this.frame = requestAnimationFrame(loop);
      if (this.paused) {
        last = 0;
        return;
      }
      // The frame cap: the client's own frame rate, or the viewer's Plain or Light cap when lower (framePace).
      const due = framePace(drawnAt, now, this.frameCap());
      if (due < 0) return;
      drawnAt = due;
      const t0 = performance.now();
      this.renderOnce(now);
      work += performance.now() - t0;
      worked++;
      pace(now);
    };
    loop(performance.now());
  }

  dispose(): void {
    this.dropMsaa();
    cancelAnimationFrame(this.frame);
    this.resize?.disconnect();
    this.controls.dispose();
    disposeObject(this.scene);
    this.tex?.texture.dispose();
    this.warmTarget?.dispose();
    for (const m of Object.values(this.mats ?? {})) m.dispose();
    this.renderer.dispose();
  }
}
