'use client';

import Switch from '@/components/Switch';
import {
  BRIGHT_CHOICES,
  COLOUR_CHOICES,
  DRAW_CHOICES,
  drawTiles,
  HUD_CHOICES,
  isDefaultPicture,
  loadedTiles,
  SIZE_CHOICES,
  type PictureSettings,
} from '@/lib/spectate/pictureRules';

import { resetPicture, setPicture } from './pictureStore';

/** A row of choices, one picked: buttons drawn by us, read as a radio group. */
export function Segmented<T extends string | number>({ label, value, choices, onPick, hint }: { label: string; value: T; choices: readonly { id: T; label: string }[]; onPick: (v: T) => void; hint?: string }) {
  return (
    <div>
      <p className="mb-1.5 text-[11px] font-semibold uppercase tracking-[0.08em] text-text-muted">{label}</p>
      <div role="radiogroup" aria-label={label} className="flex overflow-hidden rounded-lg border border-card-border">
        {choices.map((c, i) => (
          <button
            key={String(c.id)}
            type="button"
            role="radio"
            aria-checked={value === c.id}
            onClick={() => onPick(c.id)}
            className={`min-h-9 flex-1 px-1.5 text-[12.5px] ${i ? 'border-l border-card-border' : ''} ${value === c.id ? 'bg-gold/15 font-semibold text-gold' : 'text-foreground/80 hover:text-foreground'}`}
          >
            {c.label}
          </button>
        ))}
      </div>
      {hint && <p className="mt-1 text-[11.5px] text-text-dim">{hint}</p>}
    </div>
  );
}

/**
 * Picture (canvas B4): how this viewer's browser draws the game. Only for them, on this device: the
 * player's game and every other viewer stay as they are. Draw distance is capped at what the player's
 * client had loaded, so turning it up never shows scenery their client never loaded.
 */
export default function PicturePanel({ rsn, settings, theirTiles, onClose }: { rsn: string; settings: PictureSettings; theirTiles: number; onClose?: () => void }) {
  const cap = loadedTiles(theirTiles);
  const shown = drawTiles(settings.draw, theirTiles);
  return (
    <div className="flex flex-col gap-4" data-testid="picture-panel">
      <div className="flex items-start gap-2">
        <div className="min-w-0">
          <p className="text-[15px] font-semibold">Picture</p>
          <p className="mt-0.5 text-[12.5px] leading-snug text-text-muted">
            Only for you, on this device. {rsn}&rsquo;s game and every other viewer stay as they are.
          </p>
        </div>
        {onClose && (
          <button type="button" onClick={onClose} aria-label="Close picture settings" className="ml-auto inline-flex h-8 w-8 shrink-0 items-center justify-center rounded-md text-text-muted hover:text-foreground">
            <svg viewBox="0 0 24 24" width={15} height={15} fill="none" stroke="currentColor" strokeWidth={2} strokeLinecap="round" aria-hidden>
              <path d="M6 6l12 12M18 6L6 18" />
            </svg>
          </button>
        )}
      </div>
      <Segmented
        label="Draw distance"
        value={settings.draw}
        choices={DRAW_CHOICES}
        onPick={(draw) => setPicture({ draw })}
        hint={`${shown} tiles. ${rsn}’s game drew ${Math.round(theirTiles)} and had ${cap} loaded; nothing past that is shown.`}
      />
      <Segmented label="Brightness" value={settings.bright} choices={BRIGHT_CHOICES} onPick={(bright) => setPicture({ bright })} />
      <div className="flex items-start gap-3">
        <div className="min-w-0 flex-1">
          <p className="text-[13px] font-semibold">Plain</p>
          <p className="text-[12px] text-text-muted">Lower resolution, no smoothing, a short draw distance. For older laptops and phones.</p>
        </div>
        <Switch checked={settings.quality === 'plain'} onChange={(on) => setPicture({ quality: on ? 'plain' : 'auto' })}>
          <span className="sr-only">Plain</span>
        </Switch>
      </div>
      <Segmented label="Overlay colours" value={settings.colour} choices={COLOUR_CHOICES} onPick={(colour) => setPicture({ colour })} hint="Tile markers, hit splats and our overlays. The game's own colours stay." />
      <Segmented label="Interface size" value={settings.size} choices={SIZE_CHOICES} onPick={(size) => setPicture({ size })} hint="Anvil's own interface: the phone's orbs and sheet." />
      <Segmented label="Game interface" value={settings.hud} choices={HUD_CHOICES} onPick={(hud) => setPicture({ hud })} hint="Interfaces the player hides from viewers stay hidden whatever you pick." />
      <div className="flex items-center gap-3 border-t border-card-border pt-3">
        <button
          type="button"
          onClick={resetPicture}
          disabled={isDefaultPicture(settings)}
          className="inline-flex h-8 items-center rounded-md border border-card-border px-2.5 text-xs text-foreground/85 hover:border-gold/50 hover:text-gold disabled:opacity-40"
          data-testid="picture-reset"
        >
          Reset to how {rsn} sees it
        </button>
        <span className="ml-auto text-[11.5px] text-text-dim">Saved for this browser</span>
      </div>
    </div>
  );
}
