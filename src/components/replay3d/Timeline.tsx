'use client';

import { useRef, type KeyboardEvent, type PointerEvent } from 'react';

import { PRESET_LABELS, type Shot } from '@/lib/replay3d/camera';
import type { MomentCard } from '@/lib/replay3d/overlay';

const TICK = 600;

/** m:ss.t, and h:mm:ss.t from an hour (a 3-digit minute count is hard to read). */
export function formatClock(ms: number): string {
  const s = Math.max(0, ms) / 1000;
  const m = Math.floor(s / 60);
  const rest = (s - m * 60).toFixed(1).padStart(4, '0');
  return m < 60 ? `${m}:${rest}` : `${Math.floor(m / 60)}:${String(m % 60).padStart(2, '0')}:${rest}`;
}

type Drag = 'seek' | 'in' | 'out' | null;

/**
 * The clip timeline: playhead, trim handles (in / out), saved shots as diamonds and moments as dots.
 * Drag the bar to scrub, drag the gold handles to trim; arrow keys move a focused handle a tick
 * (shift: 5 s).
 */
export default function Timeline({
  duration,
  time,
  inMs,
  outMs,
  shots,
  selectedShot,
  moments = [],
  onSeek,
  onTrim,
  onSelectShot,
}: {
  duration: number;
  time: number;
  inMs: number;
  outMs: number;
  shots: readonly Shot[];
  selectedShot: string | null;
  moments?: readonly MomentCard[];
  onSeek: (ms: number) => void;
  onTrim: (inMs: number, outMs: number) => void;
  onSelectShot: (id: string | null) => void;
}) {
  const bar = useRef<HTMLDivElement>(null);
  const drag = useRef<Drag>(null);
  const pct = (ms: number) => `${(Math.min(duration, Math.max(0, ms)) / (duration || 1)) * 100}%`;
  const msAt = (clientX: number) => {
    const r = bar.current?.getBoundingClientRect();
    if (!r || !r.width) return 0;
    return Math.round(Math.min(1, Math.max(0, (clientX - r.left) / r.width)) * duration);
  };
  const minLen = Math.min(TICK, duration);
  const apply = (kind: Drag, ms: number) => {
    if (kind === 'seek') onSeek(ms);
    else if (kind === 'in') onTrim(Math.min(ms, outMs - minLen), outMs);
    else if (kind === 'out') onTrim(inMs, Math.max(ms, inMs + minLen));
  };
  const down = (kind: Drag, e: PointerEvent) => {
    e.stopPropagation();
    e.preventDefault();
    drag.current = kind;
    // Scrubbing the bar lets go of a selected shot (picking a camera then sets up the next one).
    if (kind === 'seek' && selectedShot) onSelectShot(null);
    bar.current?.setPointerCapture(e.pointerId);
    apply(kind, msAt(e.clientX));
  };
  const move = (e: PointerEvent) => {
    if (drag.current) apply(drag.current, msAt(e.clientX));
  };
  const up = (e: PointerEvent) => {
    drag.current = null;
    if (bar.current?.hasPointerCapture(e.pointerId)) bar.current.releasePointerCapture(e.pointerId);
  };
  const keys = (kind: 'in' | 'out' | 'seek', e: KeyboardEvent) => {
    const step = (e.shiftKey ? 5000 : TICK) * (e.key === 'ArrowRight' || e.key === 'ArrowUp' ? 1 : e.key === 'ArrowLeft' || e.key === 'ArrowDown' ? -1 : 0);
    if (!step) return;
    e.preventDefault();
    const base = kind === 'in' ? inMs : kind === 'out' ? outMs : time;
    apply(kind, Math.min(duration, Math.max(0, base + step)));
  };

  return (
    <div className="select-none">
      <div
        ref={bar}
        className="relative h-14 cursor-pointer touch-none rounded-lg border border-card-border bg-brown-dark/70"
        onPointerDown={(e) => down('seek', e)}
        onPointerMove={move}
        onPointerUp={up}
        onPointerCancel={up}
        role="slider"
        tabIndex={0}
        aria-label="Playhead"
        aria-valuemin={0}
        aria-valuemax={duration}
        aria-valuenow={Math.round(time)}
        aria-valuetext={formatClock(time)}
        onKeyDown={(e) => keys('seek', e)}
      >
        {/* Tick marks every second. */}
        <div
          aria-hidden
          className="absolute inset-x-0 bottom-0 h-2 opacity-40"
          style={{ backgroundImage: 'linear-gradient(to right, rgba(240,231,214,0.35) 1px, transparent 1px)', backgroundSize: `${(1000 / (duration || 1)) * 100}% 100%` }}
        />
        {/* Outside the trim: dimmed. */}
        <div aria-hidden className="absolute inset-y-0 left-0 rounded-l-lg bg-black/55" style={{ width: pct(inMs) }} />
        <div aria-hidden className="absolute inset-y-0 right-0 rounded-r-lg bg-black/55" style={{ left: pct(outMs) }} />
        <div aria-hidden className="absolute inset-y-0 border-y-2 border-gold/60" style={{ left: pct(inMs), right: `calc(100% - ${pct(outMs)})` }} />

        {moments.map((m, i) => (
          <span key={i} title={m.title} aria-hidden className="absolute top-1.5 h-2 w-2 -translate-x-1/2 rounded-full bg-gold-light/80" style={{ left: pct(m.at) }} />
        ))}

        {shots.map((s) => (
          <button
            key={s.id}
            type="button"
            title={`${PRESET_LABELS[s.preset]} at ${formatClock(s.at)}`}
            aria-label={`Shot: ${PRESET_LABELS[s.preset]} at ${formatClock(s.at)}`}
            aria-pressed={selectedShot === s.id}
            onPointerDown={(e) => {
              e.stopPropagation();
              onSelectShot(selectedShot === s.id ? null : s.id);
              onSeek(s.at);
            }}
            className={`absolute top-1/2 z-10 h-3.5 w-3.5 -translate-x-1/2 -translate-y-1/2 rotate-45 border focus-visible:outline focus-visible:outline-2 focus-visible:outline-gold ${
              selectedShot === s.id ? 'border-white bg-gold-light' : 'border-gold-dark bg-gold'
            }`}
            style={{ left: pct(s.at) }}
          />
        ))}

        {(['in', 'out'] as const).map((k) => {
          const at = k === 'in' ? inMs : outMs;
          return (
            <div
              key={k}
              role="slider"
              tabIndex={0}
              aria-label={k === 'in' ? 'Clip start' : 'Clip end'}
              aria-valuemin={0}
              aria-valuemax={duration}
              aria-valuenow={Math.round(at)}
              aria-valuetext={formatClock(at)}
              onPointerDown={(e) => down(k, e)}
              onKeyDown={(e) => keys(k, e)}
              className={`absolute inset-y-0 z-20 flex w-3 -translate-x-1/2 cursor-ew-resize items-center justify-center bg-gold focus-visible:outline focus-visible:outline-2 focus-visible:outline-offset-2 focus-visible:outline-gold-light ${k === 'in' ? 'rounded-l-md' : 'rounded-r-md'}`}
              style={{ left: pct(at) }}
            >
              <span aria-hidden className="h-5 w-px bg-brown-dark/70" />
            </div>
          );
        })}

        <div aria-hidden className="pointer-events-none absolute -inset-y-1 z-30 w-0.5 -translate-x-1/2 bg-white shadow-[0_0_6px_rgba(0,0,0,0.8)]" style={{ left: pct(time) }} />
      </div>
      <div className="mt-1.5 flex justify-between text-xs tabular-nums text-text-muted">
        <span>Start {formatClock(inMs)}</span>
        <span>Clip {formatClock(outMs - inMs)}</span>
        <span>End {formatClock(outMs)}</span>
      </div>
    </div>
  );
}
