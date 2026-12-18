/**
 * Plays a replay's sound live with Web Audio, following its playback clock (the viewer, the session
 * player and the studio preview all drive one of these from their Playback):
 *
 *   - Sound effects start at their tick's time plus their delay, scheduled a little ahead on the
 *     audio clock. Area sounds are heard only within range of the recording player when they start
 *     (the client drops them otherwise) and get louder or quieter as the player moves, each frame.
 *   - Seeking, scrubbing, pausing or changing speed stops every sound; when playing again, sounds that
 *     would still be ringing at that moment restart from the right point inside them.
 *   - Speed: sound effects play faster or slower with the replay, pitch and all (a tape), between
 *     0.25x and 4x; outside that they're skipped. Music never changes pitch: it plays at its own pace
 *     from where the replay's moment puts it in the track (re-placed on every seek and track change).
 *   - Music fades out and the next track fades in on a track change, and loops like the game's.
 *   - The recorded volume settings scale each kind of sound; a master volume and mute (the page's
 *     controls) and per-kind lane volumes scale the lot.
 *
 * Browsers only start audio after a click or key press: until then nothing is scheduled, and the
 * first press anywhere on the page lets it start (from the right moment). Sound turned on (or let go
 * by the browser) part-way places everything afresh from the clock's moment: effects already under
 * way restart part-way, the music from where the moment puts it in its track.
 */
import type { SoundBank } from './bank';
import { areaFalloff, cueGain, meAt, musicAt, trackStartAt, type ReplaySound, type SoundCue } from './cues';
import { sharedAudioContext } from './context';
import { loopEffect } from './synth';

export { armAudioUnlock, audioState, sharedAudioContext, subscribeAudioState, unlockAudio } from './context';

export interface AudioClock {
  time(): number;
  playing(): boolean;
  speed(): number;
  onFrame(cb: (ms: number) => void): () => void;
}

export interface AudioMix {
  /** 0..1 */
  master: number;
  muted: boolean;
  /** Lane volumes, 0..1.5: sound effects, area (ambient) sounds, music. Each lane is its own track. */
  effects: number;
  area: number;
  music: number;
  /** Each lane's own mute (its volume kept for when it comes back). */
  effectsMuted: boolean;
  areaMuted: boolean;
  musicMuted: boolean;
}

export const DEFAULT_MIX: AudioMix = { master: 0.8, muted: false, effects: 1, area: 1, music: 0.6, effectsMuted: false, areaMuted: false, musicMuted: false };

/** A lane's level with its mute. */
export const laneLevel = (m: AudioMix, lane: 'effects' | 'area' | 'music'): number => (m[`${lane}Muted`] ? 0 : m[lane]);

/** Sound effects are scheduled this far ahead of the clock (replay ms at 1x). */
const LOOKAHEAD_MS = 250;
/** A clock that lands further than this from where it should be has been moved (seek, scrub). */
const JUMP_MS = 300;
/** Effects play between these speeds; outside them they're skipped. */
export const EFFECT_SPEED_MIN = 0.25;
export const EFFECT_SPEED_MAX = 4;
/** Music crossfade on a track change, seconds. */
const FADE_S = 1;
/** Most effects sounding at once (the oldest is cut). */
const VOICES_MAX = 48;
/** Effects that started up to this long ago are restarted part-way on a resync (the longest a looped one is made). */
const RESUME_BACK_MS = 30_000;

interface Voice {
  cue: SoundCue;
  src: AudioBufferSourceNode;
  gain: GainNode;
  /** Audio-clock time it starts at, and stops by. */
  when: number;
  end: number;
  /** Its cue's place in the cue list. */
  index: number;
}

interface MusicVoice {
  track: number;
  src: AudioBufferSourceNode;
  gain: GainNode;
}

/** Index of the first cue at or after `ms` (cues are sorted by `at`). */
function firstCueFrom(cues: readonly SoundCue[], ms: number): number {
  let lo = 0;
  let hi = cues.length;
  while (lo < hi) {
    const mid = (lo + hi) >> 1;
    if (cues[mid].at < ms) lo = mid + 1;
    else hi = mid;
  }
  return lo;
}

export class ReplayAudio {
  private ctx: AudioContext | null = null;
  private master: GainNode | null = null;
  private fxBus: GainNode | null = null;
  /** Area (ambient) sounds: their own lane, so they can be balanced apart from the effects. */
  private areaBus: GainNode | null = null;
  private musicBus: GainNode | null = null;
  private voices: Voice[] = [];
  private next = 0;
  private lastMs = 0;
  private lastWall = 0;
  private lastSpeed = 1;
  private running = false;
  private resync = true;
  /** A track finished rendering: place the music again without touching the effects. */
  private musicDirty = false;
  private musicVoice: MusicVoice | null = null;
  private buffers = new Map<string, AudioBuffer | null>();
  private musicBuffers = new Map<number, AudioBuffer>();
  private unsubscribe: (() => void) | null = null;
  private mix: AudioMix = { ...DEFAULT_MIX };
  private disposed = false;
  private onState: (() => void) | null = null;
  /** Tracks whose rendering this engine waits on (asked once, not every frame). */
  private musicAsked = new Set<number>();

  /** How far effects have been scheduled (replay ms). */
  private horizon = 0;

  constructor(
    public sound: ReplaySound,
    readonly bank: SoundBank,
    private readonly clock: AudioClock,
  ) {}

  /** Starts following the clock (every drawn frame). */
  attach(): this {
    this.unsubscribe ??= this.clock.onFrame((ms) => this.update(ms));
    return this;
  }

  setMix(m: Partial<AudioMix>): void {
    const wasSilent = this.silent();
    this.mix = { ...this.mix, ...m };
    if (this.master) this.master.gain.value = this.mix.muted ? 0 : this.mix.master;
    if (this.fxBus) this.fxBus.gain.value = laneLevel(this.mix, 'effects');
    if (this.areaBus) this.areaBus.gain.value = laneLevel(this.mix, 'area');
    if (this.musicBus) this.musicBus.gain.value = laneLevel(this.mix, 'music');
    if (wasSilent && !this.silent()) this.resync = true;
  }

  getMix(): AudioMix {
    return { ...this.mix };
  }

  private silent(): boolean {
    return this.mix.muted || this.mix.master <= 0;
  }

  private ensure(): AudioContext | null {
    if (this.ctx) return this.ctx;
    const ctx = sharedAudioContext();
    if (!ctx) return null;
    this.ctx = ctx;
    // Let go by the browser (a click after a reload) or held back again: placed afresh from the clock's moment.
    this.onState = () => {
      this.resync = true;
    };
    ctx.addEventListener('statechange', this.onState);
    this.master = ctx.createGain();
    this.master.gain.value = this.mix.muted ? 0 : this.mix.master;
    this.master.connect(ctx.destination);
    this.fxBus = ctx.createGain();
    this.fxBus.gain.value = laneLevel(this.mix, 'effects');
    this.fxBus.connect(this.master);
    this.areaBus = ctx.createGain();
    this.areaBus.gain.value = laneLevel(this.mix, 'area');
    this.areaBus.connect(this.master);
    this.musicBus = ctx.createGain();
    this.musicBus.gain.value = laneLevel(this.mix, 'music');
    this.musicBus.connect(this.master);
    return ctx;
  }

  /** Called with the clock's time each drawn frame. */
  update(ms: number): void {
    if (this.disposed) return;
    const playing = this.clock.playing();
    const speed = this.clock.speed();
    const nowWall = performance.now();
    if (!playing || (this.silent() && !this.ctx)) {
      if (this.running) this.stopAll();
      this.running = false;
      this.resync = true;
      this.lastMs = ms;
      return;
    }
    const ctx = this.ensure();
    if (!ctx) return;
    if (ctx.state !== 'running') {
      // Waiting for the first click or key press: start from the right moment once it comes.
      if (ctx.state === 'suspended') void ctx.resume().catch(() => {});
      this.resync = true;
      this.lastMs = ms;
      return;
    }
    const expected = this.lastMs + (nowWall - this.lastWall) * this.lastSpeed;
    if (this.resync || !this.running || Math.abs(ms - expected) > JUMP_MS || ms < this.lastMs - 1) {
      this.stopEffects();
      this.resumeAt(ms, speed);
      this.resync = false;
      this.syncMusic(ms, true);
    } else {
      if (speed !== this.lastSpeed) this.retime(speed);
      this.syncMusic(ms, this.musicDirty);
    }
    this.musicDirty = false;
    this.running = true;
    this.schedule(ms, speed);
    this.updateAreas(ms);
    this.lastMs = ms;
    this.lastWall = nowWall;
    this.lastSpeed = speed;
  }

  private effectsAllowed(speed: number): boolean {
    return speed >= EFFECT_SPEED_MIN && speed <= EFFECT_SPEED_MAX;
  }

  /** The sound's buffer for a cue (rendered and looped once per id and count), or null. */
  private bufferFor(cue: SoundCue): AudioBuffer | null {
    const key = `${cue.id}:${cue.loops}`;
    if (this.buffers.has(key)) return this.buffers.get(key)!;
    const pcm = this.bank.effect(cue.id);
    if (!pcm || !this.ctx) {
      // Not fetched (or broken): try again later only if it may still arrive.
      return null;
    }
    const samples = loopEffect(pcm, cue.loops);
    const buf = this.ctx.createBuffer(1, Math.max(1, samples.length), pcm.rate);
    buf.copyToChannel(samples as Float32Array<ArrayBuffer>, 0);
    this.buffers.set(key, buf);
    return buf;
  }

  private cueGain(cue: SoundCue, ms: number): number {
    return cueGain(this.sound, cue, ms);
  }

  /**
   * The speed changed without a jump (a slow-motion ramp, the speed buttons): sounding effects carry
   * on at the new rate, ones scheduled but not yet started are scheduled again for it.
   */
  private retime(speed: number): void {
    const ctx = this.ctx;
    if (!ctx) return;
    if (!this.effectsAllowed(speed)) {
      this.stopEffects();
      return;
    }
    const now = ctx.currentTime;
    for (const v of [...this.voices]) {
      if (v.when > now) {
        this.next = Math.min(this.next, v.index);
        this.stopVoice(v);
      } else {
        v.src.playbackRate.setValueAtTime(speed, now);
        v.end = now + (v.end - now) * (this.lastSpeed / speed);
      }
    }
  }

  private startVoice(cue: SoundCue, when: number, offsetS: number, speed: number, index: number): void {
    const ctx = this.ctx;
    if (!ctx || !this.fxBus || !this.areaBus) return;
    // The client drops an area sound the player is out of range of when it starts.
    if (cue.area && areaFalloff(cue.area, meAt(this.sound, cue.at)) <= 0) return;
    const buf = this.bufferFor(cue);
    if (!buf || offsetS >= buf.duration) return;
    const src = ctx.createBufferSource();
    src.buffer = buf;
    src.playbackRate.value = speed;
    const gain = ctx.createGain();
    gain.gain.value = this.cueGain(cue, Math.max(cue.at, this.lastMs));
    src.connect(gain).connect(cue.area ? this.areaBus : this.fxBus);
    src.start(when, offsetS);
    const voice: Voice = { cue, src, gain, when, end: when + (buf.duration - offsetS) / speed, index };
    src.onended = () => {
      gain.disconnect();
      const i = this.voices.indexOf(voice);
      if (i >= 0) this.voices.splice(i, 1);
    };
    this.voices.push(voice);
    if (this.voices.length > VOICES_MAX) this.stopVoice(this.voices[0]);
  }

  /** After a jump: sounds already under way at `ms` restart part-way; later ones are scheduled from there. */
  private resumeAt(ms: number, speed: number): void {
    const cues = this.sound.cues;
    this.next = firstCueFrom(cues, ms);
    if (!this.effectsAllowed(speed) || !this.ctx) return;
    const now = this.ctx.currentTime;
    for (let i = firstCueFrom(cues, ms - RESUME_BACK_MS); i < this.next; i++) {
      const cue = cues[i];
      const buf = this.bufferFor(cue);
      if (!buf) continue;
      const into = (ms - cue.at) / 1000;
      if (into < buf.duration) this.startVoice(cue, now, into, speed, i);
    }
  }

  private schedule(ms: number, speed: number): void {
    const ctx = this.ctx;
    if (!ctx) return;
    const cues = this.sound.cues;
    const horizon = ms + LOOKAHEAD_MS * Math.max(1, speed);
    this.horizon = horizon;
    const allowed = this.effectsAllowed(speed);
    while (this.next < cues.length && cues[this.next].at < horizon) {
      const index = this.next++;
      const cue = cues[index];
      if (!allowed) continue;
      const when = ctx.currentTime + Math.max(0, (cue.at - ms) / 1000 / speed);
      this.startVoice(cue, when, 0, speed, index);
    }
  }

  /** Area sounds follow the player's distance; the recorded volume settings follow the clock. */
  private updateAreas(ms: number): void {
    const ctx = this.ctx;
    if (!ctx) return;
    for (const v of this.voices) {
      if (v.end < ctx.currentTime) continue;
      const g = this.cueGain(v.cue, Math.max(ms, v.cue.at));
      if (Math.abs(v.gain.gain.value - g) > 0.005) v.gain.gain.setTargetAtTime(g, ctx.currentTime, 0.05);
    }
  }

  private musicBuffer(track: number): AudioBuffer | null {
    const have = this.musicBuffers.get(track);
    if (have) return have;
    const pcm = this.bank.musicReady(track);
    if (!pcm) {
      if (!this.musicAsked.has(track)) {
        this.musicAsked.add(track);
        void this.bank.musicLater(track).then((p) => {
          this.musicAsked.delete(track);
          if (p && !this.disposed) this.musicDirty = true;
        });
      }
      return null;
    }
    if (!this.ctx) return null;
    const buf = this.ctx.createBuffer(2, pcm.left.length, pcm.rate);
    buf.copyToChannel(pcm.left as Float32Array<ArrayBuffer>, 0);
    buf.copyToChannel(pcm.right as Float32Array<ArrayBuffer>, 1);
    this.musicBuffers.set(track, buf);
    return buf;
  }

  /** Keeps the right track playing from the right place (re-placed when `jumped`), at the recorded music volume. */
  private syncMusic(ms: number, jumped: boolean): void {
    const ctx = this.ctx;
    if (!ctx || !this.musicBus) return;
    const set = musicAt(this.sound, ms);
    const cur = this.musicVoice;
    if (set.track < 0 || set.music <= 0) {
      if (cur) this.fadeOutMusic(cur, jumped ? 0.05 : FADE_S);
      return;
    }
    if (cur && cur.track === set.track && !jumped) {
      if (Math.abs(cur.gain.gain.value - set.music) > 0.005) cur.gain.gain.setTargetAtTime(set.music, ctx.currentTime, 0.1);
      return;
    }
    const buf = this.musicBuffer(set.track);
    if (!buf) return;
    if (cur) this.fadeOutMusic(cur, jumped ? 0.05 : FADE_S);
    const src = ctx.createBufferSource();
    src.buffer = buf;
    src.loop = true;
    const gain = ctx.createGain();
    const now = ctx.currentTime;
    const fade = jumped ? 0.05 : FADE_S;
    gain.gain.setValueAtTime(0, now);
    gain.gain.linearRampToValueAtTime(set.music, now + fade);
    src.connect(gain).connect(this.musicBus);
    const offset = ((ms - trackStartAt(this.sound, ms)) / 1000) % buf.duration;
    src.start(now, Math.max(0, offset));
    this.musicVoice = { track: set.track, src, gain };
  }

  private fadeOutMusic(v: MusicVoice, seconds: number): void {
    const ctx = this.ctx;
    if (!ctx) return;
    const now = ctx.currentTime;
    v.gain.gain.cancelScheduledValues(now);
    v.gain.gain.setValueAtTime(v.gain.gain.value, now);
    v.gain.gain.linearRampToValueAtTime(0, now + seconds);
    try {
      v.src.stop(now + seconds + 0.02);
    } catch {
      // Already stopped.
    }
    v.src.onended = () => v.gain.disconnect();
    if (this.musicVoice === v) this.musicVoice = null;
  }

  private stopVoice(v: Voice): void {
    try {
      v.src.stop();
    } catch {
      // Not started or already stopped.
    }
    v.gain.disconnect();
    const i = this.voices.indexOf(v);
    if (i >= 0) this.voices.splice(i, 1);
  }

  private stopEffects(): void {
    for (const v of [...this.voices]) this.stopVoice(v);
  }

  private stopAll(): void {
    this.stopEffects();
    if (this.musicVoice) this.fadeOutMusic(this.musicVoice, 0.05);
  }

  /**
   * A live stream's replay grew (and lost `shiftMs` of its oldest time from the front): the cues are
   * read again, sounds already playing carry on and scheduling goes on from where it had reached.
   */
  replaceSound(sound: ReplaySound, shiftMs = 0): void {
    sound.heard = this.sound.heard;
    sound.dropMuted = this.sound.dropMuted;
    this.sound = sound;
    this.lastMs -= shiftMs;
    this.horizon -= shiftMs;
    this.next = firstCueFrom(sound.cues, this.horizon);
  }

  dispose(): void {
    this.disposed = true;
    this.unsubscribe?.();
    this.unsubscribe = null;
    this.stopAll();
    if (this.onState) this.ctx?.removeEventListener('statechange', this.onState);
    this.master?.disconnect();
    this.buffers.clear();
    this.musicBuffers.clear();
  }
}
