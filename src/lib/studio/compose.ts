/**
 * The studio's compositor: draws one finished frame of a clip or a stitched sequence onto a 2D
 * canvas, for the export and for the "see the video" preview alike. Per frame: find the segment and
 * its scene moment (time map), seek that replay's playback, place the camera, draw the 3D scene and
 * its layers (hitsplats, the interface) onto a stage, then lay the stage onto the frame through the
 * punch-in and the colour grade, then captions, letterbox, vignette, the transition's veil and the
 * Anvil branding on top. The renderer itself is untouched: everything here is a 2D post-process over
 * what lib/replay3d draws.
 *
 * Client only (three.js, canvas). Load it with import() from the studio.
 */
import * as THREE from 'three';

import { applyPose, poseAtTime, type CameraPose, type PresetId } from '@/lib/replay3d/camera';
import { encodeFrames, EXPORT_FPS, frameCount, outputSize, renderScene, type Aspect, type ClipLayer, type EncodedClip, type Quality } from '@/lib/replay3d/export';
import { drawOverlay, outputLength, type Branding, type OverlayFonts } from '@/lib/replay3d/overlay';
import type { Playback } from '@/lib/replay3d';
import type { ReplayRenderer } from '@/lib/replay3d/three/ReplayRenderer';

import { drawCaptions, drawGraded, drawLook, drawVeil } from './draw2d';
import { buildTimeMap, captionsAt, sceneAt, zoomAt, zoomRect, type TimeMap } from './effects';
import { segmentLengths, sequenceAt, sequenceLength, type Segment, type SegmentCamera } from './sequence';

type Ctx2D = CanvasRenderingContext2D;

// ── Sources: one loaded replay scene the compositor can draw ──────────────────────────────────

export interface StudioSource {
  renderer: ReplayRenderer;
  playback: Playback;
  /** Hitsplats and health bars, then the interface when `hud` (built by the studio). */
  layers: (hud: boolean) => readonly ClipLayer[];
  /**
   * Runs the viewer's own camera for the moment last applied (its before-render hooks) and returns
   * that camera: the "viewport camera" choice.
   */
  viewportCamera: () => THREE.PerspectiveCamera;
}

/** The camera pose for a segment at scene ms `s`, or null for the viewport camera. */
function presetPose(src: StudioSource, cam: SegmentCamera, seg: Pick<Segment, 'inMs'>, s: number, aspect: number): CameraPose | null {
  if (cam === 'game') return null;
  return poseAtTime([{ id: 'seg', at: seg.inMs, preset: cam as PresetId }], { actorsAt: (ms) => src.playback.actorsAt(ms), subject: 'me', aspect }, s, cam as PresetId);
}

export interface ComposeJob {
  segments: readonly Segment[];
  sources: ReadonlyMap<number, StudioSource>;
  branding: Branding;
  fonts: OverlayFonts;
}

export interface Composer {
  /** Output length, ms: segments plus the end card. */
  readonly length: number;
  /** Length of the segments alone. */
  readonly body: number;
  /** Draws output ms `t` onto ctx (w×h). */
  draw(ctx: Ctx2D, w: number, h: number, t: number): void;
  /** The segment and scene moment at output ms `t` (for progress readouts). */
  where(t: number): { index: number; sceneMs: number };
}

/** A composer for a job: precomputes every segment's time map once. */
export function makeComposer(job: ComposeJob): Composer {
  const maps: TimeMap[] = job.segments.map((s) => buildTimeMap(s));
  const lengths = segmentLengths(job.segments);
  const transitions = job.segments.map((s) => s.transition);
  const body = sequenceLength(lengths);
  const length = outputLength(body, job.branding);
  const camera = new THREE.PerspectiveCamera(45, 16 / 9, 0.1, 500);
  let stage: HTMLCanvasElement | null = null;

  const where = (t: number) => {
    const at = sequenceAt(lengths, transitions, Math.min(t, Math.max(0, body - 1)));
    const map = maps[at.index];
    return { index: at.index, sceneMs: map ? sceneAt(map, at.local).sceneMs : 0, veil: at };
  };

  return {
    length,
    body,
    where: (t) => {
      const w = where(t);
      return { index: w.index, sceneMs: w.sceneMs };
    },
    draw(ctx, w, h, t) {
      const { index, sceneMs, veil } = where(t);
      const seg = job.segments[index];
      const src = seg && job.sources.get(seg.replayId);
      ctx.fillStyle = '#000';
      ctx.fillRect(0, 0, w, h);
      if (!seg || !src) return;
      stage ??= document.createElement('canvas');
      if (stage.width !== w || stage.height !== h) {
        stage.width = w;
        stage.height = h;
      }
      const sctx = stage.getContext('2d');
      if (!sctx) return;

      src.playback.seek(sceneMs);
      src.playback.update();
      const pose = presetPose(src, seg.camera, seg, sceneMs, w / h);
      if (pose) applyPose(camera, pose);
      else {
        const vc = src.viewportCamera();
        camera.position.copy(vc.position);
        camera.quaternion.copy(vc.quaternion);
        camera.fov = vc.fov;
        camera.updateProjectionMatrix();
      }
      const gl = renderScene(src.renderer, camera, w, h);
      sctx.drawImage(gl, 0, 0, w, h);
      for (const layer of src.layers(seg.hud)) layer(sctx, camera, w, h, sceneMs);

      drawGraded(ctx, stage, w, h, zoomRect(zoomAt(seg.effects, sceneMs)), seg.look);
      drawCaptions(ctx, w, h, captionsAt(seg.effects, sceneMs), job.fonts, seg.look.letterbox);
      drawLook(ctx, w, h, seg.look);
      if (t < body) drawVeil(ctx, w, h, veil.black, veil.white);
      // The branding runs on the whole output: title over the opening, the end card after the body.
      drawOverlay(ctx, w, h, { t, clipMs: body, inMs: 0, branding: job.branding, fonts: job.fonts, interfaceShown: seg.hud });
    },
  };
}

export interface StudioExport {
  job: ComposeJob;
  aspect: Aspect;
  quality: Quality;
  signal?: AbortSignal;
  onProgress?: (done: number, total: number) => void;
}

/** Renders and encodes a whole job into a video. Hold every source's live loop around this. */
export async function exportStudio(o: StudioExport): Promise<EncodedClip> {
  const { width, height } = outputSize(o.aspect, o.quality);
  const canvas = document.createElement('canvas');
  canvas.width = width;
  canvas.height = height;
  const ctx = canvas.getContext('2d', { alpha: false });
  if (!ctx) throw new Error('No 2D canvas');
  const composer = makeComposer(o.job);
  const fps = EXPORT_FPS;
  const frames = frameCount(composer.length, fps);
  return encodeFrames({
    canvas,
    frames,
    fps,
    signal: o.signal,
    onProgress: o.onProgress,
    draw: (_i, ms) => composer.draw(ctx as CanvasRenderingContext2D, width, height, ms),
  });
}
