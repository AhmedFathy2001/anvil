'use client';

import { useEffect, useMemo, useRef, useState } from 'react';

import type { ViewerScene } from '@/components/Replay3DViewer';
import type { Clock } from '@/components/studio/clock';
import { getSoundPrefs } from '@/lib/replay3d/audio/prefs';
import { buildTimeMap, sceneAt } from '@/lib/studio/effects';
import { sequenceAt, type Segment } from '@/lib/studio/sequence';
import { fetchClipVoice, sceneClock } from '@/lib/voice/studioVoice';
import { VoicePlayer, VoiceTrackPlayer } from '@/lib/voice/voicePlayer';
import { epochOfScene, GAME_TRACK_KINDS, levelOf, rangeGainAt, type TrackSettings, type VoiceTrackKind } from '@/lib/voice/voiceRules';
import type { VoiceTrackView } from '@/lib/voice/voiceStore';

import { studioSetting } from './StudioTracks';

/**
 * The studio preview's per-track sound: the recorded voice of each replay in the video played with
 * the picture (only while that replay's segment is on, at normal speed), and every track, the game's
 * lanes too, at the studio's own settings: volume, mute and silenced stretches at the playhead. What
 * the export will mix (lib/voice/studioMix), heard while editing. Returns the voice kinds present.
 */
export function useStudioVoice(o: { segs: readonly Segment[]; lengths: readonly number[]; scenes: ReadonlyMap<number, ViewerScene>; clock: Clock; playing: boolean; speed: number; settings: TrackSettings | undefined; enabled: boolean }): VoiceTrackKind[] {
  const live = useRef(o);
  useEffect(() => {
    live.current = o;
  });
  const replayIds = useMemo(() => [...new Set(o.segs.map((s) => s.replayId))].sort((a, b) => a - b).join(','), [o.segs]);
  const [voice, setVoice] = useState<Map<number, VoiceTrackView[]>>(() => new Map());
  useEffect(() => {
    if (!o.enabled || !replayIds) return;
    let gone = false;
    const ids = replayIds.split(',').map(Number);
    void Promise.all(ids.map(async (rid) => [rid, await fetchClipVoice(rid)] as const)).then((all) => {
      if (!gone) setVoice(new Map(all.filter(([, t]) => t.length)));
    });
    return () => {
      gone = true;
    };
  }, [replayIds, o.enabled]);

  // Where the playhead is: which replay, and its tape time (epoch ms) and speed there.
  const at = useRef<{ rid: number | null; tape: number | null; rate: number }>({ rid: null, tape: null, rate: 1 });
  const maps = useMemo(() => o.segs.map((s) => buildTimeMap(s)), [o.segs]);
  const mapsRef = useRef(maps);
  useEffect(() => {
    mapsRef.current = maps;
  });
  const clocks = useRef(new WeakMap<ViewerScene, { stamps: number[]; times: number[] }>());
  const read = () => {
    const c = live.current;
    if (!c.segs.length) return { rid: null, tape: null, rate: 1 };
    const m = sequenceAt(c.lengths, c.segs, c.clock.get());
    const seg = c.segs[m.index];
    const map = mapsRef.current[m.index];
    const scene = seg ? c.scenes.get(seg.replayId) : undefined;
    if (!seg || !map || !scene) return { rid: null, tape: null, rate: 1 };
    let sc = clocks.current.get(scene);
    if (!sc || sc.stamps.length < scene.playback.ticks) {
      sc = sceneClock(scene);
      clocks.current.set(scene, sc);
    }
    const { sceneMs } = sceneAt(map, m.local);
    const piece = map.pieces.find((p) => m.local >= p.out && m.local < p.out + p.len) ?? map.pieces[map.pieces.length - 1];
    return { rid: seg.replayId, tape: epochOfScene(sc.stamps, sc.times, sceneMs), rate: piece?.rate ?? 1 };
  };

  const [player, setPlayer] = useState<VoicePlayer | null>(null);
  useEffect(() => {
    if (!o.enabled) return;
    const p = new VoicePlayer({
      tapeMs: () => (at.current = read()).tape,
      playing: () => live.current.playing,
      speed: () => at.current.rate * live.current.speed,
    }).attach();
    setPlayer(p);
    return () => p.dispose();
    // `read` reads through refs; the player lives as long as the studio.
  }, [o.enabled]);

  useEffect(() => {
    if (!player) return;
    for (const k of [...player.tracks.keys()]) player.remove(k);
    for (const [rid, tracks] of voice) {
      for (const t of tracks) {
        const tp = new VoiceTrackPlayer({ key: `studio:${rid}:${t.id}`, kind: t.kind, label: t.label, segments: t.segments, fetchUrl: (seq) => `/api/voice/tracks/${t.id}/segments/${seq}?clip=${rid}` });
        // Only its own replay's segments hear it, at the studio's level for its kind at the playhead.
        tp.levelOverride = () => {
          if (at.current.rid !== rid) return 0;
          const s = studioSetting(live.current.settings, t.kind);
          return levelOf(s) * rangeGainAt(s.ranges, live.current.clock.get());
        };
        player.add(tp);
      }
    }
  }, [player, voice]);

  // The game's lanes at the studio's settings while it has any; the listener's own when it has none.
  useEffect(() => {
    if (!o.enabled) return;
    let raf = 0;
    let had = false;
    const loop = () => {
      const c = live.current;
      const own = !!c.settings && GAME_TRACK_KINDS.some((k) => c.settings?.[k]);
      if (own || had) {
        const t = c.clock.get();
        const lvl = (k: (typeof GAME_TRACK_KINDS)[number]) => {
          const s = studioSetting(c.settings, k);
          return levelOf(s) * rangeGainAt(s.ranges, t);
        };
        const p = getSoundPrefs();
        const mix = own
          ? { effects: lvl('effects'), area: lvl('area'), music: lvl('music'), effectsMuted: false, areaMuted: false, musicMuted: false }
          : { effects: p.effects, area: p.area, music: p.music, effectsMuted: p.effectsMuted, areaMuted: p.areaMuted, musicMuted: p.musicMuted };
        for (const s of c.scenes.values()) s.audio?.engine.setMix(mix);
        had = own;
      }
      raf = requestAnimationFrame(loop);
    };
    raf = requestAnimationFrame(loop);
    return () => cancelAnimationFrame(raf);
  }, [o.enabled]);

  return useMemo(() => [...new Set([...voice.values()].flat().map((t) => t.kind))], [voice]);
}
