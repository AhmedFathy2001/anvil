'use client';

import { useEffect, useRef, useState } from 'react';

import type { Playback, Replay3D } from '@/lib/replay3d';

type Status = { kind: 'loading'; text: string } | { kind: 'ready'; text: string } | { kind: 'error'; text: string };

const SPEEDS = [0.5, 1, 2];

/**
 * The 3D replay view: fetches the replay (or uses the built-in sample), fetches every cache group the
 * whole replay needs, draws the map around everyone and plays it (lib/replay3d/playback.ts), the
 * camera following the player. Drag to orbit, scroll to zoom. three.js and the cache decoders load
 * only here, on the client.
 */
export default function Replay3DViewer({ id, fixture }: { id: number; fixture: boolean }) {
  const canvas = useRef<HTMLCanvasElement>(null);
  const bar = useRef<HTMLDivElement>(null);
  const fill = useRef<HTMLDivElement>(null);
  const clock = useRef<HTMLSpanElement>(null);
  const [pb, setPb] = useState<Playback | null>(null);
  const [playing, setPlaying] = useState(false);
  const [speed, setSpeed] = useState(1);
  const [tickMs, setTickMs] = useState(0);
  const [status, setStatus] = useState<Status>({ kind: 'loading', text: 'Loading the replay…' });

  useEffect(() => {
    const abort = new AbortController();
    let dispose: (() => void) | undefined;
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
      const needs = lib.replayNeedsAll(replay.frames, replay.looks);
      const cache = new lib.ReplayCache();
      setStatus({ kind: 'loading', text: 'Loading the map, models and animations…' });
      const stats = await lib.prefetchScene(cache, needs, { signal: abort.signal });
      await lib.prefetchHitsplats(cache, lib.hitTypesOf(replay), abort.signal);
      if (abort.signal.aborted || !canvas.current) return;
      const view = lib.mountReplay3D(canvas.current, cache, needs, stats.bounds);
      const me = first[2].find((a) => a[0] === 'me') ?? first[2][0];
      if (me) view.renderer.lookAt(me[2], me[3], first[1]);
      const playback = lib.createPlayback(view, replay, { follow: me?.[0] ?? null });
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
      setPb(playback);
      const kb = Math.round(stats.bytes / 1024);
      setStatus({ kind: 'ready', text: `${replay.frames.length} ticks. ${kb} KB of game data in ${stats.requests} requests.` });
      (window as unknown as { __replay3d?: unknown }).__replay3d = { bytes: stats.bytes, requests: stats.requests, playback, view };
    })().catch((e: unknown) => {
      if (abort.signal.aborted) return;
      console.error('[replay3d]', e);
      setStatus({ kind: 'error', text: 'Couldn’t draw this replay in 3D.' });
    });
    return () => {
      abort.abort();
      dispose?.();
    };
  }, [id, fixture]);

  const seekTo = (clientX: number) => {
    if (!pb || !bar.current) return;
    const r = bar.current.getBoundingClientRect();
    pb.seek(((clientX - r.left) / r.width) * pb.duration);
  };

  return (
    <div className="rounded-xl border border-card-border bg-card-bg p-4">
      <div className="relative">
        <canvas ref={canvas} className={`block aspect-video w-full rounded-lg bg-black/40 ${status.kind === 'error' ? 'hidden' : ''}`} />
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
      <p className={`mt-3 text-sm ${status.kind === 'error' ? 'text-white/80' : 'text-white/60'}`}>{status.text}</p>
    </div>
  );
}
