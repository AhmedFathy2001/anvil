/**
 * Exporting a directed clip: for each output frame, seek playback to its clip time, put the camera
 * where the shots say, draw the scene at the export size, then the layers (hitsplats, interface),
 * then the branding on top, and hand the
 * frame to the encoder. Deterministic: same shots, same trim, same video.
 */
import * as THREE from 'three';

import { applyPose } from '../camera/three';
import { poseAtTime } from '../camera/shots';
import type { ActorsAt, CameraPose, PresetId, Shot } from '../camera/types';
import { drawOverlay, type OverlayFonts } from '../overlay/draw';
import { outputLength, phaseAt, type Branding, type MomentCard } from '../overlay/timeline';
import { livePixelRatio, type ReplayRenderer } from '../three/ReplayRenderer';
import type { ClientFrame, Rect } from '../clientFrame';
import { encodeFrames, type EncodedClip } from './encode';
import { EXPORT_FPS, frameCount, outputSize, type Aspect, type Quality } from './formats';
import type { PlaybackLike } from './playback';

const size = new THREE.Vector2();

/** Draws the scene with `camera` into the renderer's canvas at w×h (resizing its buffer only when needed). */
export function renderScene(r: ReplayRenderer, camera: THREE.PerspectiveCamera, w: number, h: number): HTMLCanvasElement {
  if (r.renderer.getPixelRatio() !== 1) r.renderer.setPixelRatio(1);
  r.renderer.getSize(size);
  if (size.x !== w || size.y !== h) r.renderer.setSize(w, h, false);
  if (camera.aspect !== w / h) {
    camera.aspect = w / h;
    camera.updateProjectionMatrix();
  }
  camera.updateMatrixWorld();
  for (const f of r.beforeDraw) f(camera);
  // Multisampled as the canvas's own antialiasing did (not the player's MSAA past it).
  r.drawScene(camera, false);
  return r.renderer.domElement;
}

/**
 * The scene through `camera` onto ctx (w×h) inside `view` (the recorded client's game view fitted into
 * the frame, clientFrame.ts), black round it; the whole frame without one.
 */
export function drawSceneIn(ctx: CanvasRenderingContext2D, r: ReplayRenderer, camera: THREE.PerspectiveCamera, w: number, h: number, view?: Rect): void {
  const v = view ?? { x: 0, y: 0, w, h };
  if (view) {
    ctx.fillStyle = '#000';
    ctx.fillRect(0, 0, w, h);
  }
  const gl = renderScene(r, camera, v.w, v.h);
  ctx.drawImage(gl, 0, 0, v.w, v.h, v.x, v.y, v.w, v.h);
}

/** Runs `draw` with ctx clipped to `view` and its origin at the view's corner (hitsplats over the game view). */
export function inView(ctx: CanvasRenderingContext2D, view: Rect, draw: (w: number, h: number) => void): void {
  ctx.save();
  ctx.beginPath();
  ctx.rect(view.x, view.y, view.w, view.h);
  ctx.clip();
  ctx.translate(view.x, view.y);
  draw(view.w, view.h);
  ctx.restore();
}

/**
 * Pauses the viewer's own drawing (and its orbit camera) while the Director draws into the same
 * WebGL canvas. The before-render hooks still run each frame, so the playback clock keeps going.
 * Returns the undo, which also puts the canvas back to its on-page size.
 */
export function holdLiveLoop(r: ReplayRenderer): () => void {
  const target = r as unknown as { renderOnce: (now?: number) => void };
  target.renderOnce = (now = performance.now()) => {
    for (const f of r.beforeRender) f(now);
  };
  return () => {
    delete (target as Partial<typeof target>).renderOnce; // back to the prototype's
    const c = r.renderer.domElement;
    const w = c.clientWidth || 800;
    const h = c.clientHeight || 450;
    r.renderer.setPixelRatio(livePixelRatio());
    r.renderer.setSize(w, h, false);
    r.camera.aspect = w / h;
    r.camera.updateProjectionMatrix();
  };
}

/**
 * A layer drawn over the scene and under the branding (hitsplats, the interface): w×h at scene
 * time `sceneMs`, through `camera`.
 */
export type ClipLayer = (ctx: CanvasRenderingContext2D, camera: THREE.PerspectiveCamera, w: number, h: number, sceneMs: number) => void;

export interface ClipSpec {
  renderer: ReplayRenderer;
  playback: PlaybackLike;
  actorsAt: ActorsAt;
  subject: string;
  /** Saved shots; when empty the whole clip uses `preset`. */
  shots: readonly Shot[];
  preset: PresetId;
  /** Trim, clip ms. */
  inMs: number;
  outMs: number;
  aspect: Aspect;
  quality: Quality;
  branding: Branding;
  moments?: readonly MomentCard[];
  fonts?: OverlayFonts;
  /** Drawn in order between the scene and the branding. */
  layers?: readonly ClipLayer[];
  /** One of the layers is the player's interface (the corner mark moves clear of it). */
  interfaceShown?: boolean;
  /** The recorded client fitted into a w×h frame: the scene is drawn into its game view (clientFrame.ts). */
  frame?: (w: number, h: number) => ClientFrame;
  /** The player's own recorded camera at a moment (the "Your view" preset). */
  eyeAt?: (ms: number) => CameraPose | null;
}

/** Output length (trim plus end card), ms. */
export const clipOutputMs = (s: Pick<ClipSpec, 'inMs' | 'outMs' | 'branding'>) => outputLength(Math.max(0, s.outMs - s.inMs), s.branding);

/** Draws output time `t` of a clip onto a 2D canvas of w×h. */
export async function drawClipFrame(spec: ClipSpec, ctx: CanvasRenderingContext2D, camera: THREE.PerspectiveCamera, w: number, h: number, t: number): Promise<void> {
  const clipMs = Math.max(0, spec.outMs - spec.inMs);
  const ph = phaseAt(t, clipMs, spec.branding);
  const at = spec.inMs + ph.sceneMs;
  await spec.playback.seek(at);
  // No saved shots: the one preset runs from the in-point.
  const shots = spec.shots.length ? spec.shots : [{ id: 'all', at: spec.inMs, preset: spec.preset }];
  const view = spec.frame?.(w, h).view;
  const pose = poseAtTime(shots, { actorsAt: spec.actorsAt, subject: spec.subject, aspect: view ? view.w / view.h : w / h, eyeAt: spec.eyeAt }, at, spec.preset);
  applyPose(camera, pose);
  drawSceneIn(ctx, spec.renderer, camera, w, h, view);
  for (const layer of spec.layers ?? []) layer(ctx, camera, w, h, at);
  drawOverlay(ctx, w, h, { t, clipMs, inMs: spec.inMs, branding: spec.branding, moments: spec.moments, fonts: spec.fonts, interfaceShown: spec.interfaceShown });
}

export interface ExportRun {
  signal?: AbortSignal;
  onProgress?: (done: number, total: number) => void;
  forceFallback?: boolean;
}

/** Renders and encodes the whole clip. Hold the live loop (holdLiveLoop) around this. */
export async function exportClip(spec: ClipSpec, run: ExportRun = {}): Promise<EncodedClip> {
  const { width, height } = outputSize(spec.aspect, spec.quality);
  const canvas = document.createElement('canvas');
  canvas.width = width;
  canvas.height = height;
  const ctx = canvas.getContext('2d', { alpha: false });
  if (!ctx) throw new Error('No 2D canvas');
  const camera = new THREE.PerspectiveCamera(45, width / height, 0.1, 500);
  const frames = frameCount(clipOutputMs(spec), EXPORT_FPS);
  return encodeFrames({
    canvas,
    frames,
    fps: EXPORT_FPS,
    signal: run.signal,
    onProgress: run.onProgress,
    forceFallback: run.forceFallback,
    draw: (_i, ms) => drawClipFrame(spec, ctx, camera, width, height, ms),
  });
}
