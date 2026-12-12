'use client';

import { useState } from 'react';

import Input from '@/components/Input';
import Select from '@/components/Select';
import Slider from '@/components/Slider';
import Switch from '@/components/Switch';
import {
  CAPTION_ANIM_LABELS,
  CAPTION_ANIMS,
  CAPTION_STYLE_LABELS,
  CAPTION_STYLES,
  EASE_LABELS,
  EASES,
  EFFECT_LABELS,
  FLASH_COLOURS,
  FLASH_HEX,
  MAX_RAMP_MS,
  PAN_DIRS,
  SLOW_RATES,
  effectSpan,
  shapeOf,
  type CaptionAnim,
  type CaptionStyle,
  type EaseId,
  type Effect,
  type EffectKind,
  type FlashColour,
  type PanDir,
} from '@/lib/studio/effects';
import type { AspectId } from '@/lib/studio/sequence';

import { formatClock } from './clock';
import { Icon, type IconName } from './icons';
import { Row, Segmented, selectSm, toolBtn } from './ui';
import { aspectCss } from './panels';

export const EFFECT_ICONS: Record<EffectKind, IconName> = {
  slow: 'slow',
  freeze: 'freeze',
  zoom: 'zoom',
  caption: 'caption',
  ramp: 'ramp',
  shake: 'shake',
  tilt: 'tilt',
  dolly: 'dolly',
  pan: 'pan',
  flash: 'flash',
  focus: 'focus',
  bars: 'bars',
};
/** Short names for the add grid (the full names are in EFFECT_LABELS). */
export const EFFECT_SHORT: Record<EffectKind, string> = {
  slow: 'Slow-mo',
  ramp: 'Ramp',
  freeze: 'Freeze',
  caption: 'Caption',
  zoom: 'Punch-in',
  dolly: 'Push',
  pan: 'Pan',
  tilt: 'Tilt',
  shake: 'Shake',
  flash: 'Flash',
  focus: 'Focus',
  bars: 'Bars',
};
export const EFFECT_HINTS: Record<EffectKind, string> = {
  slow: 'Plays a stretch slower',
  ramp: 'Eases into slow motion and back out',
  freeze: 'Holds one moment still',
  caption: 'Words over the picture, faded, slid or typed in',
  zoom: 'Pushes in on part of the frame, and can drift to another',
  dolly: 'A slow push in or pull out over the whole stretch',
  pan: 'Glides the frame across',
  tilt: 'Rolls the frame for a dutch angle',
  shake: 'Shakes the camera, as from a big hit',
  flash: 'A burst of colour on impact',
  focus: 'Blurs everything but one spot',
  bars: 'Cinema bars slide in, then away',
};
/** The add grid's order: time, camera, look, words. */
export const ADD_ORDER: readonly EffectKind[] = ['slow', 'ramp', 'freeze', 'caption', 'zoom', 'dolly', 'pan', 'tilt', 'shake', 'flash', 'focus', 'bars'];

const PAN_LABELS: Record<PanDir, string> = { left: 'Left', right: 'Right', up: 'Up', down: 'Down' };
const BAR_RATIOS = [2.39, 2, 1.85] as const;

/**
 * A point picker over a small frame: where a punch-in, push or focus aims. With `end`, a second
 * target and the drift between them; `editing` says which one a click moves.
 */
function AimPad({
  x,
  y,
  end,
  editing = 'start',
  aspect,
  onChange,
  label,
}: {
  x: number;
  y: number;
  end?: { x: number; y: number } | null;
  editing?: 'start' | 'end';
  aspect: AspectId;
  onChange: (x: number, y: number) => void;
  label: string;
}) {
  const cur = editing === 'end' && end ? end : { x, y };
  const set = (e: React.PointerEvent<HTMLDivElement>) => {
    const r = e.currentTarget.getBoundingClientRect();
    onChange(Math.min(1, Math.max(0, (e.clientX - r.left) / r.width)), Math.min(1, Math.max(0, (e.clientY - r.top) / r.height)));
  };
  const tall = aspect === '9:16';
  return (
    <div
      role="slider"
      tabIndex={0}
      aria-label={label}
      aria-valuemin={0}
      aria-valuemax={100}
      aria-valuenow={Math.round(cur.x * 100)}
      aria-valuetext={`${Math.round(cur.x * 100)}% across, ${Math.round(cur.y * 100)}% down`}
      data-testid="aim-pad"
      onPointerDown={(e) => {
        e.currentTarget.setPointerCapture(e.pointerId);
        set(e);
      }}
      onPointerMove={(e) => e.buttons === 1 && set(e)}
      onKeyDown={(e) => {
        const d = 0.05;
        if (e.key === 'ArrowLeft') onChange(Math.max(0, cur.x - d), cur.y);
        else if (e.key === 'ArrowRight') onChange(Math.min(1, cur.x + d), cur.y);
        else if (e.key === 'ArrowUp') onChange(cur.x, Math.max(0, cur.y - d));
        else if (e.key === 'ArrowDown') onChange(cur.x, Math.min(1, cur.y + d));
        else return;
        e.preventDefault();
      }}
      className={`relative mx-auto cursor-crosshair touch-none overflow-hidden rounded border border-card-border bg-black/40 focus-visible:outline focus-visible:outline-2 focus-visible:outline-gold ${tall ? 'w-24' : 'w-full'}`}
      style={{ aspectRatio: aspectCss(aspect) }}
    >
      <div aria-hidden className="absolute inset-0 bg-[linear-gradient(to_right,rgba(255,255,255,0.07)_1px,transparent_1px),linear-gradient(to_bottom,rgba(255,255,255,0.07)_1px,transparent_1px)] bg-[size:33.33%_33.33%]" />
      {end && (
        <svg aria-hidden className="absolute inset-0 h-full w-full" viewBox="0 0 100 100" preserveAspectRatio="none">
          <line x1={x * 100} y1={y * 100} x2={end.x * 100} y2={end.y * 100} stroke="rgba(224,170,30,0.7)" strokeWidth="0.8" strokeDasharray="2 2" vectorEffect="non-scaling-stroke" />
        </svg>
      )}
      <span aria-hidden className={`absolute flex h-4 w-4 -translate-x-1/2 -translate-y-1/2 items-center justify-center rounded-full border-2 text-[8px] font-bold ${editing === 'start' ? 'border-gold bg-gold/40 text-white' : 'border-gold/60 bg-black/40 text-gold/80'}`} style={{ left: `${x * 100}%`, top: `${y * 100}%` }}>
        {end ? 'A' : ''}
      </span>
      {end && (
        <span aria-hidden className={`absolute flex h-4 w-4 -translate-x-1/2 -translate-y-1/2 items-center justify-center rounded-full border-2 text-[8px] font-bold ${editing === 'end' ? 'border-white bg-white/40 text-brown-dark' : 'border-white/60 bg-black/40 text-white/80'}`} style={{ left: `${end.x * 100}%`, top: `${end.y * 100}%` }}>
          B
        </span>
      )}
    </div>
  );
}

/** A block of rows under a small heading, inside the editor. */
function Group({ title, children }: { title: string; children: React.ReactNode }) {
  return (
    <div className="space-y-1.5 border-t border-card-border/70 pt-2">
      <p className="text-[10px] font-semibold uppercase tracking-[0.1em] text-text-dim">{title}</p>
      {children}
    </div>
  );
}

const secs = (ms: number) => `${(ms / 1000).toFixed(1)} s`;

/** The selected effect's settings, as inspector rows. */
export default function EffectEditor({
  fx,
  onChange,
  onRemove,
  playhead,
  onCentreOnYou,
  aspect,
  onSavePreset,
}: {
  fx: Effect;
  onChange: (e: Effect) => void;
  onRemove: (id: string) => void;
  playhead: () => number;
  onCentreOnYou: (() => { x: number; y: number } | null) | null;
  aspect: AspectId;
  onSavePreset: (fx: Effect) => void;
}) {
  const span = effectSpan(fx);
  const [aimEnd, setAimEnd] = useState(false);
  const setBtn = (title: string, f: () => void) => (
    <button type="button" className={`${toolBtn} h-6 px-1.5`} onClick={f} title={title}>
      Set
    </button>
  );
  const onYou = (apply: (at: { x: number; y: number }) => void) =>
    onCentreOnYou && (
      <button
        type="button"
        className={`${toolBtn} h-6 px-2`}
        title="Aim at where you stand in the frame right now"
        onClick={() => {
          const at = onCentreOnYou();
          if (at) apply(at);
        }}
      >
        <Icon name="zoom" size={11} />
        Aim at you
      </button>
    );
  const sh = shapeOf(fx);
  const maxRamp = fx.kind === 'freeze' ? 0 : Math.min(MAX_RAMP_MS, span.to - span.from);

  return (
    <div className="space-y-2 rounded border border-gold/30 bg-black/20 p-2.5" aria-label="Selected effect" data-testid="effect-editor">
      <div className="flex items-center gap-2">
        <Icon name={EFFECT_ICONS[fx.kind]} size={13} className="text-gold" />
        <span className="text-xs font-semibold">{EFFECT_LABELS[fx.kind]}</span>
        <button type="button" onClick={() => onRemove(fx.id)} className="ml-auto inline-flex items-center gap-1 text-[11px] text-text-muted hover:text-accent-red">
          <Icon name="cross" size={11} />
          Remove
        </button>
      </div>

      {fx.kind === 'freeze' ? (
        <>
          <Row label="At">
            <span className="text-xs tabular-nums">{formatClock(fx.at)}</span>
            {setBtn('Move to the playhead', () => onChange({ ...fx, at: Math.round(playhead()) }))}
          </Row>
          <Row label="Hold" hint={secs(fx.holdMs)}>
            <Slider ariaLabel="Hold for" min={500} max={5000} step={100} value={fx.holdMs} onChange={(v) => onChange({ ...fx, holdMs: v })} className="w-full" />
          </Row>
        </>
      ) : (
        <>
          <Row label="Starts">
            <span className="text-xs tabular-nums">{formatClock(span.from)}</span>
            {setBtn('Start at the playhead', () => onChange({ ...fx, from: Math.min(Math.round(playhead()), fx.to - 200) }))}
          </Row>
          <Row label="Ends">
            <span className="text-xs tabular-nums">{formatClock(span.to)}</span>
            {setBtn('End at the playhead', () => onChange({ ...fx, to: Math.max(Math.round(playhead()), fx.from + 200) }))}
          </Row>

          {(fx.kind === 'slow' || fx.kind === 'ramp') && (
            <Row label="Speed">
              <Segmented label="Speed" value={String(fx.rate)} onChange={(v) => onChange({ ...fx, rate: Number(v) })} options={SLOW_RATES.map((r) => ({ value: String(r), label: `${r}x` }))} />
            </Row>
          )}

          {fx.kind === 'zoom' && (
            <>
              <Row label="How close" hint={`${fx.scale.toFixed(1)}x`}>
                <Slider ariaLabel="Zoom amount" min={1.2} max={3} step={0.1} value={fx.scale} onChange={(v) => onChange({ ...fx, scale: v })} className="w-full" />
              </Row>
              <Group title="Aim">
                <Row label="Drift">
                  <Switch
                    checked={fx.x2 != null}
                    onChange={(on) => {
                      if (on) onChange({ ...fx, x2: Math.min(1, fx.x + 0.25), y2: fx.y });
                      else {
                        const { x2: _x2, y2: _y2, ...rest } = fx;
                        void _x2;
                        void _y2;
                        onChange(rest);
                      }
                      setAimEnd(on);
                    }}
                  />
                </Row>
                {fx.x2 != null && (
                  <Row label="Placing">
                    <Segmented
                      label="Which aim a click places"
                      value={aimEnd ? 'end' : 'start'}
                      onChange={(v) => setAimEnd(v === 'end')}
                      options={[
                        { value: 'start', label: 'Start (A)' },
                        { value: 'end', label: 'End (B)' },
                      ]}
                    />
                  </Row>
                )}
                <AimPad
                  label={aimEnd && fx.x2 != null ? 'Aim at the end' : 'Zoom towards'}
                  x={fx.x}
                  y={fx.y}
                  end={fx.x2 != null && fx.y2 != null ? { x: fx.x2, y: fx.y2 } : null}
                  editing={aimEnd && fx.x2 != null ? 'end' : 'start'}
                  aspect={aspect}
                  onChange={(x, y) => onChange(aimEnd && fx.x2 != null ? { ...fx, x2: x, y2: y } : { ...fx, x, y })}
                />
                <div className="flex justify-end">{onYou((at) => onChange(aimEnd && fx.x2 != null ? { ...fx, x2: at.x, y2: at.y } : { ...fx, x: at.x, y: at.y }))}</div>
              </Group>
            </>
          )}

          {fx.kind === 'dolly' && (
            <>
              <Row label="Direction">
                <Segmented
                  label="Push in or pull out"
                  value={fx.dir}
                  onChange={(v) => onChange({ ...fx, dir: v })}
                  options={[
                    { value: 'in', label: 'Push in' },
                    { value: 'out', label: 'Pull out' },
                  ]}
                />
              </Row>
              <Row label="How far" hint={`${fx.scale.toFixed(2)}x`}>
                <Slider ariaLabel="Push amount" min={1.05} max={2} step={0.05} value={fx.scale} onChange={(v) => onChange({ ...fx, scale: v })} className="w-full" />
              </Row>
              <Group title="Aim">
                <AimPad label="Push towards" x={fx.x} y={fx.y} aspect={aspect} onChange={(x, y) => onChange({ ...fx, x, y })} />
                <div className="flex justify-end">{onYou((at) => onChange({ ...fx, x: at.x, y: at.y }))}</div>
              </Group>
            </>
          )}

          {fx.kind === 'pan' && (
            <Row label="Direction">
              <Segmented label="Pan direction" value={fx.dir} onChange={(v) => onChange({ ...fx, dir: v })} options={PAN_DIRS.map((d) => ({ value: d, label: PAN_LABELS[d] }))} />
            </Row>
          )}

          {fx.kind === 'tilt' && (
            <Row label="Angle" hint={`${Math.round(fx.angle)}°`}>
              <Slider ariaLabel="Tilt angle" min={-20} max={20} step={1} value={fx.angle} onChange={(v) => onChange({ ...fx, angle: v })} className="w-full" />
            </Row>
          )}

          {fx.kind === 'shake' && (
            <>
              <Row label="Intensity" hint={`${Math.round(fx.amount * 100)}%`}>
                <Slider ariaLabel="Shake intensity" min={0.05} max={1} step={0.05} value={fx.amount} onChange={(v) => onChange({ ...fx, amount: v })} className="w-full" />
              </Row>
              <Row label="Frequency" hint={`${Math.round(fx.freq)} /s`}>
                <Slider ariaLabel="Shake frequency" min={2} max={20} step={1} value={fx.freq} onChange={(v) => onChange({ ...fx, freq: v })} className="w-full" />
              </Row>
            </>
          )}

          {fx.kind === 'flash' && (
            <Row label="Colour">
              <Segmented
                label="Flash colour"
                value={fx.colour}
                onChange={(v) => onChange({ ...fx, colour: v as FlashColour })}
                options={FLASH_COLOURS.map((c) => ({ value: c, title: c[0].toUpperCase() + c.slice(1), label: <span className="inline-block h-3 w-3 rounded-full border border-black/40 align-middle" style={{ background: FLASH_HEX[c] }} /> }))}
              />
            </Row>
          )}

          {fx.kind === 'focus' && (
            <>
              <Row label="Sharp area" hint={`${Math.round(fx.radius * 100)}%`}>
                <Slider ariaLabel="Size of the sharp area" min={0.08} max={0.6} step={0.01} value={fx.radius} onChange={(v) => onChange({ ...fx, radius: v })} className="w-full" />
              </Row>
              <Group title="Keep sharp">
                <AimPad label="Sharp spot" x={fx.x} y={fx.y} aspect={aspect} onChange={(x, y) => onChange({ ...fx, x, y })} />
                <div className="flex justify-end">{onYou((at) => onChange({ ...fx, x: at.x, y: at.y }))}</div>
              </Group>
            </>
          )}

          {fx.kind === 'bars' && (
            <Row label="Shape">
              <Segmented label="Bar shape" value={String(fx.ratio)} onChange={(v) => onChange({ ...fx, ratio: Number(v) })} options={BAR_RATIOS.map((r) => ({ value: String(r), label: r.toFixed(2) }))} />
            </Row>
          )}

          {fx.kind === 'caption' && (
            <>
              <Row label="Text">
                <Input aria-label="Caption text" value={fx.text} maxLength={80} onChange={(e) => onChange({ ...fx, text: e.target.value })} placeholder="What should it say?" className="h-7 px-2 py-0 text-xs" />
              </Row>
              <Row label="Style">
                <Select ariaLabel="Caption style" value={fx.style} onChange={(v) => onChange({ ...fx, style: v as CaptionStyle })} options={CAPTION_STYLES.map((s) => ({ value: s, label: CAPTION_STYLE_LABELS[s] }))} className={selectSm} />
              </Row>
              <Row label="Comes in">
                <Segmented label="How it comes in" value={fx.anim ?? 'fade'} onChange={(v) => onChange({ ...fx, anim: v as CaptionAnim })} options={CAPTION_ANIMS.map((a) => ({ value: a, label: CAPTION_ANIM_LABELS[a] }))} />
              </Row>
            </>
          )}

          <Group title="Feel">
            <Row label="Strength" hint={`${Math.round(sh.strength * 100)}%`}>
              <Slider ariaLabel="Strength" min={0.05} max={1} step={0.05} value={sh.strength} onChange={(v) => onChange({ ...fx, strength: v })} className="w-full" />
            </Row>
            <Row label="Easing">
              <Select ariaLabel="Easing" value={sh.ease} onChange={(v) => onChange({ ...fx, ease: v as EaseId })} options={EASES.map((e) => ({ value: e, label: EASE_LABELS[e] }))} className={selectSm} />
            </Row>
            <Row label="Ease in" hint={secs(Math.min(sh.rampIn, maxRamp))}>
              <Slider ariaLabel="Ease in length" min={0} max={Math.max(100, maxRamp)} step={50} value={Math.min(sh.rampIn, maxRamp)} onChange={(v) => onChange({ ...fx, rampIn: v })} className="w-full" />
            </Row>
            <Row label="Ease out" hint={secs(Math.min(sh.rampOut, maxRamp))}>
              <Slider ariaLabel="Ease out length" min={0} max={Math.max(100, maxRamp)} step={50} value={Math.min(sh.rampOut, maxRamp)} onChange={(v) => onChange({ ...fx, rampOut: v })} className="w-full" />
            </Row>
          </Group>
        </>
      )}
      <div className="flex justify-end border-t border-card-border/70 pt-2">
        <button type="button" className={toolBtn} onClick={() => onSavePreset(fx)} title="Keep these settings to add again later (kept in this browser)">
          <Icon name="bookmark" size={11} />
          Save as preset
        </button>
      </div>
    </div>
  );
}
