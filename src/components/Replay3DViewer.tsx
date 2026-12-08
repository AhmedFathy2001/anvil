'use client';

import { lazy, Suspense, useCallback, useEffect, useRef, useState } from 'react';

import HudOverlay from '@/components/replay3d/HudOverlay';
import type { Playback, Replay3D, Replay3DView, ReplayCache } from '@/lib/replay3d';

// The clip maker (camera direction + video export) loads only when asked for.
const Director = lazy(() => import('./replay3d/Director'));

type Status = { kind: 'loading'; text: string } | { kind: 'ready'; text: string } | { kind: 'error'; text: string };

const SPEEDS = [0.5, 1, 2];

interface Scene {
  view: Replay3DView;
  replay: Replay3D;
  cache: ReplayCache;
  playback: Playback;
}

/**
 * The 3D replay view: fetches the replay (or uses the built-in sample), then in one loading phase
 * every cache group the whole replay needs (map, models, animations, hitsplats, the interface), draws
 * the map around everyone and plays it (lib/replay3d/playback.ts), the camera following the player,
 * with the player's interface on top following the same clock. Drag to orbit, scroll to zoom.
 * "Make a clip" opens the Director on the same playback. three.js and the cache decoders load only
 * here, on the client.
 */
export default function Replay3DViewer({ id, fixture }: { id: number; fixture: boolean }) {
  const canvas = useRef<HTMLCanvasElement>(null);
  const overlayHost = useRef<HTMLDivElement>(null);
  const bar = useRef<HTMLDivElement>(null);
  const fill = useRef<HTMLDivElement>(null);
  const clock = useRef<HTMLSpanElement>(null);
  const [scene, setScene] = useState<Scene | null>(null);
  const [playing, setPlaying] = useState(false);
  const [speed, setSpeed] = useState(1);
  const [tickMs, setTickMs] = useState(0);
  const [status, setStatus] = useState<Status>({ kind: 'loading', text: 'Loading the replay…' });
  const [directing, setDirecting] = useState(false);

  useEffect(() => {
    const abort = new AbortController();
    let dispose: (() => void) | undefined;
    let poll: ReturnType<typeof setInterval> | undefined;
    (async () => {
      const lib = await import('@/lib/replay3d');
      if (!lib.webgl2Supported()) {
        setStatus({ kind: 'error', text: 'This browser can’t draw 3D (WebGL2 is off or missing). The top-down view still works.' });
        return;
      }
      let replay: Replay3D;
      if (fixture) {
        replay = (await import('@/lib/replay3d/fixture')).FIXTURE_REPLAY;
      } else {
        const r = await fetch(`/api/replays/${id}`, { signal: abort.signal });
        if (!r.ok) {
          setStatus({ kind: 'error', text: r.status === 404 ? 'This replay isn’t there, or isn’t yours to see.' : `Couldn’t load the replay (${r.status}).` });
          return;
        }
        replay = (await r.json()) as Replay3D;
      }
      const first = replay.frames[0];
      if (!first) {
        setStatus({ kind: 'error', text: 'This replay has no ticks.' });
        return;
      }

      // One loading phase for everything the replay draws, with a running readout.
      const needs = lib.replayNeedsAll(replay.frames, replay.looks);
      const cache = new lib.ReplayCache();
      let label = 'the map';
      const show = () => {
        const kb = Math.round(cache.store.bytesFetched / 1024);
        setStatus({ kind: 'loading', text: `Loading the game data: ${label} (${kb} KB, ${cache.store.requests} files)…` });
      };
      show();
      poll = setInterval(show, 250);
      const stats = await lib.prefetchScene(cache, needs, {
        signal: abort.signal,
        onPhase: (p) => {
          label = p;
          show();
        },
      });
      label = 'hitsplats';
      await lib.prefetchHitsplats(cache, lib.hitTypesOf(replay), abort.signal);
      if (replay.frames.some((f) => f[5] != null)) {
        label = 'the interface';
        await lib.prefetchHud(cache, replay.frames, { signal: abort.signal });
      }
      clearInterval(poll);
      if (abort.signal.aborted || !canvas.current) return;

      const view = lib.mountReplay3D(canvas.current, cache, needs, stats.bounds);
      const me = first[2].find((a) => a[0] === 'me') ?? first[2][0];
      if (me) view.renderer.lookAt(me[2], me[3], first[1]);
      const playback = lib.createPlayback(view, replay, { follow: me?.[0] ?? null, overlayParent: overlayHost.current });
      dispose = () => {
        playback.dispose();
        view.renderer.dispose();
      };
      playback.onFrame((ms) => {
        if (fill.current) fill.current.style.width = `${(ms / playback.duration) * 100}%`;
        if (clock.current) clock.current.textContent = `${(ms / 1000).toFixed(1)}s / ${(playback.duration / 1000).toFixed(1)}s`;
        setPlaying((p) => (p === playback.playing() ? p : playback.playing()));
      });
      playback.onTick((_, ms) => setTickMs(ms));
      view.renderer.start();
      playback.play();
      setScene({ view, replay, cache, playback });
      const kb = Math.round(cache.store.bytesFetched / 1024);
      setStatus({ kind: 'ready', text: `${replay.frames.length} ticks. ${kb} KB of game data in ${cache.store.requests} requests.` });
      (window as unknown as { __replay3d?: unknown }).__replay3d = { bytes: cache.store.bytesFetched, requests: cache.store.requests, playback, view };
    })().catch((e: unknown) => {
      if (abort.signal.aborted) return;
      console.error('[replay3d]', e);
      setStatus({ kind: 'error', text: 'Couldn’t draw this replay in 3D.' });
    });
    return () => {
      abort.abort();
      clearInterval(poll);
      dispose?.();
    };
  }, [id, fixture]);

  const pb = scene?.playback ?? null;
  // The interface reads the playback's clock on every frame it draws (as lib/replay3d tickPosition,
  // inlined so this file doesn't pull three.js into the page bundle).
  const hudClock = useCallback(() => {
    if (!pb) return 0;
    const ms = pb.time();
    const i = pb.tickAt(ms);
    const t0 = pb.tickTime(i);
    const t1 = i + 1 < pb.ticks ? pb.tickTime(i + 1) : pb.duration;
    return i + (t1 > t0 ? Math.min(1, Math.max(0, (ms - t0) / (t1 - t0))) : 0);
  }, [pb]);

  const seekTo = (clientX: number) => {
    if (!pb || !bar.current) return;
    const r = bar.current.getBoundingClientRect();
    pb.seek(((clientX - r.left) / r.width) * pb.duration);
  };

  return (
    <>
      <div className={`rounded-xl border border-card-border bg-card-bg p-4 ${directing ? 'hidden' : ''}`}>
        <div className={`relative ${status.kind === 'error' ? 'hidden' : ''}`}>
          <canvas ref={canvas} className="block aspect-video w-full rounded-lg bg-black/40" />
          <div ref={overlayHost} className="pointer-events-none absolute inset-0" />
          {scene && !directing && <HudOverlay cache={scene.cache} replay={scene.replay} clock={hudClock} />}
        </div>
        {pb && (
          <div className="mt-4 flex items-center gap-3">
            <button
              type="button"
              onClick={() => {
                if (pb.playing()) pb.pause();
                else pb.play();
                setPlaying(pb.playing());
              }}
              className="rounded-md border border-card-border px-3 py-1 text-sm hover:border-gold"
            >
              {playing ? 'Pause' : 'Play'}
            </button>
            <div
              ref={bar}
              role="slider"
              aria-label="Position"
              aria-valuemin={0}
              aria-valuemax={Math.round(pb.duration / 1000)}
              aria-valuenow={Math.round(tickMs / 1000)}
              tabIndex={0}
              className="relative h-2 flex-1 cursor-pointer rounded-full bg-white/10"
              onPointerDown={(e) => {
                e.currentTarget.setPointerCapture(e.pointerId);
                pb.pause();
                setPlaying(false);
                seekTo(e.clientX);
              }}
              onPointerMove={(e) => e.buttons === 1 && seekTo(e.clientX)}
              onKeyDown={(e) => {
                if (e.key === 'ArrowRight') pb.seek(pb.tickTime(pb.tickAt(pb.time()) + 1));
                if (e.key === 'ArrowLeft') pb.seek(pb.tickTime(pb.tickAt(pb.time()) - 1));
              }}
            >
              <div ref={fill} className="absolute inset-y-0 left-0 rounded-full bg-gold" />
            </div>
            <div className="flex overflow-hidden rounded-md border border-card-border text-xs">
              {SPEEDS.map((s) => (
                <button
                  key={s}
                  type="button"
                  onClick={() => {
                    pb.setSpeed(s);
                    setSpeed(s);
                  }}
                  className={`px-2 py-1 ${speed === s ? 'bg-gold/20 text-gold' : 'text-white/60 hover:text-white'}`}
                >
                  {s}x
                </button>
              ))}
            </div>
            <span ref={clock} className="w-24 text-right text-xs tabular-nums text-white/60" />
          </div>
        )}
        <div className="mt-3 flex items-center gap-3">
          <p className={`text-sm ${status.kind === 'error' ? 'text-white/80' : 'text-white/60'}`}>{status.text}</p>
          {scene && (
            <button
              type="button"
              onClick={() => {
                scene.playback.pause();
                setPlaying(false);
                setDirecting(true);
              }}
              className="ml-auto rounded-md bg-gold px-3 py-1.5 text-sm font-semibold text-brown-dark hover:bg-gold-light"
            >
              Make a clip
            </button>
          )}
        </div>
      </div>
      {scene && directing && (
        <Suspense fallback={<p className="text-sm text-white/60">Loading the clip maker…</p>}>
          <Director view={scene.view} replay={scene.replay} playback={scene.playback} cache={scene.cache} onClose={() => setDirecting(false)} />
        </Suspense>
      )}
    </>
  );
}
