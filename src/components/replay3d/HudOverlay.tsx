'use client';

import { useEffect, useRef, useState } from 'react';

import type { Replay3D, ReplayCache } from '@/lib/replay3d';
import type { HudTab } from '@/lib/replay3d/hud';

type HudLib = typeof import('@/lib/replay3d/hud');

type HudWorld = import('@/lib/replay3d/hud').HudWorld;
type ModernLayout = import('@/lib/replay3d/hud').ModernLayout;
import { frameCam, gameViews } from '@/lib/replay3d/gameView';
import { pluginTimeline } from '@/lib/replay3d/overlays/parse';

/**
 * The player's own interface drawn over the 3D replay: orbs top-right, the side panel bottom-right
 * (inventory, worn equipment, prayers: click the tab stones to switch), xp drops floating up by the
 * orbs. Sits on top of its positioned parent; the 3D canvas underneath keeps its mouse input.
 *
 * `clock` returns replay time in ticks (fractional between ticks) and is read on every drawn frame,
 * so the overlay follows the 3D playback without re-rendering React; `tick` is the same as a prop.
 * With neither, the overlay plays the replay's ticks on its own clock, looping.
 */
const TAB_TITLES: Record<HudTab, string> = { combat: 'Combat options', stats: 'Skills', inventory: 'Inventory', equipment: 'Worn equipment', prayer: 'Prayer', spellbook: 'Magic' };

export default function HudOverlay({
  cache,
  replay,
  tick,
  clock,
  world,
  toggle = true,
  plugins = true,
  grown = 0,
}: {
  cache: ReplayCache;
  replay: Replay3D;
  /** Bumped when a live stream's replay grew (its frames replaced in place): the interface is read again. */
  grown?: number;
  tick?: number;
  clock?: () => number;
  /** What the minimap shows now (the player's spot, camera yaw, dots); with it, the game's own layout is drawn. */
  world?: () => HudWorld | null;
  /** Its own "Hide interface" button (off where the page around it has the switch, as the studio does). */
  toggle?: boolean;
  /** Draw what RuneLite's plugins put on the interface (the viewer's "Plugin overlays" switch). */
  plugins?: boolean;
}) {
  const canvas = useRef<HTMLCanvasElement>(null);
  const [lib, setLib] = useState<{ hud: HudLib; assets: InstanceType<HudLib['HudAssets']> } | null>(null);
  const [on, setOn] = useState(true);
  // null: the tab the player had open, as recorded (inventory when it isn't one the viewer draws).
  const [tab, setTab] = useState<HudTab | null>(null);
  const [shownTab, setShownTab] = useState<HudTab>('inventory');
  const [tabs, setTabs] = useState<{ tab: HudTab; x: number; y: number; w: number; h: number }[]>([]);
  const tickRef = useRef(tick);
  const clockRef = useRef(clock);
  const worldRef = useRef(world);
  const pluginsRef = useRef(plugins);
  useEffect(() => {
    tickRef.current = tick;
    clockRef.current = clock;
    worldRef.current = world;
    pluginsRef.current = plugins;
  }, [tick, clock, world, plugins]);
  const hasUi = replay.frames.some((f) => f[5] != null);

  useEffect(() => {
    if (!hasUi) return;
    const abort = new AbortController();
    (async () => {
      const hud = await import('@/lib/replay3d/hud');
      await hud.prefetchHud(cache, replay.frames, { signal: abort.signal, looks: replay.looks });
      if (!abort.signal.aborted) setLib({ hud, assets: new hud.HudAssets(cache, replay.looks) });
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
    // The cursor the player had picked in RuneLite, when recorded (else the gold arrow).
    const plugins = pluginTimeline(replay.frames);
    // What RuneLite's plugins drew on the interface (tags, charges, the rune pouch, status bars), per tick.
    const extras = lib.hud.hudExtrasTimeline(replay.frames);
    // The recorded game window's height: the interface is drawn at its size against the game view.
    const vpH = replay.frames.some((f) => frameCam(f)) ? gameViews(replay.frames)[0].height : undefined;
    const start = performance.now();
    let raf = 0;
    let lastKey = '';
    let modern: ModernLayout | undefined;
    let recorded: ModernLayout | null = null;
    // The game's own layout at the recorded canvas size (where the minimap sat, for clips that didn't record it).
    let canvasLayoutFor = '';
    let canvasLayoutMemo: ModernLayout | null = null;
    const canvasLayout = (c: readonly [number, number]): ModernLayout | null => {
      const k = `${c[0]}x${c[1]}`;
      if (k !== canvasLayoutFor) {
        canvasLayoutFor = k;
        try {
          canvasLayoutMemo = lib.hud.modernLayout(cache.interfaceWidgets(lib.hud.IF_MODERN), cache.interfaceWidgets(lib.hud.IF_ORBS), c[0], c[1], cache.interfaceWidgets(lib.hud.IF_CHAT));
        } catch {
          canvasLayoutMemo = null;
        }
      }
      return canvasLayoutMemo;
    };
    let mapPoint: ((x: number, y: number) => [number, number]) | undefined;
    let onInterface: ((x: number, y: number) => boolean) | undefined;
    const vp = replay.frames.some((f) => frameCam(f)) ? gameViews(replay.frames)[0] : null;
    let lastSize = '';
    let shown: HudTab | null = null;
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
      const scale = lib.hud.hudScaleFor(h, vpH);
      const key = `${w}x${h}`;
      if (key !== lastSize && vpH) {
        lastSize = key;
        // Recorded clicks and the cursor, placed by what they were on (mapRecordedPoint).
        const iw = w / scale;
        const ih = h / scale;
        try {
          recorded ??= vp ? lib.hud.modernLayout(cache.interfaceWidgets(lib.hud.IF_MODERN), cache.interfaceWidgets(lib.hud.IF_ORBS), vp.width, vp.height, cache.interfaceWidgets(lib.hud.IF_CHAT)) : null;
        } catch {
          recorded = null;
        }
        const now = (() => {
          try {
            return lib.hud.modernLayout(cache.interfaceWidgets(lib.hud.IF_MODERN), cache.interfaceWidgets(lib.hud.IF_ORBS), Math.round(iw), Math.round(ih), cache.interfaceWidgets(lib.hud.IF_CHAT));
          } catch {
            return null;
          }
        })();
        const k = h / vpH / scale;
        const rec = recorded;
        onInterface = (x, y) => lib.hud.onRecordedInterface(rec, x, y);
        mapPoint = vp ? (x, y) => lib.hud.mapRecordedPoint(recorded, now, { w: vp.width, h: vp.height }, { w: iw, h: ih }, k, x, y) : undefined;
        // The game's own layout over this canvas, in interface pixels (anchored to its edges, as the client does).
        try {
          modern = lib.hud.modernLayout(cache.interfaceWidgets(lib.hud.IF_MODERN), cache.interfaceWidgets(lib.hud.IF_ORBS), Math.round(w / scale), Math.round(h / scale), cache.interfaceWidgets(lib.hud.IF_CHAT));
        } catch {
          modern = undefined;
        }
      }
      const wv = worldRef.current?.() ?? undefined;
      const t = clockRef.current?.() ?? tickRef.current ?? ((performance.now() - start) / 600) % Math.max(1, timeline.length);
      const frame = lib.hud.hudFrame(timeline, t);
      const cursor = plugins?.[Math.max(0, Math.min(plugins.length - 1, Math.floor(t)))]?.settings.cursor ?? null;
      const ex = pluginsRef.current && extras ? extras[Math.max(0, Math.min(extras.length - 1, Math.floor(t)))] : null;
      const open = tab ?? lib.hud.TAB_BY_INDEX[frame.state.openTab] ?? 'inventory';
      if (open !== shown) setShownTab((shown = open));
      // Recordings with the whole interface: drawn as the client drew it, at the recorded size scaled
      // to this canvas and centred the way the game view is (so the two line up as a screen capture would).
      const rec = frame.state.ui;
      // Fit whole: by height, or by width when the player's window was wider than this canvas (the 3D view does the same, fitFov).
      const recScale = rec ? Math.min(h / rec.canvas[1], w / rec.canvas[0]) : 0;
      const place = rec ? { x: (w - rec.canvas[0] * recScale) / 2, y: (h - rec.canvas[1] * recScale) / 2 } : undefined;
      const layout = rec
        ? {
            width: w,
            height: h,
            scale: recScale,
            tab: open,
            assets: lib.assets,
            world: wv,
            place,
            recordedModern: canvasLayout(rec.canvas) ?? undefined,
            mapPoint: (x: number, y: number): [number, number] => [x + place!.x / recScale, y + place!.y / recScale],
            cursor,
            extras: ex,
          }
        : { width: w, height: h, scale, tab: open, tabPicked: tab != null, assets: lib.assets, modern: wv ? modern : undefined, world: wv, mapPoint, onInterface, cursor, extras: ex };
      // The tab buttons follow whichever layout is drawn.
      const tabsKey = `${key}${layout.modern ? 'm' : ''}${rec ? 'r' : ''}`;
      if (tabsKey !== lastKey) {
        lastKey = tabsKey;
        // A recorded interface shows what the player had open: no tabs to switch.
        setTabs(rec ? [] : lib.hud.hudTabRects(layout).map((r) => ({ ...r, x: r.x / dpr, y: r.y / dpr, w: r.w / dpr, h: r.h / dpr })));
      }
      ctx.clearRect(0, 0, w, h);
      lib.hud.drawHud(ctx, frame, layout, t);
    };
    draw();
    return () => cancelAnimationFrame(raf);
    // `grown`: a live stream's replay has new ticks (the same replay, its frames replaced).
  }, [lib, on, tab, replay, cache, grown]);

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
            title={TAB_TITLES[r.tab]}
            aria-pressed={shownTab === r.tab}
            onClick={() => setTab(r.tab)}
            className="absolute cursor-pointer rounded-sm focus-visible:outline focus-visible:outline-2 focus-visible:outline-gold"
            style={{ left: r.x, top: r.y, width: r.w, height: r.h }}
          />
        ))}
      {toggle && (
        <button
          type="button"
          onClick={() => setOn((v) => !v)}
          aria-pressed={on}
          className="absolute left-2 top-2 rounded-md border border-card-border bg-black/60 px-2.5 py-1 text-xs text-white/80 hover:border-gold hover:text-gold"
        >
          {on ? 'Hide interface' : 'Show interface'}
        </button>
      )}
    </>
  );
}
