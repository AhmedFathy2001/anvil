/**
 * Replay sound: the game's sound effects (index 4, synthesised) and music (index 6, a stand-in
 * synthesiser) played under a 3D replay, live (engine.ts) and in studio exports (lib/studio/gameAudio).
 *
 *   const audio = startReplayAudio(replay.frames, playback, cache);  // null when it recorded no sound
 *   audio?.engine.setMix({ master: 0.5, muted: false });
 *   audio?.dispose();
 */
import type { ReplayCache } from '../cache';
import { SoundBank } from './bank';
import { hasSound, readReplaySound, soundIds, type ReplaySound } from './cues';
import { ReplayAudio, type AudioClock } from './engine';
import { getSoundPrefs, resolveHeard, subscribeSoundPrefs, type SoundPrefs } from './prefs';

export { SoundBank, AUDIO_IDX } from './bank';
export { areaFalloff, cueGain, hasSound, meAt, musicAt, readReplaySound, readVolume, soundIds, trackStartAt, type MusicSetting, type ReplaySound, type SoundCue } from './cues';
export { DEFAULT_MIX, EFFECT_SPEED_MAX, EFFECT_SPEED_MIN, ReplayAudio, sharedAudioContext, type AudioClock, type AudioMix } from './engine';
export { loopEffect, synthesizeEffect, SYNTH_RATE, type SynthPcm } from './synth';
export { parseMidi, trackToMidi, type MidiSong } from './track';
export { renderSong, type MusicPcm } from './music';
export { encodeWav, levels } from './wav';
export { DEFAULT_PREFS, getSoundPrefs, LANE_MAX, parsePrefs, resolveHeard, setSoundPrefs, subscribeSoundPrefs, type SoundPrefs } from './prefs';

export interface ReplayAudioHandle {
  sound: ReplaySound;
  bank: SoundBank;
  engine: ReplayAudio;
  /** The replay's owner's choice: heard as they heard it (their in-game volumes) by default. */
  ownerHeard: boolean;
  /** Settles when the replay's effects and tracks have been fetched (and the first track rendered). */
  ready: Promise<void>;
  dispose(): void;
}

/**
 * Sound for a loaded replay, following `clock` (a Playback): reads its cues, fetches their groups in
 * the background (the picture never waits for them) and plays along at the page's sound settings
 * (prefs.ts), following them as they change. `ownerHeard`: the owner's "Sound in my replays" choice
 * (the replay JSON's `sound` is 'heard'), used unless the viewer picked for themselves. Null when the
 * replay recorded no sound.
 */
export function startReplayAudio(
  frames: readonly (readonly unknown[])[],
  clock: AudioClock & { ticks: number; tickTime(i: number): number },
  cache: ReplayCache,
  ownerHeard = false,
): ReplayAudioHandle | null {
  const times = Array.from({ length: clock.ticks }, (_, i) => clock.tickTime(i));
  const sound = readReplaySound(frames, times, cache.musicRows);
  if (!hasSound(sound)) return null;
  const bank = new SoundBank(cache);
  const engine = new ReplayAudio(sound, bank, clock).attach();
  const apply = (p: SoundPrefs) => {
    sound.heard = resolveHeard(p, ownerHeard);
    engine.setMix({ master: p.master, muted: p.muted, effects: p.effects, music: p.music });
  };
  apply(getSoundPrefs());
  const unsub = subscribeSoundPrefs(apply);
  const abort = new AbortController();
  const ids = soundIds(sound);
  const ready = bank
    .prefetch(ids, abort.signal)
    .then(async () => {
      if (ids.tracks.length) await bank.musicLater(ids.tracks[0]);
    })
    .catch(() => undefined);
  return {
    sound,
    bank,
    engine,
    ownerHeard,
    ready,
    dispose() {
      abort.abort();
      unsub();
      engine.dispose();
    },
  };
}
