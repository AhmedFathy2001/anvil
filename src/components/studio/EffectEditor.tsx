'use client';

import Input from '@/components/Input';
import Select from '@/components/Select';
import Slider from '@/components/Slider';
import { CAPTION_STYLE_LABELS, CAPTION_STYLES, EFFECT_LABELS, SLOW_RATES, effectSpan, type CaptionStyle, type Effect, type EffectKind } from '@/lib/studio/effects';
import type { AspectId } from '@/lib/studio/sequence';

import { formatClock } from './clock';
import { Icon, type IconName } from './icons';
import { Row, Segmented, selectSm, toolBtn } from './ui';

export const EFFECT_ICONS: Record<EffectKind, IconName> = { slow: 'slow', freeze: 'freeze', zoom: 'zoom', caption: 'caption' };
export const EFFECT_HINTS: Record<EffectKind, string> = {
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
      className="relative w-full max-w-[9rem] cursor-crosshair touch-none overflow-hidden rounded border border-card-border bg-black/40 focus-visible:outline focus-visible:outline-2 focus-visible:outline-gold"
      style={{ aspectRatio: aspect.replace(':', ' / ') }}
    >
      <div aria-hidden className="absolute inset-0 bg-[linear-gradient(to_right,rgba(255,255,255,0.07)_1px,transparent_1px),linear-gradient(to_bottom,rgba(255,255,255,0.07)_1px,transparent_1px)] bg-[size:33.33%_33.33%]" />
      <span aria-hidden className="absolute h-3 w-3 -translate-x-1/2 -translate-y-1/2 rounded-full border-2 border-gold bg-gold/30" style={{ left: `${x * 100}%`, top: `${y * 100}%` }} />
    </div>
  );
}

/** The selected effect's settings, as inspector rows. */
export default function EffectEditor({
  fx,
  onChange,
  onRemove,
  playhead,
  onCentreOnYou,
  aspect,
}: {
  fx: Effect;
  onChange: (e: Effect) => void;
  onRemove: (id: string) => void;
  playhead: () => number;
  onCentreOnYou: (() => { x: number; y: number } | null) | null;
  aspect: AspectId;
}) {
  const span = effectSpan(fx);
  const setBtn = (title: string, f: () => void) => (
    <button type="button" className={`${toolBtn} h-6 px-1.5`} onClick={f} title={title}>
      Set
    </button>
  );
  return (
    <div className="space-y-1.5 rounded border border-gold/30 bg-black/20 p-2" aria-label="Selected effect">
      <div className="flex items-center gap-2 pb-1">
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
          <Row label="Hold" hint={`${(fx.holdMs / 1000).toFixed(1)} s`}>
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
          {fx.kind === 'slow' && (
            <Row label="Speed">
              <Segmented label="Speed" value={String(fx.rate)} onChange={(v) => onChange({ ...fx, rate: Number(v) })} options={SLOW_RATES.map((r) => ({ value: String(r), label: `${r}x` }))} />
            </Row>
          )}
          {fx.kind === 'zoom' && (
            <>
              <Row label="How close" hint={`${fx.scale.toFixed(1)}x`}>
                <Slider ariaLabel="Zoom amount" min={1.2} max={3} step={0.1} value={fx.scale} onChange={(v) => onChange({ ...fx, scale: v })} className="w-full" />
              </Row>
              <div className="grid grid-cols-[6.5rem_minmax(0,1fr)] items-start gap-2">
                <span className="pt-1 text-[11px] text-text-muted">Towards</span>
                <div className="flex items-end justify-end gap-2">
                  {onCentreOnYou && (
                    <button
                      type="button"
                      className={`${toolBtn} h-6 px-1.5`}
                      onClick={() => {
                        const at = onCentreOnYou();
                        if (at) onChange({ ...fx, x: at.x, y: at.y });
                      }}
                    >
                      On you
                    </button>
                  )}
                  <FocusPad x={fx.x} y={fx.y} aspect={aspect} onChange={(x, y) => onChange({ ...fx, x, y })} />
                </div>
              </div>
            </>
          )}
          {fx.kind === 'caption' && (
            <>
              <Row label="Text">
                <Input aria-label="Caption text" value={fx.text} maxLength={80} onChange={(e) => onChange({ ...fx, text: e.target.value })} placeholder="What should it say?" className="h-7 px-2 py-0 text-xs" />
              </Row>
              <Row label="Style">
                <Select ariaLabel="Caption style" value={fx.style} onChange={(v) => onChange({ ...fx, style: v as CaptionStyle })} options={CAPTION_STYLES.map((s) => ({ value: s, label: CAPTION_STYLE_LABELS[s] }))} className={selectSm} />
              </Row>
            </>
          )}
        </>
      )}
    </div>
  );
}
