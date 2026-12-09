/**
 * Turns a loaded viewer scene (components/Replay3DViewer onScene) into a source the compositor can
 * draw: its hitsplat and interface layers, its viewport camera, and holding its live loop while an
 * export drives the renderer. Client only; load with import().
 */
import type * as THREE from 'three';

import { tickPosition, type Playback, type Replay3D, type Replay3DView, type ReplayCache } from '@/lib/replay3d';
import { holdLiveLoop, type ClipLayer } from '@/lib/replay3d/export';

import type { StudioSource } from './compose';

export interface SceneLike {
  view: Replay3DView;
  replay: Replay3D;
  cache: ReplayCache;
  playback: Playback;
}

/** A compositor source for a scene (the interface layer is built once, only when the replay has one). */
export async function sourceOf(scene: SceneLike): Promise<StudioSource> {
  const { view, replay, cache, playback } = scene;
  const r = view.renderer;
  const hasUi = replay.frames.some((f) => f[5] != null);
  let hudLayer: ClipLayer | null = null;
  if (hasUi) {
    const lib = await import('@/lib/replay3d/hud');
    const assets = new lib.HudAssets(cache, replay.looks);
    const timeline = lib.hudTimeline(replay.frames);
    hudLayer = (ctx, _cam, w, h, ms) => {
      const t = tickPosition(playback, ms);
      // Scaled to the frame's shorter reach so a tall video keeps the side panel to about a third of its width.
      const layout = { width: w, height: h, scale: lib.hudScaleFor(Math.min(h, w * 1.2)), tab: 'inventory' as const, assets };
      lib.drawHud(ctx, lib.hudFrame(timeline, t), layout, t);
    };
  }
  const splats: ClipLayer = (ctx, cam, w, h) => playback.paintOverlay(ctx, cam, w, h);
  const withHud = hudLayer ? [splats, hudLayer] : [splats];
  const without = [splats];
  return {
    renderer: r,
    playback,
    layers: (hud) => (hud ? withHud : without),
    viewportCamera: (): THREE.PerspectiveCamera => {
      // Held, renderOnce only runs the before-render hooks: the playback's and the viewer's camera.
      r.renderOnce(performance.now());
      r.controls.update();
      r.camera.updateMatrixWorld();
      return r.camera;
    },
  };
}

/** Holds every renderer's live loop (pausing their playback); returns the undo. */
export function holdAll(scenes: readonly SceneLike[]): () => void {
  const undo = scenes.map((s) => {
    s.playback.pause();
    return holdLiveLoop(s.view.renderer);
  });
  return () => undo.forEach((u) => u());
}
