'use client';

import { useRef } from 'react';

import type { ViewerScene } from '@/components/Replay3DViewer';
import { sceneClock } from '@/lib/voice/studioVoice';
import { epochOfScene } from '@/lib/voice/voiceRules';

import TrackMixer from './TrackMixer';
import { useRecordedVoice } from './useVoice';

/**
 * A replay's recorded voice (mic, PC audio) on its own page, when it was cut from a session that had
 * any: played with the picture, each track in the mixer with its own volume, mute and a report button.
 * Shows nothing for a replay without voice.
 */
export default function ClipVoice({ clipId, scene }: { clipId: number; scene: ViewerScene }) {
  const clock = useRef<{ stamps: number[]; times: number[] } | null>(null);
  const voice = useRecordedVoice(
    { clipId },
    {
      tapeMs: () => {
        if (!clock.current || clock.current.stamps.length < scene.playback.ticks) clock.current = sceneClock(scene);
        return epochOfScene(clock.current.stamps, clock.current.times, scene.playback.time());
      },
      playing: () => scene.playback.playing(),
      speed: () => scene.playback.speed(),
    },
  );
  if (!voice.tracks.length) return null;
  const at = () => (clock.current ? epochOfScene(clock.current.stamps, clock.current.times, scene.playback.time()) : Date.now());
  return <TrackMixer voice={voice.tracks} report={{ trackIds: voice.trackIds }} at={at} />;
}
