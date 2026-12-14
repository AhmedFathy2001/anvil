'use client';

import { useEffect, useRef, useState } from 'react';

import type { Replay3D, ReplayCache } from '@/lib/replay3d';
import type { HudTab } from '@/lib/replay3d/hud';

type HudLib = typeof import('@/lib/replay3d/hud');

type HudWorld = import('@/lib/replay3d/hud').HudWorld;
type ModernLayout = import('@/lib/replay3d/hud').ModernLayout;
import { clientSize } from '@/lib/replay3d/clientFrame';
import { pluginTimeline } from '@/lib/replay3d/overlays/parse';
import { withoutGroups } from '@/lib/replay3d/privacy';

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
  maxFps,
  idle = false,
  world,
  toggle = true,
  plugins = true,
  hiddenPlugins,
  look = 'recorded',
  grown = 0,
  hide,
}: {
  cache: ReplayCache;
  replay: Replay3D;
  /** Bumped when a live stream's replay grew (its frames replaced in place): the interface is read again. */
  grown?: number;
  tick?: number;
  clock?: () => number;
  /** Frames a second the interface is drawn at most (0: every frame), read each frame: the 3D picture's own cap. */
  maxFps?: () => number;
  /** Drawn nothing while set (a view built ahead, off screen). */
  idle?: boolean;
  /** What the minimap shows now (the player's spot, camera yaw, dots); with it, the game's own layout is drawn. */
  world?: () => HudWorld | null;
  /** Its own "Hide interface" button (off where the page around it has the switch, as the studio does). */
  toggle?: boolean;
  /** Draw what RuneLite's plugins put on the interface (the viewer's "Plugin overlays" switch). */
  plugins?: boolean;
  /** Interface groups the viewer chose not to see (lib/replay3d/privacy). */
  hide?: ReadonlySet<number>;
  /** Plugins drawn as though off (overlays/catalog ids). */
  hiddenPlugins?: ReadonlySet<string>;
  /** "standard": the interface at the game's own scaling, not the player's GPU plugin's. */
  look?: 'recorded' | 'standard';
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
  const maxFpsRef = useRef(maxFps);
  const worldRef = useRef(world);
  const pluginsRef = useRef(plugins);
  const idleRef = useRef(idle);
  const hideRef = useRef(hide);
  const hiddenPluginsRef = useRef(hiddenPlugins);
  const lookRef = useRef(look);
  useEffect(() => {
    tickRef.current = tick;
    clockRef.current = clock;
    maxFpsRef.current = maxFps;
    worldRef.current = world;
    pluginsRef.current = plugins;
    idleRef.current = idle;
    hideRef.current = hide;
    hiddenPluginsRef.current = hiddenPlugins;
    lookRef.current = look;
  }, [tick, clock, maxFps, world, plugins, idle, hide, hiddenPlugins, look]);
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
    // A live stream's replay grows by its frames being replaced (Replay3DViewer extend), its clock
    // moving back by the ticks dropped at once: the timelines are worked out again in the same frame the
    // clock moved, never read with the shifted clock (which showed the interface of a few seconds
    // before, then jumped forward once the page caught up).
    let framesOf = replay.frames;
    let timeline = lib.hud.hudTimeline(framesOf);
    // The cursor the player had picked in RuneLite, when recorded (else the gold arrow).
    let plugins = pluginTimeline(framesOf);
    // What RuneLite's plugins drew on the interface (tags, charges, the rune pouch, status bars), per tick.
    let extras = lib.hud.hudExtrasTimeline(framesOf);
    // The client's canvas: the interface is drawn at its recorded places on it, fitted whole into this one.
    const client = clientSize(replay.frames);
    const start = performance.now();
    let raf = 0;
    let lastKey = '';
    // The game's own layout at a client size (its minimap and panel, for what the recording didn't carry).
    const layouts = new Map<string, ModernLayout | null>();
    const layoutAt = (c: readonly [number, number]): ModernLayout | null => {
      const k = `${c[0]}x${c[1]}`;
      if (!layouts.has(k)) {
        let l: ModernLayout | null = null;
        try {
          l = lib.hud.modernLayout(cache.interfaceWidgets(lib.hud.IF_MODERN), cache.interfaceWidgets(lib.hud.IF_ORBS), c[0], c[1], cache.interfaceWidgets(lib.hud.IF_CHAT));
        } catch {
          l = null;
        }
        layouts.set(k, l);
      }
      return layouts.get(k)!;
    };
    let shown: HudTab | null = null;
    let warmed = false;
    let drawnAt = 0;
    const draw = (now = performance.now()) => {
      raf = requestAnimationFrame(draw);
      // Capped as the 3D picture is (skipping frames sooner than the cap, as ReplayRenderer does).
      const cap = maxFpsRef.current?.() ?? 0;
      if (cap > 0 && drawnAt && now - drawnAt < 1000 / cap - 2 && !idleRef.current) return;
      drawnAt = now;
      // Off screen (a stretch built behind the one playing): drawn once all the same, so its item icons,
      // sprites and text are made now rather than on the frame it is switched to; then cleared, so
      // nothing of it flashes up when it is shown later.
      if (idleRef.current && warmed) {
        if (el.width) el.width = 0;
        return;
      }
      const warming = idleRef.current;
      warmed = true;
      if (replay.frames !== framesOf) {
        framesOf = replay.frames;
        timeline = lib.hud.hudTimeline(framesOf);
        plugins = pluginTimeline(framesOf);
        extras = lib.hud.hudExtrasTimeline(framesOf);
      }
      // Sharp on a high-density screen, as the 3D picture is (lib/replay3d ReplayRenderer: up to 2).
      const dpr = Math.min(window.devicePixelRatio || 1, 2);
      const w = Math.round(el.clientWidth * dpr);
      const h = Math.round(el.clientHeight * dpr);
      if (!w || !h) return;
      if (el.width !== w || el.height !== h) {
        el.width = w;
        el.height = h;
      }
      const w0 = worldRef.current?.() ?? undefined;
      // Plugin overlays switched off: no Player Indicators names on the minimap either.
      const wv = w0 && !pluginsRef.current && w0.names?.length ? { ...w0, names: undefined } : w0;
      const t = clockRef.current?.() ?? tickRef.current ?? ((performance.now() - start) / 600) % Math.max(1, timeline.length);
      const whole = lib.hud.hudFrame(timeline, t);
      const frame = hideRef.current?.size ? { ...whole, state: withoutGroups(whole.state, hideRef.current) } : whole;
      const hiddenNow = hiddenPluginsRef.current;
      const recordedNow = plugins?.[Math.max(0, Math.min(plugins.length - 1, Math.floor(t)))]?.settings;
      const pluginsNow = recordedNow && hiddenNow?.size ? lib.hud.maskSettings(recordedNow, hiddenNow) : recordedNow;
      const cursor = pluginsRef.current ? (pluginsNow?.cursor ?? null) : null;
      const ex = pluginsRef.current && extras ? lib.hud.maskExtras(extras[Math.max(0, Math.min(extras.length - 1, Math.floor(t)))], hiddenNow) : null;
      const open = tab ?? lib.hud.TAB_BY_INDEX[frame.state.openTab] ?? 'inventory';
      if (open !== shown) setShownTab((shown = open));
      // The recorded interface when there is one (drawn as the client drew it), else the game's own layout.
      const rec = frame.state.ui;
      const size = rec?.canvas ?? client;
      const modern = layoutAt(size) ?? undefined;
      const layout: import('@/lib/replay3d/hud').HudLayout = {
        ...lib.hud.fitHud(w, h, size),
        tab: open,
        tabPicked: tab != null,
        assets: lib.assets,
        world: wv,
        ...(rec ? { recordedModern: modern } : { modern: wv ? modern : undefined, onInterface: (x: number, y: number) => lib.hud.onRecordedInterface(modern ?? null, x, y) }),
        cursor,
        extras: ex,
        // Scaled up to the window as the player's client scaled it (GPU plugin's UI scaling).
        uiScaling: lookRef.current === 'standard' ? undefined : pluginsNow?.gpu?.uiScaling,
      };
      const key = `${w}x${h}`;
      // The tab buttons follow whichever layout is drawn.
      const tabsKey = `${key}${size[0]}x${size[1]}${layout.modern ? 'm' : ''}${rec ? 'r' : ''}`;
      if (tabsKey !== lastKey) {
        lastKey = tabsKey;
        // A recorded interface shows what the player had open: no tabs to switch.
        setTabs(rec ? [] : lib.hud.hudTabRects(layout).map((r) => ({ ...r, x: r.x / dpr, y: r.y / dpr, w: r.w / dpr, h: r.h / dpr })));
      }
      ctx.clearRect(0, 0, w, h);
      lib.hud.drawHud(ctx, frame, layout, t);
      if (warming) el.width = 0;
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
