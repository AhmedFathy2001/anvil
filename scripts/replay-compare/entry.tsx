/**
 * The headless page (bundled by run.mts): one Replay3DViewer, bare, at the recorded client size,
 * driven from the runner through window.__rc.
 *   __rc.load(url, w, h)  shows the stretch at `url` (a /win?from=&to= of the session), resolves once its scene is ready
 *   __rc.still(w, h, ms)  the client as drawn at scene ms `ms` (interface, plugin overlays, mouse and clicks), PNG data URL
 *   __rc.actors()         the renderer's actors at the last still: [key, has a model, shown]
 *   __rc.clientOf()       the loaded stretch's recorded client size
 *   __rc.unload()         takes the viewer off the page (its problem watcher sends what it held)
 */
import * as THREE from "three";
import { createRoot } from "react-dom/client";

import Replay3DViewer, { type ViewerScene } from "@/components/Replay3DViewer";
import { clientSize } from "@/lib/replay3d/clientFrame";
import { holdLiveLoop } from "@/lib/replay3d/export/clip";
import { pageFonts } from "@/lib/replay3d/overlay";
import { overlayImagesSettled } from "@/lib/replay3d/overlays";
import { paintSegment } from "@/lib/studio/compose";
import { DEFAULT_LOOK } from "@/lib/studio/effects";
import { sourceOf } from "@/lib/studio/sources";

type StudioSource = Awaited<ReturnType<typeof sourceOf>>;

const root = createRoot(document.getElementById("root")!);
let scene: ViewerScene | null = null;
let source: Promise<StudioSource> | null = null;
let waiting: ((s: ViewerScene) => void) | null = null;
let n = 0;

function load(
  url: string,
  w: number,
  h: number,
): Promise<{ duration: number; ticks: number }> {
  scene = null;
  source = null;
  n++;
  return new Promise((resolve) => {
    waiting = (s) =>
      resolve({ duration: s.playback.duration, ticks: s.playback.ticks });
    root.render(
      <div
        style={{
          width: w,
          height: h,
          position: "relative",
          background: "#000",
        }}
      >
        <Replay3DViewer
          key={n}
          id={0}
          src={url}
          fixture={false}
          bare
          plugins
          autoplay={false}
          shareKey="replay-compare"
          onScene={(s) => {
            if (!s) return;
            scene = s;
            source = sourceOf(s);
            waiting?.(s);
            waiting = null;
          }}
        />
      </div>,
    );
  });
}

/** The renderer's actors at the last still: [key, has a model, shown]. */
let lastActors: [string, boolean, boolean][] = [];

/** Takes the viewer off the page (its problem watcher sends what it collected). */
function unload(): Promise<void> {
  scene = null;
  source = null;
  root.render(null);
  return new Promise((r) => setTimeout(r, 300));
}

/** The client size the loaded stretch was recorded at. */
const clientOf = () => (scene ? clientSize(scene.replay.frames) : null);

async function still(w: number, h: number, ms: number): Promise<string | null> {
  if (!scene || !source) return null;
  const src = await source;
  scene.playback.pause();
  const seg = {
    replayId: 1,
    inMs: 0,
    outMs: scene.playback.duration,
    effects: [],
    look: DEFAULT_LOOK,
    camera: "game",
    hud: true,
    plugins: true,
    transition: "cut",
    label: "compare",
  };
  const out = document.createElement("canvas");
  out.width = w;
  out.height = h;
  const ctx = out.getContext("2d")!;
  const keep = scene.playback.time();
  const undo = holdLiveLoop(src.renderer);
  const camera = new THREE.PerspectiveCamera(45, w / h, 0.1, 500);
  lastActors = [];
  const draw = () => {
    ctx.fillStyle = "#000";
    ctx.fillRect(0, 0, w, h);
    paintSegment(
      ctx,
      w,
      h,
      seg as never,
      src,
      ms,
      pageFonts(),
      camera,
      { canvas: null },
      { mouse: true },
    );
  };
  try {
    draw();
    // Info box images load as they are first asked for (the draw above asked): wait for them, then
    // draw again, else a box first seen at this still comes out without its image. The live player
    // draws every frame and so never waits.
    await overlayImagesSettled();
    draw();
    // The actors the renderer holds at that moment: key, whether it has a model, whether it is shown.
    for (const [key, a] of src.renderer.actors) {
      let shown = a.root.visible;
      for (let p = a.root.parent; p && shown; p = p.parent) shown = p.visible;
      // Playback hangs its meshes under the actor's root (not as the renderer's own body).
      let model = false;
      a.root.traverse((o) => {
        if ((o as THREE.Mesh).isMesh) model = true;
      });
      lastActors.push([key, model, shown]);
    }
    // What a --probe script (run.mts) reads: the scene and renderer as drawn at this still.
    (window as unknown as { __rcAt: unknown }).__rcAt = { scene, renderer: src.renderer, ms, camera, THREE };
  } finally {
    // Left at the still's moment while a --probe reads it (run.mts sets __rcKeep).
    if (!(window as unknown as { __rcKeep?: boolean }).__rcKeep) {
      scene.playback.seek(keep);
      scene.playback.update();
    }
    undo();
  }
  return out.toDataURL("image/png");
}

(window as unknown as { __rc: unknown }).__rc = {
  load,
  still,
  unload,
  clientOf,
  actors: () => lastActors,
};
