'use client';

import { useCallback, useEffect, useRef, useState } from 'react';

import type { ViewerScene } from '@/components/Replay3DViewer';
import { formatClock } from '@/lib/clockFormat';
import {
  INSTANT_REPLAY_ANGLES,
  INSTANT_REPLAY_CLIP_OFFER_MS,
  INSTANT_REPLAY_SPEEDS,
  instantReplayWindow,
  leftWindow,
  replayAngles,
  replayChip,
  replayLeftS,
  replayTitle,
  speedLabel,
  type InstantReplayAngle,
  type InstantReplayWindow,
  type ReplayMomentLike,
} from '@/lib/liveInstantReplayRules';
import { presetPose, type PresetId } from '@/lib/replay3d/camera';
import { timeOf } from '@/lib/replay3d/sceneClock';
import { LIVE_MOMENT_COLOURS, type LiveMoment } from '@/lib/liveViewerRules';

/**
 * Instant replay on the live watch page (lib/liveInstantReplayRules has the rules): the last kill or death
 * again from another camera at half speed, a gold frame round the picture while it isn't live, then
 * "Back to live in 6 s" (or Stay, which leaves the viewer watching behind live). It plays the scene the
 * page already holds: the live feed keeps buffering underneath and the window never reaches past what
 * the picture had shown when the button was pressed, so nothing comes early. The player (LivePlayer)
 * lends it a few handles (InstantReplayHost); the cameras are the replay studio's presets.
 */

export interface InstantReplayHost {
  /** The scene on screen now. */
  scene(): ViewerScene | null;
  /** Game time (epoch ms) on screen now, and the oldest tick held. */
  headMs(): number | null;
  firstMs(): number | null;
  /** Following the live edge (the viewer went back to live). */
  following(): boolean;
  /** Playback speed held for the replay (null: the player's own pacing again, behind live). */
  hold(speed: number | null): void;
  /** Plays from game time `ms`. */
  seekGame(ms: number): void;
  goLive(): void;
  /** The viewer's own camera choice back on the scene. */
  restoreCamera(): void;
  /** Clip this stream, ending at game time `atMs`. */
  clip(atMs: number): void;
  /** The stream's start (ISO), for the moment's time in the title. */
  startedAt: string;
  hasTheirs: boolean;
  /** The moments the picture has shown. */
  moments: readonly LiveMoment[];
}

type Phase = 'idle' | 'playing' | 'stayed';

export interface InstantReplay {
  phase: Phase;
  window: InstantReplayWindow | null;
  title: string;
  angle: InstantReplayAngle;
  speed: number;
  leftS: number;
  /** The whole window's seconds at this speed (the countdown ring's full turn). */
  totalS: number;
  /** Just came back: "Back to live" and the clip offer, until this wall time. */
  backUntil: number;
  chip: { moment: LiveMoment; agoS: number } | null;
  angles: ReturnType<typeof replayAngles>;
  start(pick?: ReplayMomentLike | null): boolean;
  toggle(): void;
  backNow(): void;
  stay(): void;
  goLive(): void;
  setAngle(a: InstantReplayAngle): void;
  setSpeed(s: number): void;
  clipIt(): void;
  dismissBack(): void;
}

/**
 * Points the scene's camera with a replay studio preset while the replay plays: it stands in for the
 * camera's recorded pose (GameCamera.recorded), worked out on game time from the window's start, so the
 * live buffer growing and dropping old ticks under it never jolts the shot. Returns the undo.
 */
export function steerCamera(scene: ViewerScene, preset: PresetId, fromMs: number, headMs: () => number | null): () => void {
  const prev = scene.cam.recorded;
  const prevFree = scene.cam.free;
  const restore = () => {
    scene.cam.recorded = prev;
    scene.cam.free = prevFree;
  };
  if (preset === 'yourView') {
    // Their camera: the recording's own (when there is one), whatever the viewer had picked.
    if (prev) scene.cam.free = false;
    return restore;
  }
  const memo = {};
  const cam = scene.view.renderer.camera;
  const subject = scene.me ?? 'me';
  scene.cam.recorded = () => {
    const head = headMs();
    if (head == null) return null;
    const pose = presetPose(preset, {
      t: Math.max(0, head - fromMs),
      start: 0,
      actorsAt: (rel) => scene.playback.actorsAt(timeOf(scene, fromMs + rel)),
      subject,
      aspect: cam.aspect || 16 / 9,
      memo,
    });
    const position = cam.position.clone().set(pose.position.x, pose.position.y, pose.position.z);
    const forward = cam.position.clone().set(pose.target.x - pose.position.x, pose.target.y - pose.position.y, pose.target.z - pose.position.z).normalize();
    return { position, forward };
  };
  scene.cam.free = false;
  return restore;
}

export function useInstantReplay(host: InstantReplayHost): InstantReplay {
  const hostRef = useRef(host);
  useEffect(() => {
    hostRef.current = host;
  });
  const [phase, setPhase] = useState<Phase>('idle');
  const [win, setWin] = useState<InstantReplayWindow | null>(null);
  const [angle, setAngleState] = useState<InstantReplayAngle>('lowOrbit');
  const [speed, setSpeedState] = useState<number>(INSTANT_REPLAY_SPEEDS[0]);
  const [leftS, setLeftS] = useState(0);
  const [backUntil, setBackUntil] = useState(0);
  const run = useRef<{ win: InstantReplayWindow; angle: InstantReplayAngle; speed: number; scene: ViewerScene | null; undo: (() => void) | null; last: InstantReplayWindow | null }>({
    win: { fromMs: 0, toMs: 0, moment: null },
    angle: 'lowOrbit',
    speed: INSTANT_REPLAY_SPEEDS[0],
    scene: null,
    undo: null,
    last: null,
  });
  const phaseRef = useRef<Phase>('idle');
  const setP = (p: Phase) => {
    phaseRef.current = p;
    setPhase(p);
  };

  const unsteer = useCallback(() => {
    const r = run.current;
    r.undo?.();
    r.undo = null;
    r.scene = null;
  }, []);
  const steer = useCallback(() => {
    const r = run.current;
    const h = hostRef.current;
    const scene = h.scene();
    r.undo?.();
    r.undo = null;
    r.scene = scene;
    if (!scene) return;
    const preset = INSTANT_REPLAY_ANGLES.find((a) => a.id === r.angle)?.preset ?? 'orbit';
    r.undo = steerCamera(scene, preset, r.win.fromMs, () => h.headMs());
  }, []);

  /** The replay is over: back to the viewer's camera, and to live unless they stayed. */
  const finish = useCallback(
    (how: 'live' | 'stay' | 'cancel') => {
      const h = hostRef.current;
      unsteer();
      h.restoreCamera();
      h.hold(null);
      if (how === 'live') {
        h.goLive();
        setBackUntil(Date.now() + INSTANT_REPLAY_CLIP_OFFER_MS);
      }
      setP(how === 'stay' ? 'stayed' : 'idle');
    },
    [unsteer],
  );

  const start = useCallback(
    (pick?: ReplayMomentLike | null) => {
      const h = hostRef.current;
      if (phaseRef.current === 'playing') finish('cancel');
      const head = h.headMs();
      const first = h.firstMs();
      if (head == null || first == null) return false;
      const w = instantReplayWindow(h.moments, head, first, pick);
      if (!w) return false;
      const r = run.current;
      r.win = w;
      r.last = w;
      r.angle = !h.hasTheirs && r.angle === 'theirs' ? 'lowOrbit' : r.angle;
      setAngleState(r.angle);
      setWin(w);
      setBackUntil(0);
      h.hold(r.speed);
      h.seekGame(w.fromMs);
      steer();
      setLeftS(replayLeftS(w, w.fromMs, r.speed));
      setP('playing');
      return true;
    },
    [finish, steer],
  );

  // Every frame while it plays: the countdown, the end of the window, a viewer who jumped away.
  useEffect(() => {
    if (phase !== 'playing') return;
    let raf = 0;
    let last = -1;
    const loop = () => {
      raf = requestAnimationFrame(loop);
      const h = hostRef.current;
      const r = run.current;
      const at = h.headMs();
      if (at == null) return;
      // A new scene swapped in (a teleport): the shot goes on there.
      if (h.scene() !== r.scene) steer();
      if (h.following() || leftWindow(r.win, at)) return finish('cancel');
      if (at >= r.win.toMs - 30) return finish('live');
      const s = replayLeftS(r.win, at, r.speed);
      if (s !== last) {
        last = s;
        setLeftS(s);
      }
    };
    raf = requestAnimationFrame(loop);
    return () => cancelAnimationFrame(raf);
  }, [phase, finish, steer]);

  // Stayed behind live: over once the viewer is back at the live edge.
  useEffect(() => {
    if (phase !== 'stayed') return;
    const t = setInterval(() => {
      if (hostRef.current.following()) setP('idle');
    }, 500);
    return () => clearInterval(t);
  }, [phase]);

  // Leaving the page mid-replay: the camera is the viewer's again.
  useEffect(() => () => run.current.undo?.(), []);

  // The note and clip offer after coming back go on their own.
  useEffect(() => {
    if (!backUntil) return;
    const t = setTimeout(() => setBackUntil(0), Math.max(0, backUntil - Date.now()));
    return () => clearTimeout(t);
  }, [backUntil]);

  const startedMs = Date.parse(host.startedAt);
  const title = win ? replayTitle(win, (ms) => formatClock((ms - (Number.isFinite(startedMs) ? startedMs : ms)) / 1000)) : '';

  return {
    phase,
    window: win,
    title,
    angle,
    speed,
    leftS,
    backUntil,
    totalS: win ? replayLeftS(win, win.fromMs, speed) : 0,
    chip: phase === 'idle' ? replayChip(host.moments, host.headMs()) : null,
    angles: replayAngles(host.hasTheirs),
    start,
    toggle: () => (phaseRef.current === 'playing' ? finish('live') : void start()),
    backNow: () => finish('live'),
    stay: () => finish('stay'),
    goLive: () => {
      setP('idle');
      hostRef.current.goLive();
    },
    setAngle: (a) => {
      run.current.angle = a;
      setAngleState(a);
      if (phaseRef.current === 'playing') steer();
    },
    setSpeed: (s) => {
      run.current.speed = s;
      setSpeedState(s);
      if (phaseRef.current === 'playing') hostRef.current.hold(s);
    },
    clipIt: () => {
      const w = run.current.last;
      if (w) hostRef.current.clip(w.toMs);
      setBackUntil(0);
    },
    dismissBack: () => setBackUntil(0),
  };
}

export function ReplayIcon({ size = 13 }: { size?: number }) {
  return (
    <svg viewBox="0 0 24 24" width={size} height={size} fill="none" stroke="currentColor" strokeWidth={2} strokeLinecap="round" strokeLinejoin="round" aria-hidden className="shrink-0">
      <path d="M3 12a9 9 0 1 0 3-6.7L3 8" />
      <path d="M3 3v5h5" />
      <path d="M10 9l5 3-5 3z" />
    </svg>
  );
}

/** Over the picture: the gold frame, the angle and speed bar, the countdown, and the chips before and after. */
export function InstantReplayStage({ r }: { r: InstantReplay }) {
  const playing = r.phase === 'playing';
  return (
    <>
      {playing && (
        <>
          <div aria-hidden className="pointer-events-none absolute inset-0 z-[14] shadow-[inset_0_0_0_4px_rgba(224,170,30,0.4)]" data-testid="live-replay-frame" />
          <div className="absolute left-1/2 top-3 z-[16] flex max-w-[calc(100%-1.5rem)] -translate-x-1/2 items-center gap-2 overflow-x-auto whitespace-nowrap rounded-xl border border-gold/50 bg-black/80 py-1.5 pl-3 pr-1.5 shadow-xl shadow-black/50" data-testid="live-replay-bar">
            <span className="inline-flex items-center gap-1.5 text-xs font-semibold text-gold">
              <ReplayIcon />
              {r.title}
            </span>
            <span aria-hidden className="mx-1 h-5 w-px bg-white/15" />
            <span className="text-[11px] text-white/60">Angle</span>
            <span role="radiogroup" aria-label="Angle" className="flex items-center">
              {r.angles.map((a) => (
                <button
                  key={a.id}
                  type="button"
                  role="radio"
                  aria-checked={r.angle === a.id}
                  onClick={() => r.setAngle(a.id)}
                  className={`rounded-md px-2 py-1 text-xs ${r.angle === a.id ? 'bg-gold/20 font-semibold text-gold' : 'text-white/80 hover:text-white'}`}
                  data-testid="live-replay-angle"
                >
                  {a.label}
                </button>
              ))}
            </span>
            <span aria-hidden className="mx-1 h-5 w-px bg-white/15" />
            <span role="radiogroup" aria-label="Speed" className="flex items-center">
              {INSTANT_REPLAY_SPEEDS.map((s) => (
                <button
                  key={s}
                  type="button"
                  role="radio"
                  aria-checked={r.speed === s}
                  onClick={() => r.setSpeed(s)}
                  className={`rounded-md px-2 py-1 font-mono text-xs ${r.speed === s ? 'bg-white/10 text-white' : 'text-white/60 hover:text-white'}`}
                >
                  {speedLabel(s)}
                </button>
              ))}
            </span>
          </div>
          <div className="absolute bottom-4 right-4 z-[16] flex items-center gap-3 rounded-xl border border-card-border bg-black/80 px-3 py-2" data-testid="live-replay-countdown">
            <Countdown leftS={r.leftS} totalS={r.totalS} />
            <span className="text-[13px] text-white">Back to live in {r.leftS} s</span>
            <button type="button" onClick={r.backNow} className="rounded-md bg-gold px-2.5 py-1.5 text-xs font-semibold text-brown-dark hover:bg-gold-light">
              Back now
            </button>
            <button type="button" onClick={r.stay} className="rounded-md border border-white/20 px-2.5 py-1.5 text-xs text-white/85 hover:border-gold/50 hover:text-gold" data-testid="live-replay-stay">
              Stay
            </button>
          </div>
        </>
      )}
      {r.phase === 'stayed' && (
        <div className="absolute bottom-4 right-4 z-[16] flex items-center gap-3 rounded-xl border border-card-border bg-black/80 px-3 py-2" data-testid="live-replay-stayed">
          <span className="text-[13px] text-white">Watching behind live</span>
          <button type="button" onClick={r.goLive} className="rounded-md bg-gold px-2.5 py-1.5 text-xs font-semibold text-brown-dark hover:bg-gold-light">
            Go to live
          </button>
        </div>
      )}
      {r.phase === 'idle' && r.backUntil > 0 && (
        <>
          <div className="pointer-events-none absolute left-1/2 top-3 z-[16] -translate-x-1/2 rounded-lg border border-white/10 bg-black/75 px-3 py-1.5 text-xs text-white/90" data-testid="live-replay-back">
            Back to live
          </div>
          <div className="absolute bottom-3 left-3 z-[16] flex items-center gap-2 rounded-lg border border-card-border bg-black/75 px-2.5 py-1.5 text-xs text-white/85">
            Clip that replay?
            <button type="button" onClick={r.clipIt} className="ml-1 rounded-md bg-gold px-2 py-0.5 text-[11px] font-semibold text-brown-dark hover:bg-gold-light" data-testid="live-replay-clip">
              Clip it
            </button>
            <button type="button" onClick={r.dismissBack} className="text-white/50 hover:text-white" aria-label="No thanks">
              <svg viewBox="0 0 24 24" width={12} height={12} fill="none" stroke="currentColor" strokeWidth={2.2} strokeLinecap="round" aria-hidden>
                <path d="M6 6l12 12M18 6L6 18" />
              </svg>
            </button>
          </div>
        </>
      )}
      {r.phase === 'idle' && !r.backUntil && r.chip && (
        <div className="absolute bottom-3 left-3 z-[16] flex items-center gap-2 rounded-lg border border-card-border bg-black/75 px-2.5 py-1.5 text-xs text-white/90" data-testid="live-replay-chip">
          <span aria-hidden className="h-2 w-2 rotate-45" style={{ background: LIVE_MOMENT_COLOURS[r.chip.moment.kind] }} />
          <span className="max-w-[16rem] truncate">
            {r.chip.moment.label}, {r.chip.agoS} s ago
          </span>
          <button type="button" onClick={() => r.start(r.chip?.moment)} className="ml-2 inline-flex items-center gap-1 rounded-md border border-gold/50 px-1.5 py-0.5 text-[11px] font-semibold text-gold hover:bg-gold/10">
            <ReplayIcon size={11} />
            Replay it
          </button>
        </div>
      )}
    </>
  );
}

function Countdown({ leftS, totalS }: { leftS: number; totalS: number }) {
  // The ring empties with the seconds left (a replay at half speed is about 14 s).
  const full = Math.max(1, totalS, leftS);
  const c = 2 * Math.PI * 15;
  return (
    <span className="relative inline-flex h-9 w-9 items-center justify-center">
      <svg viewBox="0 0 36 36" aria-hidden className="absolute inset-0 -rotate-90">
        <circle cx="18" cy="18" r="15" fill="none" stroke="rgba(255,255,255,.12)" strokeWidth="3" />
        <circle cx="18" cy="18" r="15" fill="none" stroke="#e0aa1e" strokeWidth="3" strokeDasharray={c} strokeDashoffset={c * (1 - leftS / full)} strokeLinecap="round" />
      </svg>
      <span className="relative font-mono text-[13px] font-semibold tabular-nums text-white">{leftS}</span>
    </span>
  );
}

/** The bar's Instant replay button (R): always "the last one". */
export function InstantReplayButton({ r }: { r: InstantReplay }) {
  const on = r.phase === 'playing';
  return (
    <button
      type="button"
      onClick={r.toggle}
      className="inline-flex h-8 items-center gap-1.5 rounded-md border border-gold/60 bg-gold/10 px-2.5 text-xs font-semibold text-gold hover:bg-gold/15"
      title={on ? 'Back to live (R)' : 'Replay the last kill or death (R)'}
      aria-pressed={on}
      data-testid="live-replay"
    >
      <ReplayIcon size={14} />
      <span className="max-sm:hidden">Instant replay</span>
      <kbd className="ml-0.5 rounded border border-gold/40 px-1 font-mono text-[10px] max-md:hidden">R</kbd>
    </button>
  );
}

/** In place of the bar's Live mark while it plays. */
export function InstantReplayStatus({ r }: { r: InstantReplay }) {
  return (
    <span className="inline-flex items-center gap-1.5 rounded-md bg-gold/15 px-2 py-1 text-[11px] font-semibold uppercase tracking-wider text-gold" data-testid="live-replay-status">
      <ReplayIcon size={12} />
      Instant replay, {speedLabel(r.speed)}
    </span>
  );
}
