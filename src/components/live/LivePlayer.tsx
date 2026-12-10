'use client';

import { useCallback, useEffect, useRef, useState } from 'react';

import ClanLink from '@/components/ClanLink';
import Replay3DViewer, { type ViewerScene } from '@/components/Replay3DViewer';
import SoundControls from '@/components/replay3d/SoundControls';
import { Icon } from '@/components/studio/icons';
import { clanFetch } from '@/lib/clanFetch';
import { LIVE_FAR_BEHIND_MS, LIVE_PREFETCH_MS, delayLabel, joinAt, nextStretch } from '@/lib/liveStreamRules';
import { toSessionMs } from '@/lib/studio/sessionPlayer';
import type { StreamState } from '@/lib/liveStream';

/** The state is asked for this often (the edge moves, viewers come and go, the stream ends). */
const POLL_MS = 4_000;

type Stretch = { from: number; to: number; n: number };

/** A random id this browser keeps for the stream, only so the viewer count counts it once. */
function viewerId(): string {
  try {
    const k = 'anvil-live-viewer';
    let v = sessionStorage.getItem(k);
    if (!v) {
      v = Array.from(crypto.getRandomValues(new Uint8Array(12)), (b) => b.toString(16).padStart(2, '0')).join('');
      sessionStorage.setItem(k, v);
    }
    return v;
  } catch {
    return '';
  }
}

/** A scene's last recorded tick (epoch ms), and where its playback stands as recorded time. */
const lastMsOf = (s: ViewerScene) => (s.replay.frames[s.replay.frames.length - 1]?.[0] as number | undefined) ?? 0;
function nowMsOf(s: ViewerScene): number {
  const pb = s.playback;
  const times = Array.from({ length: pb.ticks }, (_, i) => pb.tickTime(i));
  return toSessionMs(
    times,
    s.replay.frames.map((f) => f[0] as number),
    0,
    pb.time(),
  );
}

/**
 * A live stream on its watch page (/live/<key>): the rebuilt game, the streamer's delay behind.
 * The server only ever hands out ticks older than the delay; this plays them a stretch at a time,
 * a little behind the newest it may have so the next stretch is always loaded before the one on
 * screen runs out (built in a second, hidden player and swapped in at its end, as the session
 * player does). Falling far behind (a hidden tab) jumps back to the edge.
 */
export default function LivePlayer({ initial }: { initial: StreamState }) {
  const [state, setState] = useState(initial);
  const [slots, setSlots] = useState<[Stretch | null, Stretch | null]>([null, null]);
  const [active, setActive] = useState(0);
  const [ready, setReady] = useState<[boolean, boolean]>([false, false]);
  const [buffering, setBuffering] = useState(true);
  const [done, setDone] = useState(false);
  const [ownerHeard, setOwnerHeard] = useState(false);

  const scenes = useRef<[ViewerScene | null, ViewerScene | null]>([null, null]);
  const live = useRef({ state: initial, slots, active, n: 0 });
  useEffect(() => {
    live.current.state = state;
    live.current.slots = slots;
    live.current.active = active;
  });

  const put = useCallback((slot: number, w: Stretch | null) => {
    scenes.current[slot] = null;
    const next: [Stretch | null, Stretch | null] = slot === 0 ? [w, live.current.slots[1]] : [live.current.slots[0], w];
    live.current.slots = next;
    setSlots(next);
    setReady((r) => (slot === 0 ? [false, r[1]] : [r[0], false]));
  }, []);

  /** Starts (or starts again) at the buffer behind the edge, in the slot not on screen. */
  const join = useCallback(() => {
    const st = live.current.state;
    if (st.edgeMs - st.firstMs < 1_000) return;
    const other = scenes.current[live.current.active] ? 1 - live.current.active : live.current.active;
    put(other, { from: joinAt(st.edgeMs, st.firstMs), to: st.edgeMs, n: ++live.current.n });
    setBuffering(true);
  }, [put]);

  // The state, every few seconds.
  useEffect(() => {
    const v = viewerId();
    let stop = false;
    const tick = async () => {
      const r = await clanFetch(`/api/live/${initial.key}${v ? `?v=${v}` : ''}`, { cache: 'no-store' }).catch(() => null);
      const j = r?.ok ? ((await r.json().catch(() => null)) as StreamState | null) : null;
      if (j && !stop) {
        live.current.state = j;
        setState(j);
      }
    };
    const timer = setInterval(tick, POLL_MS);
    return () => {
      stop = true;
      clearInterval(timer);
    };
  }, [initial.key]);

  // Nothing playing yet: join as soon as there is something to watch.
  useEffect(() => {
    if (!slots[0] && !slots[1] && !state.over) join();
  }, [state, slots, join]);

  const sceneReady = useCallback(
    (slot: number, s: ViewerScene | null) => {
      scenes.current[slot] = s;
      setReady((r) => (slot === 0 ? [!!s, r[1]] : [r[0], !!s]));
      if (!s) return;
      if (s.audio) setOwnerHeard(s.audio.ownerHeard);
      s.playback.seek(0);
      const here = scenes.current[live.current.active];
      // Nothing on screen (the first stretch, or a jump back to the edge): this one plays now.
      if (!here || slot === live.current.active || !here.playback.playing()) {
        here?.playback.pause();
        live.current.active = slot;
        setActive(slot);
        s.playback.play();
        setBuffering(false);
      } else s.playback.pause();
    },
    [],
  );
  const onScene0 = useCallback((s: ViewerScene | null) => sceneReady(0, s), [sceneReady]);
  const onScene1 = useCallback((s: ViewerScene | null) => sceneReady(1, s), [sceneReady]);

  // A stretch that never builds (nothing held there yet, a failed load) is dropped and asked again.
  useEffect(() => {
    const timers = slots.map((w, i) =>
      w && !ready[i]
        ? setTimeout(() => {
            if (live.current.slots[i]?.n === w.n && !scenes.current[i]) put(i, null);
          }, 25_000)
        : null,
    );
    return () => timers.forEach((t) => t && clearTimeout(t));
  }, [slots, ready, put]);

  // The frame loop: the next stretch loads near the end of this one and plays when it ends.
  useEffect(() => {
    let raf = 0;
    const loop = () => {
      raf = requestAnimationFrame(loop);
      const { state: st, slots: sl, active: act } = live.current;
      const s = scenes.current[act];
      if (!s || !sl[act]) return;
      const pb = s.playback;
      const other = 1 - act;
      const end = lastMsOf(s);
      const at = nowMsOf(s);
      // A hidden tab stops the frames: back to the edge rather than playing minutes of catch-up.
      if (st.edgeMs - at > LIVE_FAR_BEHIND_MS && !sl[other]) {
        join();
        return;
      }
      if (end - at < LIVE_PREFETCH_MS && !sl[other]) {
        const next = nextStretch(end, st.edgeMs);
        if (next) put(other, { ...next, n: ++live.current.n });
      }
      if (pb.time() >= pb.duration - 2) {
        const there = scenes.current[other];
        if (there && sl[other]) {
          pb.pause();
          there.playback.seek(0);
          there.playback.play();
          live.current.active = other;
          setActive(other);
          setBuffering(false);
          // The stretch played is done with: its slot is free for the one after.
          put(act, null);
        } else if (st.over) setDone(true);
        else setBuffering(true);
      }
    };
    raf = requestAnimationFrame(loop);
    return () => cancelAnimationFrame(raf);
  }, [join, put]);

  const started = new Date(state.startedAt);
  const ended = !state.live;

  return (
    <div className="fixed inset-0 z-40 flex flex-col bg-background text-foreground" data-testid="live-player">
      <header className="flex h-11 shrink-0 items-center gap-2 border-b border-card-border bg-brown-dark px-2">
        <ClanLink href="/" className="inline-flex h-8 items-center gap-1.5 rounded px-2 text-xs text-text-muted hover:bg-white/[0.05] hover:text-foreground" title="Home">
          <Icon name="back" size={15} />
          <span className="max-sm:hidden">Anvil</span>
        </ClanLink>
        <span aria-hidden className="h-5 w-px bg-card-border" />
        <h1 className="min-w-0 truncate text-sm font-semibold">{state.rsn}</h1>
        {!done && !ended ? (
          <span className="inline-flex items-center gap-1.5 rounded bg-accent-red/15 px-1.5 py-0.5 text-[10px] font-semibold uppercase tracking-wider text-accent-red" data-testid="live-pill">
            <span aria-hidden className="h-1.5 w-1.5 animate-pulse rounded-full bg-accent-red" />
            Live
          </span>
        ) : (
          <span className="rounded bg-white/[0.06] px-1.5 py-0.5 text-[10px] font-semibold uppercase tracking-wider text-text-muted" data-testid="live-ended">
            {done || state.over ? 'Ended' : 'Ending'}
          </span>
        )}
        <span className="hidden text-xs text-text-muted sm:inline" data-testid="live-delay">
          {delayLabel(Math.round(state.delayMs / 1000))}
        </span>
        <span className="ml-auto text-xs tabular-nums text-text-muted" data-testid="live-viewers">
          {state.viewers === 1 ? '1 watching' : `${state.viewers} watching`}
        </span>
        <SoundControls heardDefault={ownerHeard} />
      </header>

      <main className="relative min-h-[240px] flex-1 overflow-hidden bg-black" data-testid="live-stage">
        {slots.map((w, i) =>
          w ? (
            <div key={i} className={`absolute inset-0 ${i === active ? '' : 'pointer-events-none opacity-0'}`} aria-hidden={i !== active}>
              <Replay3DViewer key={w.n} id={0} src={`/api/live/${state.key}/replay?from=${w.from}&to=${w.to}`} fixture={false} bare autoplay={false} onScene={i === 0 ? onScene0 : onScene1} />
            </div>
          ) : null,
        )}
        {(done || (state.over && !ready[active])) && (
          <div className="absolute inset-0 flex flex-col items-center justify-center gap-3 bg-black/80 px-4 text-center" data-testid="live-over">
            <p className="text-sm font-semibold text-white">{state.rsn}&rsquo;s stream has ended.</p>
            <p className="text-xs text-white/60">Started {started.toLocaleString(undefined, { dateStyle: 'medium', timeStyle: 'short' })}.</p>
            {state.sessionId != null && (
              <ClanLink href={`/replay/session/${state.sessionId}`} className="rounded border border-gold/50 bg-gold/10 px-3 py-1.5 text-xs font-semibold text-gold hover:bg-gold/20">
                Watch your recording
              </ClanLink>
            )}
          </div>
        )}
        {!done && !state.over && buffering && (
          <div className="pointer-events-none absolute left-1/2 top-3 -translate-x-1/2 rounded bg-black/70 px-2 py-1 text-[11px] text-white/80" data-testid="live-buffering">
            {state.edgeMs - state.firstMs < 1_000 ? `Starting soon: the stream shows ${delayLabel(Math.round(state.delayMs / 1000)).toLowerCase()}.` : 'Catching up…'}
          </div>
        )}
      </main>
    </div>
  );
}
