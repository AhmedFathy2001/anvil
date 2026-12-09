'use client';

import { useEffect, useMemo, useState, type ReactNode } from 'react';

import ClanLink from '@/components/ClanLink';
import Input from '@/components/Input';
import Select from '@/components/Select';
import Slider from '@/components/Slider';
import Switch from '@/components/Switch';
import { PillGroup } from '@/components/tile-editor/parts';
import { clanFetch } from '@/lib/clanFetch';
import { PRESET_LABELS } from '@/lib/replay3d/camera';
import {
  CAPTION_STYLE_LABELS,
  CAPTION_STYLES,
  EFFECT_LABELS,
  GRADE_PRESETS,
  GRADES,
  LETTERBOX_LABELS,
  LETTERBOXES,
  SLOW_RATES,
  effectSpan,
  type CaptionStyle,
  type Effect,
  type EffectKind,
  type GradeId,
  type Letterbox,
  type Look,
} from '@/lib/studio/effects';
import { ASPECT_IDS, MAX_SEGMENTS, MAX_SOURCES, sourcesOf, TRANSITION_LABELS, TRANSITIONS, type AspectId, type Segment, type SegmentCamera, type Transition } from '@/lib/studio/sequence';

import { formatClock } from './clock';
import { Icon, type IconName } from './icons';
import type { DraftState } from './useSequenceDraft';

export const ASPECT_NAMES: Record<AspectId, string> = { '16:9': 'Wide', '9:16': 'Vertical', '1:1': 'Square' };

export function Label({ children, hint }: { children: ReactNode; hint?: ReactNode }) {
  return (
    <div className="mb-2 flex items-baseline gap-2">
      <h3 className="text-[11px] font-semibold uppercase tracking-[0.12em] text-text-muted">{children}</h3>
      {hint && <span className="text-[11px] text-text-muted/70">{hint}</span>}
    </div>
  );
}

const btn = 'inline-flex items-center justify-center gap-1.5 rounded-md border border-card-border px-2.5 py-1.5 text-xs text-foreground/85 hover:border-gold/60 hover:text-foreground disabled:opacity-40 disabled:pointer-events-none';
const primary = 'inline-flex items-center justify-center gap-2 rounded-md bg-gold px-4 py-2 text-sm font-semibold text-brown-dark hover:bg-gold-light disabled:opacity-40 disabled:pointer-events-none';
const ghostGold = 'inline-flex items-center justify-center gap-2 rounded-md border border-gold/60 px-3 py-2 text-sm text-gold hover:bg-gold/10 disabled:opacity-40 disabled:pointer-events-none';

// ── Clip ────────────────────────────────────────────────────────────────────────────────────────

export interface CameraChoice {
  value: SegmentCamera;
  label: string;
  hint: string;
}

export function cameraChoices(hasRecorded: boolean): CameraChoice[] {
  return [
    { value: 'game', label: hasRecorded ? 'Your view' : 'Game camera', hint: hasRecorded ? 'The camera as you had it in game' : 'Turn it yourself in the viewport' },
    { value: 'follow', label: PRESET_LABELS.follow, hint: 'Close behind you' },
    { value: 'pullOut', label: PRESET_LABELS.pullOut, hint: 'Starts close, rises away' },
    { value: 'wide', label: PRESET_LABELS.wide, hint: 'Everyone in frame' },
    { value: 'pushIn', label: PRESET_LABELS.pushIn, hint: 'Creeps in on you' },
    { value: 'orbit', label: PRESET_LABELS.orbit, hint: 'Circles round you' },
  ];
}

export function CameraPicker({ value, onChange, choices }: { value: SegmentCamera; onChange: (c: SegmentCamera) => void; choices: CameraChoice[] }) {
  return (
    <div role="radiogroup" aria-label="Camera" className="grid grid-cols-2 gap-1.5 sm:grid-cols-3">
      {choices.map((c, i) => (
        <button
          key={c.value}
          type="button"
          role="radio"
          aria-checked={value === c.value}
          onClick={() => onChange(c.value)}
          className={`group rounded-lg border px-2.5 py-2 text-left transition-colors ${value === c.value ? 'border-gold bg-gold/10' : 'border-card-border hover:border-gold/50'}`}
        >
          <span className="flex items-center justify-between text-xs font-semibold">
            <span className={value === c.value ? 'text-gold' : 'text-foreground'}>{c.label}</span>
            <kbd className="rounded border border-card-border px-1 text-[10px] font-normal text-text-muted">{i + 1}</kbd>
          </span>
          <span className="mt-0.5 block text-[11px] leading-snug text-text-muted">{c.hint}</span>
        </button>
      ))}
    </div>
  );
}

export function ClipPanel(p: {
  inMs: number;
  outMs: number;
  duration: number;
  onSetIn: () => void;
  onSetOut: () => void;
  onGo: (ms: number) => void;
  onWhole: () => void;
  onSuggest: (() => void) | null;
  loop: boolean;
  onLoop: (v: boolean) => void;
  camera: SegmentCamera;
  onCamera: (c: SegmentCamera) => void;
  cameraChoices: CameraChoice[];
  hud: boolean;
  onHud: (v: boolean) => void;
  hasUi: boolean;
  aspect: AspectId;
  onAspect: (a: AspectId) => void;
  quality: '720p' | '1080p';
  onQuality: (q: '720p' | '1080p') => void;
  titleOn: boolean;
  onTitleOn: (v: boolean) => void;
  title: string;
  onTitle: (v: string) => void;
  endOn: boolean;
  onEndOn: (v: boolean) => void;
  outLength: number;
  onPreview: () => void;
  onExport: () => void;
  onAddToSequence: () => void;
  sequenceCount: number;
}) {
  return (
    <div className="space-y-5">
      <section>
        <Label hint="I and O set them at the playhead">Trim</Label>
        <div className="grid grid-cols-2 gap-2">
          {(
            [
              ['In', p.inMs, p.onSetIn, 'inPoint'],
              ['Out', p.outMs, p.onSetOut, 'outPoint'],
            ] as const
          ).map(([name, ms, set, icon]) => (
            <div key={name} className="rounded-lg border border-card-border bg-black/20 p-2.5">
              <div className="flex items-center justify-between">
                <span className="text-[11px] uppercase tracking-wider text-text-muted">{name}</span>
                <button type="button" onClick={() => p.onGo(ms)} className="text-sm font-semibold tabular-nums text-foreground hover:text-gold" title={`Go to the ${name.toLowerCase()} point`}>
                  {formatClock(ms)}
                </button>
              </div>
              <button type="button" onClick={set} className={`${btn} mt-2 w-full`}>
                <Icon name={icon} size={14} />
                Set to playhead
              </button>
            </div>
          ))}
        </div>
        <div className="mt-2 flex flex-wrap items-center gap-2">
          {p.onSuggest && (
            <button type="button" onClick={p.onSuggest} className={btn} title="Trims to the busiest few seconds">
              <Icon name="sparkle" size={14} />
              Find the best bit
            </button>
          )}
          <button type="button" onClick={p.onWhole} className={btn} disabled={p.inMs === 0 && p.outMs === p.duration}>
            Whole replay
          </button>
          <Switch checked={p.loop} onChange={p.onLoop} className="ml-auto text-xs">
            Loop the clip
          </Switch>
        </div>
      </section>

      <section>
        <Label hint="C cycles">Camera</Label>
        <CameraPicker value={p.camera} onChange={p.onCamera} choices={p.cameraChoices} />
      </section>

      <section className="space-y-4">
        <div>
          <Label>Shape</Label>
          <PillGroup size="sm" label="Shape" value={p.aspect} onChange={p.onAspect} options={ASPECT_IDS.map((a) => ({ value: a, label: ASPECT_NAMES[a], extra: <span className="ml-1 text-[10px] opacity-60">{a}</span> }))} />
        </div>
        <div>
          <Label>Size</Label>
          <PillGroup size="sm" label="Size" value={p.quality} onChange={p.onQuality} options={(['720p', '1080p'] as const).map((q) => ({ value: q, label: q }))} />
        </div>
      </section>

      <section>
        <Label>On the video</Label>
        <div className="flex flex-wrap gap-x-5 gap-y-2 text-sm">
          <Switch checked={p.titleOn} onChange={p.onTitleOn}>
            Title card
          </Switch>
          <Switch checked={p.endOn} onChange={p.onEndOn}>
            Anvil end card
          </Switch>
          {p.hasUi && (
            <Switch checked={p.hud} onChange={p.onHud}>
              Interface
            </Switch>
          )}
        </div>
        {p.titleOn && <Input aria-label="Title" placeholder="Words for the opening card" value={p.title} maxLength={60} onChange={(e) => p.onTitle(e.target.value)} className="mt-2" />}
      </section>

      <section className="rounded-lg border border-gold/25 bg-gold/[0.04] p-3">
        <div className="flex flex-wrap items-center gap-2">
          <button type="button" onClick={p.onExport} className={primary} data-testid="studio-export">
            <Icon name="download" size={16} />
            Export video
          </button>
          <button type="button" onClick={p.onPreview} className={ghostGold} data-testid="studio-preview-open">
            <Icon name="play" size={14} />
            Preview
          </button>
        </div>
        <p className="mt-2 text-xs text-text-muted">{formatClock(p.outLength)} long with its cards. Made in your browser, nothing is uploaded.</p>
        <button type="button" onClick={p.onAddToSequence} className={`${btn} mt-3`}>
          <Icon name="stack" size={14} />
          Add to sequence{p.sequenceCount ? ` (${p.sequenceCount} in it)` : ''}
        </button>
      </section>
    </div>
  );
}

// ── Effects ─────────────────────────────────────────────────────────────────────────────────────

const EFFECT_ICONS: Record<EffectKind, IconName> = { slow: 'slow', freeze: 'freeze', zoom: 'zoom', caption: 'caption' };
const EFFECT_HINTS: Record<EffectKind, string> = {
  slow: 'Plays a stretch slower',
  freeze: 'Holds one moment still',
  zoom: 'Pushes in on part of the frame',
  caption: 'Words over the picture',
};

/** A point picker over a small frame: where a punch-in zooms towards. */
function FocusPad({ x, y, aspect, onChange }: { x: number; y: number; aspect: AspectId; onChange: (x: number, y: number) => void }) {
  const set = (e: React.PointerEvent<HTMLDivElement>) => {
    const r = e.currentTarget.getBoundingClientRect();
    onChange(Math.min(1, Math.max(0, (e.clientX - r.left) / r.width)), Math.min(1, Math.max(0, (e.clientY - r.top) / r.height)));
  };
  return (
    <div
      role="slider"
      tabIndex={0}
      aria-label="Zoom towards"
      aria-valuemin={0}
      aria-valuemax={100}
      aria-valuenow={Math.round(x * 100)}
      aria-valuetext={`${Math.round(x * 100)}% across, ${Math.round(y * 100)}% down`}
      onPointerDown={(e) => {
        e.currentTarget.setPointerCapture(e.pointerId);
        set(e);
      }}
      onPointerMove={(e) => e.buttons === 1 && set(e)}
      onKeyDown={(e) => {
        const d = 0.05;
        if (e.key === 'ArrowLeft') onChange(Math.max(0, x - d), y);
        else if (e.key === 'ArrowRight') onChange(Math.min(1, x + d), y);
        else if (e.key === 'ArrowUp') onChange(x, Math.max(0, y - d));
        else if (e.key === 'ArrowDown') onChange(x, Math.min(1, y + d));
        else return;
        e.preventDefault();
      }}
      className="relative w-full max-w-[12rem] cursor-crosshair touch-none overflow-hidden rounded-md border border-card-border bg-[radial-gradient(circle_at_center,rgba(224,170,30,0.08),transparent_70%)] focus-visible:outline focus-visible:outline-2 focus-visible:outline-gold"
      style={{ aspectRatio: aspect.replace(':', ' / ') }}
    >
      <div aria-hidden className="absolute inset-0 bg-[linear-gradient(to_right,rgba(255,255,255,0.06)_1px,transparent_1px),linear-gradient(to_bottom,rgba(255,255,255,0.06)_1px,transparent_1px)] bg-[size:33.33%_33.33%]" />
      <span aria-hidden className="absolute h-4 w-4 -translate-x-1/2 -translate-y-1/2 rounded-full border-2 border-gold bg-gold/30" style={{ left: `${x * 100}%`, top: `${y * 100}%` }} />
    </div>
  );
}

export function EffectsPanel(p: {
  effects: Effect[];
  selected: string | null;
  onSelect: (id: string | null) => void;
  onAdd: (k: EffectKind) => void;
  onChange: (e: Effect) => void;
  onRemove: (id: string) => void;
  onGo: (ms: number) => void;
  playhead: () => number;
  onCentreOnYou: (() => { x: number; y: number } | null) | null;
  aspect: AspectId;
}) {
  const sel = p.effects.find((e) => e.id === p.selected) ?? null;
  return (
    <div className="space-y-5">
      <section>
        <Label hint="Added at the playhead">Add</Label>
        <div className="grid grid-cols-2 gap-1.5">
          {(['slow', 'freeze', 'zoom', 'caption'] as const).map((k) => (
            <button key={k} type="button" onClick={() => p.onAdd(k)} className="flex items-start gap-2 rounded-lg border border-card-border px-2.5 py-2 text-left hover:border-gold/60" data-testid={`add-${k}`}>
              <span className="mt-0.5 text-gold">
                <Icon name={EFFECT_ICONS[k]} size={16} />
              </span>
              <span>
                <span className="block text-xs font-semibold">{EFFECT_LABELS[k]}</span>
                <span className="block text-[11px] leading-snug text-text-muted">{EFFECT_HINTS[k]}</span>
              </span>
            </button>
          ))}
        </div>
      </section>

      {p.effects.length > 0 && (
        <section>
          <Label>On this clip</Label>
          <ul className="divide-y divide-card-border overflow-hidden rounded-lg border border-card-border">
            {p.effects.map((e) => {
              const s = effectSpan(e);
              return (
                <li key={e.id}>
                  <button
                    type="button"
                    onClick={() => {
                      p.onSelect(e.id === p.selected ? null : e.id);
                      p.onGo(s.from);
                    }}
                    className={`flex w-full items-center gap-2 px-3 py-2 text-left text-xs ${e.id === p.selected ? 'bg-gold/10 text-gold' : 'hover:bg-white/[0.03]'}`}
                  >
                    <Icon name={EFFECT_ICONS[e.kind]} size={14} />
                    <span className="flex-1 truncate">{e.kind === 'caption' ? `“${e.text}”` : EFFECT_LABELS[e.kind]}</span>
                    <span className="tabular-nums text-text-muted">{e.kind === 'freeze' ? `${formatClock(e.at)}, ${(e.holdMs / 1000).toFixed(1)} s` : `${formatClock(s.from)} to ${formatClock(s.to)}`}</span>
                  </button>
                </li>
              );
            })}
          </ul>
        </section>
      )}

      {sel && (
        <section className="rounded-lg border border-gold/30 bg-black/20 p-3" aria-label="Selected effect">
          <div className="mb-3 flex items-center gap-2">
            <span className="text-gold">
              <Icon name={EFFECT_ICONS[sel.kind]} size={16} />
            </span>
            <span className="text-sm font-semibold">{EFFECT_LABELS[sel.kind]}</span>
            <button type="button" onClick={() => p.onRemove(sel.id)} className={`${btn} ml-auto`}>
              <Icon name="cross" size={12} />
              Remove
            </button>
          </div>

          {sel.kind === 'freeze' ? (
            <div className="space-y-3">
              <div className="flex items-center gap-2 text-xs">
                <span className="text-text-muted">At</span>
                <span className="tabular-nums">{formatClock(sel.at)}</span>
                <button type="button" className={`${btn} ml-auto`} onClick={() => p.onChange({ ...sel, at: Math.round(p.playhead()) })}>
                  Move to playhead
                </button>
              </div>
              <div>
                <Label hint={`${(sel.holdMs / 1000).toFixed(1)} s`}>Hold for</Label>
                <Slider ariaLabel="Hold for" min={500} max={5000} step={100} value={sel.holdMs} onChange={(v) => p.onChange({ ...sel, holdMs: v })} className="w-full" />
              </div>
            </div>
          ) : (
            <div className="space-y-3">
              <div className="grid grid-cols-2 gap-2">
                {(['from', 'to'] as const).map((edge) => (
                  <div key={edge} className="rounded-md border border-card-border p-2 text-xs">
                    <div className="flex items-center justify-between">
                      <span className="text-text-muted">{edge === 'from' ? 'Starts' : 'Ends'}</span>
                      <span className="tabular-nums">{formatClock(sel[edge])}</span>
                    </div>
                    <button
                      type="button"
                      className={`${btn} mt-1.5 w-full`}
                      onClick={() => {
                        const t = Math.round(p.playhead());
                        if (edge === 'from') p.onChange({ ...sel, from: Math.min(t, sel.to - 200) });
                        else p.onChange({ ...sel, to: Math.max(t, sel.from + 200) });
                      }}
                    >
                      Set to playhead
                    </button>
                  </div>
                ))}
              </div>
              {sel.kind === 'slow' && (
                <div>
                  <Label>Speed</Label>
                  <PillGroup size="sm" label="Speed" value={String(sel.rate)} onChange={(v) => p.onChange({ ...sel, rate: Number(v) })} options={SLOW_RATES.map((r) => ({ value: String(r), label: `${r}x` }))} />
                </div>
              )}
              {sel.kind === 'zoom' && (
                <>
                  <div>
                    <Label hint={`${sel.scale.toFixed(1)}x`}>How close</Label>
                    <Slider ariaLabel="Zoom amount" min={1.2} max={3} step={0.1} value={sel.scale} onChange={(v) => p.onChange({ ...sel, scale: v })} className="w-full" />
                  </div>
                  <div>
                    <Label hint="Click where to push in">Towards</Label>
                    <div className="flex items-end gap-3">
                      <FocusPad x={sel.x} y={sel.y} aspect={p.aspect} onChange={(x, y) => p.onChange({ ...sel, x, y })} />
                      {p.onCentreOnYou && (
                        <button
                          type="button"
                          className={btn}
                          onClick={() => {
                            const at = p.onCentreOnYou?.();
                            if (at) p.onChange({ ...sel, x: at.x, y: at.y });
                          }}
                        >
                          On you
                        </button>
                      )}
                    </div>
                  </div>
                </>
              )}
              {sel.kind === 'caption' && (
                <>
                  <Input aria-label="Caption text" value={sel.text} maxLength={80} onChange={(e) => p.onChange({ ...sel, text: e.target.value })} placeholder="What should it say?" />
                  <div>
                    <Label>Style</Label>
                    <PillGroup size="sm" label="Caption style" value={sel.style} onChange={(v: CaptionStyle) => p.onChange({ ...sel, style: v })} options={CAPTION_STYLES.map((s) => ({ value: s, label: CAPTION_STYLE_LABELS[s] }))} />
                  </div>
                </>
              )}
            </div>
          )}
        </section>
      )}
      {!p.effects.length && <p className="text-xs leading-relaxed text-text-muted">Effects play in the viewport as you place them, and go into the video exactly as you see them. Drag the ends of a selected effect on the timeline to stretch it.</p>}
    </div>
  );
}

// ── Look ────────────────────────────────────────────────────────────────────────────────────────

export function LookPanel({ look, onLook }: { look: Look; onLook: (l: Look) => void }) {
  return (
    <div className="space-y-5">
      <section>
        <Label>Colour</Label>
        <div role="radiogroup" aria-label="Colour grade" className="grid grid-cols-3 gap-2 sm:grid-cols-4 lg:grid-cols-3">
          {GRADES.map((g: GradeId) => {
            const preset = GRADE_PRESETS[g];
            const on = look.grade === g;
            return (
              <button key={g} type="button" role="radio" aria-checked={on} onClick={() => onLook({ ...look, grade: g })} className={`overflow-hidden rounded-lg border text-left ${on ? 'border-gold' : 'border-card-border hover:border-gold/50'}`}>
                <span className="relative block h-12 overflow-hidden">
                  {/* A small stand-in scene (sky, hills, a fire) through the grade. */}
                  <span
                    className="absolute inset-0"
                    style={{
                      filter: preset.filter === 'none' ? undefined : preset.filter,
                      backgroundImage:
                        'radial-gradient(circle at 72% 70%, #ffb347 0 7%, transparent 8%), linear-gradient(170deg, transparent 55%, #3d6b2f 56%, #2b4a22 80%), linear-gradient(185deg, transparent 62%, #5a7d3a 63%), linear-gradient(#7fb4e0, #cfe3f0 60%)',
                    }}
                  />
                  {preset.wash && <span className="absolute inset-0" style={{ background: preset.wash.colour, opacity: preset.wash.alpha, mixBlendMode: preset.wash.mode as React.CSSProperties['mixBlendMode'] }} />}
                </span>
                <span className={`block px-2 py-1 text-[11px] font-medium ${on ? 'text-gold' : 'text-foreground/85'}`}>{preset.label}</span>
              </button>
            );
          })}
        </div>
      </section>
      <section>
        <Label>Letterbox</Label>
        <PillGroup size="sm" label="Letterbox" value={String(look.letterbox)} onChange={(v) => onLook({ ...look, letterbox: Number(v) as Letterbox })} options={LETTERBOXES.map((l) => ({ value: String(l), label: LETTERBOX_LABELS[String(l)] }))} />
      </section>
      <section>
        <Switch checked={look.vignette} onChange={(v) => onLook({ ...look, vignette: v })}>
          Vignette
        </Switch>
      </section>
    </div>
  );
}

// ── Stitch ──────────────────────────────────────────────────────────────────────────────────────

interface MyReplay {
  id: number;
  title: string;
  createdAt: string;
  ticks: number | null;
}
interface SavedSeq {
  id: number;
  title: string;
  aspect: AspectId;
  segments: Segment[];
  updatedAt: string;
}

export function StitchPanel(p: {
  replayId: number;
  draft: DraftState;
  setDraft: (d: DraftState | ((d: DraftState) => DraftState)) => void;
  lengths: number[];
  signedIn: boolean;
  onAddCurrent: () => void;
  onLoadSegment: (i: number) => void;
  onUpdateSegment: (i: number) => void;
  onPreview: () => void;
  onExport: () => void;
}) {
  const { draft, setDraft } = p;
  const [mine, setMine] = useState<MyReplay[] | null>(null);
  const [saved, setSaved] = useState<SavedSeq[]>([]);
  const [msg, setMsg] = useState<string | null>(null);
  const [pick, setPick] = useState('');

  useEffect(() => {
    if (!p.signedIn) return;
    let gone = false;
    void fetch('/api/replays/mine')
      .then((r) => (r.ok ? r.json() : { replays: [] }))
      .then((j: { replays: MyReplay[] }) => !gone && setMine(j.replays))
      .catch(() => !gone && setMine([]));
    void fetch('/api/replays/sequences')
      .then((r) => (r.ok ? r.json() : { sequences: [] }))
      .then((j: { sequences: SavedSeq[] }) => !gone && setSaved(j.sequences))
      .catch(() => {});
    return () => {
      gone = true;
    };
  }, [p.signedIn]);

  const segs = draft.segments;
  const total = p.lengths.reduce((a, b) => a + b, 0);
  const sources = sourcesOf(segs);
  const update = (i: number, patch: Partial<Segment>) => setDraft((d) => ({ ...d, segments: d.segments.map((s, j) => (j === i ? { ...s, ...patch } : s)) }));
  const move = (i: number, dir: -1 | 1) =>
    setDraft((d) => {
      const list = [...d.segments];
      const j = i + dir;
      if (j < 0 || j >= list.length) return d;
      [list[i], list[j]] = [list[j], list[i]];
      return { ...d, segments: list };
    });
  const remove = (i: number) => setDraft((d) => ({ ...d, segments: d.segments.filter((_, j) => j !== i) }));
  const others = useMemo(() => (mine ?? []).filter((r) => r.id !== p.replayId), [mine, p.replayId]);

  const addOther = () => {
    const r = others.find((x) => String(x.id) === pick);
    if (!r) return;
    const len = Math.max(1200, Math.min(60_000, (r.ticks ?? 20) * 600));
    setDraft((d) => ({
      ...d,
      segments: [
        ...d.segments,
        { replayId: r.id, inMs: 0, outMs: len, effects: [], look: { grade: 'none', letterbox: 0, vignette: false }, transition: d.segments.length ? 'fade' : 'cut', camera: 'game', hud: true, label: r.title },
      ],
    }));
    setPick('');
  };

  const save = async () => {
    setMsg(null);
    const body = JSON.stringify({ title: draft.title, aspect: draft.aspect, segments: draft.segments });
    const r = await clanFetch(draft.savedId ? `/api/replays/sequences/${draft.savedId}` : '/api/replays/sequences', { method: draft.savedId ? 'PUT' : 'POST', headers: { 'Content-Type': 'application/json' }, body }).catch(() => null);
    const j = (await r?.json().catch(() => null)) as { sequence?: SavedSeq; error?: string } | null;
    if (!r?.ok || !j?.sequence) {
      setMsg(j?.error ?? 'Couldn’t save it. Try again.');
      return;
    }
    const s = j.sequence;
    setDraft((d) => ({ ...d, savedId: s.id }));
    setSaved((list) => [s, ...list.filter((x) => x.id !== s.id)]);
    setMsg('Saved.');
  };

  const del = async (id: number) => {
    const r = await clanFetch(`/api/replays/sequences/${id}`, { method: 'DELETE' }).catch(() => null);
    if (r?.ok) {
      setSaved((list) => list.filter((x) => x.id !== id));
      if (draft.savedId === id) setDraft((d) => ({ ...d, savedId: null }));
    }
  };

  return (
    <div className="space-y-5">
      <section>
        <Label hint={segs.length ? `${segs.length} of ${MAX_SEGMENTS}, ${formatClock(total)}` : undefined}>Sequence</Label>
        <Input aria-label="Sequence title" placeholder="Name this sequence (also its title card)" value={draft.title} maxLength={80} onChange={(e) => setDraft((d) => ({ ...d, title: e.target.value }))} />
        <div className="mt-2">
          <PillGroup size="sm" label="Sequence shape" value={draft.aspect} onChange={(a) => setDraft((d) => ({ ...d, aspect: a }))} options={ASPECT_IDS.map((a) => ({ value: a, label: ASPECT_NAMES[a] }))} />
        </div>
      </section>

      <section>
        {segs.length ? (
          <ol className="space-y-2" aria-label="Segments">
            {segs.map((s, i) => (
              <li key={i} className="rounded-lg border border-card-border bg-black/20 p-2.5">
                {i > 0 && (
                  <div className="-mt-1 mb-2 flex items-center gap-2 border-b border-dashed border-card-border pb-2">
                    <span className="text-[11px] text-text-muted">Then</span>
                    <PillGroup size="sm" label={`Transition into segment ${i + 1}`} value={s.transition} onChange={(t: Transition) => update(i, { transition: t })} options={TRANSITIONS.map((t) => ({ value: t, label: TRANSITION_LABELS[t] }))} />
                  </div>
                )}
                <div className="flex items-start gap-2">
                  <span className="mt-0.5 flex h-5 w-5 shrink-0 items-center justify-center rounded bg-gold/15 text-[11px] font-semibold text-gold">{i + 1}</span>
                  <div className="min-w-0 flex-1">
                    <p className="truncate text-xs font-semibold">{s.label || `Replay ${s.replayId}`}</p>
                    <p className="text-[11px] tabular-nums text-text-muted">
                      {s.replayId === p.replayId ? 'This replay' : `Replay ${s.replayId}`}, {formatClock(s.inMs)} to {formatClock(s.outMs)}
                      {s.effects.length ? `, ${s.effects.length} effect${s.effects.length > 1 ? 's' : ''}` : ''}
                    </p>
                  </div>
                  <div className="flex shrink-0 items-center">
                    <button type="button" aria-label="Move up" disabled={i === 0} onClick={() => move(i, -1)} className="rounded p-1 text-text-muted hover:text-foreground disabled:opacity-30">
                      <Icon name="up" size={14} />
                    </button>
                    <button type="button" aria-label="Move down" disabled={i === segs.length - 1} onClick={() => move(i, 1)} className="rounded p-1 text-text-muted hover:text-foreground disabled:opacity-30">
                      <Icon name="down" size={14} />
                    </button>
                    <button type="button" aria-label="Remove" onClick={() => remove(i)} className="rounded p-1 text-text-muted hover:text-foreground">
                      <Icon name="cross" size={14} />
                    </button>
                  </div>
                </div>
                <div className="mt-2 flex gap-1.5">
                  {s.replayId === p.replayId ? (
                    <>
                      <button type="button" className={btn} onClick={() => p.onLoadSegment(i)}>
                        Edit in the studio
                      </button>
                      <button type="button" className={btn} onClick={() => p.onUpdateSegment(i)} title="Replace this segment with the clip as it is now">
                        Replace with current
                      </button>
                    </>
                  ) : (
                    <ClanLink href={`/replay/${s.replayId}`} className={btn}>
                      Open its replay to edit
                    </ClanLink>
                  )}
                </div>
              </li>
            ))}
          </ol>
        ) : (
          <p className="rounded-lg border border-dashed border-card-border p-3 text-xs leading-relaxed text-text-muted">
            Trim a clip, then add it here. Open your other replays and add from them too: this sequence stays in your browser as you move between them, and plays back to back as one video.
          </p>
        )}
        <div className="mt-2 flex flex-wrap gap-2">
          <button type="button" onClick={p.onAddCurrent} className={ghostGold} disabled={segs.length >= MAX_SEGMENTS}>
            <Icon name="plus" size={14} />
            Add the current clip
          </button>
          {segs.length > 0 && (
            <button type="button" className={btn} onClick={() => setDraft({ title: '', aspect: draft.aspect, segments: [], savedId: null })}>
              Start over
            </button>
          )}
        </div>
      </section>

      {p.signedIn && others.length > 0 && (
        <section>
          <Label hint={`Up to ${MAX_SOURCES} replays in one video`}>From your other replays</Label>
          <div className="flex gap-2">
            <Select
              ariaLabel="Your replays"
              value={pick}
              onChange={setPick}
              placeholder="Pick a replay…"
              options={others.map((r) => ({ value: String(r.id), label: `${r.title} (${r.createdAt.slice(0, 10)})`, disabled: !sources.includes(r.id) && sources.length >= MAX_SOURCES }))}
              className="flex-1"
            />
            <button type="button" className={btn} disabled={!pick || segs.length >= MAX_SEGMENTS} onClick={addOther}>
              Add
            </button>
          </div>
        </section>
      )}

      {segs.length > 0 && (
        <section className="rounded-lg border border-gold/25 bg-gold/[0.04] p-3">
          <div className="flex flex-wrap items-center gap-2">
            <button type="button" onClick={p.onExport} className={primary} data-testid="sequence-export">
              <Icon name="download" size={16} />
              Export sequence
            </button>
            <button type="button" onClick={p.onPreview} className={ghostGold}>
              <Icon name="play" size={14} />
              Preview
            </button>
            {p.signedIn && (
              <button type="button" onClick={save} className={`${btn} ml-auto`}>
                {draft.savedId ? 'Save changes' : 'Save sequence'}
              </button>
            )}
          </div>
          {msg && <p className="mt-2 text-xs text-text-muted" role="status">{msg}</p>}
        </section>
      )}

      {p.signedIn && saved.length > 0 && (
        <section>
          <Label>Saved sequences</Label>
          <ul className="divide-y divide-card-border rounded-lg border border-card-border">
            {saved.map((s) => (
              <li key={s.id} className="flex items-center gap-2 px-3 py-2 text-xs">
                <button type="button" className="min-w-0 flex-1 truncate text-left hover:text-gold" onClick={() => setDraft({ title: s.title, aspect: s.aspect, segments: s.segments, savedId: s.id })}>
                  {s.title || 'Untitled sequence'}
                  <span className="ml-2 text-text-muted">
                    {s.segments.length} segment{s.segments.length > 1 ? 's' : ''}
                  </span>
                </button>
                {draft.savedId === s.id && <span className="text-[10px] uppercase tracking-wider text-gold">Open</span>}
                <button type="button" aria-label={`Delete ${s.title || 'this sequence'}`} onClick={() => del(s.id)} className="rounded p-1 text-text-muted hover:text-foreground">
                  <Icon name="cross" size={12} />
                </button>
              </li>
            ))}
          </ul>
        </section>
      )}
      {!p.signedIn && <p className="text-xs text-text-muted">Sign in to stitch in your other replays and keep sequences.</p>}
    </div>
  );
}

// ── Share ───────────────────────────────────────────────────────────────────────────────────────

export interface ShareInfo {
  mine: boolean;
  anyone: boolean;
  clanName: string | null;
  title: string | null;
  rsn: string | null;
}

export function SharePanel({ replayId, info, playhead }: { replayId: number; info: ShareInfo | null; playhead: () => number }) {
  const [atMoment, setAtMoment] = useState(false);
  const [copied, setCopied] = useState(false);
  const [, bump] = useState(0);
  // Only drawn once the replay has loaded, in the browser.
  const origin = typeof window === 'undefined' ? '' : window.location.origin;
  const t = atMoment ? Math.round(playhead() / 100) / 10 : 0;
  const url = `${origin}/replay/${replayId}${t > 0 ? `?t=${t}` : ''}`;
  const canNativeShare = typeof navigator !== 'undefined' && typeof navigator.share === 'function';

  const who = !info
    ? 'This is the built-in sample: there is nothing to share.'
    : info.anyone
      ? 'Anyone with the link can watch this replay.'
      : info.clanName
        ? `Only people who can see this clip in ${info.clanName} can open the link. Others are told it isn’t there.`
        : info.mine
          ? 'Only you can open this replay: the clip hasn’t been posted to a clan. Export a video to share it anywhere.'
          : 'You can watch this because you can see the clip. The link works the same for others who can.';

  const copy = async () => {
    try {
      await navigator.clipboard.writeText(url);
      setCopied(true);
      setTimeout(() => setCopied(false), 1500);
    } catch {
      // The field is selectable: copy by hand.
    }
  };

  return (
    <div className="space-y-5">
      <section>
        <Label>Who the link reaches</Label>
        <div className={`flex gap-2 rounded-lg border p-3 text-xs leading-relaxed ${info?.anyone ? 'border-gold/40 bg-gold/[0.05]' : 'border-card-border bg-black/20'}`}>
          <span className={`mt-1 h-2 w-2 shrink-0 rounded-full ${info?.anyone ? 'bg-gold' : 'bg-text-muted'}`} />
          <p>{who}</p>
        </div>
      </section>
      {info && (
        <section>
          <Label>Link</Label>
          <div className="flex gap-2">
            <Input readOnly value={url} aria-label="Replay link" onFocus={(e) => e.currentTarget.select()} className="font-mono text-xs" />
            <button type="button" onClick={copy} className={ghostGold}>
              <Icon name="link" size={14} />
              {copied ? 'Copied' : 'Copy'}
            </button>
          </div>
          <div className="mt-2 flex flex-wrap items-center gap-3">
            <Switch
              checked={atMoment}
              onChange={(v) => {
                setAtMoment(v);
                bump((n) => n + 1);
              }}
              className="text-xs"
            >
              Start at {formatClock(playhead())}
            </Switch>
            {canNativeShare && (
              <button type="button" className={btn} onClick={() => void navigator.share({ url, title: info.title ?? 'A replay on Anvil' }).catch(() => {})}>
                <Icon name="share" size={14} />
                Share
              </button>
            )}
          </div>
        </section>
      )}
      {info?.anyone && (
        <section>
          <Label hint="What Discord shows">Link preview</Label>
          {/* eslint-disable-next-line @next/next/no-img-element */}
          <img src={`/api/og/replay/${replayId}`} alt="The card this link unfurls into" className="w-full rounded-lg border border-card-border" loading="lazy" />
        </section>
      )}
      <p className="text-xs leading-relaxed text-text-muted">To post the moment anywhere, export a video from the Clip tab and share the file. On a phone it opens your share sheet.</p>
    </div>
  );
}
