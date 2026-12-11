/**
 * Turns a loaded viewer scene (components/Replay3DViewer onScene) into a source the compositor can
 * draw: its hitsplat and interface layers, its viewport camera, and holding its live loop while an
 * export drives the renderer. Client only; load with import().
 */
import type * as THREE from 'three';

import { clientFrame, clientSize, gameViews, tickPosition, viewportIn, type Playback, type Replay3D, type Replay3DView, type ReplayCache } from '@/lib/replay3d';
import type { HudWorld } from '@/lib/replay3d/hud';
import { pluginTimeline } from '@/lib/replay3d/overlays/parse';
import { holdLiveLoop, type ClipLayer } from '@/lib/replay3d/export';

import type { StudioSource } from './compose';
import { reelCamera } from './reelCamera';

export interface SceneLike {
  view: Replay3DView;
  replay: Replay3D;
  cache: ReplayCache;
  playback: Playback;
  /** What the HUD's minimap shows now (the viewer's; the export draws it too when given). */
  world?: () => HudWorld | null;
}

/** A compositor source for a scene (the interface layer is built once, only when the replay has one). */
export async function sourceOf(scene: SceneLike): Promise<StudioSource> {
  const { view, replay, cache, playback } = scene;
  const r = view.renderer;
  const hasUi = replay.frames.some((f) => f[5] != null);
  // The client as recorded, fitted whole into every frame (clientFrame.ts): the scene in its game view.
  const client = clientSize(replay.frames);
  const viewport = viewportIn(client, gameViews(replay.frames)[0]);
  const frameOf = (w: number, h: number) => clientFrame(w, h, client, viewport);
  let hudLayer: ((plugins: boolean) => ClipLayer) | null = null;
  let pointerLayer: ClipLayer | null = null;
  if (hasUi) {
    const lib = await import('@/lib/replay3d/hud');
    const assets = new lib.HudAssets(cache, replay.looks);
    const timeline = lib.hudTimeline(replay.frames);
    // What RuneLite's plugins drew on the interface: only with the segment's plugin overlays on.
    const extras = lib.hudExtrasTimeline(replay.frames);
    const plugins = pluginTimeline(replay.frames);
    const settingsAt = (t: number) => plugins?.[Math.max(0, Math.min(plugins.length - 1, Math.floor(t)))]?.settings;
    const cursorAt = (t: number) => settingsAt(t)?.cursor ?? null;
    // The interface at its recorded places on the client, fitted as the scene is (the live view's layout),
    // scaled up as the player's client scaled it (GPU plugin's UI scaling).
    const layoutAt = (w: number, h: number, frame: ReturnType<typeof lib.hudFrame>, t: number) => ({
      ...lib.fitHud(w, h, frame.state.ui?.canvas ?? client),
      tab: 'inventory' as const,
      assets,
      uiScaling: settingsAt(t)?.gpu?.uiScaling,
    });
    const hudOf = (withExtras: boolean): ClipLayer => (ctx, _cam, w, h, ms) => {
      const t = tickPosition(playback, ms);
      const ex = withExtras && extras ? extras[Math.max(0, Math.min(extras.length - 1, Math.floor(t)))] : null;
      const frame = lib.hudFrame(timeline, t);
      // The minimap as the viewer draws it, without the mouse (its own layer).
      const world = scene.world?.() ?? undefined;
      lib.drawHud(ctx, frame, { ...layoutAt(w, h, frame, t), world: world ? { ...world, pointer: null } : undefined, extras: ex, cursor: cursorAt(t) }, t);
    };
    const withExtras = hudOf(true);
    const noExtras = hudOf(false);
    hudLayer = (on) => (on ? withExtras : noExtras);
    // The recorded mouse and click crosses, on the fitted client where the live view puts them, in the cursor the player had picked.
    pointerLayer = (ctx, _cam, w, h, ms) => {
      const pointer = playback.pointer(ms);
      if (!pointer) return;
      const t = tickPosition(playback, ms);
      const frame = lib.hudFrame(timeline, t);
      lib.drawPointer(ctx, frame, { ...layoutAt(w, h, frame, t), world: { map: null, me: null, yaw: 0, dots: [], pointer }, cursor: cursorAt(t) });
    };
  }
  // Hitsplats, health bars and plugin overlays: over the game view, through the camera the scene was drawn with.
  const splats =
    (plugins: boolean, full: boolean): ClipLayer =>
    (ctx, cam, w, h) => {
      const v = full ? { x: 0, y: 0, w, h } : frameOf(w, h).view;
      ctx.save();
      ctx.beginPath();
      ctx.rect(v.x, v.y, v.w, v.h);
      ctx.clip();
      ctx.translate(v.x, v.y);
      playback.paintOverlay(ctx, cam, v.w, v.h, { plugins });
      ctx.restore();
    };
  const withPlugins = splats(true, false);
  const noPlugins = splats(false, false);
  const withPluginsFull = splats(true, true);
  const noPluginsFull = splats(false, true);
  const reel = reelCamera(playback, r);
  return {
    renderer: r,
    playback,
    frameOf,
    reel,
    layers: (hud, o) => {
      // A filled reel frame: the scene edge to edge, no recorded interface or mouse (they belong to the whole client).
      if (o?.fill) return [o.plugins === false ? noPluginsFull : withPluginsFull];
      const out = [o?.plugins === false ? noPlugins : withPlugins];
      if (hud && hudLayer) out.push(hudLayer(o?.plugins !== false));
      if (hud && o?.mouse && pointerLayer) out.push(pointerLayer);
      return out;
    },
    viewportCamera: (): THREE.PerspectiveCamera => {
      // Held, renderOnce only runs the before-render hooks: the playback's and the viewer's camera.
      r.renderOnce(performance.now());
      if (r.controls.enabled) r.controls.update();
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
