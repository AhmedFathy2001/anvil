'use client';

import { useEffect, useRef, useState, useSyncExternalStore } from 'react';

import { useDialog } from '@/components/Confirm';
import Slider from '@/components/Slider';
import { gameSoundRebuilt, subscribeAudioState, unlockAudio } from '@/lib/replay3d/audio/context';
import { DEFAULT_PREFS, getSoundPrefs, LANE_MAX, setSoundPrefs, subscribeSoundPrefs } from '@/lib/replay3d/audio/prefs';
import { DEFAULT_VOICE_LEVELS, getVoicePrefs, setVoicePrefs, subscribeVoicePrefs } from '@/lib/voice/voicePrefs';
import { GAME_TRACK_KINDS, TRACK_LABELS, TRACK_VOLUME_MAX, VOICE_REPORT_LABELS, VOICE_REPORT_REASONS, type GameTrackKind, type VoiceTrackKind } from '@/lib/voice/voiceRules';

import BetaTag from './BetaTag';

export interface MixerVoiceTrack {
  kind: VoiceTrackKind;
  label: string;
  /** The streamer muted it live. */
  mutedByStreamer?: boolean;
}

const gameServer = () => DEFAULT_PREFS;
const voiceServer = () => DEFAULT_VOICE_LEVELS;
const notRebuilt = () => false;

function Row({ label, volume, muted, onVolume, onMute, note, testId }: { label: string; volume: number; muted: boolean; onVolume: (v: number) => void; onMute: (m: boolean) => void; note?: string; testId: string }) {
  return (
    <div className="flex items-center gap-2 py-1.5" data-testid={testId}>
      <button
        type="button"
        onClick={() => onMute(!muted)}
        aria-pressed={muted}
        aria-label={muted ? `Unmute ${label}` : `Mute ${label}`}
        className={`h-6 w-12 shrink-0 rounded border text-[10px] font-semibold uppercase ${muted ? 'border-accent-red/50 bg-accent-red/10 text-accent-red' : 'border-card-border text-text-muted hover:text-foreground'}`}
      >
        {muted ? 'Muted' : 'On'}
      </button>
      <div className="min-w-0 flex-1">
        <p className="truncate text-xs">
          {label}
          {note && <span className="ml-1 text-text-dim">({note})</span>}
        </p>
        <Slider value={Math.round(volume * 100)} onChange={(v) => onVolume(v / 100)} min={0} max={Math.round(TRACK_VOLUME_MAX * 100)} step={5} ariaLabel={`${label} volume`} className="w-full" />
      </div>
      <span className="w-9 shrink-0 text-right text-[11px] tabular-nums text-text-muted">{Math.round(volume * 100)}%</span>
    </div>
  );
}

/**
 * Every track of what is playing, each with its own volume and mute: the game's sound effects, area
 * sounds and music, and the streamer's voice tracks (mic, PC audio). Remembered in this browser for
 * every replay and stream (lib/replay3d/audio/prefs, lib/voice/voicePrefs). `report`: where "Report
 * this audio" goes (a recorded track or a live stream), when there is voice.
 */
export default function TrackMixer({
  voice,
  report,
  align = 'right',
  game = true,
  at,
  direction = 'up',
  onDeleteVoice,
}: {
  voice: readonly MixerVoiceTrack[];
  report?: { streamKey: string } | { trackIds: Partial<Record<VoiceTrackKind, number>> } | null;
  align?: 'left' | 'right';
  game?: boolean;
  /** The tape time on screen (epoch ms), sent with a report so staff hear the right moment. */
  at?: () => number | null;
  direction?: 'up' | 'down';
  /** The owner's "Delete the voice" (the replay stays). */
  onDeleteVoice?: () => void;
}) {
  const prefs = useSyncExternalStore(subscribeSoundPrefs, getSoundPrefs, gameServer);
  const levels = useSyncExternalStore(subscribeVoicePrefs, getVoicePrefs, voiceServer);
  const rebuilt = useSyncExternalStore(subscribeAudioState, gameSoundRebuilt, notRebuilt);
  const [open, setOpen] = useState(false);
  const [sent, setSent] = useState<string | null>(null);
  const box = useRef<HTMLDivElement>(null);
  const { ask, notify } = useDialog();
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

  const gameMuted = (k: GameTrackKind) => prefs[`${k}Muted`];
  const [reporting, setReporting] = useState<VoiceTrackKind | null>(null);
  const sendReport = async (kind: VoiceTrackKind, reason: (typeof VOICE_REPORT_REASONS)[number]) => {
    if (!report) return;
    setReporting(null);
    const note = await ask({ title: `Report: ${VOICE_REPORT_LABELS[reason]}`, body: 'Anvil staff will listen to this track around this moment.', label: 'Anything staff should know (optional)', multiline: true, confirmLabel: 'Send report' });
    if (note == null) return;
    const body = { kind, reason, note: note.trim() || undefined, ...('streamKey' in report ? { streamKey: report.streamKey } : { trackId: report.trackIds[kind] }), atMs: at?.() ?? undefined };
    const res = await fetch('/api/voice/report', { method: 'POST', headers: { 'content-type': 'application/json' }, body: JSON.stringify(body) }).catch(() => null);
    const msg = res?.ok ? 'Thanks. Anvil staff will listen to it.' : (((await res?.json().catch(() => null)) as { error?: string } | null)?.error ?? 'That did not send. Try again in a moment.');
    setSent(msg);
    notify(msg, res?.ok ? 'ok' : 'error');
  };

  return (
    <div ref={box} className="relative" data-testid="track-mixer">
      <button
        type="button"
        onClick={() => {
          unlockAudio();
          setOpen((o) => !o);
        }}
        aria-expanded={open}
        className="h-7 rounded-md border border-card-border px-1.5 text-[11px] text-text-muted hover:text-foreground"
        title="Every sound track on its own"
      >
        Tracks{voice.length ? ` (${voice.length + (game ? GAME_TRACK_KINDS.length : 0)})` : ''}
      </button>
      {open && (
        <div role="dialog" aria-label="Tracks" className={`absolute ${direction === 'up' ? 'bottom-full mb-2' : 'top-full mt-2'} z-40 w-72 ${align === 'left' ? 'left-0' : 'right-0'} rounded-lg border border-card-border bg-card-bg p-3 text-xs shadow-xl`}>
          {game && (
            <>
              <p className="mb-1 text-[10px] font-semibold uppercase tracking-wider text-text-dim">Game</p>
              {GAME_TRACK_KINDS.map((k) => (
                <Row
                  key={k}
                  testId={`track-${k}`}
                  label={TRACK_LABELS[k]}
                  volume={Math.min(LANE_MAX, prefs[k])}
                  muted={gameMuted(k)}
                  onVolume={(v) => setSoundPrefs({ [k]: v })}
                  onMute={(m) => setSoundPrefs({ [`${k}Muted`]: m })}
                />
              ))}
              {rebuilt && (
                <p className="mt-1 text-[11px] leading-snug text-text-muted" data-testid="game-sound-rebuilt">
                  The player&rsquo;s game sound is off, so sounds are rebuilt from the game data.
                </p>
              )}
            </>
          )}
          {voice.length > 0 && (
            <>
              <p className="mb-1 mt-3 flex items-center gap-2 text-[10px] font-semibold uppercase tracking-wider text-text-dim">
                Voice <BetaTag />
              </p>
              {voice.map((t) => (
                <div key={t.kind}>
                  <Row
                    testId={`track-${t.kind}`}
                    label={t.label}
                    note={t.mutedByStreamer ? 'muted by the streamer' : undefined}
                    volume={levels[t.kind].volume}
                    muted={levels[t.kind].muted}
                    onVolume={(v) => setVoicePrefs(t.kind, { volume: v })}
                    onMute={(m) => setVoicePrefs(t.kind, { muted: m })}
                  />
                  {report &&
                    (reporting === t.kind ? (
                      <div className="mb-2 ml-14 flex flex-wrap gap-1">
                        {VOICE_REPORT_REASONS.map((r) => (
                          <button key={r} type="button" onClick={() => void sendReport(t.kind, r)} className="rounded border border-card-border px-1.5 py-0.5 text-[11px] text-text-muted hover:border-accent-red/50 hover:text-accent-red">
                            {VOICE_REPORT_LABELS[r]}
                          </button>
                        ))}
                        <button type="button" onClick={() => setReporting(null)} className="px-1.5 py-0.5 text-[11px] text-text-dim hover:text-foreground">
                          Cancel
                        </button>
                      </div>
                    ) : (
                      <button type="button" onClick={() => setReporting(t.kind)} className="mb-1 ml-14 text-[11px] text-text-dim hover:text-accent-red">
                        Report this audio
                      </button>
                    ))}
                </div>
              ))}
              <p className="mt-2 text-[11px] leading-snug text-text-dim">Voice plays at normal speed only.</p>
              {onDeleteVoice && (
                <button type="button" onClick={onDeleteVoice} className="mt-2 text-[11px] text-text-dim hover:text-accent-red" data-testid="voice-delete">
                  Delete the voice of this recording
                </button>
              )}
              {sent && <p className="mt-1 text-[11px] text-text-muted">{sent}</p>}
            </>
          )}
        </div>
      )}
    </div>
  );
}
