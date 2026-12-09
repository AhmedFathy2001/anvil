'use client';

import { useCallback, useEffect, useMemo, useRef, useState, type PointerEvent } from 'react';

import Slider from '@/components/Slider';
import { effectSpan, outAt, sceneAt, type Effect, type TimeMap } from '@/lib/studio/effects';
import { EVENT_COLOURS, EVENT_KINDS, EVENT_LABELS, type ReplayEvent, type ReplayEventKind } from '@/lib/studio/events';
import { TRANSITION_HALF_MS, TRANSITION_LABELS, TRANSITIONS, type Segment, type Transition } from '@/lib/studio/sequence';

import { formatClock, useClock, type Clock } from './clock';
import { Icon, type IconName } from './icons';

const TICK = 600;
const HEAD_W = 104;
const RULER_H = 22;
const CLIP_H = 44;
const CAM_H = 20;
const MOMENT_H = 18;
const ROW_H = 20;
/** Drag this far before a press on a clip becomes a move. */
const MOVE_SLOP_PX = 4;
export const REPLAY_DRAG_TYPE = 'application/x-anvil-replay';

const EFFECT_TONE: Record<Effect['kind'], string> = {
  slow: 'bg-sky-400/20 border-sky-300/60 text-sky-100',
  zoom: 'bg-gold/15 border-gold/60 text-gold-light',
  caption: 'bg-white/10 border-white/40 text-white',
  freeze: 'bg-cyan-300 border-cyan-100',
};

/** About eight to fifteen labels across the visible width. */
function rulerStep(visibleMs: number): number {
  for (const s of [500, 1000, 2000, 5000, 10000, 30000]) if (visibleMs / s <= 14) return s;
  return 60000;
}

const label = (t: number) => {
  const m = Math.floor(t / 60000);
  const s = (t % 60000) / 1000;
  return `${m}:${(Number.isInteger(s) ? String(s) : s.toFixed(1)).padStart(Number.isInteger(s) ? 2 : 4, '0')}`;
};

type Drag =
  | { kind: 'seek' }
  | { kind: 'trim'; i: number; edge: 'in' | 'out'; x0: number; in0: number; out0: number; msPerPx: number }
  | { kind: 'move'; i: number; x0: number; moving: boolean; to: number }
  | { kind: 'fx'; i: number; id: string; edge: 'from' | 'to' | 'at'; start: number; len: number; map: TimeMap }
  | null;

interface Placed {
  fx: Effect;
  i: number;
  from: number;
  to: number;
  row: number;
}

/** Stacks overlapping spans into rows. */
function stack(list: Omit<Placed, 'row'>[], pad: number): { placed: Placed[]; rows: number } {
  const ends: number[] = [];
  const placed = [...list]
    .sort((a, b) => a.from - b.from)
    .map((p) => {
      let r = ends.findIndex((end) => end < p.from - pad);
      if (r < 0) r = ends.length;
      ends[r] = Math.max(p.to, p.from + pad);
      return { ...p, row: r };
    });
  return { placed, rows: Math.max(1, ends.length) };
}

function Playhead({ clock, pct }: { clock: Clock; pct: (ms: number) => string }) {
  const t = useClock(clock);
  return (
    <div aria-hidden className="pointer-events-none absolute bottom-0 top-0 z-30 w-px -translate-x-1/2 bg-gold" style={{ left: pct(t) }}>
      <span className="absolute left-1/2 top-0 h-0 w-0 -translate-x-1/2 border-x-[5px] border-t-[7px] border-x-transparent border-t-gold" />
    </div>
  );
}

/** Keeps the playhead in view while zoomed in (its own component: it re-renders on every frame). */
function FollowPlayhead({ clock, follow }: { clock: Clock; follow: (t: number) => void }) {
  const t = useClock(clock);
  useEffect(() => follow(t), [t, follow]);
  return null;
}

/** One effect on its lane: a block over its span (a diamond for a freeze), grips when selected. */
function EffectBlock({ pl, selected: sel, pct, onToggle, onGrab }: { pl: Placed; selected: boolean; pct: (ms: number) => string; onToggle: () => void; onGrab: (edge: 'from' | 'to' | 'at', e: PointerEvent) => void }) {
  const { fx, i } = pl;
  if (fx.kind === 'freeze')
    return (
      <button
        type="button"
        aria-label={`Freeze frame, clip ${i + 1}`}
        aria-pressed={sel}
        onPointerDown={(e) => onGrab('at', e)}
        className={`absolute z-10 h-3 w-3 -translate-x-1/2 -translate-y-1/2 rotate-45 border ${EFFECT_TONE.freeze} ${sel ? 'ring-2 ring-white' : ''}`}
        style={{ left: pct(pl.from), top: pl.row * ROW_H + ROW_H / 2 + 2 }}
      />
    );
  return (
    <div
      role="button"
      tabIndex={0}
      aria-pressed={sel}
      aria-label={`${fx.kind} in clip ${i + 1}`}
      onPointerDown={(e) => {
        e.stopPropagation();
        onToggle();
      }}
      onKeyDown={(e) => {
        if (e.key === 'Enter' || e.key === ' ') {
          e.preventDefault();
          onToggle();
        }
      }}
      className={`absolute flex items-center overflow-hidden rounded-sm border px-1.5 text-[10px] font-medium ${EFFECT_TONE[fx.kind]} ${sel ? 'z-10 ring-1 ring-white' : ''}`}
      style={{ left: pct(pl.from), width: `calc(${pct(pl.to)} - ${pct(pl.from)})`, top: pl.row * ROW_H + 3, height: ROW_H - 4 }}
    >
      <span className="truncate">{fx.kind === 'caption' ? fx.text : fx.kind === 'slow' ? `Slow ${fx.rate}x` : `Zoom ${fx.scale.toFixed(1)}x`}</span>
      {sel &&
        (['from', 'to'] as const).map((edge) => (
          <span key={edge} onPointerDown={(e) => onGrab(edge, e)} className={`absolute inset-y-0 w-1.5 cursor-ew-resize bg-white/80 ${edge === 'from' ? 'left-0' : 'right-0'}`} />
        ))}
    </div>
  );
}

function LaneHead({ icon, name, height }: { icon: IconName; name: string; height: number }) {
  return (
    <div className="flex items-center gap-1.5 border-b border-card-border px-2 text-[11px] text-text-muted" style={{ height }}>
      <Icon name={icon} size={12} className="shrink-0 text-text-dim" />
      <span className="truncate">{name}</span>
    </div>
  );
}

/** The transition into clip `i`: a small handle on the cut that opens a picker. */
function TransitionHandle({ value, onChange, left, index }: { value: Transition; onChange: (t: Transition) => void; left: string; index: number }) {
  const [open, setOpen] = useState(false);
  const box = useRef<HTMLDivElement>(null);
  useEffect(() => {
    if (!open) return;
    const away = (e: globalThis.PointerEvent) => !box.current?.contains(e.target as Node) && setOpen(false);
    window.addEventListener('pointerdown', away);
    return () => window.removeEventListener('pointerdown', away);
  }, [open]);
  return (
    <div ref={box} className="absolute top-1/2 z-20 -translate-x-1/2 -translate-y-1/2" style={{ left }} onPointerDown={(e) => e.stopPropagation()}>
      <button
        type="button"
        onClick={() => setOpen((v) => !v)}
        aria-label={`Transition into clip ${index + 1}: ${TRANSITION_LABELS[value]}`}
        aria-expanded={open}
        title={`${TRANSITION_LABELS[value]}${value === 'cut' ? '' : `, ${((TRANSITION_HALF_MS * 2) / 1000).toFixed(1)} s`}`}
        className={`flex h-5 min-w-5 items-center justify-center rounded-sm border px-1 text-[9px] font-semibold uppercase ${
          value === 'cut' ? 'border-card-border bg-brown-dark text-text-dim hover:text-foreground' : value === 'fade' ? 'border-gold/70 bg-brown-dark text-gold' : 'border-white/70 bg-brown-dark text-white'
        }`}
      >
        {value === 'cut' ? '|' : value === 'fade' ? 'F' : 'W'}
      </button>
      {open && (
        <div role="menu" className="absolute left-1/2 top-full z-50 mt-1 w-40 -translate-x-1/2 rounded-md border border-card-border bg-card-bg p-1 shadow-2xl shadow-black/60">
          {TRANSITIONS.map((t) => (
            <button
              key={t}
              type="button"
              role="menuitemradio"
              aria-checked={t === value}
              onClick={() => {
                onChange(t);
                setOpen(false);
              }}
              className={`flex w-full items-center gap-2 rounded px-2 py-1.5 text-left text-xs ${t === value ? 'text-gold' : 'text-foreground/85 hover:bg-white/[0.06]'}`}
            >
              <span className="w-3">{t === value && <Icon name="check" size={11} />}</span>
              {t === 'flash' ? 'White flash' : TRANSITION_LABELS[t]}
              <span className="ml-auto text-[10px] text-text-dim">{t === 'cut' ? 'hard' : `${((TRANSITION_HALF_MS * 2) / 1000).toFixed(1)} s`}</span>
            </button>
          ))}
        </div>
      )}
    </div>
  );
}

/**
 * The sequence timeline: every clip laid end to end in the video's own time. Lanes: the clips
 * (select, drag to reorder, drag the ends to trim, a transition handle on each cut), each clip's
 * camera, the replay's moments, effects and captions. Drag on the ruler or any empty lane to scrub.
 * Replays dragged from the media panel drop in between clips.
 */
export default function StudioTimeline(p: {
  segments: readonly Segment[];
  lengths: readonly number[];
  maps: readonly TimeMap[];
  active: number;
  durationOf: (replayId: number) => number | undefined;
  eventsOf: (replayId: number) => readonly ReplayEvent[];
  hiddenKinds: ReadonlySet<ReplayEventKind>;
  onToggleKind: (k: ReplayEventKind) => void;
  kindCounts: Record<ReplayEventKind, number>;
  cameraLabel: (s: Segment) => string;
  selectedFx: string | null;
  clock: Clock;
  onSeek: (seqMs: number) => void;
  onSelect: (i: number) => void;
  onTrim: (i: number, inMs: number, outMs: number) => void;
  onMove: (from: number, to: number) => void;
  onRemove: (i: number) => void;
  onTransition: (i: number, t: Transition) => void;
  onSelectEffect: (i: number, id: string | null) => void;
  onEffectChange: (i: number, fx: Effect) => void;
  onDropReplay: (replayId: number, index: number) => void;
}) {
  const scroller = useRef<HTMLDivElement>(null);
  const content = useRef<HTMLDivElement>(null);
  const drag = useRef<Drag>(null);
  const [moveTo, setMoveTo] = useState<{ i: number; to: number } | null>(null);
  const [dropAt, setDropAt] = useState<number | null>(null);
  const [zoom, setZoom] = useState(1);
  const [hover, setHover] = useState<{ x: number; ms: number } | null>(null);
  const [dragging, setDragging] = useState(false);

  const starts = useMemo(() => {
    const out: number[] = [];
    let at = 0;
    for (const l of p.lengths) {
      out.push(at);
      at += l;
    }
    return out;
  }, [p.lengths]);
  const total = Math.max(1, p.lengths.reduce((a, b) => a + b, 0));
  const pct = (ms: number) => `${(Math.min(total, Math.max(0, ms)) / total) * 100}%`;
  const msAt = (clientX: number) => {
    const r = content.current?.getBoundingClientRect();
    if (!r || !r.width) return 0;
    return Math.min(1, Math.max(0, (clientX - r.left) / r.width)) * total;
  };
  const step = rulerStep(total / zoom);
  const ticks = useMemo(() => {
    const out: number[] = [];
    for (let t = 0; t <= total; t += step) out.push(t);
    return out;
  }, [total, step]);

  // Where a segment's scene ms lands on the sequence.
  const seqAt = (i: number, s: number) => starts[i] + Math.min(p.lengths[i], outAt(p.maps[i], s));

  const moments = useMemo(() => {
    const out: { at: number; kind: ReplayEventKind; label: string }[] = [];
    p.segments.forEach((seg, i) => {
      for (const ev of p.eventsOf(seg.replayId)) {
        if (p.hiddenKinds.has(ev.kind) || ev.at < seg.inMs || ev.at > seg.outMs) continue;
        out.push({ at: starts[i] + Math.min(p.lengths[i], outAt(p.maps[i], ev.at)), kind: ev.kind, label: ev.label });
      }
    });
    return out;
  }, [p, starts]);

  const placedFx = useMemo(() => {
    const fx: Omit<Placed, 'row'>[] = [];
    const caps: Omit<Placed, 'row'>[] = [];
    p.segments.forEach((seg, i) => {
      for (const e of seg.effects) {
        const s = effectSpan(e);
        if (s.to < seg.inMs || s.from > seg.outMs) continue;
        const from = e.kind === 'freeze' ? seqAt(i, Math.max(seg.inMs, e.at - 1)) : seqAt(i, Math.max(seg.inMs, s.from));
        const to = e.kind === 'freeze' ? from : seqAt(i, Math.min(seg.outMs, s.to));
        (e.kind === 'caption' ? caps : fx).push({ fx: e, i, from, to });
      }
    });
    const pad = total * 0.005;
    return { fx: stack(fx, pad), caps: stack(caps, pad) };
    // seqAt reads starts, lengths and maps, all in the deps through p and starts.
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [p.segments, p.maps, p.lengths, starts, total]);

  const targetIndex = (ms: number, skip: number | null) => {
    let n = 0;
    p.segments.forEach((_, j) => {
      if (j !== skip && ms > starts[j] + p.lengths[j] / 2) n++;
    });
    return n;
  };

  const apply = (d: Drag, e: PointerEvent) => {
    if (!d) return;
    const ms = msAt(e.clientX);
    if (d.kind === 'seek') p.onSeek(ms);
    else if (d.kind === 'trim') {
      const delta = (e.clientX - d.x0) * d.msPerPx;
      const seg = p.segments[d.i];
      const max = p.durationOf(seg.replayId) ?? Number.POSITIVE_INFINITY;
      if (d.edge === 'in') p.onTrim(d.i, Math.round(Math.min(d.out0 - TICK, Math.max(0, d.in0 + delta))), d.out0);
      else p.onTrim(d.i, d.in0, Math.round(Math.max(d.in0 + TICK, Math.min(max, d.out0 + delta))));
    } else if (d.kind === 'move') {
      if (!d.moving && Math.abs(e.clientX - d.x0) < MOVE_SLOP_PX) return;
      d.moving = true;
      d.to = targetIndex(ms, d.i);
      setMoveTo({ i: d.i, to: d.to });
    } else {
      const local = Math.min(d.len, Math.max(0, ms - d.start));
      const s = Math.round(sceneAt(d.map, local).sceneMs);
      const fx = p.segments[d.i]?.effects.find((x) => x.id === d.id);
      if (!fx) return;
      if (fx.kind === 'freeze') p.onEffectChange(d.i, { ...fx, at: s });
      else if (d.edge === 'from') p.onEffectChange(d.i, { ...fx, from: Math.min(s, fx.to - 200) });
      else p.onEffectChange(d.i, { ...fx, to: Math.max(s, fx.from + 200) });
    }
  };
  const begin = (d: Drag, e: PointerEvent) => {
    e.stopPropagation();
    e.preventDefault();
    drag.current = d;
    setDragging(true);
    try {
      content.current?.setPointerCapture(e.pointerId);
    } catch {
      // Not a live pointer (a synthetic event): the drag still follows moves over the timeline.
    }
    if (d?.kind === 'seek') apply(d, e);
  };
  const end = (e: PointerEvent) => {
    const d = drag.current;
    drag.current = null;
    setDragging(false);
    if (content.current?.hasPointerCapture(e.pointerId)) content.current.releasePointerCapture(e.pointerId);
    if (d?.kind === 'move') {
      setMoveTo(null);
      if (d.moving) {
        if (d.to !== d.i) p.onMove(d.i, d.to);
      } else {
        // A click on a clip: select it and go to where the click landed.
        p.onSelect(d.i);
        p.onSeek(msAt(e.clientX));
      }
    }
  };

  const follow = useCallback(
    (at: number) => {
      const sc = scroller.current;
      if (!sc || zoom <= 1 || drag.current) return;
      const x = (at / total) * sc.scrollWidth;
      if (x < sc.scrollLeft || x > sc.scrollLeft + sc.clientWidth - 24) sc.scrollLeft = Math.max(0, x - sc.clientWidth * 0.2);
    },
    [zoom, total],
  );
  const fxHeight = placedFx.fx.rows * ROW_H + 4;
  const capHeight = placedFx.caps.rows * ROW_H + 4;
  const shownKinds = EVENT_KINDS.filter((k) => p.kindCounts[k] > 0);

  const grabEffect = (pl: Placed, edge: 'from' | 'to' | 'at', e: PointerEvent) => {
    p.onSelectEffect(pl.i, pl.fx.id);
    begin({ kind: 'fx', i: pl.i, id: pl.fx.id, edge, start: starts[pl.i], len: p.lengths[pl.i], map: p.maps[pl.i] }, e);
  };
  const block = (pl: Placed) => (
    <EffectBlock key={pl.fx.id} pl={pl} selected={pl.fx.id === p.selectedFx} pct={pct} onToggle={() => p.onSelectEffect(pl.i, pl.fx.id === p.selectedFx ? null : pl.fx.id)} onGrab={(edge, e) => grabEffect(pl, edge, e)} />
  );

  return (
    <div className="flex h-full min-h-0 flex-col select-none">
      {/* Toolbar */}
      <div className="flex h-8 shrink-0 items-center gap-2 border-b border-card-border px-2">
        <span className="text-[11px] font-semibold uppercase tracking-[0.1em] text-text-muted">Timeline</span>
        <span className="text-[11px] tabular-nums text-text-dim">
          {p.segments.length} clip{p.segments.length === 1 ? '' : 's'}, {formatClock(total)}
        </span>
        <div className="ml-3 hidden min-w-0 items-center gap-1 overflow-x-auto md:flex" role="group" aria-label="Moments shown">
          {shownKinds.map((k) => {
            const on = !p.hiddenKinds.has(k);
            return (
              <button
                key={k}
                type="button"
                aria-pressed={on}
                onClick={() => p.onToggleKind(k)}
                className={`inline-flex h-5 shrink-0 items-center gap-1 rounded-sm border px-1.5 text-[10px] ${on ? 'border-card-border text-foreground/85' : 'border-transparent text-text-dim line-through'}`}
              >
                <span className="h-1.5 w-1.5 rounded-[1px]" style={{ background: EVENT_COLOURS[k] }} />
                {EVENT_LABELS[k]}
                <span className="tabular-nums text-text-dim">{p.kindCounts[k]}</span>
              </button>
            );
          })}
        </div>
        <div className="ml-auto flex items-center gap-2">
          <Icon name="zoom" size={12} className="text-text-dim" />
          <Slider ariaLabel="Timeline zoom" min={1} max={12} step={0.25} value={zoom} onChange={setZoom} className="w-28" />
          <button type="button" onClick={() => setZoom(1)} disabled={zoom === 1} className="h-6 rounded border border-card-border px-2 text-[11px] text-foreground/85 hover:border-gold/50 disabled:opacity-40">
            Fit
          </button>
        </div>
      </div>

      <div className="flex min-h-0 flex-1">
        {/* Lane heads */}
        <div className="shrink-0 overflow-hidden border-r border-card-border bg-brown-dark/60" style={{ width: HEAD_W }}>
          <div className="border-b border-card-border" style={{ height: RULER_H }} />
          <LaneHead icon="film" name="Clips" height={CLIP_H} />
          <LaneHead icon="camera" name="Camera" height={CAM_H} />
          <LaneHead icon="moments" name="Moments" height={MOMENT_H} />
          <LaneHead icon="sparkle" name="Effects" height={fxHeight} />
          <LaneHead icon="caption" name="Captions" height={capHeight} />
        </div>

        {/* Lanes */}
        <div ref={scroller} className="min-w-0 flex-1 overflow-x-auto overflow-y-auto">
          <div
            ref={content}
            className="relative min-h-full touch-none"
            style={{ width: `${zoom * 100}%` }}
            onPointerDown={(e) => begin({ kind: 'seek' }, e)}
            onPointerMove={(e) => {
              const r = content.current?.getBoundingClientRect();
              if (r) setHover({ x: e.clientX - r.left, ms: msAt(e.clientX) });
              if (drag.current) apply(drag.current, e);
            }}
            onPointerUp={end}
            onPointerCancel={end}
            onPointerLeave={() => setHover(null)}
          >
            {/* Ruler */}
            <div aria-hidden className="relative cursor-pointer border-b border-card-border bg-brown-dark/40 text-[10px] tabular-nums text-text-dim" style={{ height: RULER_H }}>
              {ticks.map((tk) => (
                <span key={tk} className="absolute top-0 h-full" style={{ left: pct(tk) }}>
                  <span className="absolute bottom-0 h-1.5 w-px bg-white/20" />
                  <span className="absolute left-1 top-1 whitespace-nowrap">{label(tk)}</span>
                </span>
              ))}
            </div>

            {/* Clips */}
            <div
              className={`relative border-b border-card-border ${dropAt != null ? 'bg-gold/[0.05]' : ''}`}
              style={{ height: CLIP_H }}
              onDragOver={(e) => {
                if (!e.dataTransfer.types.includes(REPLAY_DRAG_TYPE)) return;
                e.preventDefault();
                e.dataTransfer.dropEffect = 'copy';
                setDropAt(targetIndex(msAt(e.clientX), null));
              }}
              onDragLeave={() => setDropAt(null)}
              onDrop={(e) => {
                const id = Number(e.dataTransfer.getData(REPLAY_DRAG_TYPE));
                setDropAt(null);
                if (!id) return;
                e.preventDefault();
                p.onDropReplay(id, targetIndex(msAt(e.clientX), null));
              }}
            >
              {p.segments.map((seg, i) => {
                const on = i === p.active;
                const moving = moveTo?.i === i;
                return (
                  <div
                    key={i}
                    role="button"
                    tabIndex={0}
                    aria-pressed={on}
                    aria-label={`Clip ${i + 1}: ${seg.label || `Replay ${seg.replayId}`}, ${formatClock(p.lengths[i])}`}
                    onPointerDown={(e) => begin({ kind: 'move', i, x0: e.clientX, moving: false, to: i }, e)}
                    onKeyDown={(e) => {
                      if (e.key === 'Enter' || e.key === ' ') {
                        e.preventDefault();
                        p.onSelect(i);
                      } else if (e.key === 'Delete' || e.key === 'Backspace') {
                        e.preventDefault();
                        e.stopPropagation();
                        p.onRemove(i);
                      }
                    }}
                    className={`group absolute inset-y-1 flex cursor-grab flex-col justify-center overflow-hidden rounded-sm border px-2 active:cursor-grabbing ${
                      on ? 'z-10 border-gold bg-gold/[0.16]' : 'border-white/15 bg-white/[0.06] hover:border-white/30'
                    } ${moving ? 'opacity-50' : ''}`}
                    style={{ left: `calc(${pct(starts[i])} + 1px)`, width: `calc(${pct(starts[i] + p.lengths[i])} - ${pct(starts[i])} - 2px)` }}
                  >
                    <span className={`truncate text-[11px] font-medium ${on ? 'text-gold-light' : 'text-foreground/90'}`}>
                      {i + 1}. {seg.label || `Replay ${seg.replayId}`}
                    </span>
                    <span className="truncate text-[10px] tabular-nums text-text-muted">
                      {formatClock(seg.inMs)} to {formatClock(seg.outMs)}
                    </span>
                    {(['in', 'out'] as const).map((edge) => (
                      <span
                        key={edge}
                        role="slider"
                        tabIndex={-1}
                        aria-label={`${edge === 'in' ? 'Start' : 'End'} of clip ${i + 1}`}
                        aria-valuenow={Math.round(edge === 'in' ? seg.inMs : seg.outMs)}
                        aria-valuetext={formatClock(edge === 'in' ? seg.inMs : seg.outMs)}
                        onPointerDown={(e) => {
                          p.onSelect(i);
                          const w = content.current?.getBoundingClientRect().width || 1;
                          begin({ kind: 'trim', i, edge, x0: e.clientX, in0: seg.inMs, out0: seg.outMs, msPerPx: total / w }, e);
                        }}
                        className={`absolute inset-y-0 flex w-2 cursor-ew-resize items-center justify-center ${edge === 'in' ? 'left-0' : 'right-0'} ${on ? 'bg-gold' : 'bg-white/25 opacity-0 group-hover:opacity-100'}`}
                      >
                        <span className="h-3 w-px bg-brown-dark/70" />
                      </span>
                    ))}
                  </div>
                );
              })}
              {p.segments.map((seg, i) => (i > 0 ? <TransitionHandle key={`t${i}`} index={i} value={seg.transition} left={pct(starts[i])} onChange={(tr) => p.onTransition(i, tr)} /> : null))}
              {(moveTo || dropAt != null) && (
                <span
                  aria-hidden
                  className="absolute inset-y-0 z-30 w-0.5 -translate-x-1/2 bg-gold"
                  style={{
                    left: pct(
                      (() => {
                        const to = moveTo ? moveTo.to : (dropAt ?? 0);
                        const order = p.segments.map((_, j) => j).filter((j) => j !== moveTo?.i);
                        const j = order[to];
                        return j == null ? total : starts[j];
                      })(),
                    ),
                  }}
                />
              )}
              {!p.segments.length && <p className="absolute inset-0 flex items-center px-3 text-[11px] text-text-muted">Add a replay from the media panel, or drag one here.</p>}
            </div>

            {/* Camera */}
            <div className="relative border-b border-card-border" style={{ height: CAM_H }}>
              {p.segments.map((seg, i) => (
                <span
                  key={i}
                  className={`absolute inset-y-[3px] flex items-center truncate rounded-sm border-l-2 px-1.5 text-[10px] ${i === p.active ? 'border-gold bg-gold/[0.08] text-foreground/85' : 'border-white/25 bg-white/[0.03] text-text-muted'}`}
                  style={{ left: `calc(${pct(starts[i])} + 1px)`, width: `calc(${pct(starts[i] + p.lengths[i])} - ${pct(starts[i])} - 2px)` }}
                >
                  {p.cameraLabel(seg)}
                </span>
              ))}
            </div>

            {/* Moments */}
            <div className="relative border-b border-card-border" style={{ height: MOMENT_H }}>
              {moments.map((m, k) => (
                <span
                  key={k}
                  title={m.label}
                  className={`absolute top-1/2 -translate-x-1/2 -translate-y-1/2 rounded-[1px] ${m.kind === 'kill' || m.kind === 'death' ? 'h-3 w-1' : 'h-2 w-[3px]'}`}
                  style={{ left: pct(m.at), background: EVENT_COLOURS[m.kind], opacity: m.kind === 'xp' ? 0.6 : 1 }}
                />
              ))}
            </div>

            {/* Effects */}
            <div className="relative border-b border-card-border" style={{ height: fxHeight }}>
              {placedFx.fx.placed.map(block)}
            </div>

            {/* Captions */}
            <div className="relative border-b border-card-border" style={{ height: capHeight }}>
              {placedFx.caps.placed.map(block)}
            </div>

            {/* Clip boundaries through every lane */}
            {starts.slice(1).map((s, k) => (
              <span key={k} aria-hidden className="pointer-events-none absolute bottom-0 w-px bg-white/10" style={{ left: pct(s), top: RULER_H + CLIP_H }} />
            ))}
            <Playhead clock={p.clock} pct={pct} />
            <FollowPlayhead clock={p.clock} follow={follow} />
            {hover && !dragging && (
              <div aria-hidden className="pointer-events-none absolute top-0 z-40 -translate-x-1/2 rounded-sm bg-black/80 px-1.5 py-0.5 text-[10px] tabular-nums text-foreground" style={{ left: hover.x }}>
                {formatClock(hover.ms)}
              </div>
            )}
          </div>
        </div>
      </div>
    </div>
  );
}
