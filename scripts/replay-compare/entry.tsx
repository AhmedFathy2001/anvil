/**
 * The headless page (bundled by run.mts): one Replay3DViewer, bare, at the recorded client size,
 * driven from the runner through window.__rc.
 *   __rc.load(url, w, h)  shows the stretch at `url` (a /win?from=&to= of the session), resolves once its scene is ready
 *   __rc.still(w, h, ms)  the client as drawn at scene ms `ms` (interface, plugin overlays, mouse and clicks), PNG data URL
 */
import * as THREE from "three";
import { createRoot } from "react-dom/client";

import Replay3DViewer, { type ViewerScene } from "@/components/Replay3DViewer";
import { holdLiveLoop } from "@/lib/replay3d/export/clip";
import { pageFonts } from "@/lib/replay3d/overlay";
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
  try {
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
      new THREE.PerspectiveCamera(45, w / h, 0.1, 500),
      { canvas: null },
      { mouse: true },
    );
  } finally {
    scene.playback.seek(keep);
    scene.playback.update();
    undo();
  }
  return out.toDataURL("image/png");
}

(window as unknown as { __rc: unknown }).__rc = { load, still };
