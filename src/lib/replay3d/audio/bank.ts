/**
 * Sound effects and music for one replay, out of the split cache: fetches the groups a replay plays
 * (index 4 effects, index 6 tracks, and those indexes' reference tables), then decodes and renders
 * each id once and keeps the result. An id that is missing or won't decode is null (and stays null):
 * the replay plays on without it. One not fetched yet is null for now and asked for again.
 */
import { IDX, type ReplayCache } from '../cache';
import type { GroupRef } from '../flatStore';
import { renderSong, startRender, type MusicPcm } from './music';
import { synthesizeEffect, type SynthPcm } from './synth';
import { parseMidi, trackToMidi, type MidiSong } from './track';

export const AUDIO_IDX = { EFFECTS: 4, MUSIC: 6 } as const;

/** Most distinct effects a replay may fetch, and tracks (the rest stay silent). */
export const BANK_EFFECTS_MAX = 600;
export const BANK_TRACKS_MAX = 24;

/** Most of a frame's idle time music rendering takes in one go (ms), and the longest it waits for idle time. */
const MUSIC_SLICE_MS = 4;
const MUSIC_IDLE_WAIT_MS = 200;

/**
 * Rendered tracks shared by every bank on the page: the session player builds a new cache (and bank)
 * for each stretch it loads, and two at once, while the track is the same bytes. The few most recent,
 * since a long track is tens of MB of PCM.
 */
const SHARED_TRACKS_MAX = 3;
const sharedMusic = new Map<number, MusicPcm | null>();
const sharedPending = new Map<number, Promise<MusicPcm | null>>();
const keepShared = (id: number, pcm: MusicPcm | null) => {
  sharedMusic.delete(id);
  sharedMusic.set(id, pcm);
  while (sharedMusic.size > SHARED_TRACKS_MAX) sharedMusic.delete(sharedMusic.keys().next().value!);
};

/**
 * Rendered effects shared by every bank on the page likewise (each a few KB of PCM, and a stretch's
 * hundreds take a moment to synthesise): rendered while the stretch is warmed, a new stretch's bank
 * plays them at once (by id, as the tracks are).
 */
const SHARED_EFFECTS_MAX = 1200;
const sharedEffects = new Map<number, SynthPcm>();

const bytesOf = (f: { data: Int8Array }) => new Uint8Array(f.data.buffer, f.data.byteOffset, f.data.byteLength);

export class SoundBank {
  private readonly effects = new Map<number, SynthPcm | null>();
  private readonly songs = new Map<number, MidiSong | null>();
  private readonly music = new Map<number, MusicPcm | null>();
  private readonly pending = new Map<number, Promise<MusicPcm | null>>();

  constructor(readonly cache: ReplayCache) {}

  /** The groups for these ids (and the reference tables they're read through). */
  static refs(ids: { effects: readonly number[]; tracks: readonly number[] }): GroupRef[] {
    const out: GroupRef[] = [];
    const fx = ids.effects.slice(0, BANK_EFFECTS_MAX);
    const tr = ids.tracks.slice(0, BANK_TRACKS_MAX);
    if (fx.length) out.push([IDX.META, AUDIO_IDX.EFFECTS], ...fx.map((id) => [AUDIO_IDX.EFFECTS, id] as const));
    if (tr.length) out.push([IDX.META, AUDIO_IDX.MUSIC], ...tr.map((id) => [AUDIO_IDX.MUSIC, id] as const));
    return out;
  }

  /** Fetches what these ids need. Failures are swallowed: those ids just stay silent. */
  async prefetch(ids: { effects: readonly number[]; tracks: readonly number[] }, signal?: AbortSignal): Promise<void> {
    const refs = SoundBank.refs(ids);
    if (!refs.length) return;
    try {
      await this.cache.store.fetchGroups(refs, signal);
    } catch (e) {
      if (signal?.aborted) throw e;
    }
  }

  /** A file of an audio index: file 0 of the group, else its first file. */
  private file(index: number, id: number): Uint8Array | null {
    const store = this.cache.store;
    if (!store.holds(IDX.META, index) || !store.holds(index, id)) return null;
    const a = this.cache.index(index).getArchive(id);
    const f = a.getFile(0) ?? (a.fileIds.length ? a.getFile(a.fileIds[0]) : undefined);
    return f ? bytesOf(f) : null;
  }

  /** Effect `id` rendered (memoised), or null. */
  effect(id: number): SynthPcm | null {
    if (this.effects.has(id)) return this.effects.get(id)!;
    const shared = sharedEffects.get(id);
    if (shared) {
      this.effects.set(id, shared);
      return shared;
    }
    let pcm: SynthPcm | null = null;
    try {
      const b = this.file(AUDIO_IDX.EFFECTS, id);
      pcm = b ? synthesizeEffect(b) : null;
      if (pcm && !pcm.samples.length) pcm = null;
    } catch {
      pcm = null;
    }
    // Not fetched yet: don't remember the miss, it may arrive.
    if (pcm || this.cache.store.has(AUDIO_IDX.EFFECTS, id)) this.effects.set(id, pcm);
    if (pcm) {
      sharedEffects.set(id, pcm);
      if (sharedEffects.size > SHARED_EFFECTS_MAX) sharedEffects.delete(sharedEffects.keys().next().value!);
    }
    return pcm;
  }

  /** Track `id` decoded to timed events (memoised), or null. */
  song(id: number): MidiSong | null {
    if (this.songs.has(id)) return this.songs.get(id)!;
    let song: MidiSong | null = null;
    try {
      const b = this.file(AUDIO_IDX.MUSIC, id);
      song = b ? parseMidi(trackToMidi(b)) : null;
    } catch {
      song = null;
    }
    if (song || this.cache.store.has(AUDIO_IDX.MUSIC, id)) this.songs.set(id, song);
    return song;
  }

  /** Track `id` rendered now (memoised; takes a few hundred ms for a long song), or null. */
  musicNow(id: number): MusicPcm | null {
    if (this.music.has(id)) return this.music.get(id)!;
    const shared = sharedMusic.get(id);
    if (shared) {
      this.music.set(id, shared);
      return shared;
    }
    const song = this.song(id);
    const pcm = song && song.events.length ? renderSong(song) : null;
    // Not fetched yet: asked again later, not remembered as silent.
    if (pcm || this.cache.store.has(AUDIO_IDX.MUSIC, id)) this.music.set(id, pcm);
    if (pcm) keepShared(id, pcm);
    return pcm;
  }

  /** Track `id` rendered a slice at a time between frames (memoised), or null. */
  musicLater(id: number): Promise<MusicPcm | null> {
    if (this.music.has(id)) return Promise.resolve(this.music.get(id)!);
    let p = this.pending.get(id);
    if (p) return p;
    const shared = sharedMusic.get(id);
    if (shared) {
      this.music.set(id, shared);
      return Promise.resolve(shared);
    }
    // Another bank on the page is rendering it: wait for that one.
    const other = sharedPending.get(id);
    if (other) {
      p = other.then((pcm) => (pcm ? pcm : this.renderLater(id)));
      this.pending.set(id, p);
      void p.then((pcm) => {
        if (pcm || this.cache.store.has(AUDIO_IDX.MUSIC, id)) this.music.set(id, pcm);
        this.pending.delete(id);
      });
      return p;
    }
    p = this.renderLater(id);
    this.pending.set(id, p);
    sharedPending.set(id, p);
    void p.then((pcm) => {
      if (sharedPending.get(id) === p) sharedPending.delete(id);
      if (pcm) keepShared(id, pcm);
    });
    return p;
  }

  /**
   * Renders track `id` a slice at a time between frames, into this bank. Its group is fetched first
   * when it hasn't come yet: the player asks for the track it reaches as soon as sound is on, which
   * can be before the replay's sounds have arrived (a track asked for then was once kept as silent
   * for good, so the opening music never played).
   */
  private async renderLater(id: number): Promise<MusicPcm | null> {
    if (!this.cache.store.has(AUDIO_IDX.MUSIC, id)) {
      try {
        await this.cache.store.fetchGroups(SoundBank.refs({ effects: [], tracks: [id] }));
      } catch {
        // Offline or refused: silent this time, asked again later.
      }
      if (!this.cache.store.has(AUDIO_IDX.MUSIC, id)) {
        this.pending.delete(id);
        return null;
      }
    }
    return new Promise<MusicPcm | null>((resolve) => {
      const song = this.song(id);
      if (!song || !song.events.length) {
        this.music.set(id, null);
        this.pending.delete(id);
        resolve(null);
        return;
      }
      const job = startRender(song);
      // In the page's idle time between frames, a few ms at a time: back to back 8 ms slices kept the
      // main thread busy for seconds while a track rendered, and the scene dropped frames meanwhile.
      const tick = (idle?: IdleDeadline) => {
        const budget = idle ? Math.max(1, Math.min(MUSIC_SLICE_MS, idle.timeRemaining())) : MUSIC_SLICE_MS;
        if (job.step(budget)) {
          const pcm = job.result();
          this.music.set(id, pcm);
          this.pending.delete(id);
          resolve(pcm);
        } else if (typeof requestIdleCallback === 'function') requestIdleCallback(tick, { timeout: MUSIC_IDLE_WAIT_MS });
        else setTimeout(tick, 16);
      };
      tick();
    });
  }

  /** Whether track `id` is rendered and ready. */
  musicReady(id: number): MusicPcm | null {
    const pcm = this.music.get(id) ?? sharedMusic.get(id) ?? null;
    if (pcm) this.music.set(id, pcm);
    return pcm;
  }
}
