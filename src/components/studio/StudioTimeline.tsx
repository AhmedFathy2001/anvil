'use client';

import { useCallback, useEffect, useMemo, useRef, useState, type MouseEvent, type PointerEvent } from 'react';

import Slider from '@/components/Slider';
import { effectSpan, outAt, sceneAt, shapeOf, type Effect, type TimeMap } from '@/lib/studio/effects';
import { EVENT_COLOURS, EVENT_KINDS, EVENT_LABELS, type ReplayEvent, type ReplayEventKind } from '@/lib/studio/events';
import { VOICE_MIN_MS, type VoiceClip } from '@/lib/studio/voice';
import { isBlend, TRANSITION_GLYPHS, TRANSITION_LABELS, transitionMsOf, type Segment } from '@/lib/studio/sequence';

import { formatClock, useClock, type Clock } from './clock';
import { Icon, type IconName } from './icons';

const TICK = 600;
const HEAD_W = 124;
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
  ramp: 'bg-sky-400/20 border-sky-300/60 text-sky-100',
  zoom: 'bg-gold/15 border-gold/60 text-gold-light',
  dolly: 'bg-gold/15 border-gold/60 text-gold-light',
  pan: 'bg-gold/15 border-gold/60 text-gold-light',
  tilt: 'bg-orange-400/15 border-orange-300/60 text-orange-100',
  shake: 'bg-orange-400/15 border-orange-300/60 text-orange-100',
  flash: 'bg-rose-400/15 border-rose-300/60 text-rose-100',
  focus: 'bg-violet-400/15 border-violet-300/60 text-violet-100',
  bars: 'bg-white/10 border-white/40 text-white',
  caption: 'bg-white/10 border-white/40 text-white',
  freeze: 'bg-cyan-300 border-cyan-100',
};

/** A block's words on the timeline. */
function blockText(fx: Effect): string {
  switch (fx.kind) {
    case 'caption':
      return fx.text;
    case 'slow':
      return `Slow ${fx.rate}x`;
    case 'ramp':
      return `Ramp ${fx.rate}x`;
    case 'zoom':
      return `Zoom ${fx.scale.toFixed(1)}x`;
    case 'dolly':
      return fx.dir === 'in' ? 'Push in' : 'Pull out';
    case 'pan':
      return `Pan ${fx.dir}`;
    case 'tilt':
      return `Tilt ${Math.round(fx.angle)}°`;
    case 'shake':
      return 'Shake';
    case 'flash':
      return 'Flash';
    case 'focus':
      return 'Focus';
    case 'bars':
      return 'Bars';
    default:
      return '';
  }
}

type FxEdge = 'from' | 'to' | 'at' | 'move' | 'rampIn' | 'rampOut';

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
  | { kind: 'fx'; i: number; id: string; edge: FxEdge; start: number; len: number; map: TimeMap; s0: number; from0: number; moved: boolean }
  | { kind: 'key'; i: number; k: number; start: number; len: number; map: TimeMap }
  | { kind: 'voice'; id: string; edge: 'move' | 'in' | 'out'; x0: number; at0: number; offset0: number; length0: number; duration: number }
  | null;

interface Placed {
  fx: Effect;
  i: number;
  from: number;
  to: number;
  /** Output ms where its ramp in ends and its ramp out starts. */
  rin: number;
  rout: number;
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

/** One effect on its lane: a block over its span (a diamond for a freeze); selected, it shows grips for its ends and its ramps. */
function EffectBlock({ pl, selected: sel, pct, onToggle, onGrab, onMenu }: { pl: Placed; selected: boolean; pct: (ms: number) => string; onToggle: () => void; onGrab: (edge: FxEdge, e: PointerEvent) => void; onMenu: (e: MouseEvent) => void }) {
  const { fx, i } = pl;
  if (fx.kind === 'freeze')
    return (
      <button
        type="button"
        aria-label={`Freeze frame, clip ${i + 1}`}
        aria-pressed={sel}
        onPointerDown={(e) => {
          e.stopPropagation();
          if (e.button === 0) onGrab('at', e);
        }}
        onContextMenu={onMenu}
        className={`absolute z-10 h-3 w-3 -translate-x-1/2 -translate-y-1/2 rotate-45 border ${EFFECT_TONE.freeze} ${sel ? 'ring-2 ring-white' : ''}`}
        style={{ left: pct(pl.from), top: pl.row * ROW_H + ROW_H / 2 + 2 }}
      />
    );
  const width = `calc(${pct(pl.to)} - ${pct(pl.from)})`;
  const share = (a: number, b: number) => (pl.to > pl.from ? `${(Math.max(0, b - a) / (pl.to - pl.from)) * 100}%` : '0%');
  return (
    <div
      role="button"
      tabIndex={0}
      aria-pressed={sel}
      aria-label={`${fx.kind} in clip ${i + 1}`}
      title={sel ? 'Drag to move. Drag its ends to change its length, the round grips to change how it eases in and out.' : undefined}
      onPointerDown={(e) => {
        e.stopPropagation();
        if (e.button === 0) onGrab('move', e);
      }}
      onContextMenu={onMenu}
      onKeyDown={(e) => {
        if (e.key === 'Enter' || e.key === ' ') {
          e.preventDefault();
          onToggle();
        }
      }}
      className={`absolute flex cursor-grab items-center rounded-sm border px-1.5 text-[10px] font-medium active:cursor-grabbing ${EFFECT_TONE[fx.kind]} ${sel ? 'z-10 ring-1 ring-white' : 'overflow-hidden'}`}
      style={{ left: pct(pl.from), width, top: pl.row * ROW_H + 3, height: ROW_H - 4 }}
    >
      {/* Ramps: the part of the span where it eases in and out, shaded. */}
      <span aria-hidden className="pointer-events-none absolute inset-y-0 left-0 bg-gradient-to-r from-black/45 to-transparent" style={{ width: share(pl.from, pl.rin) }} />
      <span aria-hidden className="pointer-events-none absolute inset-y-0 right-0 bg-gradient-to-l from-black/45 to-transparent" style={{ width: share(pl.rout, pl.to) }} />
      <span className="relative truncate">{blockText(fx)}</span>
      {sel && (
        <>
          {(['from', 'to'] as const).map((edge) => (
            <span
              key={edge}
              onPointerDown={(e) => {
                e.stopPropagation();
                if (e.button === 0) onGrab(edge, e);
              }}
              className={`absolute inset-y-0 w-1.5 cursor-ew-resize bg-white/80 ${edge === 'from' ? 'left-0' : 'right-0'}`}
            />
          ))}
          {(['rampIn', 'rampOut'] as const).map((edge) => (
            <span
              key={edge}
              role="slider"
              aria-label={edge === 'rampIn' ? 'Ease in length' : 'Ease out length'}
              aria-valuenow={Math.round(edge === 'rampIn' ? pl.rin - pl.from : pl.to - pl.rout)}
              tabIndex={-1}
              onPointerDown={(e) => {
                e.stopPropagation();
                if (e.button === 0) onGrab(edge, e);
              }}
              className="absolute -top-1.5 z-20 h-2.5 w-2.5 -translate-x-1/2 cursor-ew-resize rounded-full border border-brown-dark bg-white shadow"
              style={{ left: edge === 'rampIn' ? share(pl.from, pl.rin) : `calc(100% - ${share(pl.rout, pl.to)})` }}
            />
          ))}
        </>
      )}
    </div>
  );
}

/** A voice clip on its lane: drag to move it, its ends (when selected) to trim it. */
function VoiceBlock({ c, row, selected: sel, pct, onGrab, onMenu, onToggle }: { c: VoiceClip; row: number; selected: boolean; pct: (ms: number) => string; onGrab: (edge: 'move' | 'in' | 'out', e: PointerEvent) => void; onMenu: (e: MouseEvent) => void; onToggle: () => void }) {
  return (
    <div
      role="button"
      tabIndex={0}
      aria-pressed={sel}
      aria-label={`Voice clip ${c.name}, ${formatClock(c.length)} at ${formatClock(c.at)}`}
      onPointerDown={(e) => onGrab('move', e)}
      onContextMenu={onMenu}
      onKeyDown={(e) => {
        if (e.key === 'Enter') {
          e.preventDefault();
          onToggle();
        }
      }}
      className={`absolute flex cursor-grab items-center gap-1 overflow-hidden rounded-sm border px-1.5 text-[10px] font-medium active:cursor-grabbing ${
        sel ? 'z-10 border-emerald-200 bg-emerald-400/25 text-emerald-50 ring-1 ring-white' : 'border-emerald-300/60 bg-emerald-400/15 text-emerald-100'
      }`}
      style={{ left: pct(c.at), width: `max(6px, calc(${pct(c.at + c.length)} - ${pct(c.at)}))`, top: row * (ROW_H + 4) + 4, height: ROW_H }}
    >
      <Icon name="mic" size={10} className="shrink-0 opacity-80" />
      <span className="truncate">{c.name}</span>
      {c.volume !== 1 && <span className="shrink-0 tabular-nums opacity-70">{Math.round(c.volume * 100)}%</span>}
      {sel &&
        (['in', 'out'] as const).map((edge) => (
          <span key={edge} onPointerDown={(e) => onGrab(edge, e)} className={`absolute inset-y-0 w-1.5 cursor-ew-resize bg-white/80 ${edge === 'in' ? 'left-0' : 'right-0'}`} />
        ))}
    </div>
  );
}

function LaneHead({ icon, name, height, children }: { icon: IconName; name: string; height: number; children?: React.ReactNode }) {
  return (
    <div className="flex items-start gap-1.5 border-b border-card-border px-2 pt-[3px] text-[11px] text-text-muted" style={{ height }}>
      <span className="flex h-[16px] min-w-0 items-center gap-1.5">
        <Icon name={icon} size={12} className="shrink-0 text-text-dim" />
        <span className="truncate">{name}</span>
      </span>
      {children && <span className="ml-auto flex shrink-0 items-center gap-0.5">{children}</span>}
    </div>
  );
}

const laneBtn = 'flex h-[16px] w-[16px] items-center justify-center rounded-sm text-text-dim hover:bg-white/[0.08] hover:text-gold disabled:opacity-30';

/** The transition into clip `i`: a marker on the cut. Click selects it (the inspector edits it), right-click for the choices. */
function TransitionHandle({ seg, selected, onSelect, onMenu, left, index }: { seg: Segment; selected: boolean; onSelect: () => void; onMenu: (e: MouseEvent) => void; left: string; index: number }) {
  const value = seg.transition;
  const secs = `${(transitionMsOf(seg) / 1000).toFixed(1)} s`;
  return (
    <div className="absolute top-1/2 z-20 -translate-x-1/2 -translate-y-1/2" style={{ left }} onPointerDown={(e) => e.stopPropagation()}>
      <button
        type="button"
        onClick={onSelect}
        onContextMenu={onMenu}
        aria-label={`Transition into clip ${index + 1}: ${TRANSITION_LABELS[value]}${value === 'cut' ? '' : `, ${secs}`}`}
        aria-pressed={selected}
        title={`${TRANSITION_LABELS[value]}${value === 'cut' ? '' : `, ${secs}`} (right-click for more)`}
        className={`flex h-5 min-w-5 items-center justify-center rounded-sm border px-1 text-[9px] font-semibold uppercase ${
          value === 'cut' ? 'border-card-border bg-brown-dark text-text-dim hover:text-foreground' : value === 'flash' ? 'border-white/70 bg-brown-dark text-white' : isBlend(value) ? 'border-sky-300/70 bg-brown-dark text-sky-100' : 'border-gold/70 bg-brown-dark text-gold'
        } ${selected ? 'ring-2 ring-gold ring-offset-1 ring-offset-brown-dark' : ''}`}
      >
        {TRANSITION_GLYPHS[value]}
      </button>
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
  selectedTransition: number | null;
  onSelectTransition: (i: number | null) => void;
  onClipMenu: (i: number, e: MouseEvent) => void;
  onTransitionMenu: (i: number, e: MouseEvent) => void;
  onEffectMenu: (i: number, fxId: string, e: MouseEvent) => void;
  thumbOf: (s: Segment) => string | undefined;
  voice: readonly VoiceClip[];
  selectedVoice: string | null;
  onSelectVoice: (id: string | null) => void;
  onVoiceChange: (id: string, patch: Partial<VoiceClip>) => void;
  onVoiceMenu: (id: string, e: MouseEvent) => void;
  recording: boolean;
  onRecord: () => void;
  onUploadVoice: () => void;
  onImportCaptions: () => void;
  onExportCaptions: () => void;
  hasCaptions: boolean;
  onSelectEffect: (i: number, id: string | null) => void;
  onEffectChange: (i: number, fx: Effect) => void;
  onDropReplay: (replayId: number, index: number) => void;
  selectedKey: { i: number; k: number } | null;
  onSelectKey: (key: { i: number; k: number } | null) => void;
  onKeyMove: (i: number, k: number, sceneMs: number) => void;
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
        const sh = shapeOf(e);
        const len = s.to - s.from;
        const k = sh.rampIn + sh.rampOut > len && len > 0 ? len / (sh.rampIn + sh.rampOut) : 1;
        const rin = e.kind === 'freeze' ? from : seqAt(i, Math.min(seg.outMs, Math.max(seg.inMs, s.from + sh.rampIn * k)));
        const rout = e.kind === 'freeze' ? to : seqAt(i, Math.min(seg.outMs, Math.max(seg.inMs, s.to - sh.rampOut * k)));
        (e.kind === 'caption' ? caps : fx).push({ fx: e, i, from, to, rin, rout });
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
    } else if (d.kind === 'voice') {
      const delta = (e.clientX - d.x0) * (total / (content.current?.getBoundingClientRect().width || 1));
      if (d.edge === 'move') p.onVoiceChange(d.id, { at: Math.max(0, Math.round(d.at0 + delta)) });
      else if (d.edge === 'out') p.onVoiceChange(d.id, { length: Math.round(Math.min(d.duration - d.offset0, Math.max(VOICE_MIN_MS, d.length0 + delta))) });
      else {
        const k = Math.round(Math.min(d.length0 - VOICE_MIN_MS, Math.max(-d.offset0, -d.at0, delta)));
        p.onVoiceChange(d.id, { at: d.at0 + k, offset: d.offset0 + k, length: d.length0 - k });
      }
    } else if (d.kind === 'key') {
      const local = Math.min(d.len, Math.max(0, ms - d.start));
      p.onKeyMove(d.i, d.k, Math.round(sceneAt(d.map, local).sceneMs));
    } else {
      const local = Math.min(d.len, Math.max(0, ms - d.start));
      const s = Math.round(sceneAt(d.map, local).sceneMs);
      const seg = p.segments[d.i];
      const fx = seg?.effects.find((x) => x.id === d.id);
      if (!fx) return;
      if (fx.kind === 'freeze') return p.onEffectChange(d.i, { ...fx, at: s });
      const sh = shapeOf(fx);
      if (d.edge === 'from') p.onEffectChange(d.i, { ...fx, from: Math.min(s, fx.to - 200) });
      else if (d.edge === 'to') p.onEffectChange(d.i, { ...fx, to: Math.max(s, fx.from + 200) });
      else if (d.edge === 'rampIn') p.onEffectChange(d.i, { ...fx, rampIn: Math.round(Math.min(fx.to - fx.from - sh.rampOut, Math.max(0, s - fx.from))) });
      else if (d.edge === 'rampOut') p.onEffectChange(d.i, { ...fx, rampOut: Math.round(Math.min(fx.to - fx.from - sh.rampIn, Math.max(0, fx.to - s))) });
      else {
        // Move the whole block, kept inside its clip.
        if (!d.moved && Math.abs(s - d.s0) < 30) return;
        d.moved = true;
        const len = fx.to - fx.from;
        const from = Math.round(Math.min(seg.outMs - len, Math.max(seg.inMs, d.from0 + (s - d.s0))));
        if (from !== fx.from) p.onEffectChange(d.i, { ...fx, from, to: from + len });
      }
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
  const voiceRows = useMemo(() => {
    const ends: number[] = [];
    return [...p.voice]
      .sort((a, b) => a.at - b.at)
      .map((c) => {
        let r = ends.findIndex((end) => end <= c.at);
        if (r < 0) r = ends.length;
        ends[r] = c.at + c.length;
        return { c, row: r };
      });
  }, [p.voice]);
  const voiceHeight = Math.max(1, ...voiceRows.map((v) => v.row + 1)) * (ROW_H + 4) + 4;
  const grabVoice = (c: VoiceClip, edge: 'move' | 'in' | 'out', e: PointerEvent) => {
    if (e.button !== 0) return e.stopPropagation();
    p.onSelectVoice(c.id);
    begin({ kind: 'voice', id: c.id, edge, x0: e.clientX, at0: c.at, offset0: c.offset, length0: c.length, duration: c.duration }, e);
  };
  const fxHeight = placedFx.fx.rows * ROW_H + 4;
  const capHeight = placedFx.caps.rows * ROW_H + 4;
  const shownKinds = EVENT_KINDS.filter((k) => p.kindCounts[k] > 0);

  const grabEffect = (pl: Placed, edge: FxEdge, e: PointerEvent) => {
    p.onSelectEffect(pl.i, pl.fx.id);
    const local = Math.min(p.lengths[pl.i], Math.max(0, msAt(e.clientX) - starts[pl.i]));
    begin({ kind: 'fx', i: pl.i, id: pl.fx.id, edge, start: starts[pl.i], len: p.lengths[pl.i], map: p.maps[pl.i], s0: Math.round(sceneAt(p.maps[pl.i], local).sceneMs), from0: effectSpan(pl.fx).from, moved: false }, e);
  };
  const block = (pl: Placed) => (
    <EffectBlock
      key={pl.fx.id}
      pl={pl}
      selected={pl.fx.id === p.selectedFx}
      pct={pct}
      onToggle={() => p.onSelectEffect(pl.i, pl.fx.id === p.selectedFx ? null : pl.fx.id)}
      onGrab={(edge, e) => grabEffect(pl, edge, e)}
      onMenu={(e) => p.onEffectMenu(pl.i, pl.fx.id, e)}
    />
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
          <LaneHead icon="caption" name="Captions" height={capHeight}>
            <button type="button" className={laneBtn} onClick={p.onImportCaptions} aria-label="Import captions from an .srt or .vtt file" title="Import captions (.srt or .vtt)">
              <Icon name="up" size={11} />
            </button>
            <button type="button" className={laneBtn} onClick={p.onExportCaptions} disabled={!p.hasCaptions} aria-label="Save the captions as an .srt file" title="Save captions as .srt">
              <Icon name="download" size={11} />
            </button>
          </LaneHead>
          <LaneHead icon="mic" name="Voice" height={voiceHeight}>
            <button type="button" className={`${laneBtn} ${p.recording ? 'animate-pulse text-accent-red hover:text-accent-red' : ''}`} onClick={p.onRecord} aria-label={p.recording ? 'Stop recording' : 'Record a voice clip at the playhead'} title={p.recording ? 'Stop recording' : 'Record your voice at the playhead (up to 2 minutes)'}>
              <Icon name={p.recording ? 'stop' : 'mic'} size={11} />
            </button>
            <button type="button" className={laneBtn} onClick={p.onUploadVoice} aria-label="Add an audio file at the playhead" title="Add an audio file at the playhead">
              <Icon name="up" size={11} />
            </button>
          </LaneHead>
        </div>

        {/* Lanes */}
        <div ref={scroller} className="min-w-0 flex-1 overflow-x-auto overflow-y-auto">
          <div
            ref={content}
            className="relative min-h-full touch-none"
            style={{ width: `${zoom * 100}%` }}
            onPointerDown={(e) => e.button === 0 && begin({ kind: 'seek' }, e)}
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
                    onPointerDown={(e) => {
                      if (e.button !== 0) return e.stopPropagation();
                      begin({ kind: 'move', i, x0: e.clientX, moving: false, to: i }, e);
                    }}
                    onContextMenu={(e) => p.onClipMenu(i, e)}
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
                    className={`group absolute inset-y-1 flex cursor-grab items-center gap-2 overflow-hidden rounded-sm border px-2 active:cursor-grabbing ${
                      on ? 'z-10 border-gold bg-gold/[0.16]' : 'border-white/15 bg-white/[0.06] hover:border-white/30'
                    } ${moving ? 'opacity-50' : ''}`}
                    style={{ left: `calc(${pct(starts[i])} + 1px)`, width: `calc(${pct(starts[i] + p.lengths[i])} - ${pct(starts[i])} - 2px)` }}
                  >
                    {p.thumbOf(seg) && (
                      // eslint-disable-next-line @next/next/no-img-element
                      <img src={p.thumbOf(seg)} alt="" draggable={false} className="pointer-events-none hidden h-[30px] w-[53px] shrink-0 rounded-[2px] object-cover opacity-90 sm:block" />
                    )}
                    <span className="flex min-w-0 flex-col">
                      <span className={`truncate text-[11px] font-medium ${on ? 'text-gold-light' : 'text-foreground/90'}`}>
                        {i + 1}. {seg.label || `Replay ${seg.replayId}`}
                      </span>
                      <span className="truncate text-[10px] tabular-nums text-text-muted">
                        {formatClock(seg.inMs)} to {formatClock(seg.outMs)}
                      </span>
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
                          if (e.button !== 0) return;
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
              {p.segments.map((seg, i) =>
                i > 0 ? (
                  <TransitionHandle
                    key={`t${i}`}
                    index={i}
                    seg={seg}
                    selected={p.selectedTransition === i}
                    onSelect={() => p.onSelectTransition(p.selectedTransition === i ? null : i)}
                    onMenu={(e) => p.onTransitionMenu(i, e)}
                    left={pct(starts[i])}
                  />
                ) : null,
              )}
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
              {/* A recorded camera path's keys: drag to move one in time, click to select it (Delete removes it). */}
              {p.segments.map((seg, i) =>
                seg.camera === 'path' && seg.path
                  ? seg.path.map((key, k) =>
                      key.t < seg.inMs || key.t > seg.outMs ? null : (
                        <button
                          key={`k${i}-${k}`}
                          type="button"
                          aria-label={`Camera key ${k + 1} of clip ${i + 1}, ${formatClock(key.t)}`}
                          aria-pressed={p.selectedKey?.i === i && p.selectedKey.k === k}
                          title="Camera key: drag to move it, Delete removes it"
                          data-testid="camera-key"
                          onPointerDown={(e) => {
                            e.stopPropagation();
                            if (e.button !== 0) return;
                            p.onSelectKey({ i, k });
                            begin({ kind: 'key', i, k, start: starts[i], len: p.lengths[i], map: p.maps[i] }, e);
                          }}
                          className={`absolute top-1/2 z-10 h-2 w-2 -translate-x-1/2 -translate-y-1/2 rotate-45 border ${p.selectedKey?.i === i && p.selectedKey.k === k ? 'border-white bg-gold' : 'border-gold/80 bg-brown-dark'}`}
                          style={{ left: pct(starts[i] + Math.min(p.lengths[i], outAt(p.maps[i], key.t))) }}
                        />
                      ),
                    )
                  : null,
              )}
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

            {/* Voice */}
            <div className="relative border-b border-card-border" style={{ height: voiceHeight }}>
              {voiceRows.map(({ c, row }) => (
                <VoiceBlock
                  key={c.id}
                  c={c}
                  row={row}
                  selected={c.id === p.selectedVoice}
                  pct={pct}
                  onGrab={(edge, e) => grabVoice(c, edge, e)}
                  onMenu={(e) => p.onVoiceMenu(c.id, e)}
                  onToggle={() => p.onSelectVoice(c.id === p.selectedVoice ? null : c.id)}
                />
              ))}
              {!p.voice.length && <p className="pointer-events-none absolute inset-0 flex items-center px-3 text-[10px] text-text-dim">Record your voice or add an audio file: it plays over the video.</p>}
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
