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
import { hasSound, playerLevelsAt, playerQuietAt, readReplaySound, soundIds, type ReplaySound } from './cues';
import { armAudioUnlock, ReplayAudio, type AudioClock } from './engine';
import { followingPlayer, getSoundPrefs, resolveHeard, setPlayerSound, startFollowingPlayer, subscribeSoundPrefs, takeoverLevels, type SoundPrefs } from './prefs';
import type { Timeline } from '../actors';
import { setGameSoundRebuilt } from './context';
import { deriveSoundCues, gameSoundOff, recordedAnySound, type SeqSounds } from './derive';

export { SoundBank, AUDIO_IDX } from './bank';
export { areaFalloff, cueGain, hasSound, meAt, musicAt, playerLevelsAt, playerQuietAt, readReplaySound, readVolume, soundIds, trackStartAt, type MusicSetting, type ReplaySound, type SoundCue } from './cues';
export { armAudioUnlock, audioState, DEFAULT_MIX, laneLevel, EFFECT_SPEED_MAX, EFFECT_SPEED_MIN, ReplayAudio, sharedAudioContext, subscribeAudioState, unlockAudio, type AudioClock, type AudioMix } from './engine';
export { loopEffect, synthesizeEffect, SYNTH_RATE, type SynthPcm } from './synth';
export { parseMidi, trackToMidi, type MidiSong } from './track';
export { renderSong, type MusicPcm } from './music';
export { encodeWav, levels } from './wav';
export { actionPlays, deriveSoundCues, gameSoundOff, recordedAnySound, type ActionPlay, type SeqSounds } from './derive';
export { DEFAULT_PREFS, followingPlayer, getSoundPrefs, LANE_MAX, parsePrefs, resolveHeard, setPlayerSound, setSoundPrefs, startFollowingPlayer, subscribeSoundPrefs, takeoverLevels, type PlayerLevels, type SoundPrefs } from './prefs';

export interface ReplayAudioHandle {
  sound: ReplaySound;
  bank: SoundBank;
  engine: ReplayAudio;
  /** The game's sound was off when it was recorded: the effects are rebuilt from its animations (derive.ts). */
  rebuilt: boolean;
  /** Settles when the replay's effects and tracks have been fetched (and the first track rendered). */
  ready: Promise<void>;
  /**
   * A live stream's replay grew (lib/replay3d playback extend): reads its cues again at the new tick
   * times and fetches any new sounds; `shiftMs` of time went from the front.
   */
  extend(frames: readonly (readonly unknown[])[], shiftMs?: number): void;
  dispose(): void;
}

/**
 * Sound for a loaded replay, following `clock` (a Playback): reads its cues, fetches their groups in
 * the background (the picture never waits for them) and plays along at the page's sound settings
 * (prefs.ts), following them as they change. It starts following the player's own in-game volumes
 * (prefs.ts `follow`: muted while their sound was off) until the viewer touches a sound control, then
 * plays the viewer's sound from the levels they were hearing. Heard as the player heard it unless the
 * viewer picked otherwise (videos made from replays too). Null when the replay recorded no sound.
 */
export function startReplayAudio(
  frames: readonly (readonly unknown[])[],
  clock: AudioClock & { ticks: number; tickTime(i: number): number; timeline?(): Timeline },
  cache: ReplayCache,
): ReplayAudioHandle | null {
  const read = (f: readonly (readonly unknown[])[]) => {
    const times = Array.from({ length: clock.ticks }, (_, i) => clock.tickTime(i));
    const s = readReplaySound(f, times, cache.musicRows);
    const rebuilt = rebuildSound(f, s, clock, cache);
    return { sound: s, rebuilt };
  };
  let { sound, rebuilt } = read(frames);
  if (!hasSound(sound)) return null;
  // The first click or key press from here on lets the audio start, even before the replay made its context.
  armAudioUnlock();
  setGameSoundRebuilt(rebuilt);
  const bank = new SoundBank(cache);
  const engine = new ReplayAudio(sound, bank, clock).attach();
  // The player's game was muted (rebuilt): "as they heard it" would be silence, so full volume (while
  // following, muted, prefs.ts). Following: as they heard it. Taken over: the levels heard then, as the base
  // the viewer's lanes play over. Else the viewer's pick, as the player heard it unless they chose otherwise.
  const heard = (p: SoundPrefs) => (rebuilt ? false : followingPlayer() ? true : takeoverLevels() ? false : resolveHeard(p));
  const playerSound = (ms: number) => setPlayerSound(sound.music.length > 0, playerQuietAt(sound, ms), playerLevelsAt(sound, ms));
  const token = (followToken = {});
  startFollowingPlayer(sound.music.length > 0, playerQuietAt(sound, clock.time()), playerLevelsAt(sound, clock.time()));
  const unframe = clock.onFrame((ms) => {
    if (followToken === token) playerSound(ms);
  });
  const apply = (p: SoundPrefs) => {
    sound.heard = heard(p);
    const b = !rebuilt && sound.heard === false ? takeoverLevels() : null;
    sound.dropMuted = !!b;
    engine.setMix({ master: p.master, muted: p.muted, effects: p.effects * (b?.effects ?? 1), area: p.area * (b?.area ?? 1), music: p.music * (b?.music ?? 1), effectsMuted: p.effectsMuted, areaMuted: p.areaMuted, musicMuted: p.musicMuted });
  };
  apply(getSoundPrefs());
  const unsub = subscribeSoundPrefs(apply);
  const abort = new AbortController();
  const ids = soundIds(sound);
  const ready = bank
    .prefetch(ids, abort.signal)
    .then(async () => {
      // The track playing at the start first (ready to play the moment sound is on), not the lowest id.
      const first = sound.music.find((m) => m.track >= 0)?.track ?? ids.tracks[0];
      if (first != null) await bank.musicLater(first);
    })
    .catch(() => undefined);
  const handle: ReplayAudioHandle = {
    sound,
    bank,
    engine,
    rebuilt,
    ready,
    extend(next, shiftMs = 0) {
      ({ sound, rebuilt } = read(next));
      handle.rebuilt = rebuilt;
      setGameSoundRebuilt(rebuilt);
      engine.replaceSound(sound, shiftMs);
      if (followToken === token) playerSound(clock.time());
      apply(getSoundPrefs());
      handle.sound = sound;
      void bank.prefetch(soundIds(sound), abort.signal).catch(() => undefined);
    },
    dispose() {
      abort.abort();
      unsub();
      unframe();
      // Nothing left to follow (unless another replay took over since).
      if (followToken === token) setPlayerSound(false, false);
      engine.dispose();
      setGameSoundRebuilt(false);
    },
  };
  return handle;
}

/** The replay whose player the sound follows: the one opened last. */
let followToken: object | null = null;

/** A seq's sounds from the cache (null when it has none or can't be read), kept per cache. */
const seqSoundCache = new WeakMap<object, Map<number, SeqSounds | null>>();
export function seqSoundsOf(cache: ReplayCache, id: number): SeqSounds | null {
  let m = seqSoundCache.get(cache);
  if (!m) seqSoundCache.set(cache, (m = new Map()));
  if (m.has(id)) return m.get(id)!;
  let out: SeqSounds | null = null;
  try {
    const seq = cache.seqTypes.load(id);
    if (seq.frameSounds?.size) {
      const lengths = seq.isSkeletalSeq() ? new Array(Math.max(1, seq.getSkeletalDuration())).fill(1) : (seq.frameLengths ?? []).map((l) => Math.max(1, l));
      if (lengths.length) out = { timing: { lengths, frameStep: seq.frameStep, maxLoops: seq.maxLoops, looping: seq.looping }, sounds: seq.frameSounds };
    }
  } catch {
    out = null;
  }
  m.set(id, out);
  return out;
}

/**
 * When the tape recorded no sound events and the player's game sound was off (or no settings were
 * recorded), the effects are rebuilt from the animations (derive.ts) into `sound`. True when it was.
 */
function rebuildSound(frames: readonly (readonly unknown[])[], sound: ReplaySound, clock: { timeline?(): Timeline }, cache: ReplayCache): boolean {
  if (!clock.timeline || recordedAnySound(frames)) return false;
  if (sound.music.length && !gameSoundOff(sound.music)) return false;
  try {
    sound.cues = deriveSoundCues(clock.timeline(), (id) => seqSoundsOf(cache, id));
  } catch {
    return false;
  }
  return true;
}

/**
 * Fetches a replay's sounds (startReplayAudio's groups) and renders them ahead, into the banks' shared
 * effects and tracks: started with the replay's own game data, so the sound is ready when the
 * picture is (else it was fetched only once the scene was up, and the first seconds were silent), and
 * run for the stretches a session warms ahead. `render`: also synthesise the effects and render the
 * first track (a slice at a time). Failures are swallowed (those sounds stay silent).
 */
export async function prefetchReplaySound(
  frames: readonly (readonly unknown[])[],
  cache: ReplayCache & { musicLoaded?: Promise<void> },
  signal?: AbortSignal,
  opts: { render?: boolean } = {},
): Promise<void> {
  try {
    await cache.musicLoaded;
    const t0 = Number(frames[0]?.[0] ?? 0);
    const sound = readReplaySound(
      frames,
      frames.map((f) => Number(f[0]) - t0),
      cache.musicRows,
    );
    if (!hasSound(sound)) return;
    const bank = new SoundBank(cache);
    const ids = soundIds(sound);
    await bank.prefetch(ids, signal);
    if (!opts.render) return;
    for (let i = 0; i < ids.effects.length; i++) {
      signal?.throwIfAborted();
      bank.effect(ids.effects[i]);
      // A frame between every few (each is a short synthesis).
      if (i % 8 === 7) await new Promise((r) => setTimeout(r, 0));
    }
    const first = sound.music.find((m) => m.track >= 0)?.track ?? ids.tracks[0];
    if (first != null) await bank.musicLater(first);
  } catch {
    // silent
  }
}
