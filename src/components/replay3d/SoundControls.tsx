'use client';

import { useEffect, useRef, useState, useSyncExternalStore } from 'react';

import Slider from '@/components/Slider';
import Switch from '@/components/Switch';
import { audioState, subscribeAudioState, unlockAudio } from '@/lib/replay3d/audio/context';
import { DEFAULT_PREFS, followingPlayer, getSoundPrefs, LANE_MAX, resolveHeard, setSoundPrefs, subscribeSoundPrefs } from '@/lib/replay3d/audio/prefs';

const getServer = () => DEFAULT_PREFS;
const noAudio = () => 'none' as const;
const notFollowing = () => false;

function Speaker({ muted, size = 16 }: { muted: boolean; size?: number }) {
  return (
    <svg viewBox="0 0 24 24" width={size} height={size} fill="currentColor" aria-hidden>
      <path d="M4 9h4l5-4v14l-5-4H4z" />
      {muted ? (
        <path d="M16.3 9.7 17.7 8.3 19.5 10.1 21.3 8.3 22.7 9.7 20.9 11.5 22.7 13.3 21.3 14.7 19.5 12.9 17.7 14.7 16.3 13.3 18.1 11.5z" />
      ) : (
        <path d="M15.5 8.5a4.5 4.5 0 0 1 0 7l-1.2-1.4a2.7 2.7 0 0 0 0-4.2zm2.4-2.6a8 8 0 0 1 0 12.2l-1.2-1.4a6.2 6.2 0 0 0 0-9.4z" />
      )}
    </svg>
  );
}

/**
 * The replay's sound controls: mute and master volume, and a panel with "As the player heard it"
 * (`heardDefault`: the replay owner's choice, shown until the viewer flips it) and, with `lanes`, the
 * game sound and music volumes and whether the music goes into exported videos. One setting for the
 * whole site in this browser (lib/replay3d/audio/prefs); every playing replay follows it. Until the
 * viewer touches any of it, a replay follows its player's own in-game volumes, with a note saying so.
 */
export default function SoundControls({
  lanes = false,
  heardDefault = false,
  align = 'right',
  className = '',
}: {
  lanes?: boolean;
  heardDefault?: boolean;
  align?: 'left' | 'right';
  className?: string;
}) {
  const prefs = useSyncExternalStore(subscribeSoundPrefs, getSoundPrefs, getServer);
  // Starting at the player's own in-game volumes, until anything here is touched (audio/prefs `follow`).
  const following = useSyncExternalStore(subscribeSoundPrefs, followingPlayer, notFollowing);
  const [open, setOpen] = useState(false);
  const box = useRef<HTMLDivElement>(null);
  useEffect(() => {
    if (!open) return;
    const away = (e: PointerEvent) => {
      if (box.current && !box.current.contains(e.target as Node)) setOpen(false);
    };
    const esc = (e: KeyboardEvent) => e.key === 'Escape' && setOpen(false);
    window.addEventListener('pointerdown', away, true);
    window.addEventListener('keydown', esc);
    return () => {
      window.removeEventListener('pointerdown', away, true);
      window.removeEventListener('keydown', esc);
    };
  }, [open]);
  const state = useSyncExternalStore(subscribeAudioState, audioState, noAudio);
  const silent = prefs.muted || prefs.master <= 0;
  // On, but the browser holds the audio back until a click (after a reload): shown as off, and a click starts it.
  const held = !silent && state === 'suspended';
  const toggle = () => {
    // Inside the click: the one place the browser lets the audio start.
    unlockAudio();
    if (held) return;
    setSoundPrefs(silent ? { muted: false, master: prefs.master > 0 ? prefs.master : DEFAULT_PREFS.master } : { muted: true });
  };
  return (
    <div ref={box} className={`relative flex items-center gap-1.5 ${className}`}>
      <button
        type="button"
        onClick={toggle}
        aria-label={silent || held ? 'Turn the sound on' : 'Mute'}
        aria-pressed={silent || held}
        title={held ? 'Click to turn the sound on (the browser waits for a click)' : silent ? (following ? "Sound off, as the player's game was" : 'Sound off') : 'Sound on'}
        data-held={held || undefined}
        className={`inline-flex h-7 w-7 items-center justify-center rounded-md border hover:border-gold ${held ? 'border-gold/60' : 'border-card-border'} ${silent || held ? 'text-text-muted' : 'text-gold'}`}
      >
        <Speaker muted={silent || held} />
      </button>
      <Slider
        value={Math.round((prefs.muted ? 0 : prefs.master) * 100)}
        onChange={(v) => {
          unlockAudio();
          setSoundPrefs({ master: v / 100, muted: v === 0 });
        }}
        min={0}
        max={100}
        step={5}
        ariaLabel="Volume"
        className="w-20"
      />
      <button
        type="button"
        onClick={() => setOpen((o) => !o)}
        aria-expanded={open}
        aria-label="Sound options"
        title="Sound options"
        className="h-7 rounded-md border border-card-border px-1.5 text-[11px] text-text-muted hover:text-foreground"
      >
        {lanes ? 'Mix' : 'Sound'}
      </button>
      {open && (
        <div role="dialog" aria-label="Sound options" className={`absolute bottom-full z-30 mb-2 w-64 ${align === 'left' ? 'left-0' : 'right-0'} rounded-lg border border-card-border bg-card-bg p-3 text-xs shadow-xl`}>
          {following && (
            <p className="mb-2 text-[11px] leading-snug text-gold" data-testid="sound-following">
              Following the player&apos;s sound. Change anything here to set your own.
            </p>
          )}
          <Switch checked={following || resolveHeard(prefs, heardDefault)} onChange={(on) => setSoundPrefs({ heard: on })}>
            As the player heard it
          </Switch>
          <p className="mt-1 text-[11px] leading-snug text-text-dim">On: the music and sound volumes they had set in game. Off: every sound the replay recorded.</p>
          {lanes && (
            <>
              <p className="mb-1 mt-3 text-text-muted">Game sounds {Math.round(prefs.effects * 100)}%</p>
              <Slider value={Math.round(prefs.effects * 100)} onChange={(v) => setSoundPrefs({ effects: v / 100 })} min={0} max={LANE_MAX * 100} step={5} ariaLabel="Game sounds volume" className="w-full" />
              <p className="mb-1 mt-3 text-text-muted">Music {Math.round(prefs.music * 100)}%</p>
              <Slider value={Math.round(prefs.music * 100)} onChange={(v) => setSoundPrefs({ music: v / 100 })} min={0} max={LANE_MAX * 100} step={5} ariaLabel="Music volume" className="w-full" />
              <Switch checked={prefs.musicInExport} onChange={(on) => setSoundPrefs({ musicInExport: on })} className="mt-3">
                Music in the video
              </Switch>
              <p className="mt-2 text-[11px] leading-snug text-text-dim">
                Game sounds and music go into the video at these levels. The music is a stand-in played from the game&apos;s tracks, not the game&apos;s own instruments.
              </p>
            </>
          )}
        </div>
      )}
    </div>
  );
}
