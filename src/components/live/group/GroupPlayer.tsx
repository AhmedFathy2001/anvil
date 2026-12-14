'use client';

import { useCallback, useEffect, useRef, useState } from 'react';

import BetaTag from '@/components/BetaTag';
import ClanLink from '@/components/ClanLink';
import Replay3DViewer, { type ViewerScene } from '@/components/Replay3DViewer';
import { wikiImageUrl } from '@/lib/assetUrls';
import { clanFetch } from '@/lib/clanFetch';
import type { GroupFeed, GroupState } from '@/lib/liveGroup';
import { groupLine, writeGroupCursors, type GroupMemberView } from '@/lib/liveGroupRules';
import type { Replay3D } from '@/lib/replay3d';
import { alignTapes, groupClock, keyByName, mergeForPov, orbsOf, sceneEdge, tickNumbers, type GroupAlign, type GroupTape, type MergedReplay } from '@/lib/replay3d/groupMerge';
import { frameDiff } from '@/lib/liveBuffer';

import GroupVideos, { type GroupVideoRender } from './GroupVideos';

/** How often the feed is asked (ms), and how much of each tape is kept (ms). */
const POLL_MS = 1_500;
const KEEP_MS = 120_000;
/** The merged scene's window: this many ticks behind the edge (a minute). */
const WINDOW_TICKS = 100;
/** The picture keeps this far behind the newest merged tick (ms), so it plays smoothly as ticks arrive. */
const BUFFER_MS = 3_000;
/** The alignment is worked out again at most this often (ms). */
const ALIGN_EVERY_MS = 5_000;

interface HeldTape extends GroupTape {
  cursor: { seq: number; after: number } | null;
}

/** What is selected: a member's stream (their eyes and HUD), a member not streaming (seen by others), or the free camera. */
type Pick = { kind: 'pov'; userId: number } | { kind: 'free' };

const PLATFORM_LABEL: Record<string, string> = { twitch: 'Twitch', youtube: 'YouTube', kick: 'Kick' };
const MEMBER_COLOURS = ['#e3b38a', '#9fc6e8', '#a8d6a0', '#c9a7e0', '#f0a35c', '#e8a3b4', '#7fd1c4', '#d9d27a'];

/**
 * Group view (canvas A2a/A2b, C3a/C3b): several players' live tapes as ONE scene (lib/replay3d/groupMerge), one
 * renderer. Pick a player to see through their eyes with their HUD (and their video, when they stream one); a
 * player not streaming is followed as the others see them, with no HUD; Free camera orbits the whole scene with
 * names over everyone. Every feed is already held to the group's longest delay on the server.
 */
export default function GroupPlayer({ initial, renderVideo }: { initial: GroupState; renderVideo?: GroupVideoRender }) {
  const [state, setState] = useState(initial);
  const [pick, setPick] = useState<Pick>(() => {
    const first = initial.members.find((m) => m.streamKey);
    return first ? { kind: 'pov', userId: first.userId } : { kind: 'free' };
  });
  /** The scene's data: remounted (n) only when the place changes. */
  const [slot, setSlot] = useState<{ n: number; data: Replay3D } | null>(null);
  const [scene, setScene] = useState<ViewerScene | null>(null);
  const [orbs, setOrbs] = useState<Map<string, ReturnType<typeof orbsOf>>>(new Map());
  const [synced, setSynced] = useState<{ linked: number; streams: number } | null>(null);
  const [tags, setTags] = useState<{ name: string; x: number; y: number; colour: string; streaming: boolean }[]>([]);
  const [gone, setGone] = useState(false);
  const stage = useRef<HTMLDivElement>(null);

  const st = useRef({
    tapes: new Map<string, HeldTape>(),
    ref: undefined as string | undefined,
    msBase: null as number | null,
    al: null as GroupAlign | null,
    alignedAt: 0,
    held: null as MergedReplay | null,
    base: null as string | null,
    restart: false,
    seekTick: null as number | null,
    pumping: false,
    dirty: false,
    started: false,
    mounting: false,
    n: 0,
  });

  const members = state.members;
  const pickRef = useRef(pick);
  useEffect(() => {
    pickRef.current = pick;
  }, [pick]);
  const colourOf = useCallback((userId: number) => MEMBER_COLOURS[Math.max(0, members.findIndex((m) => m.userId === userId)) % MEMBER_COLOURS.length], [members]);
  const picked = pick.kind === 'pov' ? (members.find((m) => m.userId === pick.userId) ?? null) : null;

  /** The tape the scene is built from: the picked streamer's, else (someone not streaming, or free) a tape that sees them, else any. */
  const baseFor = useCallback((p: Pick): string | null => {
    const s = st.current;
    const tapes = [...s.tapes.values()].filter((t) => t.frames.length);
    if (!tapes.length) return null;
    if (p.kind === 'pov') {
      const m = members.find((x) => x.userId === p.userId);
      if (m?.streamKey && s.tapes.get(m.streamKey)?.frames.length) return m.streamKey;
      if (m && !m.streamKey) {
        const seen = tapes.find((t) => keyByName(t, m.name));
        if (seen) return seen.id;
      }
    }
    if (s.base && s.tapes.get(s.base)?.frames.length) return s.base;
    return tapes[0].id;
  }, [members]);

  /** Brings the scene on screen up to the merged replay held (lib/liveBuffer frameDiff), or swaps it whole (a new POV). */
  const pump = useCallback(async () => {
    const s = st.current;
    if (!s.held || s.mounting) return;
    if (!scene) {
      if (!slot) {
        s.mounting = true;
        setSlot({ n: ++s.n, data: s.held as unknown as Replay3D });
      }
      return;
    }
    if (s.pumping) {
      s.dirty = true;
      return;
    }
    s.pumping = true;
    try {
      do {
        s.dirty = false;
        const held = s.held!;
        const restart = s.restart;
        s.restart = false;
        const d = restart ? { dropped: scene.replay.frames.length, added: held.frames.length } : frameDiff(scene.replay.frames as unknown[][], held.frames);
        if (!d.dropped && !d.added) continue;
        const ok = await scene.extend({ ...(held as unknown as Replay3D) }, d.dropped, d.added);
        if (!ok) {
          // Somewhere the built map doesn't reach (a teleport, the next room): a new scene there.
          s.mounting = true;
          setScene(null);
          setSlot({ n: ++s.n, data: held as unknown as Replay3D });
          break;
        }
        if (s.seekTick != null) {
          const i = held.ticks.indexOf(s.seekTick);
          if (i >= 0) scene.playback.seek(scene.playback.tickTime(i));
          s.seekTick = null;
        }
      } while (s.dirty);
    } finally {
      s.pumping = false;
    }
  }, [scene, slot]);

  /** Lines the tapes up again (now and then), and merges them for the picked POV. */
  const rebuild = useCallback(
    (p: Pick, force = false) => {
      const s = st.current;
      const tapes = [...s.tapes.values()].filter((t) => t.frames.length);
      if (!tapes.length) return;
      const now = Date.now();
      if (force || !s.al || now - s.alignedAt > ALIGN_EVERY_MS || tapes.some((t) => !s.al!.shift.has(t.id))) {
        const al = alignTapes(tapes, { ref: s.ref, prior: s.al });
        if (s.ref && al.ref !== s.ref) {
          // The reference stream went: the tick count starts over, and so does the scene.
          s.msBase = null;
          s.restart = true;
        }
        s.ref = al.ref;
        s.al = al;
        s.alignedAt = now;
        s.msBase ??= groupClock(tapes, al);
        const scenes = new Map<number, number>();
        for (const n of al.scene.values()) scenes.set(n, (scenes.get(n) ?? 0) + 1);
        setSynced({ linked: Math.max(...scenes.values()), streams: tapes.length });
      }
      const al = s.al!;
      const base = baseFor(p);
      if (!base) return;
      if (base !== s.base) {
        // A new POV: the same moment of the game, seen from them.
        const sc = scene;
        if (sc && s.held) {
          const i = sc.playback.tickAt(sc.playback.time());
          s.seekTick = s.held.ticks[i] ?? null;
        }
        s.restart = s.held != null;
        s.base = base;
      }
      const sceneNo = al.scene.get(base) ?? 0;
      const edge = sceneEdge(tapes, al, sceneNo) ?? 0;
      const merged = mergeForPov(tapes, al, base, { from: edge - WINDOW_TICKS, msBase: s.msBase ?? undefined });
      if (!merged) return;
      s.held = merged;
      setOrbs(new Map(tapes.map((t) => [t.id, orbsOf(t)])));
      void pump();
    },
    [baseFor, pump, scene],
  );

  // The feed: about every 1.5 s while the tab shows. Each stream's join, then only its new ticks.
  useEffect(() => {
    let stop = false;
    let timer: ReturnType<typeof setTimeout> | undefined;
    const s = st.current;
    const tick = async () => {
      if (stop) return;
      if (document.visibilityState !== 'hidden') {
        try {
          const cursors = new Map([...s.tapes].flatMap(([k, t]) => (t.cursor ? [[k, t.cursor] as const] : [])));
          const res = await clanFetch(`/api/live/group/${state.key}/feed${cursors.size ? `?c=${encodeURIComponent(writeGroupCursors(cursors))}` : ''}`, { cache: 'no-store' });
          if (res.status === 404 || res.status === 403) {
            setGone(true);
            return;
          }
          if (res.ok) {
            const feed = (await res.json()) as GroupFeed;
            const keep = new Set(feed.streams.map((x) => x.key));
            for (const k of [...s.tapes.keys()]) if (!keep.has(k)) s.tapes.delete(k);
            for (const f of feed.streams) {
              const name = members.find((m) => m.streamKey === f.key)?.name ?? '';
              let t = s.tapes.get(f.key);
              if (f.join !== undefined) {
                const frames = (f.join?.frames ?? []) as unknown[][];
                t = { id: f.key, name, frames, ticks: tickNumbers(frames), looks: (f.join?.looks ?? {}) as Record<string, unknown>, cursor: f.cursor };
                if (s.ref === f.key) s.ref = undefined;
                s.tapes.set(f.key, t);
                continue;
              }
              if (!t) continue;
              for (const b of f.batches ?? []) {
                const lastMs = t.frames.length ? (t.frames[t.frames.length - 1][0] as number) : -Infinity;
                const fresh = b.frames.filter((fr) => (fr[0] as number) > lastMs);
                if (!fresh.length) continue;
                const prev = t.frames[t.frames.length - 1];
                const ticks = tickNumbers(fresh, prev ? t.ticks[t.ticks.length - 1] : 0, prev);
                t.frames.push(...fresh);
                t.ticks.push(...ticks);
                if (b.looks) t.looks = { ...(t.looks ?? {}), ...b.looks };
              }
              t.cursor = f.cursor;
              // Only the last two minutes are kept (their tick numbers stay).
              const newest = t.frames.length ? (t.frames[t.frames.length - 1][0] as number) : 0;
              let cut = 0;
              while (cut < t.frames.length - 1 && (t.frames[cut][0] as number) < newest - KEEP_MS) cut++;
              if (cut) {
                t.frames.splice(0, cut);
                t.ticks.splice(0, cut);
              }
            }
            rebuild(pickRef.current);
          }
        } catch {
          // A failed ask: the next one tries again.
        }
      }
      if (!stop) timer = setTimeout(tick, POLL_MS);
    };
    void tick();
    return () => {
      stop = true;
      if (timer) clearTimeout(timer);
    };
  }, [state.key, members, rebuild]);

  // Who is in the group, now and then (someone starts or stops streaming, joins or leaves).
  useEffect(() => {
    const id = setInterval(async () => {
      const res = await clanFetch(`/api/live/group/${state.key}`, { cache: 'no-store' }).catch(() => null);
      if (res?.ok) setState((await res.json()) as GroupState);
    }, 20_000);
    return () => clearInterval(id);
  }, [state.key]);

  // The scene is ready: start a little behind the newest tick, then play on.
  useEffect(() => {
    const s = st.current;
    s.mounting = false;
    if (!scene) return;
    const pb = scene.playback;
    if (s.seekTick != null && s.held) {
      const i = s.held.ticks.indexOf(s.seekTick);
      pb.seek(pb.tickTime(Math.max(0, i)));
      s.seekTick = null;
    } else pb.seek(Math.max(0, pb.duration - BUFFER_MS));
    pb.play();
    applyPick(scene, pickRef.current, members, st.current);
    void pump();
    // Never fall far behind the newest tick, never sit stopped at the end waiting.
    const id = setInterval(() => {
      if (pb.time() < pb.duration - 4 * BUFFER_MS) pb.seek(pb.duration - BUFFER_MS);
      if (!pb.playing()) pb.play();
    }, 1000);
    return () => clearInterval(id);
  }, [scene, members, pump]);

  // A new pick: the scene from their tape (or the same), the camera and HUD theirs.
  useEffect(() => {
    rebuild(pick, false);
    if (scene) applyPick(scene, pick, members, st.current);
  }, [pick, rebuild, scene, members]);

  // Names over everyone in free camera (as Player Indicators would): placed each frame from the scene.
  useEffect(() => {
    if (!scene || pick.kind !== 'free') return;
    let raf = 0;
    let last = 0;
    const loop = (t: number) => {
      raf = requestAnimationFrame(loop);
      if (t - last < 100) return;
      last = t;
      const el = stage.current;
      const al = st.current.al;
      if (!el || !al) return;
      const cam = scene.view.renderer.camera;
      const out: typeof tags = [];
      for (const m of members) {
        const key = memberKey(m, scene, st.current);
        if (!key) continue;
        const p = scene.playback.actorPosition(key);
        if (!p) continue;
        const v = p.clone().project(cam);
        if (v.z > 1 || Math.abs(v.x) > 1.1 || Math.abs(v.y) > 1.1) continue;
        out.push({ name: m.name, x: ((v.x + 1) / 2) * el.clientWidth, y: ((1 - v.y) / 2) * el.clientHeight, colour: colourOf(m.userId), streaming: !!m.streamKey });
      }
      setTags(out);
    };
    raf = requestAnimationFrame(loop);
    return () => cancelAnimationFrame(raf);
  }, [scene, pick, members, colourOf]);

  // Number keys: 1-9 a player, 0 the free camera.
  useEffect(() => {
    const onKey = (e: KeyboardEvent) => {
      if (e.target instanceof HTMLElement && (e.target.isContentEditable || /^(INPUT|TEXTAREA|SELECT)$/.test(e.target.tagName))) return;
      if (e.key === '0') setPick({ kind: 'free' });
      const n = Number(e.key);
      if (n >= 1 && n <= members.length) setPick({ kind: 'pov', userId: members[n - 1].userId });
    };
    window.addEventListener('keydown', onKey);
    return () => window.removeEventListener('keydown', onKey);
  }, [members]);

  const onScene = useCallback((s: ViewerScene | null) => setScene(s), []);
  const streaming = members.filter((m) => m.streamKey);
  const hudOn = pick.kind === 'pov' && !!picked?.streamKey;
  const povText = pick.kind === 'free' ? 'Free camera' : picked ? (picked.streamKey ? `${picked.name}’s view and HUD` : `${picked.name}, as the others see them, no HUD`) : '';
  const allSynced = synced && synced.linked === synced.streams;
  const share = useCallback(() => {
    void navigator.clipboard?.writeText(window.location.href).catch(() => undefined);
  }, []);

  return (
    <div className="flex min-h-[calc(100vh-4rem)] flex-col bg-[#141010] text-foreground" data-testid="group-view">
      <header className="flex h-[60px] shrink-0 items-center gap-3 border-b border-card-border bg-[#100d0c] px-4">
        <ClanLink href="/live" className="inline-flex h-9 items-center gap-1.5 rounded-md px-2 text-[13px] text-text-muted hover:text-gold">
          <svg viewBox="0 0 24 24" width={16} height={16} fill="none" stroke="currentColor" strokeWidth={2} strokeLinecap="round" strokeLinejoin="round" aria-hidden>
            <path d="M19 12H5M12 19l-7-7 7-7" />
          </svg>
          Live now
        </ClanLink>
        <span className="h-6 w-px bg-card-border" />
        <div className="min-w-0 leading-tight">
          <h1 className="truncate font-display text-[19px] font-semibold">{state.title}</h1>
          <p className="truncate text-xs text-text-muted" data-testid="group-line">
            {groupLine(members, state.holdMs, state.kind)}
          </p>
        </div>
        {streaming.length > 0 && !gone && (
          <span className="ml-3 inline-flex items-center gap-1 rounded bg-[#cf4a3e] px-1.5 py-0.5 text-[10.5px] font-bold uppercase tracking-wide text-white">
            <i className="h-1.5 w-1.5 rounded-full bg-white" />
            Live
          </span>
        )}
        <BetaTag className="ml-2" />
        <div className="ml-auto flex items-center gap-2">
          {synced && streaming.length > 0 && (
            <span className={`hidden items-center gap-2 text-[12.5px] font-semibold md:inline-flex ${allSynced ? 'text-[#7fd18b]' : 'text-text-muted'}`} data-testid="group-sync">
              <span className={`h-2 w-2 rounded-full ${allSynced ? 'bg-[#7fd18b]' : 'bg-text-muted'}`} />
              {allSynced ? 'All feeds synced, held to the slowest stream' : `${synced.linked} of ${synced.streams} feeds in one scene, held to the slowest stream`}
            </span>
          )}
          <button type="button" onClick={share} className="inline-flex h-9 items-center gap-2 rounded-lg border border-card-border px-3.5 text-[13px] text-foreground/85 hover:border-gold/50 hover:text-gold">
            <svg viewBox="0 0 24 24" width={15} height={15} fill="none" stroke="currentColor" strokeWidth={2} strokeLinecap="round" strokeLinejoin="round" aria-hidden>
              <path d="M15 5l6 6-6 6" />
              <path d="M21 11h-9a8 8 0 0 0-8 8" />
            </svg>
            Share
          </button>
        </div>
      </header>
      <div className="flex min-h-0 flex-1 flex-col gap-4 p-4 lg:flex-row">
        <div className="flex min-w-0 flex-1 flex-col gap-3">
          <div ref={stage} className="relative min-h-[360px] flex-1 overflow-hidden rounded-xl border border-card-border bg-black" data-testid="group-stage">
            {slot && !gone && (
              <div className="absolute inset-0">
                <Replay3DViewer key={slot.n} id={0} data={slot.data} fixture={false} bare autoplay={false} shareKey={`live-group:${state.key}`} onScene={onScene} fillFrame={pick.kind === 'free'} hud={hudOn} plugins={hudOn} pointer={() => pick.kind === 'pov' && hudOn} cameraKey={false} />
              </div>
            )}
            {(!slot || gone) && (
              <div className="absolute inset-0 flex flex-col items-center justify-center gap-2 px-6 text-center">
                <p className="text-sm font-semibold text-white">{gone ? 'This group has ended' : streaming.length ? 'Lining up everyone’s game…' : 'Nobody in this group is streaming right now'}</p>
                {!gone && !streaming.length && <p className="text-xs text-white/60">The scene starts when one of them goes live.</p>}
              </div>
            )}
            {(pick.kind === 'free' ? tags : []).map((t) => (
              <span key={t.name} className="pointer-events-none absolute inline-flex -translate-x-1/2 -translate-y-[160%] items-center gap-1 rounded bg-black/70 px-1.5 py-0.5 text-[11px] font-semibold" style={{ left: t.x, top: t.y, color: t.streaming ? '#fff' : 'rgba(255,255,255,.6)' }}>
                <span className="h-[7px] w-[7px] rounded-full" style={{ background: t.colour }} />
                {t.name}
              </span>
            ))}
            <div className="absolute left-3 top-3 flex items-center gap-2">
              <span className="inline-flex items-center gap-2 rounded-lg bg-black/75 px-2.5 py-1.5 text-[13px] font-semibold text-white">
                <svg viewBox="0 0 24 24" width={15} height={15} fill="none" stroke="currentColor" strokeWidth={2} strokeLinecap="round" strokeLinejoin="round" aria-hidden>
                  <path d="M12 2l9 5v10l-9 5-9-5V7z" />
                  <path d="M12 22V12" />
                  <path d="M21 7l-9 5-9-5" />
                </svg>
                {state.kind === 'cvc' ? 'Both sides, one scene' : `Built from ${streaming.length} ${streaming.length === 1 ? 'stream' : 'streams'}`}
              </span>
              {povText && (
                <span className="rounded-lg bg-black/75 px-2.5 py-1.5 text-xs text-gold" data-testid="group-pov">
                  {povText}
                </span>
              )}
            </div>
            <div className="absolute bottom-3 left-3 rounded-lg bg-black/75 px-2.5 py-1.5 text-[11.5px] text-white/85">
              {pick.kind === 'free' ? 'Drag to orbit, scroll to zoom. Names show who is who.' : 'One scene built from everyone’s game data. Pick a player to see through their eyes.'}
            </div>
          </div>
          <div className="flex shrink-0 gap-2 overflow-x-auto" role="group" aria-label="Whose view">
            {members.map((m, i) => {
              const on = pick.kind === 'pov' && pick.userId === m.userId;
              const o = m.streamKey ? orbs.get(m.streamKey) : null;
              return (
                <button
                  key={m.userId}
                  type="button"
                  onClick={() => setPick({ kind: 'pov', userId: m.userId })}
                  aria-pressed={on}
                  data-testid="group-pov-button"
                  className={`flex min-w-[140px] flex-1 flex-col gap-1 rounded-lg border px-2.5 py-2 text-left transition-colors ${on ? 'border-gold bg-gold/10' : 'border-card-border bg-[#1c1714] hover:border-gold/50'} ${m.streamKey ? '' : 'opacity-70'}`}
                >
                  <span className="flex w-full items-center gap-1.5 text-[12.5px] font-semibold">
                    <span className={`h-1.5 w-1.5 shrink-0 rounded-full border ${m.streamKey ? 'border-[#cf4a3e] bg-[#cf4a3e]' : 'border-text-muted bg-transparent'}`} />
                    <span className="h-2 w-2 shrink-0 rounded-full" style={{ background: colourOf(m.userId) }} aria-hidden />
                    <span className="truncate">{m.name}</span>
                    {m.paused && <span className="shrink-0 rounded bg-black/60 px-1 text-[9.5px] font-semibold uppercase tracking-wider text-gold" data-testid="group-member-paused">Paused</span>}
                    {i < 9 && <kbd className="ml-auto rounded border border-card-border px-1 font-mono text-[10px] text-text-muted">{i + 1}</kbd>}
                  </span>
                  {m.streamKey ? (
                    <>
                      <Bar icon={wikiImageUrl('Hitpoints_icon.png')} label="Hitpoints" value={o?.hp ?? null} max={o?.maxHp ?? null} colour={o && o.maxHp > 0 && o.hp / o.maxHp < 0.4 ? '#cf4a3e' : '#3ecf62'} />
                      <Bar icon={wikiImageUrl('Prayer_icon.png')} label="Prayer" value={o?.prayer ?? null} max={o?.maxPrayer ?? null} colour="#7fb6e8" />
                    </>
                  ) : (
                    <span className="text-[10.5px] leading-snug text-text-muted">Not streaming. Seen by the others, no HUD.</span>
                  )}
                </button>
              );
            })}
            <button
              type="button"
              onClick={() => setPick({ kind: 'free' })}
              aria-pressed={pick.kind === 'free'}
              data-testid="group-free-camera"
              className={`flex w-[120px] shrink-0 flex-col items-center justify-center gap-1 rounded-lg border text-[12.5px] font-semibold transition-colors ${pick.kind === 'free' ? 'border-gold bg-gold/10 text-gold' : 'border-card-border bg-[#1c1714] text-foreground/85 hover:border-gold/50'}`}
            >
              <svg viewBox="0 0 24 24" width={18} height={18} fill="none" stroke="currentColor" strokeWidth={2} strokeLinecap="round" strokeLinejoin="round" aria-hidden>
                <circle cx="12" cy="12" r="3" />
                <path d="M12 3a9 9 0 0 1 9 9" />
                <path d="M12 21a9 9 0 0 1-9-9" />
              </svg>
              Free camera
              <kbd className="rounded border border-card-border px-1 font-mono text-[10px] text-text-muted">0</kbd>
            </button>
          </div>
        </div>
        <GroupVideos members={members} picked={picked} colourOf={colourOf} onPick={(userId) => setPick({ kind: 'pov', userId })} render={renderVideo} labels={PLATFORM_LABEL} />
      </div>
    </div>
  );
}

function Bar({ icon, label, value, max, colour }: { icon: string; label: string; value: number | null; max: number | null; colour: string }) {
  const w = value != null && max ? Math.max(0, Math.min(100, Math.round((value / max) * 100))) : 0;
  return (
    <span className="flex w-full items-center gap-1.5 text-[10.5px] tabular-nums text-text-muted">
      {/* eslint-disable-next-line @next/next/no-img-element */}
      <img src={icon} alt={label} width={12} height={12} className="h-3 w-3 [image-rendering:pixelated]" />
      <span className="h-1.5 flex-1 rounded-full bg-white/[0.07]">
        <span className="block h-full rounded-full" style={{ width: `${w}%`, background: colour }} />
      </span>
      <span className="w-6 text-right">{value ?? ''}</span>
    </span>
  );
}

/** A member's actor in the scene now: `me` for the POV, else the key the alignment found them under, or by name. */
function memberKey(m: GroupMemberView, scene: ViewerScene, s: { al: GroupAlign | null; base: string | null; tapes: Map<string, HeldTape> }): string | null {
  if (m.streamKey && m.streamKey === s.base) return 'me';
  if (m.streamKey) {
    const k = s.al?.self.get(m.streamKey);
    return k ?? null;
  }
  const base = s.base ? s.tapes.get(s.base) : null;
  for (const t of base ? [base, ...s.tapes.values()] : s.tapes.values()) {
    const k = keyByName(t, m.name);
    if (k) return k;
  }
  void scene;
  return null;
}

/** The camera for a pick: through the streamer's own camera, behind someone not streaming, or free. */
function applyPick(scene: ViewerScene, p: Pick, members: readonly GroupMemberView[], s: { al: GroupAlign | null; base: string | null; tapes: Map<string, HeldTape> }) {
  if (p.kind === 'free') {
    scene.cam.free = true;
    scene.follow(null);
    return;
  }
  const m = members.find((x) => x.userId === p.userId);
  if (!m) return;
  if (m.streamKey && m.streamKey === s.base) {
    scene.cam.reset();
    scene.follow(scene.me);
    if (scene.cam.recorded) scene.cam.useRecorded();
    else scene.cam.free = true;
    return;
  }
  const key = memberKey(m, scene, s);
  scene.cam.free = true;
  scene.cam.reset();
  scene.follow(key);
}

export type { GroupVideoRender };
