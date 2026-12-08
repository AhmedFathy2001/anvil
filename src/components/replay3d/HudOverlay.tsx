'use client';

import { useEffect, useRef, useState } from 'react';

import type { Replay3D, ReplayCache } from '@/lib/replay3d';
import type { HudTab } from '@/lib/replay3d/hud';

type HudLib = typeof import('@/lib/replay3d/hud');

/**
 * The player's own interface drawn over the 3D replay: orbs top-right, the side panel bottom-right
 * (inventory, worn equipment, prayers: click the tab stones to switch), xp drops floating up by the
 * orbs. Sits on top of its positioned parent; the 3D canvas underneath keeps its mouse input.
 *
 * `clock` returns replay time in ticks (fractional between ticks) and is read on every drawn frame,
 * so the overlay follows the 3D playback without re-rendering React; `tick` is the same as a prop.
 * With neither, the overlay plays the replay's ticks on its own clock, looping.
 */
export default function HudOverlay({ cache, replay, tick, clock }: { cache: ReplayCache; replay: Replay3D; tick?: number; clock?: () => number }) {
  const canvas = useRef<HTMLCanvasElement>(null);
  const [lib, setLib] = useState<{ hud: HudLib; assets: InstanceType<HudLib['HudAssets']> } | null>(null);
  const [on, setOn] = useState(true);
  const [tab, setTab] = useState<HudTab>('inventory');
  const [tabs, setTabs] = useState<{ tab: HudTab; x: number; y: number; w: number; h: number }[]>([]);
  const tickRef = useRef(tick);
  const clockRef = useRef(clock);
  useEffect(() => {
    tickRef.current = tick;
    clockRef.current = clock;
  }, [tick, clock]);
  const hasUi = replay.frames.some((f) => f[5] != null);

  useEffect(() => {
    if (!hasUi) return;
    const abort = new AbortController();
    (async () => {
      const hud = await import('@/lib/replay3d/hud');
      await hud.prefetchHud(cache, replay.frames, { signal: abort.signal });
      if (!abort.signal.aborted) setLib({ hud, assets: new hud.HudAssets(cache) });
    })().catch((e: unknown) => {
      if (!abort.signal.aborted) console.error('[replay3d hud]', e);
    });
    return () => abort.abort();
  }, [cache, replay, hasUi]);

  useEffect(() => {
    const el = canvas.current;
    if (!lib || !el || !on) return;
    const ctx = el.getContext('2d');
    if (!ctx) return;
    const timeline = lib.hud.hudTimeline(replay.frames);
    const start = performance.now();
    let raf = 0;
    let lastKey = '';
    const draw = () => {
      raf = requestAnimationFrame(draw);
      const dpr = window.devicePixelRatio || 1;
      const w = Math.round(el.clientWidth * dpr);
      const h = Math.round(el.clientHeight * dpr);
      if (!w || !h) return;
      if (el.width !== w || el.height !== h) {
        el.width = w;
        el.height = h;
      }
      const layout = { width: w, height: h, scale: lib.hud.hudScaleFor(h), tab, assets: lib.assets };
      const key = `${w}x${h}`;
      if (key !== lastKey) {
        lastKey = key;
        setTabs(lib.hud.hudTabRects(layout).map((r) => ({ ...r, x: r.x / dpr, y: r.y / dpr, w: r.w / dpr, h: r.h / dpr })));
      }
      const t = clockRef.current?.() ?? tickRef.current ?? ((performance.now() - start) / 600) % Math.max(1, timeline.length);
      ctx.clearRect(0, 0, w, h);
      lib.hud.drawHud(ctx, lib.hud.hudFrame(timeline, t), layout, t);
    };
    draw();
    return () => cancelAnimationFrame(raf);
  }, [lib, on, tab, replay]);

  if (!hasUi) return null;
  return (
    <>
      <canvas ref={canvas} className={`pointer-events-none absolute inset-0 h-full w-full ${on ? '' : 'hidden'}`} aria-hidden />
      {on &&
        lib &&
        tabs.map((r) => (
          <button
            key={r.tab}
            type="button"
            title={r.tab === 'inventory' ? 'Inventory' : r.tab === 'equipment' ? 'Worn equipment' : 'Prayer'}
            aria-pressed={tab === r.tab}
            onClick={() => setTab(r.tab)}
            className="absolute cursor-pointer rounded-sm focus-visible:outline focus-visible:outline-2 focus-visible:outline-gold"
            style={{ left: r.x, top: r.y, width: r.w, height: r.h }}
          />
        ))}
      <button
        type="button"
        onClick={() => setOn((v) => !v)}
        aria-pressed={on}
        className="absolute left-2 top-2 rounded-md border border-card-border bg-black/60 px-2.5 py-1 text-xs text-white/80 hover:border-gold hover:text-gold"
      >
        {on ? 'Hide interface' : 'Show interface'}
      </button>
    </>
  );
}
