/**
 * Turns a loaded viewer scene (components/Replay3DViewer onScene) into a source the compositor can
 * draw: its hitsplat and interface layers, its viewport camera, and holding its live loop while an
 * export drives the renderer. Client only; load with import().
 */
import type * as THREE from 'three';

import { gameViews, tickPosition, type Playback, type Replay3D, type Replay3DView, type ReplayCache } from '@/lib/replay3d';
import { pluginTimeline } from '@/lib/replay3d/overlays/parse';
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
  let hudLayer: ((plugins: boolean) => ClipLayer) | null = null;
  let pointerLayer: ClipLayer | null = null;
  if (hasUi) {
    const lib = await import('@/lib/replay3d/hud');
    const assets = new lib.HudAssets(cache, replay.looks);
    const timeline = lib.hudTimeline(replay.frames);
    // What RuneLite's plugins drew on the interface: only with the segment's plugin overlays on.
    const extras = lib.hudExtrasTimeline(replay.frames);
    const hudOf = (plugins: boolean): ClipLayer => (ctx, _cam, w, h, ms) => {
      const t = tickPosition(playback, ms);
      const ex = plugins && extras ? extras[Math.max(0, Math.min(extras.length - 1, Math.floor(t)))] : null;
      // Scaled to the frame's shorter reach so a tall video keeps the side panel to about a third of its width.
      const layout = { width: w, height: h, scale: lib.hudScaleFor(Math.min(h, w * 1.2)), tab: 'inventory' as const, assets, extras: ex };
      lib.drawHud(ctx, lib.hudFrame(timeline, t), layout, t);
    };
    const withExtras = hudOf(true);
    const noExtras = hudOf(false);
    hudLayer = (plugins) => (plugins ? withExtras : noExtras);
    // The recorded mouse and click crosses, where the live view puts them: over the recorded window
    // fitted into the frame (its whole interface when recorded, else its game view), in the cursor the
    // player had picked.
    const plugins = pluginTimeline(replay.frames);
    const vp = gameViews(replay.frames)[0];
    pointerLayer = (ctx, _cam, w, h, ms) => {
      const pointer = playback.pointer(ms);
      if (!pointer) return;
      const t = tickPosition(playback, ms);
      const frame = lib.hudFrame(timeline, t);
      const size = frame.state.ui?.canvas ?? (vp ? [vp.width, vp.height] : null);
      if (!size) return;
      const k = Math.min(h / size[1], w / size[0]);
      const place = { x: (w - size[0] * k) / 2, y: (h - size[1] * k) / 2 };
      const cursor = plugins?.[Math.max(0, Math.min(plugins.length - 1, Math.floor(t)))]?.settings.cursor ?? null;
      lib.drawPointer(ctx, frame, {
        width: w,
        height: h,
        scale: k,
        tab: 'inventory',
        assets,
        world: { map: null, me: null, yaw: 0, dots: [], pointer },
        // With a recorded interface, points over it move with it as the live view's do.
        ...(frame.state.ui ? { place } : {}),
        mapPoint: (x, y) => [x + place.x / k, y + place.y / k],
        cursor,
      });
    };
  }
  const splats = (plugins: boolean): ClipLayer => (ctx, cam, w, h) => playback.paintOverlay(ctx, cam, w, h, { plugins });
  const withPlugins = splats(true);
  const noPlugins = splats(false);
  return {
    renderer: r,
    playback,
    layers: (hud, o) => {
      const out = [o?.plugins === false ? noPlugins : withPlugins];
      if (hud && hudLayer) out.push(hudLayer(o?.plugins !== false));
      if (hud && o?.mouse && pointerLayer) out.push(pointerLayer);
      return out;
    },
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
