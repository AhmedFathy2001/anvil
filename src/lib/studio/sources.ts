/**
 * Turns a loaded viewer scene (components/Replay3DViewer onScene) into a source the compositor can
 * draw: its hitsplat and interface layers, its viewport camera, and holding its live loop while an
 * export drives the renderer. Client only; load with import().
 */
import type * as THREE from 'three';

import { clientFrame, clientSize, freePointer, gameViews, tickPosition, viewportIn, type Playback, type Replay3D, type Replay3DView, type ReplayCache } from '@/lib/replay3d';
import { hpHudTimeline } from '@/lib/replay3d/overlays/health';
import type { HudWorld } from '@/lib/replay3d/hud';
import { pluginTimeline } from '@/lib/replay3d/overlays/parse';
import { holdLiveLoop, type ClipLayer } from '@/lib/replay3d/export';

import type { StudioSource } from './compose';
import { drawCompactHud } from './compactHud';
import { reelCamera, type ReelCamera } from './reelCamera';
import { npcSizes } from './shotContext';

export interface SceneLike {
  view: Replay3DView;
  replay: Replay3D;
  cache: ReplayCache;
  playback: Playback;
  /** What the HUD's minimap shows now (the viewer's; the export draws it too when given). */
  world?: () => HudWorld | null;
}

/** What the studio draws for the world and the player under its own cameras: click crosses where they landed, and the compact interface. */
export interface SceneMarks {
  /** The recorded click crosses at their spots in the world, seen through `camera` (full: the scene fills the frame; else it sits in the fitted client's view). */
  crosses: (full: boolean) => ClipLayer;
  /** The compact interface (orbs and the boss's bar), laid out for the frame. */
  compact: ClipLayer;
}

type HudLib = typeof import('@/lib/replay3d/hud');

function buildMarks(scene: SceneLike, reel: ReelCamera, lib: HudLib, assets: InstanceType<HudLib['HudAssets']>, timeline: ReturnType<HudLib['hudTimeline']>): SceneMarks {
  const { view, replay, playback } = scene;
  const r = view.renderer;
  const client = clientSize(replay.frames);
  const cv = viewportIn(client, gameViews(replay.frames)[0]);
  const spots = new Map<string, ReturnType<typeof import('@/lib/replay3d').clickSpot>>();
  const boss = hpHudTimeline(replay.frames);
  const crosses =
    (full: boolean): ClipLayer =>
    (ctx, cam, w, h, ms) => {
      const p = playback.pointer(ms);
      if (!p?.crosses.length) return;
      const v = full ? { x: 0, y: 0, w, h } : clientFrame(w, h, client, cv).view;
      const seen = freePointer(p, ms, cam, { eyeAt: (t) => reel.eyeAt(t), hit: (o, d) => r.clickHit(o, d), actorAt: (k) => r.actors.get(k)?.root.position ?? null, view: cv }, spots);
      if (!seen?.crosses.length) return;
      // Back from the client's view to this frame's, and drawn about as big as the fitted client would show them.
      const k = Math.max(1, Math.min(v.w / cv.w, v.h / cv.h));
      const at = seen.crosses.map((c) => ({ ...c, x: (v.x + ((c.x - cv.x) / cv.w) * v.w) / k, y: (v.y + ((c.y - cv.y) / cv.h) * v.h) / k }));
      const frame = lib.hudFrame(timeline, tickPosition(playback, ms));
      ctx.save();
      ctx.beginPath();
      ctx.rect(v.x, v.y, v.w, v.h);
      ctx.clip();
      lib.drawPointer(ctx, frame, { ...lib.fitHud(w, h, [w / k, h / k]), tab: 'inventory' as const, assets, world: { map: null, me: null, yaw: 0, dots: [], pointer: { x: -1, y: -1, crosses: at } }, cursor: null });
      ctx.restore();
    };
  const compact: ClipLayer = (ctx, _cam, w, h, ms) => {
    const t = tickPosition(playback, ms);
    const st = lib.hudFrame(timeline, t).state;
    drawCompactHud(ctx, w, h, { orbs: st.orbs, boss: boss[Math.max(0, Math.min(boss.length - 1, Math.floor(t)))] ?? null });
  };
  return { crosses, compact };
}

/** The marks for a scene on its own (the studio's preview); null when the replay has no interface data. */
export async function marksOf(scene: SceneLike, reel: ReelCamera): Promise<SceneMarks | null> {
  if (!scene.replay.frames.some((f) => f[5] != null)) return null;
  const lib = await import('@/lib/replay3d/hud');
  return buildMarks(scene, reel, lib, new lib.HudAssets(scene.cache, scene.replay.looks), lib.hudTimeline(scene.replay.frames));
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
  const reel = reelCamera(playback, r);
  let marks: SceneMarks | null = null;
  let hudLayer: ((plugins: boolean, hidden: ReadonlySet<string> | undefined) => ClipLayer) | null = null;
  let pointerLayer: ClipLayer | null = null;
  if (hasUi) {
    const lib = await import('@/lib/replay3d/hud');
    const assets = new lib.HudAssets(cache, replay.looks);
    const timeline = lib.hudTimeline(replay.frames);
    marks = buildMarks(scene, reel, lib, assets, timeline);
    // What RuneLite's plugins drew on the interface: only with the segment's plugin overlays on.
    const extras = lib.hudExtrasTimeline(replay.frames);
    const plugins = pluginTimeline(replay.frames);
    const settingsAt = (t: number) => plugins?.[Math.max(0, Math.min(plugins.length - 1, Math.floor(t)))]?.settings;
    const cursorAt = (t: number, hidden?: ReadonlySet<string>) => (hidden?.has('customcursor') ? null : (settingsAt(t)?.cursor ?? null));
    // The interface at its recorded places on the client, fitted as the scene is (the live view's layout),
    // scaled up as the player's client scaled it (GPU plugin's UI scaling).
    const layoutAt = (w: number, h: number, frame: ReturnType<typeof lib.hudFrame>, t: number) => ({
      ...lib.fitHud(w, h, frame.state.ui?.canvas ?? client),
      tab: 'inventory' as const,
      assets,
      uiScaling: settingsAt(t)?.gpu?.uiScaling,
    });
    const hudOf = (withExtras: boolean, hidden?: ReadonlySet<string>): ClipLayer => (ctx, _cam, w, h, ms) => {
      const t = tickPosition(playback, ms);
      const ex = withExtras && extras ? lib.maskExtras(extras[Math.max(0, Math.min(extras.length - 1, Math.floor(t)))], hidden) : null;
      const frame = lib.hudFrame(timeline, t);
      // The minimap as the viewer draws it. The mouse and click crosses are their own layer; the mouse
      // still places the menu, RuneLite's mouse tooltip and a dragged item here.
      const world = scene.world?.() ?? undefined;
      const pointer = playback.pointer(ms);
      lib.drawHud(ctx, frame, { ...layoutAt(w, h, frame, t), world: world ? { ...world, pointer } : undefined, extras: ex, cursor: cursorAt(t, hidden), pointerApart: true }, t);
    };
    const withExtras = hudOf(true);
    const noExtras = hudOf(false);
    hudLayer = (on, hidden) => (!on ? noExtras : hidden?.size ? hudOf(true, hidden) : withExtras);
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
    (plugins: boolean, full: boolean, hidden?: ReadonlySet<string>): ClipLayer =>
    (ctx, cam, w, h) => {
      const v = full ? { x: 0, y: 0, w, h } : frameOf(w, h).view;
      ctx.save();
      ctx.beginPath();
      ctx.rect(v.x, v.y, v.w, v.h);
      ctx.clip();
      ctx.translate(v.x, v.y);
      playback.paintOverlay(ctx, cam, v.w, v.h, { plugins, hidden: hidden ?? new Set() });
      ctx.restore();
    };
  const withPlugins = splats(true, false);
  const noPlugins = splats(false, false);
  const withPluginsFull = splats(true, true);
  const noPluginsFull = splats(false, true);
  return {
    renderer: r,
    playback,
    frameOf,
    reel,
    bulkOf: npcSizes(replay, cache),
    hasUi,
    layers: (hud, o) => {
      // A filled reel frame: the scene edge to edge, no recorded interface or mouse (they belong to the whole client).
      // Under a studio camera (o.own false) the recorded interface and mouse are left out; the click
      // crosses stand where they landed in the world and the compact interface is laid out for the frame.
      // A segment's hidden plugins: its own layers for them (the common case, none hidden, shares the built ones).
      const hid = o?.hidden?.size ? o.hidden : undefined;
      if (hid && o?.plugins !== false) {
        const full = !!o?.fill;
        const out = [splats(true, full, hid)];
        if (o?.fill || o?.own === false) {
          if (o?.mouse && marks) out.push(marks.crosses(!!o.fill));
          if (o?.compact && marks) out.push(marks.compact);
          return out;
        }
        if (hud && hudLayer) out.push(hudLayer(true, hid));
        if (hud && o?.mouse && pointerLayer) out.push(pointerLayer);
        return out;
      }
      if (o?.fill || o?.own === false) {
        const out = [o?.fill ? (o.plugins === false ? noPluginsFull : withPluginsFull) : o?.plugins === false ? noPlugins : withPlugins];
        if (o?.mouse && marks) out.push(marks.crosses(!!o.fill));
        if (o?.compact && marks) out.push(marks.compact);
        return out;
      }
      const out = [o?.plugins === false ? noPlugins : withPlugins];
      if (hud && hudLayer) out.push(hudLayer(o?.plugins !== false, undefined));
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
