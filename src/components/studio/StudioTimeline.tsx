'use client';

import { useMemo, useRef, useState, type KeyboardEvent, type PointerEvent } from 'react';

import { EFFECT_LABELS, effectSpan, type Effect } from '@/lib/studio/effects';
import { EVENT_COLOURS, type ReplayEvent, type ReplayEventKind } from '@/lib/studio/events';

import { formatClock, useClock, type Clock } from './clock';

const TICK = 600;
/** Height of one row of the effects lane, px. */
const ROW_H = 24;

const EFFECT_TONE: Record<Effect['kind'], string> = {
  slow: 'bg-sky-400/25 border-sky-300/70 text-sky-100',
  zoom: 'bg-gold/20 border-gold/70 text-gold-light',
  caption: 'bg-white/10 border-white/50 text-white',
  freeze: 'bg-cyan-300 border-cyan-100',
};

type Drag = { kind: 'seek' } | { kind: 'in' } | { kind: 'out' } | { kind: 'fx'; id: string; edge: 'from' | 'to' | 'at' } | null;

/** The ruler's step for a replay of this length: about eight to fifteen labels. */
function rulerStep(duration: number): number {
  for (const s of [1000, 2000, 5000, 10000, 30000]) if (duration / s <= 15) return s;
  return 60000;
}

function Playhead({ clock, pct }: { clock: Clock; pct: (ms: number) => string }) {
  const t = useClock(clock);
  return (
    <div aria-hidden className="pointer-events-none absolute -top-1 bottom-0 z-30 w-0.5 -translate-x-1/2 bg-white shadow-[0_0_6px_rgba(0,0,0,0.9)]" style={{ left: pct(t) }}>
      <span className="absolute -top-1 left-1/2 h-2.5 w-2.5 -translate-x-1/2 rotate-45 bg-white" />
    </div>
  );
}

/** One effect on the effects lane: a block over its span (a diamond for a freeze), grips when selected. */
function EffectBlock({
  fx,
  selected: sel,
  pct,
  row,
  onSelect,
  onGrab,
}: {
  fx: Effect;
  selected: boolean;
  pct: (ms: number) => string;
  /** Which row of the lane (overlapping effects stack). */
  row: number;
  onSelect: (id: string | null) => void;
  onGrab: (edge: 'from' | 'to' | 'at', e: PointerEvent) => void;
}) {
  const s = effectSpan(fx);
  if (fx.kind === 'freeze') {
    return (
      <button
        type="button"
        title={`${EFFECT_LABELS.freeze} at ${formatClock(fx.at)}`}
        aria-label={`${EFFECT_LABELS.freeze} at ${formatClock(fx.at)}`}
        aria-pressed={sel}
        onPointerDown={(e) => onGrab('at', e)}
        className={`absolute z-10 h-3.5 w-3.5 -translate-x-1/2 -translate-y-1/2 rotate-45 border ${EFFECT_TONE.freeze} ${sel ? 'ring-2 ring-white' : ''}`}
        style={{ left: pct(fx.at), top: row * ROW_H + ROW_H / 2 + 2 }}
      />
    );
  }
  return (
    <div
      role="button"
      tabIndex={0}
      aria-pressed={sel}
      aria-label={`${EFFECT_LABELS[fx.kind]} ${formatClock(s.from)} to ${formatClock(s.to)}`}
      onPointerDown={(e) => {
        e.stopPropagation();
        onSelect(sel ? null : fx.id);
      }}
      onKeyDown={(e) => {
        if (e.key === 'Enter' || e.key === ' ') {
          e.preventDefault();
          onSelect(sel ? null : fx.id);
        }
      }}
      className={`absolute flex items-center overflow-hidden rounded border px-1.5 text-[10px] font-medium ${EFFECT_TONE[fx.kind]} ${sel ? 'z-10 ring-2 ring-white/80' : ''}`}
      style={{ left: pct(s.from), width: `calc(${pct(s.to)} - ${pct(s.from)})`, top: row * ROW_H + 3, height: ROW_H - 4 }}
    >
      <span className="truncate">{fx.kind === 'caption' ? fx.text : fx.kind === 'slow' ? `${fx.rate}x` : `${fx.scale.toFixed(1)}x`}</span>
      {sel &&
        (['from', 'to'] as const).map((edge) => (
          <span key={edge} onPointerDown={(e) => onGrab(edge, e)} className={`absolute inset-y-0 w-2 cursor-ew-resize bg-white/80 ${edge === 'from' ? 'left-0' : 'right-0'}`} />
        ))}
    </div>
  );
}

/**
 * The studio timeline: a ruler, a lane of the replay's moments (hits, kills, drops, chat, level-ups),
 * a lane of effects, and the trim bar with its in and out handles. Drag anywhere to scrub; drag the
 * gold handles to trim; pick an effect to select it and drag its ends. Arrow keys move a focused
 * handle a tick (shift: 1 s).
 */
export default function StudioTimeline({
  duration,
  clock,
  inMs,
  outMs,
  events,
  hiddenKinds,
  effects,
  selectedEffect,
  onSeek,
  onTrim,
  onSelectEffect,
  onEffectChange,
}: {
  duration: number;
  clock: Clock;
  inMs: number;
  outMs: number;
  events: readonly ReplayEvent[];
  hiddenKinds: ReadonlySet<ReplayEventKind>;
  effects: readonly Effect[];
  selectedEffect: string | null;
  onSeek: (ms: number) => void;
  onTrim: (inMs: number, outMs: number) => void;
  onSelectEffect: (id: string | null) => void;
  onEffectChange: (e: Effect) => void;
}) {
  const area = useRef<HTMLDivElement>(null);
  const drag = useRef<Drag>(null);
  const [hover, setHover] = useState<{ x: number; ms: number; event: ReplayEvent | null } | null>(null);
  const span = duration || 1;
  const pct = (ms: number) => `${(Math.min(duration, Math.max(0, ms)) / span) * 100}%`;
  const msAt = (clientX: number) => {
    const r = area.current?.getBoundingClientRect();
    if (!r || !r.width) return 0;
    return Math.round(Math.min(1, Math.max(0, (clientX - r.left) / r.width)) * duration);
  };
  const shown = useMemo(() => events.filter((e) => !hiddenKinds.has(e.kind)), [events, hiddenKinds]);
  const step = rulerStep(duration);
  const labels = useMemo(() => {
    const out: number[] = [];
    for (let t = 0; t <= duration; t += step) out.push(t);
    return out;
  }, [duration, step]);
  const minLen = Math.min(TICK, duration);
  // Overlapping effects go on separate rows, so each stays visible and grabbable.
  const rows = useMemo(() => {
    const of = new Map<string, number>();
    const ends: number[] = [];
    for (const fx of effects) {
      const sp = effectSpan(fx);
      const pad = duration * 0.01;
      let r = ends.findIndex((end) => end < sp.from - pad);
      if (r < 0) r = ends.length;
      ends[r] = Math.max(sp.to, sp.from + pad);
      of.set(fx.id, r);
    }
    return { of, count: ends.length };
  }, [effects, duration]);

  const apply = (d: Drag, ms: number) => {
    if (!d) return;
    if (d.kind === 'seek') onSeek(ms);
    else if (d.kind === 'in') onTrim(Math.min(ms, outMs - minLen), outMs);
    else if (d.kind === 'out') onTrim(inMs, Math.max(ms, inMs + minLen));
    else {
      const fx = effects.find((e) => e.id === d.id);
      if (!fx) return;
      if (fx.kind === 'freeze') onEffectChange({ ...fx, at: ms });
      else if (d.edge === 'from') onEffectChange({ ...fx, from: Math.min(ms, fx.to - 200) });
      else onEffectChange({ ...fx, to: Math.max(ms, fx.from + 200) });
    }
  };
  const down = (d: Drag, e: PointerEvent) => {
    e.stopPropagation();
    e.preventDefault();
    drag.current = d;
    area.current?.setPointerCapture(e.pointerId);
    apply(d, msAt(e.clientX));
  };
  const nearEvent = (clientX: number): ReplayEvent | null => {
    const r = area.current?.getBoundingClientRect();
    if (!r) return null;
    let best: ReplayEvent | null = null;
    let bestPx = 7;
    for (const ev of shown) {
      const px = Math.abs(r.left + (ev.at / span) * r.width - clientX);
      if (px < bestPx) {
        bestPx = px;
        best = ev;
      }
    }
    return best;
  };
  const move = (e: PointerEvent) => {
    const ms = msAt(e.clientX);
    const r = area.current?.getBoundingClientRect();
    if (r) setHover({ x: e.clientX - r.left, ms, event: nearEvent(e.clientX) });
    if (drag.current) apply(drag.current, ms);
  };
  const up = (e: PointerEvent) => {
    drag.current = null;
    if (area.current?.hasPointerCapture(e.pointerId)) area.current.releasePointerCapture(e.pointerId);
  };
  const keys = (kind: 'in' | 'out', e: KeyboardEvent) => {
    const dir = e.key === 'ArrowRight' || e.key === 'ArrowUp' ? 1 : e.key === 'ArrowLeft' || e.key === 'ArrowDown' ? -1 : 0;
    if (!dir) return;
    e.preventDefault();
    e.stopPropagation();
    const base = kind === 'in' ? inMs : outMs;
    apply({ kind }, Math.min(duration, Math.max(0, base + dir * (e.shiftKey ? 1000 : TICK))));
  };

  return (
    <div className="select-none">
      <div
        ref={area}
        className="relative cursor-pointer touch-none"
        onPointerDown={(e) => {
          // A click on an event marker seeks to it exactly.
          const ev = nearEvent(e.clientX);
          if (ev && (e.target as HTMLElement).dataset.lane === 'events') {
            e.preventDefault();
            onSeek(ev.at);
            return;
          }
          down({ kind: 'seek' }, e);
        }}
        onPointerMove={move}
        onPointerUp={up}
        onPointerCancel={up}
        onPointerLeave={() => setHover(null)}
      >
        {/* Ruler */}
        <div aria-hidden className="relative h-5 text-[10px] tabular-nums text-text-muted">
          {labels.map((t, i) => (
            <span key={t} className={`absolute top-0 -translate-x-1/2 whitespace-nowrap ${i % 2 ? 'max-sm:hidden' : ''}`} style={{ left: pct(t) }}>
              <span className="absolute left-1/2 top-3.5 h-1.5 w-px bg-white/25" />
              {t % 60000 === 0 ? `${t / 60000}:00` : `${Math.floor(t / 60000) ? `${Math.floor(t / 60000)}:` : ''}${String(Math.round((t % 60000) / 1000)).padStart(Math.floor(t / 60000) ? 2 : 1, '0')}s`}
            </span>
          ))}
        </div>

        {/* Moments */}
        <div data-lane="events" className="relative h-6 rounded-t-md border border-b-0 border-card-border bg-black/30" aria-label="Moments in the replay">
          {shown.map((ev, i) => (
            <span
              key={`${ev.at}-${ev.kind}-${i}`}
              data-lane="events"
              className={`absolute top-1/2 -translate-x-1/2 -translate-y-1/2 rounded-sm ${ev.kind === 'kill' || ev.kind === 'death' ? 'h-4 w-1.5' : ev.kind === 'hit' ? 'h-3 w-1' : 'h-2.5 w-1'}`}
              style={{ left: pct(ev.at), background: EVENT_COLOURS[ev.kind], opacity: ev.kind === 'xp' ? 0.6 : 1 }}
            />
          ))}
        </div>

        {/* Effects */}
        <div className="relative border border-b-0 border-card-border bg-black/20" style={{ height: Math.max(1, rows.count) * ROW_H + 4 }} aria-label="Effects">
          {effects.map((fx) => (
            <EffectBlock
              key={fx.id}
              fx={fx}
              row={rows.of.get(fx.id) ?? 0}
              selected={fx.id === selectedEffect}
              pct={pct}
              onSelect={onSelectEffect}
              onGrab={(edge, e) => {
                if (fx.kind === 'freeze') onSelectEffect(fx.id);
                down({ kind: 'fx', id: fx.id, edge }, e);
              }}
            />
          ))}
        </div>

        {/* Trim bar */}
        <div className="relative h-11 rounded-b-md border border-card-border bg-brown-dark/70">
          <div
            aria-hidden
            className="absolute inset-0 opacity-50"
            style={{ backgroundImage: 'linear-gradient(to right, rgba(240,231,214,0.18) 1px, transparent 1px)', backgroundSize: `${(TICK / span) * 100}% 100%` }}
          />
          <div aria-hidden className="absolute inset-y-0 left-0 bg-black/60" style={{ width: pct(inMs) }} />
          <div aria-hidden className="absolute inset-y-0 right-0 bg-black/60" style={{ left: pct(outMs) }} />
          <div aria-hidden className="absolute inset-y-0 border-y-2 border-gold/70 bg-gold/[0.06]" style={{ left: pct(inMs), right: `calc(100% - ${pct(outMs)})` }} />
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
                onPointerDown={(e) => down({ kind: k }, e)}
                onKeyDown={(e) => keys(k, e)}
                className={`absolute inset-y-0 z-20 flex w-3.5 -translate-x-1/2 cursor-ew-resize items-center justify-center bg-gold focus-visible:outline focus-visible:outline-2 focus-visible:outline-offset-2 focus-visible:outline-gold-light ${k === 'in' ? 'rounded-l-md' : 'rounded-r-md'}`}
                style={{ left: pct(at) }}
              >
                <span aria-hidden className="h-5 w-px bg-brown-dark/70" />
              </div>
            );
          })}
        </div>
        <Playhead clock={clock} pct={pct} />

        {hover && (
          <div
            aria-hidden
            className="pointer-events-none absolute -top-8 z-40 -translate-x-1/2 whitespace-nowrap rounded-md border border-card-border bg-card-bg px-2 py-1 text-[11px] text-foreground shadow-lg"
            style={{ left: Math.max(40, hover.x) }}
          >
            <span className="tabular-nums text-text-muted">{formatClock(hover.event?.at ?? hover.ms)}</span>
            {hover.event && <span className="ml-2">{hover.event.label}</span>}
          </div>
        )}
      </div>
      <div className="mt-1.5 flex justify-between text-[11px] tabular-nums text-text-muted">
        <span>In {formatClock(inMs)}</span>
        <span className="text-foreground/80">Clip {formatClock(outMs - inMs)}</span>
        <span>Out {formatClock(outMs)}</span>
      </div>
    </div>
  );
}
