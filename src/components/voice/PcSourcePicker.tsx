'use client';

import { useState } from 'react';

import Radio from '@/components/Radio';
import Select from '@/components/Select';
import { muteGameTip, pcHowTo, type InputOption, type PcMode, type PcModeOption, type VoicePlatform } from '@/lib/voice/pcSource';

/**
 * Where the voice page's PC audio comes from (lib/voice/pcSource): the ways that work on this system
 * and browser, the input list when an input is the way, a short "how to" for the system, and the note
 * about the game's sound playing twice. Drawn only; the page opens the streams.
 */
export default function PcSourcePicker({
  platform,
  modes,
  mode,
  onMode,
  inputs,
  deviceId,
  onDevice,
  warning,
}: {
  platform: VoicePlatform;
  modes: PcModeOption[];
  mode: PcMode;
  onMode: (m: PcMode) => void;
  inputs: InputOption[];
  deviceId: string | null;
  onDevice: (id: string) => void;
  /** Something went wrong with the source in use (the input went away). */
  warning: string | null;
}) {
  const [tipOpen, setTipOpen] = useState(false);
  const current = modes.find((m) => m.mode === mode) ?? modes[0];
  const noNames = inputs.length > 0 && inputs.every((o) => /^Input \d+$/.test(o.label));
  const hasSystem = inputs.some((o) => o.kind !== 'input');
  const howTo = pcHowTo(platform);

  return (
    <div className="mt-3 grid gap-3" data-testid="pc-source">
      <div className="rounded-lg border border-card-border-soft bg-brown-light/60 p-3">
        <p className="text-xs font-semibold uppercase tracking-wide text-text-dim">How to get your PC sound</p>
        <ul className="mt-1.5 grid gap-1 text-sm text-text-muted" data-testid="pc-howto">
          {howTo.map((l) => (
            <li key={l}>{l}</li>
          ))}
        </ul>
      </div>

      {modes.length > 1 && (
        <fieldset className="grid gap-2" data-testid="pc-modes">
          <legend className="mb-1 text-xs font-semibold uppercase tracking-wide text-text-dim">Source</legend>
          {modes.map((m) => (
            <label key={m.mode} className="flex cursor-pointer gap-2.5 text-sm">
              <Radio name="pc-mode" checked={mode === m.mode} onChange={() => onMode(m.mode)} data-testid={`pc-mode-${m.mode}`} />
              <span>
                <span className={mode === m.mode ? 'text-foreground' : 'text-text-muted'}>{m.label}</span>
                {mode === m.mode && <span className="block text-xs text-text-dim">{m.note}</span>}
              </span>
            </label>
          ))}
        </fieldset>
      )}
      {modes.length === 1 && current && <p className="text-xs text-text-dim">{current.note}</p>}

      {mode === 'device' && (
        <div className="grid gap-1.5" data-testid="pc-inputs">
          {inputs.length ? (
            <Select
              value={deviceId ?? ''}
              onChange={onDevice}
              ariaLabel="PC sound input"
              placeholder="Choose an input"
              options={inputs.map((o) => ({ value: o.value, label: o.label, dot: o.kind !== 'input' ? 'var(--gold)' : undefined }))}
            />
          ) : (
            <p className="text-sm text-text-muted">No audio inputs found.</p>
          )}
          {noNames && <p className="text-xs text-text-dim">Allow the mic in the address bar and the inputs show their names.</p>}
          {!noNames && inputs.length > 0 && !hasSystem && platform.os === 'linux' && (
            <p className="text-xs text-gold">No &ldquo;Monitor of&rdquo; input is listed. Check your sound settings show monitor sources.</p>
          )}
          {!noNames && inputs.length > 0 && !hasSystem && platform.os === 'mac' && (
            <p className="text-xs text-text-dim">No loopback device is listed yet. Install one and it appears here.</p>
          )}
        </div>
      )}
      {mode === 'screen' && (
        <p className="rounded border border-gold/40 bg-gold/10 px-2.5 py-1.5 text-xs text-gold" data-testid="pc-screen-warning">
          Share your entire screen. A window or a tab carries no system sound. The picture is dropped at once and only the sound is kept.
        </p>
      )}
      {mode === 'tab' && <p className="text-xs text-text-dim">Only that tab&rsquo;s sound is shared, not the game client, your music app or your call.</p>}

      {warning && (
        <p className="rounded border border-accent-red/50 bg-accent-red/10 px-2.5 py-1.5 text-sm text-accent-red" data-testid="pc-warning" role="alert">
          {warning}
        </p>
      )}

      <div className="text-xs text-text-dim" data-testid="pc-double-sound">
        <p>Replays and streams already play the game&rsquo;s own sounds, so game sound in this track plays twice.</p>
        <button type="button" onClick={() => setTipOpen((v) => !v)} aria-expanded={tipOpen} className="mt-1 font-semibold text-text-muted hover:text-gold">
          {tipOpen ? 'Hide tip' : 'Mute the game in this track'}
        </button>
        {tipOpen && (
          <p className="mt-1">
            {muteGameTip(platform.os)} Viewers can also turn the PC track down on their side.
          </p>
        )}
      </div>
    </div>
  );
}
