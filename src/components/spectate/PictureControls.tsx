'use client';

import { useEffect, useId, useRef, useState, type KeyboardEvent as ReactKeyboardEvent, type ReactNode, type RefObject } from 'react';

import { autoLine, colourMatrix, HUD_CHOICES, pictureSummary, QUALITY_LEVELS, qualityBadge, type ColourChoice, type PictureSettings, type QualityChoice } from '@/lib/spectate/pictureRules';

import PicturePanel, { Segmented } from './PicturePanel';
import { setPicture } from './pictureStore';
import type { PictureState } from './usePicture';

/**
 * The colour choice's filter over tile markers, hit splats and Anvil's overlays (the playback's overlay
 * canvas, `.replay3d-overlay`): never over the game picture itself. Nothing while Standard.
 */
export function ColourFilters({ colour }: { colour: ColourChoice }) {
  const m = colourMatrix(colour);
  if (!m) return null;
  return (
    <>
      <svg aria-hidden width="0" height="0" className="absolute h-0 w-0">
        <filter id="anvil-picture-colour" colorInterpolationFilters="sRGB">
          <feColorMatrix type="matrix" values={m.join(' ')} />
        </filter>
      </svg>
      <style>{'.replay3d-overlay{filter:url(#anvil-picture-colour)}'}</style>
    </>
  );
}

/** The picture's height in CSS pixels, for the badge's "540p". */
function useStageHeight(): [RefObject<HTMLSpanElement | null>, number] {
  const ref = useRef<HTMLSpanElement>(null);
  const [h, setH] = useState(0);
  useEffect(() => {
    const stage = ref.current?.closest('[data-picture-stage]') as HTMLElement | null;
    if (!stage) return;
    const ro = new ResizeObserver(() => setH(stage.clientHeight));
    ro.observe(stage);
    setH(stage.clientHeight);
    return () => ro.disconnect();
  }, []);
  return [ref, h];
}

const dpr = () => (typeof window === 'undefined' ? 1 : Math.min(2, window.devicePixelRatio || 1));

/** The quality badge (canvas B6a): what the picture is drawn at now; tap for the quality sheet. Top corner, away from the minimap. */
export function QualityBadge({ state, onOpen }: { state: PictureState; onOpen: () => void }) {
  const [ref, h] = useStageHeight();
  const stepped = state.auto.reason === 'slow';
  return (
    <span ref={ref} className="shrink-0">
      <button
        type="button"
        onClick={onOpen}
        aria-haspopup="dialog"
        className="inline-flex h-8 items-center gap-1.5 whitespace-nowrap rounded-full border border-white/20 bg-black/65 px-2 text-[11px] font-semibold text-white"
        data-testid="quality-badge"
        aria-label={`Picture quality: ${qualityBadge(state.level, h, dpr(), state.drawnHeight)}${stepped ? ', stepped down' : ''}. Change`}
      >
        <span aria-hidden className={`h-1.5 w-1.5 rounded-full ${state.level.id === 'full' ? 'bg-[#57b05a]' : 'bg-gold'}`} />
        {qualityBadge(state.level, h, dpr(), state.drawnHeight)}
      </button>
    </span>
  );
}

const QUALITY_ROWS: { id: QualityChoice; title: string; line: string }[] = [
  { id: 'auto', title: 'Auto', line: '' },
  { id: 'full', title: 'Full', line: 'Like a computer. Warm phone, more battery.' },
  { id: 'plain', title: 'Plain', line: 'Lowest resolution, no smoothing, a short draw distance.' },
];

/**
 * The quality sheet (canvas B6a): three choices, each with its cost in plain words, Auto saying what it
 * picked and why; the game interface; and the rest of Picture. A dialog: focus goes in, Escape closes.
 */
export function QualitySheet({ rsn, settings, state, onClose }: { rsn: string; settings: PictureSettings; state: PictureState; onClose: () => void }) {
  const [more, setMore] = useState(false);
  const box = useRef<HTMLDivElement>(null);
  const id = useId();
  const [hRef, h] = useStageHeight();
  useEffect(() => {
    box.current?.querySelector<HTMLElement>('[aria-checked="true"], button')?.focus();
  }, [more]);
  const onKey = (e: ReactKeyboardEvent) => {
    if (e.key === 'Escape') {
      e.stopPropagation();
      onClose();
    }
  };
  return (
    <div className="fixed inset-0 z-[60]" data-testid="quality-sheet">
      <span ref={hRef} className="hidden" />
      <div aria-hidden className="absolute inset-0 bg-black/40" onClick={onClose} />
      <div
        ref={box}
        role="dialog"
        aria-modal="true"
        aria-labelledby={`${id}-title`}
        onKeyDown={onKey}
        className="absolute inset-x-0 bottom-0 max-h-[85vh] overflow-y-auto rounded-t-[18px] border-t border-card-border bg-card-bg px-4 pb-5 pt-2 shadow-[0_-20px_40px_rgba(0,0,0,.5)]"
      >
        <button type="button" onClick={onClose} aria-label="Close" className="mx-auto mb-1 flex h-6 w-full items-center justify-center">
          <span aria-hidden className="h-1 w-10 rounded-full bg-foreground/35" />
        </button>
        {more ? (
          <PicturePanel rsn={rsn} settings={settings} theirTiles={state.theirTiles} onClose={() => setMore(false)} />
        ) : (
          <>
            <p id={`${id}-title`} className="text-[15px] font-semibold">
              Picture quality
            </p>
            <p className="mt-0.5 text-[12.5px] text-text-muted">Your phone is drawing the game itself. Lighter keeps it smooth and cool. Only for you: {rsn} and other viewers are unaffected.</p>
            <div role="radiogroup" aria-label="Picture quality" className="mt-3 flex flex-col gap-1.5">
              {QUALITY_ROWS.map((r) => {
                const on = settings.quality === r.id;
                const line = r.id === 'auto' ? autoLine(state.auto, QUALITY_LEVELS[state.auto.level], h || 420, dpr(), state.fps, state.drawnHeight) : r.line;
                return (
                  <button
                    key={r.id}
                    type="button"
                    role="radio"
                    aria-checked={on}
                    onClick={() => setPicture({ quality: r.id })}
                    className={`flex items-start gap-3 rounded-xl border px-3 py-2.5 text-left ${on ? 'border-gold bg-gold/10' : 'border-card-border'}`}
                  >
                    <span aria-hidden className={`mt-1 h-4 w-4 shrink-0 rounded-full border-2 ${on ? 'border-gold bg-[radial-gradient(circle,#e0aa1e_45%,transparent_50%)]' : 'border-card-border'}`} />
                    <span>
                      <span className="block text-[14px] font-semibold">{r.title}</span>
                      <span className="block text-[12px] text-text-muted">{line}</span>
                    </span>
                  </button>
                );
              })}
            </div>
            <div className="mt-4">
              <Segmented label="Game interface" value={settings.hud} choices={HUD_CHOICES} onPick={(hud) => setPicture({ hud })} />
            </div>
            <button type="button" onClick={() => setMore(true)} className="mt-4 inline-flex h-9 items-center gap-1.5 text-[13px] font-semibold text-gold" data-testid="picture-more">
              More picture settings
              <span className="font-normal text-text-muted">{pictureSummary(settings)}</span>
            </button>
          </>
        )}
      </div>
    </div>
  );
}

/** Picture, in the player's control bar (wide screens): the settings in a panel above the button. */
export function PictureButton({ rsn, settings, state, extra }: { rsn: string; settings: PictureSettings; state: PictureState; extra?: ReactNode }) {
  const [open, setOpen] = useState(false);
  const box = useRef<HTMLDivElement>(null);
  useEffect(() => {
    if (!open) return;
    const off = (e: PointerEvent) => {
      if (box.current && !box.current.contains(e.target as Node)) setOpen(false);
    };
    const esc = (e: KeyboardEvent) => e.key === 'Escape' && setOpen(false);
    window.addEventListener('pointerdown', off);
    window.addEventListener('keydown', esc);
    return () => {
      window.removeEventListener('pointerdown', off);
      window.removeEventListener('keydown', esc);
    };
  }, [open]);
  const changed = pictureSummary(settings) !== 'As the player sees it';
  return (
    <div ref={box} className="relative inline-block">
      <button
        type="button"
        onClick={() => setOpen((o) => !o)}
        aria-expanded={open}
        title={pictureSummary(settings)}
        className={`inline-flex h-8 items-center gap-1.5 rounded-md border px-2.5 text-xs ${changed ? 'border-gold/50 text-gold' : 'border-card-border text-foreground/85 hover:border-gold/50 hover:text-gold'}`}
        data-testid="picture-button"
      >
        <svg viewBox="0 0 24 24" width={14} height={14} fill="none" stroke="currentColor" strokeWidth={2} strokeLinecap="round" strokeLinejoin="round" aria-hidden>
          <rect x="3" y="5" width="18" height="14" rx="2" />
          <path d="M3 15l5-5 4 4 3-3 6 6" />
        </svg>
        Picture
      </button>
      {open && (
        <div className="absolute bottom-10 right-0 z-30 max-h-[70vh] w-80 overflow-y-auto rounded-lg border border-card-border bg-card-bg p-3.5 text-left shadow-lg shadow-black/40">
          <PicturePanel rsn={rsn} settings={settings} theirTiles={state.theirTiles} onClose={() => setOpen(false)} />
          {extra}
        </div>
      )}
    </div>
  );
}
