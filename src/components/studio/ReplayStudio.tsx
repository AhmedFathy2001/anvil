'use client';

import { useCallback, useEffect, useMemo, useRef, useState } from 'react';

import Replay3DViewer, { type ViewerScene } from '@/components/Replay3DViewer';
import { applyPose, poseAtTime, type PresetId } from '@/lib/replay3d/camera';
import { outputLength, pageFonts, type Branding } from '@/lib/replay3d/overlay';
import { drawCaptions, drawLook } from '@/lib/studio/draw2d';
import {
  buildTimeMap,
  captionsAt,
  DEFAULT_LOOK,
  freezeCrossed,
  GRADE_PRESETS,
  newEffectId,
  rateAt,
  sortEffects,
  zoomAt,
  zoomRect,
  type Effect,
  type EffectKind,
  type Look,
} from '@/lib/studio/effects';
import { EVENT_COLOURS, EVENT_KINDS, EVENT_LABELS, eventCounts, nearestEvent, replayEvents, suggestHighlight, type ReplayEventKind } from '@/lib/studio/events';
import { MAX_SEGMENTS, segmentLengths, type AspectId, type Segment, type SegmentCamera } from '@/lib/studio/sequence';

import { formatClock, makeClock, useClock, type Clock } from './clock';
import { Icon, type IconName } from './icons';
import { cameraChoices, ClipPanel, EffectsPanel, LookPanel, SharePanel, StitchPanel, type ShareInfo } from './panels';
import RenderDialog, { type RenderJob } from './RenderDialog';
import StudioTimeline from './StudioTimeline';
import { useSequenceDraft } from './useSequenceDraft';

const TICK = 600;
const SPEEDS = [0.25, 0.5, 1, 2] as const;
const ASPECT_RATIO: Record<AspectId, number> = { '16:9': 16 / 9, '9:16': 9 / 16, '1:1': 1 };

type Tab = 'clip' | 'effects' | 'look' | 'stitch' | 'share';
const TABS: { id: Tab; label: string; icon: IconName }[] = [
  { id: 'clip', label: 'Clip', icon: 'scissors' },
  { id: 'effects', label: 'Effects', icon: 'sparkle' },
  { id: 'look', label: 'Look', icon: 'palette' },
  { id: 'stitch', label: 'Stitch', icon: 'stack' },
  { id: 'share', label: 'Share', icon: 'share' },
];

const SHORTCUTS: [string, string][] = [
  ['Space or K', 'Play or pause'],
  ['← →', 'One tick back or on (shift: a second)'],
  ['[ ]', 'Previous or next moment'],
  ['I  O', 'Set the clip’s in or out at the playhead'],
  ['Home  End', 'Go to the in or out point'],
  ['L', 'Loop the clip'],
  ['1 to 6', 'Pick a camera'],
  ['C', 'Next camera'],
  ['- =', 'Slower or faster'],
  ['H', 'Interface on or off'],
  ['F', 'Fullscreen'],
  ['?', 'This list'],
];

function TimeReadout({ clock, duration }: { clock: Clock; duration: number }) {
  const t = useClock(clock);
  return (
    <span className="text-sm tabular-nums" data-testid="studio-time">
      <span className="text-foreground">{formatClock(t)}</span>
      <span className="text-text-muted"> / {formatClock(duration)}</span>
      <span className="ml-2 hidden text-[11px] text-text-muted sm:inline">tick {Math.floor(t / TICK) + 1}</span>
    </span>
  );
}

function IconButton({ icon, label, onClick, active, disabled, big, kbd }: { icon: IconName; label: string; onClick: () => void; active?: boolean; disabled?: boolean; big?: boolean; kbd?: string }) {
  return (
    <button
      type="button"
      onClick={onClick}
      disabled={disabled}
      aria-label={label}
      aria-pressed={active}
      title={kbd ? `${label} (${kbd})` : label}
      className={
        big
          ? 'inline-flex h-11 w-11 items-center justify-center rounded-full bg-gold text-brown-dark shadow-[0_0_0_4px_rgba(224,170,30,0.12)] hover:bg-gold-light disabled:opacity-40'
          : `inline-flex h-9 w-9 items-center justify-center rounded-md transition-colors disabled:opacity-40 ${active ? 'bg-gold/15 text-gold' : 'text-foreground/80 hover:bg-white/[0.06] hover:text-foreground'}`
      }
    >
      <Icon name={icon} size={big ? 20 : 18} />
    </button>
  );
}

/**
 * The replay studio: a scene replay in a big viewport with a real timeline (the replay's moments
 * marked on it), transport and camera controls, and the tools to make something of it: trim a clip,
 * lay effects on it, grade it, stitch it with clips from your other replays, and export a video made
 * in the browser. The 3D view is the viewer (components/Replay3DViewer, bare); everything here works
 * through its playback and camera, and the effects are a 2D post-process over what it draws.
 */
export default function ReplayStudio({ id, fixture, share, signedIn }: { id: number; fixture: boolean; share: ShareInfo | null; signedIn: boolean }) {
  const [scene, setScene] = useState<ViewerScene | null>(null);
  const [clock] = useState(makeClock);
  const [playing, setPlaying] = useState(false);
  const [speed, setSpeed] = useState(1);
  const [hud, setHud] = useState(true);
  const [camera, setCamera] = useState<SegmentCamera>('game');
  const [inMs, setIn] = useState(0);
  const [outMs, setOut] = useState(0);
  const [effects, setEffects] = useState<Effect[]>([]);
  const [look, setLook] = useState<Look>(DEFAULT_LOOK);
  const [selectedFx, setSelectedFx] = useState<string | null>(null);
  const [hiddenKinds, setHiddenKinds] = useState<Set<ReplayEventKind>>(() => new Set(['xp']));
  const [loop, setLoop] = useState(false);
  const [aspect, setAspect] = useState<AspectId>('16:9');
  const [quality, setQuality] = useState<'720p' | '1080p'>('720p');
  const [titleOn, setTitleOn] = useState(false);
  const [title, setTitle] = useState(share?.title ?? '');
  const [endOn, setEndOn] = useState(true);
  const [tab, setTab] = useState<Tab>('clip');
  const [job, setJob] = useState<RenderJob | null>(null);
  const [help, setHelp] = useState(false);
  const [fullscreen, setFullscreen] = useState(false);
  const [badge, setBadge] = useState<string | null>(null);
  const [toast, setToast] = useState<string | null>(null);
  const [draft, setDraft] = useSequenceDraft();

  const viewport = useRef<HTMLDivElement>(null);
  const stage = useRef<HTMLDivElement>(null);
  const crop = useRef<HTMLDivElement>(null);
  const overlay = useRef<HTMLCanvasElement>(null);

  const pb = scene?.playback ?? null;
  const duration = pb?.duration ?? 0;
  const hasUi = !!scene?.replay.frames.some((f) => f[5] != null);
  const hasRecorded = !!scene?.cam.recorded;
  const choices = useMemo(() => cameraChoices(hasRecorded), [hasRecorded]);

  const events = useMemo(() => {
    if (!scene) return [];
    const times = scene.replay.frames.map((_, i) => scene.playback.tickTime(i));
    return replayEvents(scene.replay.frames, { times });
  }, [scene]);
  const counts = useMemo(() => eventCounts(events), [events]);

  const flash = useCallback((text: string) => {
    setToast(text);
    window.setTimeout(() => setToast((t) => (t === text ? null : t)), 1800);
  }, []);

  // Everything the per-frame code reads, without re-subscribing it on each change.
  const live = useRef({ effects, look, inMs, outMs, loop, speed, aspect, camera, busy: false, prev: 0, frozenUntil: 0, badge: null as string | null });
  useEffect(() => {
    Object.assign(live.current, { effects, look, inMs, outMs, loop, speed, aspect, camera, busy: !!job });
  });

  // A new scene: trim to the whole replay, start where the link says (?t=12.4).
  const onScene = useCallback(
    (s: ViewerScene | null) => {
      setScene(s);
      if (!s) return;
      setIn(0);
      setOut(s.playback.duration);
      const t = Number(new URLSearchParams(window.location.search).get('t'));
      if (Number.isFinite(t) && t > 0) s.playback.seek(Math.min(s.playback.duration, t * 1000));
    },
    [],
  );

  // Per frame: the clock, slow motion, freezes, the clip loop, the punch-in and the overlay canvas.
  useEffect(() => {
    if (!pb) return;
    const fonts = pageFonts();
    const off = pb.onFrame((ms) => {
      const L = live.current;
      clock.set(ms);
      const isPlaying = pb.playing();
      setPlaying((p) => (p === isPlaying ? p : isPlaying));
      if (L.busy) return;
      let nextBadge: string | null = null;
      if (L.frozenUntil) nextBadge = 'Freeze frame';
      else if (isPlaying) {
        const fx = freezeCrossed(L.effects, L.prev, ms);
        if (fx) {
          pb.pause();
          pb.seek(fx.at);
          L.frozenUntil = performance.now() + fx.holdMs;
          L.prev = fx.at;
          nextBadge = 'Freeze frame';
          window.setTimeout(() => {
            if (!live.current.frozenUntil) return;
            live.current.frozenUntil = 0;
            pb.play();
          }, fx.holdMs);
        } else {
          if (L.loop && (ms >= L.outMs - 1 || ms < L.inMs - 1)) pb.seek(L.inMs);
          const r = rateAt(L.effects, ms);
          const want = L.speed * r;
          if (Math.abs(pb.speed() - want) > 1e-6) pb.setSpeed(want);
          if (r < 1) nextBadge = `Slow motion ${r}x`;
        }
      }
      if (!L.frozenUntil) L.prev = ms;
      if (nextBadge !== L.badge) {
        L.badge = nextBadge;
        setBadge(nextBadge);
      }

      // The punch-in: a CSS transform on the stage, the same rectangle the export crops.
      const st = stage.current;
      const vp = viewport.current;
      const cr = crop.current;
      if (st && vp && cr) {
        const z = zoomAt(L.effects, ms);
        if (z.scale > 1.001) {
          const v = vp.getBoundingClientRect();
          const c = cr.getBoundingClientRect();
          const rect = zoomRect(z);
          const S = 1 / rect.w;
          const cx = c.left - v.left;
          const cy = c.top - v.top;
          st.style.transform = `translate(${cx - S * (cx + rect.x * c.width)}px, ${cy - S * (cy + rect.y * c.height)}px) scale(${S})`;
        } else if (st.style.transform) st.style.transform = '';
      }
      // Captions, letterbox and vignette: drawn by the export's own code onto a canvas over the frame.
      const oc = overlay.current;
      if (oc) {
        const dpr = Math.min(2, window.devicePixelRatio || 1);
        const w = Math.max(1, Math.round(oc.clientWidth * dpr));
        const h = Math.max(1, Math.round(oc.clientHeight * dpr));
        if (oc.width !== w || oc.height !== h) {
          oc.width = w;
          oc.height = h;
        }
        const ctx = oc.getContext('2d');
        if (ctx) {
          ctx.clearRect(0, 0, w, h);
          drawCaptions(ctx, w, h, captionsAt(L.effects, ms), fonts, L.look.letterbox);
          drawLook(ctx, w, h, L.look);
        }
      }
    });
    return off;
  }, [pb, clock]);

  // Camera presets drive the viewport's camera after the viewer's own (the viewer's comes back on "game").
  useEffect(() => {
    if (!scene || camera === 'game') return;
    const { renderer } = scene.view;
    const preset = camera as PresetId;
    scene.playback.follow(null);
    const hook = () => {
      const L = live.current;
      if (L.busy) return;
      const el = renderer.canvas;
      const ms = scene.playback.time();
      const pose = poseAtTime([{ id: 'live', at: L.inMs, preset }], { actorsAt: (t) => scene.playback.actorsAt(t), subject: 'me', aspect: ASPECT_RATIO[L.aspect] || el.clientWidth / Math.max(1, el.clientHeight) }, ms, preset);
      applyPose(renderer.camera, pose);
      renderer.controls.target.set(pose.target.x, pose.target.y, pose.target.z);
    };
    renderer.beforeRender.add(hook);
    return () => {
      renderer.beforeRender.delete(hook);
      scene.follow(scene.me);
      if (scene.cam.recorded) scene.cam.useRecorded();
    };
  }, [scene, camera]);

  // Fullscreen follows the browser's own state (Escape leaves it too).
  useEffect(() => {
    const on = () => setFullscreen(document.fullscreenElement === viewport.current);
    document.addEventListener('fullscreenchange', on);
    return () => document.removeEventListener('fullscreenchange', on);
  }, []);
  const toggleFullscreen = useCallback(() => {
    if (document.fullscreenElement) void document.exitFullscreen();
    else void viewport.current?.requestFullscreen?.().catch(() => {});
  }, []);

  // ── Actions ─────────────────────────────────────────────────────────────────────────────────

  const seek = useCallback(
    (ms: number) => {
      if (!pb) return;
      live.current.frozenUntil = 0;
      pb.seek(Math.min(pb.duration, Math.max(0, ms)));
      live.current.prev = pb.time();
      clock.set(pb.time());
    },
    [pb, clock],
  );
  const togglePlay = useCallback(() => {
    if (!pb) return;
    if (live.current.frozenUntil) {
      live.current.frozenUntil = 0;
      pb.pause();
    } else if (pb.playing()) pb.pause();
    else {
      const L = live.current;
      if (L.loop && (pb.time() < L.inMs || pb.time() >= L.outMs - 1)) pb.seek(L.inMs);
      else if (pb.time() >= pb.duration - 1) pb.seek(L.inMs);
      L.prev = pb.time();
      pb.play();
    }
    setPlaying(pb.playing());
  }, [pb]);
  const step = useCallback(
    (dir: 1 | -1, big = false) => {
      if (!pb) return;
      pb.pause();
      if (big) seek(pb.time() + dir * 1000);
      else seek(pb.tickTime(pb.tickAt(pb.time() + 1) + dir));
    },
    [pb, seek],
  );
  const jumpEvent = useCallback(
    (dir: 1 | -1) => {
      if (!pb) return;
      const shown = new Set(EVENT_KINDS.filter((k) => !hiddenKinds.has(k)));
      const e = nearestEvent(events, pb.time(), dir, shown);
      if (e) {
        // A moment is easier to read from a beat before it.
        seek(Math.max(0, e.at - 300));
        flash(e.label);
      }
    },
    [pb, events, hiddenKinds, seek, flash],
  );
  const setInHere = useCallback(() => {
    if (!pb) return;
    const t = Math.round(pb.time());
    setIn(Math.min(t, outMs - TICK));
  }, [pb, outMs]);
  const setOutHere = useCallback(() => {
    if (!pb) return;
    const t = Math.round(pb.time());
    setOut(Math.max(t, inMs + TICK));
  }, [pb, inMs]);
  const changeSpeed = useCallback(
    (s: number) => {
      setSpeed(s);
      pb?.setSpeed(s * rateAt(live.current.effects, pb.time()));
    },
    [pb],
  );

  const addEffect = (k: EffectKind) => {
    if (!pb) return;
    const t = Math.round(pb.time());
    const to = Math.min(duration, Math.max(t + 2400, t + 600));
    const id = newEffectId();
    const fx: Effect =
      k === 'slow'
        ? { id, kind: 'slow', from: t, to, rate: 0.5 }
        : k === 'freeze'
          ? { id, kind: 'freeze', at: t, holdMs: 1500 }
          : k === 'zoom'
            ? { id, kind: 'zoom', from: t, to, scale: 1.6, x: 0.5, y: 0.5 }
            : { id, kind: 'caption', from: t, to: Math.min(duration, t + 3000), text: 'Your words here', style: 'lower' };
    setEffects((list) => sortEffects([...list, fx]));
    setSelectedFx(id);
    setTab('effects');
  };
  const changeEffect = (e: Effect) => setEffects((list) => sortEffects(list.map((x) => (x.id === e.id ? e : x))));
  const removeEffect = (fxId: string) => {
    setEffects((list) => list.filter((x) => x.id !== fxId));
    if (selectedFx === fxId) setSelectedFx(null);
  };
  const youOnScreen = () => {
    if (!scene || !crop.current || !viewport.current) return null;
    const p = scene.playback.actorPosition(scene.me ?? 'me');
    if (!p) return null;
    p.y += 0.9;
    p.project(scene.view.renderer.camera);
    const v = viewport.current.getBoundingClientRect();
    const c = crop.current.getBoundingClientRect();
    const px = ((p.x + 1) / 2) * v.width + v.left;
    const py = ((1 - p.y) / 2) * v.height + v.top;
    return { x: Math.min(1, Math.max(0, (px - c.left) / c.width)), y: Math.min(1, Math.max(0, (py - c.top) / c.height)) };
  };

  const branding: Branding = useMemo(() => ({ title: title.trim() || undefined, titleCard: titleOn, endCard: endOn, clanName: share?.clanName ?? undefined }), [title, titleOn, endOn, share]);
  const currentSegment = (): Segment => ({
    replayId: id,
    inMs,
    outMs,
    effects,
    look,
    camera,
    hud: hud && hasUi,
    transition: 'cut',
    label: `${share?.title ?? `Replay ${id}`}, ${formatClock(inMs)}`,
  });
  const outLen = outputLength(buildTimeMap({ inMs, outMs, effects }).length, branding);
  const openJob = (mode: 'preview' | 'export') => {
    if (!scene) return;
    pb?.pause();
    setJob({ mode, segments: [currentSegment()], aspect, quality, branding, name: `anvil-replay-${id}` });
  };
  const openSequenceJob = (mode: 'preview' | 'export') => {
    if (!scene || !draft.segments.length) return;
    pb?.pause();
    const seqTitle = draft.title.trim();
    setJob({
      mode,
      segments: draft.segments,
      aspect: draft.aspect,
      quality,
      branding: { title: seqTitle || undefined, titleCard: !!seqTitle, endCard: endOn },
      name: `anvil-${(seqTitle || 'sequence').toLowerCase().replace(/[^a-z0-9]+/g, '-').replace(/^-|-$/g, '').slice(0, 40) || 'sequence'}`,
    });
  };
  const addToSequence = () => {
    if (draft.segments.length >= MAX_SEGMENTS) {
      flash(`A sequence holds ${MAX_SEGMENTS} segments`);
      return;
    }
    setDraft((d) => ({ ...d, aspect: d.segments.length ? d.aspect : aspect, segments: [...d.segments, { ...currentSegment(), transition: d.segments.length ? 'fade' : 'cut' }] }));
    flash('Added to the sequence');
  };
  const loadSegment = (i: number) => {
    const s = draft.segments[i];
    if (!s || s.replayId !== id) return;
    setIn(s.inMs);
    setOut(Math.min(duration || s.outMs, s.outMs));
    setEffects(s.effects);
    setLook(s.look);
    setCamera(s.camera);
    setHud(s.hud);
    seek(s.inMs);
    setTab('clip');
  };
  const updateSegment = (i: number) => setDraft((d) => ({ ...d, segments: d.segments.map((s, j) => (j === i ? { ...currentSegment(), transition: s.transition, label: s.label } : s)) }));

  // ── Keyboard ─────────────────────────────────────────────────────────────────────────────────

  const keyActions = useRef<(e: KeyboardEvent) => void>(() => {});
  const onKey = (e: KeyboardEvent) => {
    if (!pb || job) return;
    const t = e.target as HTMLElement | null;
    if (t && (t.isContentEditable || /^(INPUT|TEXTAREA|SELECT)$/.test(t.tagName))) return;
    if (e.ctrlKey || e.metaKey || e.altKey) return;
    const onCanvas = t?.tagName === 'CANVAS';
    const k = e.key;
    const handled = () => e.preventDefault();
    if (k === ' ' || k === 'k' || k === 'K') {
      if (t?.tagName === 'BUTTON' && k === ' ') return;
      handled();
      togglePlay();
    } else if ((k === 'ArrowLeft' || k === 'ArrowRight') && !onCanvas && !t?.closest('[role="slider"],[role="radiogroup"],[role="tablist"]')) {
      handled();
      step(k === 'ArrowRight' ? 1 : -1, e.shiftKey);
    } else if (k === ',' || k === '.') {
      handled();
      step(k === '.' ? 1 : -1);
    } else if (k === '[' || k === ']') {
      handled();
      jumpEvent(k === ']' ? 1 : -1);
    } else if (k === 'i' || k === 'I') {
      handled();
      setInHere();
    } else if (k === 'o' || k === 'O') {
      handled();
      setOutHere();
    } else if (k === 'Home') {
      handled();
      seek(inMs);
    } else if (k === 'End') {
      handled();
      seek(outMs);
    } else if (k === 'l' || k === 'L') {
      handled();
      setLoop((v) => !v);
    } else if (k === 'h' || k === 'H') {
      handled();
      setHud((v) => !v);
    } else if (k === 'f' || k === 'F') {
      handled();
      toggleFullscreen();
    } else if (k === 'c' || k === 'C') {
      handled();
      const i = choices.findIndex((c) => c.value === camera);
      const next = choices[(i + 1) % choices.length];
      setCamera(next.value);
      flash(next.label);
    } else if (/^[1-6]$/.test(k)) {
      const c = choices[Number(k) - 1];
      if (c) {
        handled();
        setCamera(c.value);
        flash(c.label);
      }
    } else if (k === '-' || k === '=' || k === '+') {
      handled();
      const i = SPEEDS.indexOf(speed as (typeof SPEEDS)[number]);
      const next = SPEEDS[Math.min(SPEEDS.length - 1, Math.max(0, (i < 0 ? 2 : i) + (k === '-' ? -1 : 1)))];
      changeSpeed(next);
      flash(`${next}x`);
    } else if (k === '?') {
      handled();
      setHelp((v) => !v);
    } else if (k === 'Escape' && help) setHelp(false);
  };
  useEffect(() => {
    keyActions.current = onKey;
  });
  useEffect(() => {
    const on = (e: KeyboardEvent) => keyActions.current(e);
    window.addEventListener('keydown', on);
    return () => window.removeEventListener('keydown', on);
  }, []);

  // ── Layout ──────────────────────────────────────────────────────────────────────────────────

  const grade = GRADE_PRESETS[look.grade];
  const cropStyle = aspect === '16:9' ? { inset: 0 } : { top: 0, bottom: 0, left: '50%', transform: 'translateX(-50%)', aspectRatio: aspect.replace(':', ' / '), maxWidth: '100%' };
  const camLabel = choices.find((c) => c.value === camera)?.label ?? '';

  const transport = (
    <div className="flex flex-wrap items-center gap-x-1 gap-y-2">
      <IconButton icon="prevEvent" label="Previous moment" kbd="[" onClick={() => jumpEvent(-1)} disabled={!pb} />
      <IconButton icon="stepBack" label="One tick back" kbd="←" onClick={() => step(-1)} disabled={!pb} />
      <IconButton icon={playing ? 'pause' : 'play'} label={playing ? 'Pause' : 'Play'} kbd="Space" onClick={togglePlay} disabled={!pb} big />
      <IconButton icon="stepFwd" label="One tick on" kbd="→" onClick={() => step(1)} disabled={!pb} />
      <IconButton icon="nextEvent" label="Next moment" kbd="]" onClick={() => jumpEvent(1)} disabled={!pb} />
      <div className="ml-2 mr-auto">{pb && <TimeReadout clock={clock} duration={duration} />}</div>
      <div role="group" aria-label="Speed" className="flex overflow-hidden rounded-md border border-card-border text-xs">
        {SPEEDS.map((s) => (
          <button key={s} type="button" aria-pressed={speed === s} onClick={() => changeSpeed(s)} className={`px-2 py-1.5 tabular-nums ${speed === s ? 'bg-gold/20 text-gold' : 'text-text-muted hover:text-foreground'}`}>
            {s}x
          </button>
        ))}
      </div>
      <IconButton icon="loop" label="Loop the clip" kbd="L" active={loop} onClick={() => setLoop((v) => !v)} disabled={!pb} />
      {hasUi && <IconButton icon="hud" label="Interface" kbd="H" active={hud} onClick={() => setHud((v) => !v)} />}
      <IconButton icon={fullscreen ? 'exitFullscreen' : 'fullscreen'} label={fullscreen ? 'Leave fullscreen' : 'Fullscreen'} kbd="F" onClick={toggleFullscreen} />
      <IconButton icon="keyboard" label="Keyboard shortcuts" kbd="?" active={help} onClick={() => setHelp((v) => !v)} />
    </div>
  );

  return (
    <div className="grid gap-4 lg:grid-cols-[minmax(0,1fr)_23rem] xl:grid-cols-[minmax(0,1fr)_25rem]">
      <div className="min-w-0 space-y-3">
        {/* Viewport */}
        <div ref={viewport} className={`group relative overflow-hidden bg-black ${fullscreen ? 'h-screen w-screen' : 'aspect-video rounded-xl border border-card-border'}`} data-testid="studio-viewport">
          <div ref={stage} className="absolute inset-0 origin-top-left" style={{ filter: grade.filter === 'none' ? undefined : grade.filter }}>
            <Replay3DViewer id={id} fixture={fixture} bare hud={hud} onScene={onScene} />
          </div>
          {grade.wash && <div aria-hidden className="pointer-events-none absolute inset-0 z-[5]" style={{ background: grade.wash.colour, opacity: grade.wash.alpha, mixBlendMode: grade.wash.mode as React.CSSProperties['mixBlendMode'] }} />}
          <div ref={crop} aria-hidden className="pointer-events-none absolute z-10" style={cropStyle}>
            <canvas ref={overlay} className="absolute inset-0 h-full w-full" />
            {aspect !== '16:9' && <div className="absolute inset-0 shadow-[0_0_0_9999px_rgba(0,0,0,0.6)] outline outline-1 outline-gold/50" />}
          </div>
          {scene && (
            <div className="pointer-events-none absolute left-3 top-3 z-20 flex flex-wrap gap-1.5 text-[11px] font-medium">
              <span className="rounded-full bg-black/60 px-2 py-0.5 text-white/85 backdrop-blur-sm">
                <Icon name="camera" size={11} className="mr-1 inline -mt-0.5" />
                {camLabel}
              </span>
              {badge && <span className="rounded-full bg-sky-500/80 px-2 py-0.5 text-white">{badge}</span>}
              {speed !== 1 && <span className="rounded-full bg-gold/85 px-2 py-0.5 text-brown-dark">{speed}x</span>}
              {loop && <span className="rounded-full bg-black/60 px-2 py-0.5 text-gold">Looping the clip</span>}
            </div>
          )}
          {toast && (
            <div role="status" className="pointer-events-none absolute left-1/2 top-1/2 z-20 -translate-x-1/2 -translate-y-1/2 rounded-lg bg-black/70 px-4 py-2 text-sm text-white backdrop-blur-sm">
              {toast}
            </div>
          )}
          {help && (
            <div className="absolute inset-0 z-30 flex items-center justify-center bg-black/70 p-4 backdrop-blur-sm" onClick={() => setHelp(false)}>
              <div className="w-full max-w-md rounded-xl border border-card-border bg-card-bg p-4" onClick={(e) => e.stopPropagation()} role="dialog" aria-label="Keyboard shortcuts">
                <div className="mb-3 flex items-center gap-3">
                  <span aria-hidden className="h-5 w-1 bg-gold" />
                  <h2 className="text-sm font-semibold">Keyboard</h2>
                  <button type="button" aria-label="Close" className="ml-auto text-text-muted hover:text-foreground" onClick={() => setHelp(false)}>
                    <Icon name="cross" size={16} />
                  </button>
                </div>
                <dl className="grid grid-cols-[auto_1fr] gap-x-4 gap-y-1.5 text-xs">
                  {SHORTCUTS.map(([k, v]) => (
                    <div key={k} className="contents">
                      <dt>
                        <kbd className="rounded border border-card-border bg-black/30 px-1.5 py-0.5 font-mono text-[11px] text-gold">{k}</kbd>
                      </dt>
                      <dd className="text-foreground/85">{v}</dd>
                    </div>
                  ))}
                </dl>
                <p className="mt-3 text-[11px] text-text-muted">In the viewport: drag to turn, scroll to zoom, right-drag to pan, double-click someone to follow them.</p>
              </div>
            </div>
          )}
          {fullscreen && <div className="absolute inset-x-0 bottom-0 z-20 bg-gradient-to-t from-black/85 to-transparent px-4 pb-3 pt-10 opacity-0 transition-opacity group-hover:opacity-100 focus-within:opacity-100">{transport}</div>}
        </div>

        {!fullscreen && <div className="rounded-xl border border-card-border bg-card-bg px-3 py-2">{transport}</div>}

        {/* Timeline */}
        <div className="rounded-xl border border-card-border bg-card-bg p-3 pt-9 sm:p-4 sm:pt-10">
          {pb ? (
            <>
              <StudioTimeline
                duration={duration}
                clock={clock}
                inMs={inMs}
                outMs={outMs}
                events={events}
                hiddenKinds={hiddenKinds}
                effects={effects}
                selectedEffect={selectedFx}
                onSeek={seek}
                onTrim={(a, b) => {
                  setIn(a);
                  setOut(b);
                }}
                onSelectEffect={(fxId) => {
                  setSelectedFx(fxId);
                  if (fxId) setTab('effects');
                }}
                onEffectChange={changeEffect}
              />
              <div className="mt-3 flex flex-wrap items-center gap-1.5" role="group" aria-label="Moments shown">
                {EVENT_KINDS.filter((k) => counts[k] > 0).map((k) => {
                  const on = !hiddenKinds.has(k);
                  return (
                    <button
                      key={k}
                      type="button"
                      aria-pressed={on}
                      onClick={() =>
                        setHiddenKinds((s) => {
                          const n = new Set(s);
                          if (on) n.add(k);
                          else n.delete(k);
                          return n;
                        })
                      }
                      className={`inline-flex items-center gap-1.5 rounded-full border px-2.5 py-1 text-[11px] ${on ? 'border-card-border text-foreground/90' : 'border-transparent text-text-muted line-through opacity-60'}`}
                    >
                      <span className="h-2 w-2 rounded-sm" style={{ background: EVENT_COLOURS[k] }} />
                      {EVENT_LABELS[k]}
                      <span className="tabular-nums text-text-muted">{counts[k]}</span>
                    </button>
                  );
                })}
                {!events.length && <span className="text-[11px] text-text-muted">No hits, kills, drops or chat in this replay to mark.</span>}
              </div>
            </>
          ) : (
            <div className="h-28 animate-pulse rounded-md bg-white/[0.03]" />
          )}
        </div>
      </div>

      {/* Tools */}
      <aside className="min-w-0 rounded-xl border border-card-border bg-card-bg lg:sticky lg:top-4 lg:max-h-[calc(100vh-2rem)] lg:self-start lg:overflow-y-auto">
        <div role="tablist" aria-label="Studio tools" className="sticky top-0 z-10 flex overflow-x-auto border-b border-card-border bg-card-bg px-1">
          {TABS.map((t) => (
            <button
              key={t.id}
              type="button"
              role="tab"
              aria-selected={tab === t.id}
              onClick={() => setTab(t.id)}
              className={`relative flex flex-1 items-center justify-center gap-1.5 whitespace-nowrap px-3 py-3 text-xs font-medium transition-colors ${tab === t.id ? 'text-gold' : 'text-text-muted hover:text-foreground'}`}
            >
              <Icon name={t.icon} size={14} />
              {t.label}
              {t.id === 'effects' && effects.length > 0 && <span className="rounded-full bg-gold/20 px-1.5 text-[10px] text-gold">{effects.length}</span>}
              {t.id === 'stitch' && draft.segments.length > 0 && <span className="rounded-full bg-gold/20 px-1.5 text-[10px] text-gold">{draft.segments.length}</span>}
              {tab === t.id && <span aria-hidden className="absolute inset-x-2 bottom-0 h-0.5 rounded-full bg-gold" />}
            </button>
          ))}
        </div>
        <div className="p-4" role="tabpanel">
          {!scene ? (
            <p className="text-sm text-text-muted">The tools open once the replay has loaded.</p>
          ) : tab === 'clip' ? (
            <ClipPanel
              inMs={inMs}
              outMs={outMs}
              duration={duration}
              onSetIn={setInHere}
              onSetOut={setOutHere}
              onGo={seek}
              onWhole={() => {
                setIn(0);
                setOut(duration);
              }}
              onSuggest={
                events.length
                  ? () => {
                      const h = suggestHighlight(events, duration);
                      if (!h) return;
                      setIn(h.inMs);
                      setOut(h.outMs);
                      seek(h.inMs);
                      flash('Trimmed to the busiest stretch');
                    }
                  : null
              }
              loop={loop}
              onLoop={setLoop}
              camera={camera}
              onCamera={setCamera}
              cameraChoices={choices}
              hud={hud}
              onHud={setHud}
              hasUi={hasUi}
              aspect={aspect}
              onAspect={setAspect}
              quality={quality}
              onQuality={setQuality}
              titleOn={titleOn}
              onTitleOn={setTitleOn}
              title={title}
              onTitle={setTitle}
              endOn={endOn}
              onEndOn={setEndOn}
              outLength={outLen}
              onPreview={() => openJob('preview')}
              onExport={() => openJob('export')}
              onAddToSequence={addToSequence}
              sequenceCount={draft.segments.length}
            />
          ) : tab === 'effects' ? (
            <EffectsPanel
              effects={effects}
              selected={selectedFx}
              onSelect={setSelectedFx}
              onAdd={addEffect}
              onChange={changeEffect}
              onRemove={removeEffect}
              onGo={seek}
              playhead={() => pb?.time() ?? 0}
              onCentreOnYou={scene.me ? youOnScreen : null}
              aspect={aspect}
            />
          ) : tab === 'look' ? (
            <LookPanel look={look} onLook={setLook} />
          ) : tab === 'stitch' ? (
            <StitchPanel
              replayId={id}
              draft={draft}
              setDraft={setDraft}
              lengths={segmentLengths(draft.segments)}
              signedIn={signedIn}
              onAddCurrent={addToSequence}
              onLoadSegment={loadSegment}
              onUpdateSegment={updateSegment}
              onPreview={() => openSequenceJob('preview')}
              onExport={() => openSequenceJob('export')}
            />
          ) : (
            <SharePanel replayId={id} info={fixture ? null : share} playhead={() => pb?.time() ?? 0} />
          )}
        </div>
      </aside>

      {job && scene && <RenderDialog job={job} mainId={id} mainScene={scene} fixture={fixture} onClose={() => setJob(null)} />}
    </div>
  );
}
