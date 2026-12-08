'use client';

import { useCallback, useEffect, useRef, useState, type PointerEvent as ReactPointerEvent } from 'react';

/**
 * A clip's video with Anvil's own controls rather than the browser's: play, a scrubber you can drag,
 * the time, sound, speed and full screen. Keys while it has focus: space or K plays and pauses, the
 * arrows skip 5 seconds, M mutes, F goes full screen. The controls fade while it plays untouched.
 */
export default function ClipPlayer({ src, label, autoPlay = true, onError }: { src: string; label: string; autoPlay?: boolean; onError?: () => void }) {
  const wrap = useRef<HTMLDivElement>(null);
  const video = useRef<HTMLVideoElement>(null);
  const [playing, setPlaying] = useState(false);
  const [time, setTime] = useState(0);
  const [duration, setDuration] = useState(0);
  const [buffered, setBuffered] = useState(0);
  const [muted, setMuted] = useState(false);
  const [volume, setVolume] = useState(1);
  const [speed, setSpeed] = useState(1);
  const [idle, setIdle] = useState(false);
  const [full, setFull] = useState(false);
  const [loading, setLoading] = useState(true);
  const idleTimer = useRef<ReturnType<typeof setTimeout> | null>(null);

  const wake = useCallback(() => {
    setIdle(false);
    if (idleTimer.current) clearTimeout(idleTimer.current);
    idleTimer.current = setTimeout(() => setIdle(true), 2200);
  }, []);
  useEffect(() => () => void (idleTimer.current && clearTimeout(idleTimer.current)), []);

  useEffect(() => {
    const onFs = () => setFull(document.fullscreenElement === wrap.current);
    document.addEventListener('fullscreenchange', onFs);
    return () => document.removeEventListener('fullscreenchange', onFs);
  }, []);

  const toggle = () => {
    const v = video.current;
    if (!v) return;
    if (v.paused || v.ended) void v.play().catch(() => {});
    else v.pause();
    wake();
  };
  const seekBy = (s: number) => {
    const v = video.current;
    if (v) v.currentTime = Math.min(Math.max(0, v.currentTime + s), v.duration || 0);
    wake();
  };
  const toggleMute = () => {
    const v = video.current;
    if (!v) return;
    v.muted = !v.muted;
    if (!v.muted && v.volume === 0) v.volume = 0.6;
    wake();
  };
  const toggleFull = () => {
    if (document.fullscreenElement) void document.exitFullscreen();
    else void wrap.current?.requestFullscreen?.().catch(() => {});
  };
  const cycleSpeed = () => {
    const next = SPEEDS[(SPEEDS.indexOf(speed) + 1) % SPEEDS.length];
    if (video.current) video.current.playbackRate = next;
    setSpeed(next);
    wake();
  };

  // Dragging along the bar: the pointer is captured, so the drag keeps going off the bar's edge.
  const scrubTo = (e: ReactPointerEvent<HTMLDivElement>) => {
    const v = video.current;
    const r = e.currentTarget.getBoundingClientRect();
    if (!v || !v.duration) return;
    v.currentTime = Math.min(1, Math.max(0, (e.clientX - r.left) / r.width)) * v.duration;
    setTime(v.currentTime);
  };

  const onKey = (e: React.KeyboardEvent) => {
    const k = e.key.toLowerCase();
    if (k === ' ' || k === 'k') toggle();
    else if (k === 'arrowright') seekBy(5);
    else if (k === 'arrowleft') seekBy(-5);
    else if (k === 'm') toggleMute();
    else if (k === 'f') toggleFull();
    else return;
    e.preventDefault();
  };

  const showBar = !playing || !idle;
  const pct = duration > 0 ? (time / duration) * 100 : 0;
  return (
    <div
      ref={wrap}
      tabIndex={0}
      onKeyDown={onKey}
      onPointerMove={wake}
      className={`group/player relative aspect-video w-full overflow-hidden bg-black outline-none ${full ? '' : 'rounded-xl'} ${showBar ? '' : 'cursor-none'}`}
      aria-label={`Video: ${label}`}
    >
      <video
        ref={video}
        src={src}
        autoPlay={autoPlay}
        playsInline
        className="h-full w-full object-contain"
        onClick={toggle}
        onDoubleClick={toggleFull}
        onPlay={() => {
          setPlaying(true);
          wake();
        }}
        onPause={() => setPlaying(false)}
        onEnded={() => setPlaying(false)}
        onWaiting={() => setLoading(true)}
        onCanPlay={() => setLoading(false)}
        onPlaying={() => setLoading(false)}
        onLoadedMetadata={(e) => setDuration(e.currentTarget.duration || 0)}
        onTimeUpdate={(e) => setTime(e.currentTarget.currentTime)}
        onProgress={(e) => {
          const v = e.currentTarget;
          if (v.buffered.length && v.duration) setBuffered((v.buffered.end(v.buffered.length - 1) / v.duration) * 100);
        }}
        onVolumeChange={(e) => {
          setMuted(e.currentTarget.muted);
          setVolume(e.currentTarget.volume);
        }}
        onError={onError}
      />

      {loading && playing && (
        <span className="pointer-events-none absolute inset-0 flex items-center justify-center">
          <span className="h-10 w-10 animate-spin rounded-full border-2 border-white/20 border-t-gold" />
        </span>
      )}
      {!playing && !loading && (
        <button type="button" onClick={toggle} aria-label="Play" className="absolute inset-0 flex items-center justify-center bg-black/25">
          <span className="flex h-16 w-16 items-center justify-center rounded-full bg-gold text-brown-dark shadow-[0_0_30px_-4px] shadow-gold/70 transition-transform hover:scale-105">
            <PlayIcon className="ml-1 h-7 w-7" />
          </span>
        </button>
      )}

      <div className={`absolute inset-x-0 bottom-0 bg-gradient-to-t from-black/85 via-black/40 to-transparent px-3 pt-10 pb-2 transition-opacity duration-300 ${showBar ? 'opacity-100' : 'pointer-events-none opacity-0'}`}>
        <div
          role="slider"
          aria-label="Seek"
          aria-valuemin={0}
          aria-valuemax={Math.round(duration)}
          aria-valuenow={Math.round(time)}
          tabIndex={-1}
          className="group/bar relative h-4 cursor-pointer touch-none"
          onPointerDown={(e) => {
            e.currentTarget.setPointerCapture(e.pointerId);
            scrubTo(e);
          }}
          onPointerMove={(e) => {
            if (e.currentTarget.hasPointerCapture(e.pointerId)) scrubTo(e);
          }}
        >
          <span className="absolute inset-x-0 top-1/2 h-1 -translate-y-1/2 rounded-full bg-white/20 transition-[height] group-hover/bar:h-1.5" />
          <span className="absolute top-1/2 left-0 h-1 -translate-y-1/2 rounded-full bg-white/30 group-hover/bar:h-1.5" style={{ width: `${buffered}%` }} />
          <span className="absolute top-1/2 left-0 h-1 -translate-y-1/2 rounded-full bg-gold group-hover/bar:h-1.5" style={{ width: `${pct}%` }} />
          <span
            className="absolute top-1/2 h-3.5 w-3.5 -translate-x-1/2 -translate-y-1/2 scale-0 rounded-full bg-gold shadow transition-transform group-hover/bar:scale-100"
            style={{ left: `${pct}%` }}
          />
        </div>

        <div className="mt-1 flex items-center gap-1 text-white">
          <CtlButton label={playing ? 'Pause' : 'Play'} onClick={toggle}>
            {playing ? <PauseIcon className="h-5 w-5" /> : <PlayIcon className="ml-0.5 h-5 w-5" />}
          </CtlButton>
          <CtlButton label="Back 5 seconds" onClick={() => seekBy(-5)}>
            <SkipIcon className="h-5 w-5 -scale-x-100" />
          </CtlButton>
          <CtlButton label="Forward 5 seconds" onClick={() => seekBy(5)}>
            <SkipIcon className="h-5 w-5" />
          </CtlButton>
          <span className="group/vol flex items-center">
            <CtlButton label={muted ? 'Unmute' : 'Mute'} onClick={toggleMute}>
              <SoundIcon className="h-5 w-5" level={muted ? 0 : volume} />
            </CtlButton>
            <span className="w-0 overflow-hidden transition-[width] duration-200 group-hover/vol:w-[80px] group-focus-within/vol:w-[80px]">
              <VolumeBar
                value={muted ? 0 : volume}
                onChange={(n) => {
                  const v = video.current;
                  if (!v) return;
                  v.volume = n;
                  v.muted = n === 0;
                }}
              />
            </span>
          </span>
          <span className="ml-1 font-mono text-[12px] tabular-nums text-white/85">
            {clock(time)} <span className="text-white/45">/ {clock(duration)}</span>
          </span>
          <span className="flex-1" />
          <button type="button" onClick={cycleSpeed} aria-label={`Speed ${speed}x`} className="rounded-md px-2 py-1 font-mono text-[12px] font-bold text-white/85 hover:bg-white/10 hover:text-white">
            {speed}x
          </button>
          <CtlButton label={full ? 'Leave full screen' : 'Full screen'} onClick={toggleFull}>
            <FullIcon className="h-5 w-5" out={full} />
          </CtlButton>
        </div>
      </div>
    </div>
  );
}

const SPEEDS = [1, 1.5, 2, 0.5];

function clock(s: number): string {
  if (!Number.isFinite(s) || s < 0) s = 0;
  const m = Math.floor(s / 60);
  const sec = Math.floor(s % 60);
  return `${m}:${String(sec).padStart(2, '0')}`;
}

/** A small horizontal slider drawn in divs; drag or click along it. */
function VolumeBar({ value, onChange }: { value: number; onChange: (v: number) => void }) {
  const at = (e: ReactPointerEvent<HTMLDivElement>) => {
    const r = e.currentTarget.getBoundingClientRect();
    onChange(Math.round(Math.min(1, Math.max(0, (e.clientX - r.left) / r.width)) * 20) / 20);
  };
  return (
    <div
      role="slider"
      aria-label="Volume"
      aria-valuemin={0}
      aria-valuemax={100}
      aria-valuenow={Math.round(value * 100)}
      tabIndex={0}
      onKeyDown={(e) => {
        if (e.key === 'ArrowUp' || e.key === 'ArrowRight') onChange(Math.min(1, value + 0.1));
        else if (e.key === 'ArrowDown' || e.key === 'ArrowLeft') onChange(Math.max(0, value - 0.1));
        else return;
        e.preventDefault();
        e.stopPropagation();
      }}
      onPointerDown={(e) => {
        e.currentTarget.setPointerCapture(e.pointerId);
        at(e);
      }}
      onPointerMove={(e) => {
        if (e.currentTarget.hasPointerCapture(e.pointerId)) at(e);
      }}
      className="relative mx-1.5 h-6 w-[68px] cursor-pointer touch-none outline-none"
    >
      <span className="absolute inset-x-0 top-1/2 h-1 -translate-y-1/2 rounded-full bg-white/25" />
      <span className="absolute top-1/2 left-0 h-1 -translate-y-1/2 rounded-full bg-white" style={{ width: `${value * 100}%` }} />
      <span className="absolute top-1/2 h-3 w-3 -translate-x-1/2 -translate-y-1/2 rounded-full bg-white shadow" style={{ left: `${value * 100}%` }} />
    </div>
  );
}

function CtlButton({ label, onClick, children }: { label: string; onClick: () => void; children: React.ReactNode }) {
  return (
    <button type="button" onClick={onClick} aria-label={label} title={label} className="flex h-8 w-8 items-center justify-center rounded-md text-white/85 hover:bg-white/10 hover:text-white">
      {children}
    </button>
  );
}

function PlayIcon({ className }: { className?: string }) {
  return (
    <svg viewBox="0 0 24 24" className={`fill-current ${className ?? ''}`} aria-hidden>
      <path d="M8 5v14l11-7z" />
    </svg>
  );
}
function PauseIcon({ className }: { className?: string }) {
  return (
    <svg viewBox="0 0 24 24" className={`fill-current ${className ?? ''}`} aria-hidden>
      <path d="M7 5h3.5v14H7zM13.5 5H17v14h-3.5z" />
    </svg>
  );
}
function SkipIcon({ className }: { className?: string }) {
  return (
    <svg viewBox="0 0 24 24" className={`fill-none stroke-current ${className ?? ''}`} strokeWidth="2" strokeLinecap="round" strokeLinejoin="round" aria-hidden>
      <path d="M12 5a7 7 0 1 1-6.6 4.7" />
      <path d="M12 2l3 3-3 3" />
      <text x="12" y="15.5" textAnchor="middle" fontSize="7" fontWeight="700" fill="currentColor" stroke="none">
        5
      </text>
    </svg>
  );
}
function SoundIcon({ className, level }: { className?: string; level: number }) {
  return (
    <svg viewBox="0 0 24 24" className={`fill-none stroke-current ${className ?? ''}`} strokeWidth="2" strokeLinecap="round" strokeLinejoin="round" aria-hidden>
      <path d="M4 9.5h3.5L12 5.5v13l-4.5-4H4z" fill="currentColor" stroke="none" />
      {level === 0 ? (
        <path d="M16 9.5l5 5M21 9.5l-5 5" />
      ) : (
        <>
          <path d="M15.5 9a4 4 0 0 1 0 6" />
          {level > 0.5 && <path d="M18 6.5a7.5 7.5 0 0 1 0 11" />}
        </>
      )}
    </svg>
  );
}
function FullIcon({ className, out }: { className?: string; out: boolean }) {
  return (
    <svg viewBox="0 0 24 24" className={`fill-none stroke-current ${className ?? ''}`} strokeWidth="2" strokeLinecap="round" strokeLinejoin="round" aria-hidden>
      {out ? <path d="M9 4v5H4M15 4v5h5M9 20v-5H4M15 20v-5h5" /> : <path d="M4 9V4h5M20 9V4h-5M4 15v5h5M20 15v5h-5" />}
    </svg>
  );
}
