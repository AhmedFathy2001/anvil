/**
 * The headless page for scripts/live-perf: the real live watch page's client half (LiveWithLayer →
 * LivePlayer → Replay3DViewer, the rail, the layer), fed by run.mts's stand-in feed and push socket.
 * It records every animation frame's time and the main thread's long tasks into window.__perf.
 */
import { createRoot } from "react-dom/client";

import LiveWithLayer from "@/components/liveLayer/LiveWithLayer";
import type { StreamState } from "@/lib/liveStream";

type Perf = {
  /** Between frames the 3D picture was drawn in (a frame cap skips some animation frames on purpose). */
  frames: number[];
  /** Between animation frames, drawn or not (a gap here is the page's thread held up). */
  ticks: number[];
  long: [number, number][];
  recording: boolean;
  /** Draw calls and triangles drawn while recording (all WebGL contexts on the page's thread). */
  calls: number;
  tris: number;
};
const perf: Perf = { frames: [], ticks: [], long: [], recording: false, calls: 0, tris: 0 };
(window as unknown as { __perf: Perf }).__perf = perf;

// A frame the picture was drawn in: a draw call on a WebGL context (seen by the next animation frame,
// this loop being the page's first, so the intervals are the draws').
let drew = false;
for (const C of [WebGL2RenderingContext, WebGLRenderingContext])
  for (const m of ["drawElements", "drawArrays", "drawElementsInstanced", "drawArraysInstanced"] as const) {
    const proto = C.prototype as unknown as Record<string, (...a: unknown[]) => unknown>;
    const f = proto[m];
    if (typeof f !== "function") continue;
    const counted = m.startsWith("drawElements") ? 1 : 2;
    proto[m] = function (this: unknown, ...a: unknown[]) {
      drew = true;
      if (perf.recording) {
        perf.calls++;
        // TRIANGLES (4): count is a's second argument for drawElements, third for drawArrays.
        if (a[0] === 4) perf.tris += (Number(a[counted]) / 3) * (m.endsWith("Instanced") ? Number(a[m.startsWith("drawElements") ? 4 : 3]) || 1 : 1);
      }
      return f.apply(this, a);
    };
  }
let last = 0;
let lastDraw = 0;
const loop = (now: number) => {
  if (perf.recording && last) perf.ticks.push(now - last);
  last = now;
  if (drew) {
    if (perf.recording && lastDraw) perf.frames.push(now - lastDraw);
    lastDraw = now;
    drew = false;
  }
  requestAnimationFrame(loop);
};
requestAnimationFrame(loop);
try {
  new PerformanceObserver((l) => {
    if (!perf.recording) return;
    for (const e of l.getEntries()) perf.long.push([e.startTime, e.duration]);
  }).observe({ type: "longtask", buffered: false });
} catch {
  // No long task timing here.
}

void fetch("/state")
  .then((r) => r.json())
  .then((initial: StreamState) => {
    createRoot(document.getElementById("root")!).render(
      <LiveWithLayer
        initial={initial}
        signedIn={false}
        clipCount={0}
        host={null}
        who={null}
        channels={[]}
        youtubeVideoId={null}
        notes={[]}
        boards={[]}
      />,
    );
  });
