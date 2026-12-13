'use client';

import { createContext, useCallback, useContext, useEffect, useMemo, useRef, useState, useSyncExternalStore, type ReactNode } from 'react';

import { clanFetch } from '@/lib/clanFetch';
import type { StreamChannel } from '@/lib/liveLayer/embed';
import { computeStatsPart, mergeParts, runningFight, summarize, type LiveStats, type StatsPart, type TrackedPb } from '@/lib/liveLayer/stats';
import { layerHeadMs } from '@/lib/liveLayer/sync';

import { REPLAY_LEAD_MS, REPLAY_TAIL_MS } from './seams';
import { heldSpan, LiveTapeStore, type LiveTapeSource } from '@/lib/liveLayer/tape';

import { cachedItem, useLookupWarm } from './lookupCache';

/** How often the layer reads the tape (ms). Cheap: the ring is ~200 ticks. */
export const LAYER_TICK_MS = 1_000;

export interface LayerMeta {
  firstMs: number;
  pageMs: number;
  pages: number;
  pbs: TrackedPb[];
  /** The stored recording's path when this viewer may open it ("keep a public replay"). */
  replay: string | null;
  channels: StreamChannel[];
}

export interface LayerState {
  streamKey: string;
  rsn: string;
  /** When the stream began (epoch ms of its first tick). */
  startMs: number;
  store: LiveTapeStore;
  /** The layer's playhead now: the earlier of the picture and the video (null before the picture). */
  head(): number | null;
  /** The source, when the page has attached one. */
  source(): LiveTapeSource | null;
  /** Read every LAYER_TICK_MS: the playhead, the ring held, and the counts. */
  tick: { headMs: number | null; firstMs: number | null; newestMs: number | null };
  stats: LiveStats | null;
  part: StatsPart | null;
  running: ReturnType<typeof runningFight>;
  meta: LayerMeta | null;
  /** The video's game time now, set by the embedded player (null: no video). */
  /** The video's game clock (null: no video). `onStage`: the video fills the stage, the 3D picture isn't drawn. */
  setVideoClock(fn: (() => number | null) | null, onStage?: boolean): void;
  /** Seek to a moment: in the ring held, the picture; else the stored recording when kept; else nothing. */
  /** Show the moment: an instant replay or the 3D picture (in the buffer), the stored recording, or nothing. */
  jump(ms: number, title?: string): 'buffer' | 'recording' | 'none';
  /** Lines another feature adds to Catch me up (poll results, #1082): text only, no jump. */
  notes: readonly string[];
  /** Ask the page to show the 3D picture (the embed page swaps its stage). */
  onShowPicture?: () => void;
}

const Ctx = createContext<LayerState | null>(null);

/** The layer of the watch page this sits in, or null outside one. */
export function useLiveLayer(): LayerState | null {
  return useContext(Ctx);
}

/**
 * The Anvil layer's state for one watch page: the page attaches its tape (LivePlayer `layer.attach`),
 * this reads it every second at the layer's playhead, joins the server's older pages
 * (/api/live/:key/layer) and hands the counts to the rail tabs, the overlay, the gear row and Catch me up.
 */
export function LiveLayerProvider({
  streamKey,
  rsn,
  startMs,
  store,
  initialChannels = [],
  onShowPicture,
  openReplay,
  notes = [],
  children,
}: {
  streamKey: string;
  rsn: string;
  startMs: number;
  store: LiveTapeStore;
  initialChannels?: StreamChannel[];
  onShowPicture?: () => void;
  /** Play a moment in the buffer as an instant replay; false: not offered here (the picture seeks instead). */
  openReplay?: (fromMs: number, toMs: number, title: string) => boolean;
  notes?: readonly string[];
  children: ReactNode;
}) {
  useSyncExternalStore(store.subscribe, store.getVersion, store.getVersion);
  const videoClock = useRef<(() => number | null) | null>(null);
  // The streamer's video fills the stage (the 3D picture isn't drawn): the video is the clock.
  const videoOnStage = useRef(false);
  const [tick, setTick] = useState<LayerState['tick']>({ headMs: null, firstMs: null, newestMs: null });
  const [ring, setRing] = useState<StatsPart | null>(null);
  const [running, setRunning] = useState<LayerState['running']>(null);
  const [meta, setMeta] = useState<LayerMeta | null>(null);
  const [pages, setPages] = useState<Map<number, StatsPart>>(new Map());
  const ringFirst = useRef<number | null>(null);
  const pagesRef = useRef(new Map<number, StatsPart>());

  const head = useCallback((): number | null => {
    const src = store.get();
    if (!src) return null;
    const { newestMs } = heldSpan(src.frames());
    return layerHeadMs({ pictureMs: src.headMs(), videoMs: videoClock.current?.() ?? null, newestMs, pictureShown: !(videoOnStage.current && videoClock.current) });
  }, [store]);

  // The ring, counted at the playhead.
  useEffect(() => {
    let last = '';
    const read = () => {
      const src = store.get();
      if (!src || document.hidden) return;
      const frames = src.frames();
      const span = heldSpan(frames);
      const h = head();
      ringFirst.current = span.firstMs;
      const t = { headMs: h, firstMs: span.firstMs, newestMs: span.newestMs };
      setTick((cur) => (cur.headMs === t.headMs && cur.firstMs === t.firstMs && cur.newestMs === t.newestMs ? cur : t));
      if (h == null || !frames.length) return;
      const part = computeStatsPart(frames, { toMs: h, npcName: (id) => src.npcName(id), item: cachedItem });
      const k = JSON.stringify([part.kills.length, part.deaths.length, part.loot.length, part.hits, part.xp, part.tripEnds.length, part.levels.length, part.fromMs, part.loot.map((l) => l.value)]);
      if (k !== last) {
        last = k;
        setRing(part);
      }
      const r = runningFight(frames, h);
      setRunning((cur) => (JSON.stringify(cur) === JSON.stringify(r) ? cur : r));
    };
    read();
    const t = setInterval(read, LAYER_TICK_MS);
    return () => clearInterval(t);
  }, [store, head]);

  // The server's half: the stream's older pages, before the ring, and the channels (every minute).
  useEffect(() => {
    let stop = false;
    const load = async () => {
      const before = ringFirst.current;
      const r = await clanFetch(`/api/live/${streamKey}/layer${before ? `?before=${before}` : ''}`).catch(() => null);
      const j = r?.ok ? ((await r.json().catch(() => null)) as LayerMeta | null) : null;
      if (stop || !j) return;
      setMeta(j);
      if (!before) return;
      // Whole pages once; the last (partial) page again on each load.
      const want: number[] = [];
      for (let n = 0; n < j.pages; n++) if (n === j.pages - 1 || !pagesRef.current.has(n)) want.push(n);
      for (const n of want) {
        const pr = await clanFetch(`/api/live/${streamKey}/layer?page=${n}&before=${before}`).catch(() => null);
        const pj = pr?.ok ? ((await pr.json().catch(() => null)) as { part?: StatsPart } | null) : null;
        if (stop) return;
        if (pj?.part) {
          pagesRef.current.set(n, pj.part);
          setPages(new Map(pagesRef.current));
        }
      }
    };
    const first = setTimeout(() => void load(), 2_500);
    const t = setInterval(() => void load(), 60_000);
    return () => {
      stop = true;
      clearTimeout(first);
      clearInterval(t);
    };
  }, [streamKey]);

  useLookupWarm(ring);

  const part = useMemo(() => {
    if (!ring) return null;
    // Server pages count only what lies before the ring's own counting starts: never twice.
    const older = [...pages.values()].map((p) => ({ ...p, ...cutPart(p, ring.fromMs) }));
    return mergeParts([...older, ring]);
  }, [ring, pages]);
  const stats = useMemo(() => (part && tick.headMs != null ? summarize(part, { startMs, headMs: tick.headMs, pbs: meta?.pbs }) : null), [part, tick.headMs, startMs, meta?.pbs]);

  const jump = useCallback(
    (ms: number, title = 'Replay'): 'buffer' | 'recording' | 'none' => {
      const src = store.get();
      const h = head();
      const span = src ? heldSpan(src.frames()) : { firstMs: null };
      if (src && span.firstMs != null && h != null && ms >= span.firstMs && ms <= h) {
        // Never past the layer's head: the replay ends where the viewer's picture is.
        if (openReplay?.(Math.max(span.firstMs, ms - REPLAY_LEAD_MS), Math.min(h, ms + REPLAY_TAIL_MS), title)) return 'buffer';
        onShowPicture?.();
        src.seek(ms - 3_000);
        return 'buffer';
      }
      if (meta?.replay) {
        const at = Math.max(0, Math.round((ms - startMs) / 1000) - 3);
        window.open(`${meta.replay}${meta.replay.includes('?') ? '&' : '?'}t=${at}`, '_blank', 'noopener');
        return 'recording';
      }
      return 'none';
    },
    [store, head, meta?.replay, startMs, onShowPicture, openReplay],
  );

  const value = useMemo<LayerState>(
    () => ({
      streamKey,
      rsn,
      startMs,
      store,
      head,
      source: () => store.get(),
      tick,
      stats,
      part,
      running,
      meta: meta ?? (initialChannels.length ? { firstMs: startMs, pageMs: 0, pages: 0, pbs: [], replay: null, channels: initialChannels } : null),
      setVideoClock: (fn, onStage = false) => {
        videoClock.current = fn;
        videoOnStage.current = onStage && fn != null;
      },
      jump,
      notes,
      onShowPicture,
    }),
    [streamKey, rsn, startMs, store, head, tick, stats, part, running, meta, initialChannels, jump, notes, onShowPicture],
  );
  return <Ctx.Provider value={value}>{children}</Ctx.Provider>;
}

/** A server page with only what lies before `beforeMs` (pages end before the ring; this guards overlap). */
function cutPart(p: StatsPart, beforeMs: number): Partial<StatsPart> {
  if (p.toMs < beforeMs) return {};
  return {
    kills: p.kills.filter((k) => k.endMs < beforeMs),
    deaths: p.deaths.filter((d) => d < beforeMs),
    loot: p.loot.filter((l) => l.ms < beforeMs),
    tripEnds: p.tripEnds.filter((t) => t < beforeMs),
    levels: p.levels.filter((l) => l.ms < beforeMs),
  };
}
