/**
 * Watches a playing replay for rendering problems and sends them, folded, to /api/replays/problems
 * (lib/replayProblemRules). One collector per page view, shared by every viewer on the page (the
 * studio and the session player mount several): each watcher says where its replay is, and a
 * problem is stamped with the place of the one that saw it last.
 *
 * Watched here: what the replay code notes itself (problems.ts noteProblem: models, files, textures,
 * interface pieces, actors with no model), WebGL context loss, a camera that has gone NaN, sustained
 * slow frames (under 10 fps for three 5 s windows in a row while playing and visible), how long the
 * load took and how long seeks take to show. Batches go every 20 s while something is new, and once
 * more when the page is hidden or closed (sendBeacon). At most MAX_BATCHES a page view.
 */
import type * as THREE from 'three';

import {
  areaOf,
  browserFamily,
  deviceClass,
  gpuFamily,
  LOAD_EDGES,
  SEEK_EDGES,
  timeBucket,
  type ProblemClass,
  type ProblemContext,
} from '../replayProblemRules';
import { errorKey, ProblemCollector, setProblemSink, type ProblemPlace } from './problems';

const ENDPOINT = '/api/replays/problems';
const FLUSH_MS = 20_000;
const MAX_BATCHES = 12;
const SLOW_FPS = 10;
const SLOW_WINDOW_MS = 5_000;
const SLOW_WINDOWS = 3;

/** What the watcher reads from a mounted viewer (a slice of components/Replay3DViewer's ViewerScene). */
export interface WatchedScene {
  canvas: HTMLCanvasElement;
  gl: WebGLRenderingContext | WebGL2RenderingContext | null;
  camera: THREE.PerspectiveCamera;
  beforeRender: Set<(now: number) => void>;
  playback: { time(): number; playing(): boolean; seek(ms: number): void; actorPosition(key: string): THREE.Vector3 | null };
  /** The scene's south-west tile (positions are scene units from it). */
  base: () => { x: number; y: number } | null;
  me: string | null;
}

export interface WatchWhere {
  surface: ProblemContext['surface'];
  replayId?: number;
  sessionId?: number;
  /** For a stretch of a session: where the stretch starts in the session (ms). */
  offsetMs?: number;
  format?: number;
  plugin?: string;
}

interface Active {
  where: WatchWhere;
  place: () => ProblemPlace;
}

let collector: ProblemCollector | null = null;
let ctx: ProblemContext | null = null;
const active: Active[] = [];
let timer: ReturnType<typeof setInterval> | null = null;
let batches = 0;
let pageHooks = false;

function coarseContext(surface: ProblemContext['surface'], gl: WebGLRenderingContext | WebGL2RenderingContext | null): ProblemContext {
  let renderer: string | null = null;
  try {
    const ext = gl?.getExtension('WEBGL_debug_renderer_info');
    renderer = ext ? (gl!.getParameter(ext.UNMASKED_RENDERER_WEBGL) as string) : null;
  } catch {
    renderer = null;
  }
  const nav = navigator as Navigator & { deviceMemory?: number };
  return { surface, browser: browserFamily(navigator.userAgent), gpu: gpuFamily(renderer), device: deviceClass(nav.hardwareConcurrency, nav.deviceMemory) };
}

function send(final: boolean): void {
  if (!collector || !ctx || batches >= MAX_BATCHES || !collector.pending()) return;
  const items = collector.take();
  if (!items.length) return;
  batches++;
  const top = active[active.length - 1]?.where;
  const body = JSON.stringify({ items, ctx: { ...ctx, ...(top?.format != null ? { format: top.format } : {}), ...(top?.plugin ? { plugin: top.plugin } : {}) } });
  try {
    if (final && typeof navigator.sendBeacon === 'function') {
      navigator.sendBeacon(ENDPOINT, new Blob([body], { type: 'application/json' }));
      return;
    }
    // clan-prefix: platform -- problem reports are the platform's, whichever clan's page plays the replay.
    void fetch(ENDPOINT, { method: 'POST', headers: { 'Content-Type': 'application/json' }, body, keepalive: true }).catch(() => undefined);
  } catch {
    /* best effort */
  }
}

function placeNow(): ProblemPlace {
  const a = active[active.length - 1];
  if (!a) return {};
  try {
    return a.place();
  } catch {
    return { replayId: a.where.replayId, sessionId: a.where.sessionId };
  }
}

function ensureCollector(surface: ProblemContext['surface'], gl: WebGLRenderingContext | WebGL2RenderingContext | null): ProblemCollector {
  if (!collector) {
    collector = new ProblemCollector();
    ctx = coarseContext(surface, gl);
    setProblemSink((cls, key, detail) => collector?.add(cls, key, detail, placeNow()));
  }
  if (!timer) timer = setInterval(() => send(false), FLUSH_MS);
  if (!pageHooks) {
    pageHooks = true;
    const hidden = () => {
      if (document.visibilityState === 'hidden') send(true);
    };
    document.addEventListener('visibilitychange', hidden);
    window.addEventListener('pagehide', () => send(true));
    // Uncaught errors while a replay is on the page (the render loop throwing every frame, say), from
    // the site's own scripts only: an extension's errors are not ours to report.
    window.addEventListener('error', (e) => {
      if (!active.length || !e.error) return;
      if (e.filename && !e.filename.startsWith(window.location.origin)) return;
      collector?.add('exception', errorKey(e.error), e.error, placeNow());
    });
    window.addEventListener('unhandledrejection', (e) => {
      if (!active.length || !(e.reason instanceof Error)) return;
      collector?.add('exception', errorKey(e.reason), e.reason, placeNow());
    });
  }
  return collector;
}

/** Records a problem for the watched replay (for the viewer's own catch blocks). */
export function reportProblem(cls: ProblemClass, key: string, detail?: unknown, where?: WatchWhere): void {
  if (typeof window === 'undefined') return;
  const c = ensureCollector(where?.surface ?? active[active.length - 1]?.where.surface ?? 'viewer', null);
  c.add(cls, key, detail, where ? { replayId: where.replayId, sessionId: where.sessionId } : placeNow());
}

/** A load's time, in its bucket. */
export function reportLoadTime(ms: number, where: WatchWhere): void {
  reportProblem('load_time', timeBucket(ms, LOAD_EDGES), undefined, where);
}

/**
 * Starts watching a mounted viewer; returns the function that stops (and sends what is left).
 * Never throws: a watcher that cannot hook something leaves it unwatched.
 */
export function watchReplay(scene: WatchedScene, where: WatchWhere): () => void {
  if (typeof window === 'undefined') return () => undefined;
  const c = ensureCollector(where.surface, scene.gl);
  const place = (): ProblemPlace => {
    const p: ProblemPlace = { replayId: where.replayId, sessionId: where.sessionId };
    const ms = scene.playback.time();
    if (Number.isFinite(ms)) p.at = Math.round(ms + (where.offsetMs ?? 0));
    const base = scene.base();
    const feet = scene.me ? scene.playback.actorPosition(scene.me) : null;
    // Scene axes: x east, z south, one unit a tile, from the scene's south-west corner.
    if (base && feet) p.area = areaOf(base.x + feet.x, base.y - feet.z);
    return p;
  };
  const me: Active = { where, place };
  active.push(me);
  const cleanup: (() => void)[] = [];

  const lost = (e: Event) => {
    e.preventDefault?.();
    c.add('context_lost', 'webglcontextlost', undefined, place());
    send(false);
  };
  scene.canvas.addEventListener('webglcontextlost', lost);
  cleanup.push(() => scene.canvas.removeEventListener('webglcontextlost', lost));

  // Frame pace, the camera, and how long a seek takes to show, read in the render loop.
  let windowStart = 0;
  let frames = 0;
  let slowRuns = 0;
  let slowSaid = false;
  let checks = 0;
  let nanSaid = false;
  let seekAt = 0;
  const onFrame = (now: number) => {
    if (seekAt) {
      c.add('seek_time', timeBucket(now - seekAt, SEEK_EDGES), undefined, place());
      seekAt = 0;
    }
    if (!nanSaid && ++checks % 30 === 0) {
      const p = scene.camera.position;
      if (!Number.isFinite(p.x) || !Number.isFinite(p.y) || !Number.isFinite(p.z) || !Number.isFinite(scene.camera.fov)) {
        nanSaid = true;
        c.add('nan_camera', 'camera position', undefined, place());
      }
    }
    if (slowSaid) return;
    if (!scene.playback.playing() || document.hidden) {
      windowStart = 0;
      frames = 0;
      return;
    }
    if (!windowStart) {
      windowStart = now;
      frames = 0;
      return;
    }
    frames++;
    if (now - windowStart < SLOW_WINDOW_MS) return;
    const fps = (frames * 1000) / (now - windowStart);
    windowStart = now;
    frames = 0;
    slowRuns = fps < SLOW_FPS ? slowRuns + 1 : 0;
    if (slowRuns >= SLOW_WINDOWS) {
      slowSaid = true;
      c.add('slow_frames', `${ctx?.device ?? 'unknown'} device, ${ctx?.gpu ?? 'unknown'} gpu`, `${fps.toFixed(1)} fps`, place());
    }
  };
  scene.beforeRender.add(onFrame);
  cleanup.push(() => scene.beforeRender.delete(onFrame));

  // A seek's time: from the call to the next frame drawn (what the viewer waits for).
  const pb = scene.playback;
  const seek = pb.seek;
  pb.seek = (ms: number) => {
    seekAt = performance.now();
    seek.call(pb, ms);
  };
  cleanup.push(() => {
    pb.seek = seek;
  });

  return () => {
    for (const f of cleanup.splice(0)) {
      try {
        f();
      } catch {
        /* already gone */
      }
    }
    const i = active.indexOf(me);
    if (i >= 0) active.splice(i, 1);
    send(false);
    if (!active.length && timer) {
      clearInterval(timer);
      timer = null;
    }
  };
}

/** The context a viewer's own report carries (the same coarse one the batches send). */
export function problemContext(surface: ProblemContext['surface'], gl: WebGLRenderingContext | WebGL2RenderingContext | null, where?: WatchWhere): ProblemContext {
  const base = ctx ?? coarseContext(surface, gl);
  return { ...base, surface, ...(where?.format != null ? { format: where.format } : {}), ...(where?.plugin ? { plugin: where.plugin } : {}) };
}

/** Where the watched replay is now (for a viewer's report): position, map square, replay ids. */
export function problemPlace(): ProblemPlace {
  return placeNow();
}

/**
 * Where a viewer's replay is, from its props: a stretch of a recorded session (its `src` names the
 * session and where the stretch starts), a clip replay in the studio (bare) or on its own page.
 * Null for the built-in sample, which is never reported.
 */
export function viewerWhere(p: { id: number; src?: string; bare: boolean; fixture: boolean; replay: { v?: unknown; plugin?: unknown } }): WatchWhere | null {
  if (p.fixture) return null;
  const format = typeof p.replay.v === 'number' && Number.isInteger(p.replay.v) ? p.replay.v : undefined;
  const plugin = typeof p.replay.plugin === 'string' ? p.replay.plugin.slice(0, 24) : undefined;
  const session = p.src ? /\/api\/replays\/sessions\/(\d{1,10})\/replay(?:\?|$)/.exec(p.src) : null;
  if (session) {
    const from = Number(new URL(p.src!, 'http://x').searchParams.get('from'));
    return { surface: 'session', sessionId: Number(session[1]), offsetMs: Number.isFinite(from) && from > 0 ? from : 0, format, plugin };
  }
  if (p.src || !(p.id > 0)) return null;
  return { surface: p.bare ? 'studio' : 'viewer', replayId: p.id, format, plugin };
}

/** watchReplay for a mounted Replay3DView and its playback (what the viewer component holds). */
export function watchView(
  view: { renderer: { canvas: HTMLCanvasElement; renderer: { getContext(): WebGLRenderingContext | WebGL2RenderingContext }; camera: THREE.PerspectiveCamera; beforeRender: Set<(now: number) => void> }; map: { bounds: { baseX: number; baseY: number } } },
  playback: WatchedScene['playback'],
  me: string | null,
  where: WatchWhere,
): () => void {
  try {
    let gl: WebGLRenderingContext | WebGL2RenderingContext | null = null;
    try {
      gl = view.renderer.renderer.getContext();
    } catch {
      gl = null;
    }
    return watchReplay(
      {
        canvas: view.renderer.canvas,
        gl,
        camera: view.renderer.camera,
        beforeRender: view.renderer.beforeRender,
        playback,
        // Read each time: an instance change rebuilds the map (index.ts showInstance) in the same place.
        base: () => ({ x: view.map.bounds.baseX, y: view.map.bounds.baseY }),
        me,
      },
      where,
    );
  } catch {
    return () => undefined;
  }
}
