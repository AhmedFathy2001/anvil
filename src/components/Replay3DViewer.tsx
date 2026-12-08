'use client';

import { useEffect, useRef, useState } from 'react';

import HudOverlay from '@/components/replay3d/HudOverlay';
import type { Replay3D, ReplayCache } from '@/lib/replay3d';

type Status = { kind: 'loading'; text: string } | { kind: 'ready'; text: string } | { kind: 'error'; text: string };

/**
 * The 3D replay view: fetches the replay (or uses the built-in sample), fetches the cache groups its
 * first tick needs, then draws the map around the player with every actor placed. Drag to orbit,
 * scroll to zoom. three.js and the cache decoders load only here, on the client.
 */
export default function Replay3DViewer({ id, fixture }: { id: number; fixture: boolean }) {
  const canvas = useRef<HTMLCanvasElement>(null);
  const [status, setStatus] = useState<Status>({ kind: 'loading', text: 'Loading the replay…' });
  const [hud, setHud] = useState<{ cache: ReplayCache; replay: Replay3D } | null>(null);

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
      const needs = lib.replayNeeds({ plane: first[1], actors: first[2] }, replay.looks, 16);
      const cache = new lib.ReplayCache();
      setStatus({ kind: 'loading', text: 'Loading the map and models…' });
      const stats = await lib.prefetchScene(cache, needs, { signal: abort.signal });
      if (abort.signal.aborted || !canvas.current) return;
      const view = lib.mountReplay3D(canvas.current, cache, needs, stats.bounds);
      dispose = () => view.renderer.dispose();
      const drawn = lib.showFrame(view, replay, 0);
      const me = first[2].find((a) => a[0] === 'me') ?? first[2][0];
      if (me) view.renderer.lookAt(me[2], me[3], first[1]);
      view.renderer.start();
      setHud({ cache, replay });
      const kb = Math.round(stats.bytes / 1024);
      setStatus({ kind: 'ready', text: `${drawn.length} on screen. ${kb} KB of game data in ${stats.requests} requests.` });
      (window as unknown as { __replay3d?: unknown }).__replay3d = { bytes: stats.bytes, requests: stats.requests, drawn };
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

  return (
    <div className="rounded-xl border border-card-border bg-card-bg p-4">
      <div className={`relative ${status.kind === 'error' ? 'hidden' : ''}`}>
        <canvas ref={canvas} className="block aspect-video w-full rounded-lg bg-black/40" />
        {hud && <HudOverlay cache={hud.cache} replay={hud.replay} />}
      </div>
      <p className={`mt-3 text-sm ${status.kind === 'error' ? 'text-white/80' : 'text-white/60'}`}>{status.text}</p>
    </div>
  );
}
