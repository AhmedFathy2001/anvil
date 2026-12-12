'use client';

import { useEffect, useRef, useState } from 'react';

import { clanFetch } from '@/lib/clanFetch';
import { sharedAudioContext } from '@/lib/replay3d/audio/context';
import { startLiveVoice, type LiveVoiceState } from '@/lib/voice/liveVoice';
import { VoicePlayer, VoiceTrackPlayer, type VoiceClock } from '@/lib/voice/voicePlayer';
import type { VoiceTrackView } from '@/lib/voice/voiceStore';
import type { VoiceTrackKind } from '@/lib/voice/voiceRules';

import type { MixerVoiceTrack } from './TrackMixer';

/**
 * The small hooks a player page needs for voice (the viewer itself is untouched): give it the tape
 * time on screen and it plays the voice tracks with it. `clock` is read every frame through a ref,
 * so it may be a fresh closure each render.
 */
function usePlayer(clock: VoiceClock, opts?: { driftMs?: number }): VoicePlayer | null {
  const ref = useRef(clock);
  useEffect(() => {
    ref.current = clock;
  });
  const [player, setPlayer] = useState<VoicePlayer | null>(null);
  const drift = opts?.driftMs;
  useEffect(() => {
    const p = new VoicePlayer({ tapeMs: () => ref.current.tapeMs(), playing: () => ref.current.playing(), speed: () => ref.current.speed() }, { driftMs: drift }).attach();
    // The player is made here and handed out: it holds an audio graph that only exists in the browser.
    setPlayer(p);
    return () => p.dispose();
  }, [drift]);
  return player;
}

/** A live stream's voice (lib/voice/liveVoice) with the watch page's picture. */
export function useLiveVoice(streamKey: string, clock: VoiceClock): { tracks: MixerVoiceTrack[]; status: LiveVoiceState['status'] } {
  // The live picture speeds up a little to catch up: a looser hold before the voice is placed again.
  const player = usePlayer(clock, { driftMs: 250 });
  const [state, setState] = useState<LiveVoiceState>({ status: 'connecting', tracks: [] });
  useEffect(() => {
    if (!player) return;
    return startLiveVoice(streamKey, player, sharedAudioContext, setState);
  }, [player, streamKey]);
  return { tracks: state.tracks.map((t) => ({ kind: t.kind, label: t.label, mutedByStreamer: t.mutedByStreamer })), status: state.status };
}

export type RecordedSource = { sessionId: number } | { clipId: number };

/**
 * A recorded session's or a clip's voice tracks (api/replays/sessions/:id/voice, api/replays/:id/voice),
 * played with the picture. Several tracks of one kind (the page reloaded, a reconnect) play as one.
 */
export function useRecordedVoice(source: RecordedSource | null, clock: VoiceClock): { tracks: MixerVoiceTrack[]; trackIds: Partial<Record<VoiceTrackKind, number>>; reload: () => void } {
  const player = usePlayer(clock);
  const [tracks, setTracks] = useState<VoiceTrackView[]>([]);
  const [n, setN] = useState(0);
  const key = source ? ('sessionId' in source ? `s${source.sessionId}` : `c${source.clipId}`) : null;
  useEffect(() => {
    if (!player || !key) return;
    let gone = false;
    const id = Number(key.slice(1));
    const session = key[0] === 's';
    void clanFetch(session ? `/api/replays/sessions/${id}/voice` : `/api/replays/${id}/voice`, { cache: 'no-store' })
      .then((r) => (r.ok ? r.json() : { tracks: [] }))
      .then((body: { tracks?: VoiceTrackView[] }) => {
        if (gone) return;
        const list = body.tracks ?? [];
        setTracks(list);
        for (const k of [...player.tracks.keys()]) if (k.startsWith('rec:')) player.remove(k);
        for (const t of list) {
          player.add(
            new VoiceTrackPlayer({
              key: `rec:${t.id}`,
              kind: t.kind,
              label: t.label,
              segments: t.segments,
              fetchUrl: (seq) => `/api/voice/tracks/${t.id}/segments/${seq}?${session ? 'session' : 'clip'}=${id}`,
            }),
          );
        }
      })
      .catch(() => undefined);
    return () => {
      gone = true;
    };
  }, [player, key, n]);
  const kinds = [...new Set(tracks.map((t) => t.kind))];
  const trackIds: Partial<Record<VoiceTrackKind, number>> = {};
  for (const t of tracks) trackIds[t.kind] ??= t.id;
  return { tracks: kinds.map((k) => ({ kind: k, label: tracks.find((t) => t.kind === k)!.label })), trackIds, reload: () => setN((x) => x + 1) };
}
