'use client';

import type { VoiceTrackView } from './voiceStore';
import type { RecordedVoiceSource } from './studioMix';
import { voiceOn } from '@/lib/voice/voiceDropped';

/** What a loaded replay scene gives the voice: its ticks' stamps and playback times. */
interface SceneLike {
  replay: { frames: readonly (readonly unknown[])[] };
  playback: { ticks: number; tickTime(i: number): number };
}

/** A replay's recorded voice tracks (api/replays/:id/voice), or [] when it has none. */
export async function fetchClipVoice(replayId: number): Promise<VoiceTrackView[]> {
  try {
    const r = await fetch(`/api/replays/${replayId}/voice`, { cache: 'no-store' });
    if (!r.ok) return [];
    return ((await r.json()) as { tracks?: VoiceTrackView[] }).tracks ?? [];
  } catch {
    return [];
  }
}

/** The clock that places a replay's voice: each tick's stamp (epoch ms) at its playback time. */
export function sceneClock(s: SceneLike): { stamps: number[]; times: number[] } {
  const n = Math.min(s.replay.frames.length, s.playback.ticks);
  const stamps: number[] = [];
  const times: number[] = [];
  for (let i = 0; i < n; i++) {
    stamps.push(Number(s.replay.frames[i][0]));
    times.push(s.playback.tickTime(i));
  }
  return { stamps, times };
}

/** Every loaded replay's recorded voice, ready for the export's mix (lib/voice/studioMix). */
export async function loadRecordedVoice(scenes: ReadonlyMap<number, SceneLike>): Promise<Map<number, RecordedVoiceSource>> {
  const out = new Map<number, RecordedVoiceSource>();
  // Voice is dropped (lib/voice/voiceDropped): exports carry no recorded voice.
  if (!voiceOn()) return out;
  await Promise.all(
    [...scenes].map(async ([rid, s]) => {
      const tracks = await fetchClipVoice(rid);
      if (!tracks.length) return;
      out.set(rid, { tracks: tracks.map((t) => ({ id: t.id, kind: t.kind, segments: t.segments })), ...sceneClock(s), url: (trackId, seq) => `/api/voice/tracks/${trackId}/segments/${seq}?clip=${rid}` });
    }),
  );
  return out;
}
