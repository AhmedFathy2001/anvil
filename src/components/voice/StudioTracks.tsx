'use client';

import { voiceOn } from '@/lib/voice/voiceDropped';
import { useEffect, useRef, useState } from 'react';

import Slider from '@/components/Slider';
import { formatClock, useClock, type Clock } from '@/components/studio/clock';
import { getSoundPrefs } from '@/lib/replay3d/audio/prefs';
import {
  addRange,
  ALL_TRACK_KINDS,
  defaultTrack,
  isVoiceKind,
  RANGE_FADE_MS,
  removeRange,
  TRACK_LABELS,
  TRACK_VOLUME_MAX,
  type TrackKind,
  type TrackSetting,
  type TrackSettings,
  type VoiceTrackKind,
} from '@/lib/voice/voiceRules';


const FADES = [0, 150, 500, 1000] as const;

/** A track's setting in the studio: its saved one, else the viewer's own lane level as a start. */
export function studioSetting(s: TrackSettings | undefined, k: TrackKind): TrackSetting {
  if (s?.[k]) return s[k]!;
  if (isVoiceKind(k)) return defaultTrack(k);
  const p = getSoundPrefs();
  return { volume: p[k], muted: p[`${k}Muted`], ranges: [] };
}

/**
 * The studio's per-track sound (saved with the sequence, used by the export): every track of the video
 * on its own (the game's sound effects, area sounds and music, and the mic and PC audio a replay was
 * recorded with), each with a volume, a mute, and stretches silenced on the video's timeline (from
 * one playhead mark to the next) with a fade at their edges. A strip under each shows its stretches.
 */
export default function StudioTracks({ clock, total, settings, onChange, voiceKinds }: { clock: Clock; total: number; settings: TrackSettings | undefined; onChange: (next: TrackSettings) => void; voiceKinds: readonly VoiceTrackKind[] }) {
  const [open, setOpen] = useState(false);
  const [marking, setMarking] = useState<{ kind: TrackKind; from: number } | null>(null);
  const box = useRef<HTMLDivElement>(null);
  const now = useClock(clock);
  useEffect(() => {
    if (!open) return;
    const away = (e: PointerEvent) => {
      if (box.current && !box.current.contains(e.target as Node)) setOpen(false);
    };
    window.addEventListener('pointerdown', away, true);
    return () => window.removeEventListener('pointerdown', away, true);
  }, [open]);

  const kinds = ALL_TRACK_KINDS.filter((k) => !isVoiceKind(k) || voiceKinds.includes(k));
  const set = (k: TrackKind, patch: Partial<TrackSetting>) => onChange({ ...(settings ?? {}), [k]: { ...studioSetting(settings, k), ...patch } });
  const fadeOf = (s: TrackSetting) => s.ranges[0]?.fadeIn ?? RANGE_FADE_MS;

  const mark = (k: TrackKind) => {
    const t = Math.round(clock.get());
    if (!marking || marking.kind !== k) return setMarking({ kind: k, from: t });
    const a = Math.min(marking.from, t);
    const b = Math.max(marking.from, t);
    setMarking(null);
    if (b - a < 100) return;
    const s = studioSetting(settings, k);
    const fade = fadeOf(s);
    set(k, { ranges: addRange(s.ranges, { from: a, to: b, fadeIn: fade, fadeOut: fade }) });
  };

  return (
    <div ref={box} className="relative" data-testid="studio-tracks">
      <button type="button" onClick={() => setOpen((o) => !o)} aria-expanded={open} className="h-7 rounded-md border border-card-border px-1.5 text-[11px] text-text-muted hover:text-foreground" title="Each sound track on its own">
        Tracks
      </button>
      {open && (
        <div role="dialog" aria-label="Tracks" className="absolute bottom-full left-0 z-40 mb-2 max-h-[70vh] w-96 overflow-y-auto rounded-lg border border-card-border bg-card-bg p-3 text-xs shadow-xl">
          <p className="mb-2 flex items-center gap-2 text-text-muted">
            Each track on its own, for this video. Saved with it and used by the export.
          </p>
          {kinds.map((k) => {
            const s = studioSetting(settings, k);
            const fade = fadeOf(s);
            const isMarking = marking?.kind === k;
            return (
              <section key={k} className="border-t border-card-border/60 py-2 first:border-0" data-testid={`studio-track-${k}`}>
                <div className="flex items-center gap-2">
                  <button
                    type="button"
                    onClick={() => set(k, { muted: !s.muted })}
                    aria-pressed={s.muted}
                    className={`h-6 w-12 shrink-0 rounded border text-[10px] font-semibold uppercase ${s.muted ? 'border-accent-red/50 bg-accent-red/10 text-accent-red' : 'border-card-border text-text-muted hover:text-foreground'}`}
                  >
                    {s.muted ? 'Muted' : 'On'}
                  </button>
                  <span className="w-24 shrink-0 truncate">{TRACK_LABELS[k]}</span>
                  <Slider value={Math.round(s.volume * 100)} onChange={(v) => set(k, { volume: v / 100 })} min={0} max={Math.round(TRACK_VOLUME_MAX * 100)} step={5} ariaLabel={`${TRACK_LABELS[k]} volume`} className="flex-1" />
                  <span className="w-9 text-right tabular-nums text-text-muted">{Math.round(s.volume * 100)}%</span>
                </div>
                {/* Where it is silenced, over the whole video, with the playhead. */}
                <div className="relative mt-2 h-2 rounded-sm bg-white/10" aria-hidden>
                  {s.ranges.map((r) => (
                    <span key={`${r.from}-${r.to}`} className="absolute inset-y-0 bg-accent-red/60" style={{ left: `${(r.from / Math.max(1, total)) * 100}%`, width: `${((r.to - r.from) / Math.max(1, total)) * 100}%` }} />
                  ))}
                  {isMarking && <span className="absolute inset-y-0 w-0.5 bg-gold" style={{ left: `${(marking!.from / Math.max(1, total)) * 100}%` }} />}
                  <span className="absolute -inset-y-0.5 w-px bg-white" style={{ left: `${(Math.min(now, total) / Math.max(1, total)) * 100}%` }} />
                </div>
                <div className="mt-1.5 flex flex-wrap items-center gap-1.5">
                  <button type="button" onClick={() => mark(k)} className={`rounded border px-1.5 py-0.5 text-[11px] ${isMarking ? 'border-gold/60 text-gold' : 'border-card-border text-text-muted hover:text-foreground'}`}>
                    {isMarking ? `Silence ${formatClock(marking!.from)} to here` : 'Silence from here'}
                  </button>
                  {s.ranges.length > 0 && (
                    <span className="inline-flex items-center gap-1 text-text-dim">
                      Fade
                      {FADES.map((f) => (
                        <button
                          key={f}
                          type="button"
                          aria-pressed={fade === f}
                          onClick={() => set(k, { ranges: s.ranges.map((r) => ({ ...r, fadeIn: f, fadeOut: f })) })}
                          className={`rounded px-1 ${fade === f ? 'bg-gold/15 text-gold' : 'hover:text-foreground'}`}
                        >
                          {f ? `${f / 1000}s` : 'none'}
                        </button>
                      ))}
                    </span>
                  )}
                </div>
                {s.ranges.length > 0 && (
                  <ul className="mt-1.5 flex flex-wrap gap-1">
                    {s.ranges.map((r) => (
                      <li key={`${r.from}-${r.to}`} className="inline-flex items-center gap-1 rounded bg-accent-red/10 px-1.5 py-0.5 text-[11px] text-accent-red">
                        {formatClock(r.from)} to {formatClock(r.to)}
                        <button type="button" aria-label="Hear this stretch again" onClick={() => set(k, { ranges: removeRange(s.ranges, r.from, r.to) })} className="text-accent-red/70 hover:text-accent-red">
                          ×
                        </button>
                      </li>
                    ))}
                  </ul>
                )}
              </section>
            );
          })}
          {voiceOn() && <p className="mt-1 text-[11px] leading-snug text-text-dim">Mic and PC audio show for replays cut from a recorded session that had voice. They play at normal speed only: slowed or sped-up stretches leave them out.</p>}
        </div>
      )}
    </div>
  );
}
