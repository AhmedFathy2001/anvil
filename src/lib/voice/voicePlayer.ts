'use client';

/**
 * Plays voice tracks (mic, PC audio) in step with a replay or a live stream, on the page's one audio
 * context (lib/replay3d/audio context), under the page's master volume and mute.
 *
 *   - Every track is its own gain (volume and mute per track, lib/voice/voicePrefs), so nothing is
 *     ever mixed before the listener's own balance.
 *   - Audio is held as pieces on the tape's clock (epoch ms). Each drawn frame the playhead's tape
 *     time is read; the pieces just ahead are scheduled on the audio clock from there. A playhead
 *     that jumps (seek, scrub, a new stretch) or drifts more than VOICE_DRIFT_MS from where the audio
 *     is stops it and places it again from the new moment, part-way into a piece where needed.
 *   - Voice plays at normal speed only (lib/voice/voiceRules voiceAudible): sped up or slowed, the
 *     replay goes on and the voice waits; paused, it stops.
 *   - Recorded tracks fetch their segments around the playhead (a minute ahead) and decode only the
 *     one under it and the next, so a long session never holds more than a few minutes decoded.
 *   - Live tracks are given small decoded pieces as they arrive (lib/voice/liveVoice).
 */
import { clanFetch } from '@/lib/clanFetch';
import { sharedAudioContext } from '@/lib/replay3d/audio/context';
import { getSoundPrefs, subscribeSoundPrefs } from '@/lib/replay3d/audio/prefs';

import { getVoicePrefs, subscribeVoicePrefs, voiceLevel } from './voicePrefs';
import { placePiece, preloadPlan, voiceAudible, VOICE_DRIFT_MS, type SegmentSpan, type VoiceTrackKind } from './voiceRules';

export interface VoiceClock {
  /** The tape time on screen (epoch ms), or null when nothing is showing. */
  tapeMs(): number | null;
  playing(): boolean;
  speed(): number;
}

interface Piece extends SegmentSpan {
  id: string;
  buffer: AudioBuffer;
}

interface Playing {
  src: AudioBufferSourceNode;
  gain: GainNode;
}

/** Audio is scheduled this far ahead of the playhead, seconds. */
const LOOKAHEAD_S = 1.2;
/** What is placed "now" starts this much later (it is heard a frame later anyway), seconds. */
const LEAD_S = 0.03;
/** Live pieces kept behind the playhead (a short scrub back still hears them), ms. */
const LIVE_KEEP_BACK_MS = 30_000;

export interface RecordedSegment extends SegmentSpan {
  seq: number;
}

export class VoiceTrackPlayer {
  readonly key: string;
  readonly kind: VoiceTrackKind;
  label: string;
  private pieces: Piece[] = [];
  private playing = new Map<string, Playing>();
  /** Tape time the last scheduled piece runs to (a seamless join needs no fade). */
  private scheduledTo = -Infinity;
  private out: GainNode | null = null;
  /** Recorded: every segment, and what is fetched and decoded. */
  private segments: RecordedSegment[] = [];
  private fetched = new Map<number, Promise<ArrayBuffer | null>>();
  private decoding = new Set<number>();
  private fetchUrl: ((seq: number) => string) | null = null;
  /** Live: pieces come from outside. */
  readonly live: boolean;
  /**
   * The studio's own level for it instead of the listener's (its volume, mute and silenced stretches
   * at the playhead), read every frame.
   */
  levelOverride: (() => number) | null = null;
  /** Bytes fetched (for the quota display and tests). */
  bytesFetched = 0;
  disposed = false;

  constructor(opts: { key: string; kind: VoiceTrackKind; label: string; live?: boolean; segments?: RecordedSegment[]; fetchUrl?: (seq: number) => string }) {
    this.key = opts.key;
    this.kind = opts.kind;
    this.label = opts.label;
    this.live = !!opts.live;
    this.segments = [...(opts.segments ?? [])].sort((a, b) => a.fromMs - b.fromMs);
    this.fetchUrl = opts.fetchUrl ?? null;
  }

  connect(ctx: AudioContext, dest: AudioNode): void {
    if (this.out) return;
    this.out = ctx.createGain();
    this.out.connect(dest);
    this.applyLevel();
  }

  applyLevel(): void {
    if (this.out) this.out.gain.value = this.levelOverride ? this.levelOverride() : voiceLevel(getVoicePrefs(), this.kind);
  }

  /** A live piece arrived (decoded), at tape time `fromMs`. */
  addLive(fromMs: number, buffer: AudioBuffer): void {
    const toMs = fromMs + buffer.duration * 1000;
    this.pieces.push({ id: `l${fromMs}`, fromMs, toMs, buffer });
    if (this.pieces.length > 1 && this.pieces[this.pieces.length - 2].fromMs > fromMs) this.pieces.sort((a, b) => a.fromMs - b.fromMs);
  }

  /** Recorded: fetch and decode around the playhead. */
  prepare(ctx: BaseAudioContext, ms: number): void {
    if (this.live || !this.fetchUrl) return;
    const plan = preloadPlan(this.segments, ms);
    for (const s of plan.fetch) if (!this.fetched.has(s.seq)) this.fetched.set(s.seq, this.fetchOne(s.seq));
    const keep = new Set(plan.decode.map((s) => s.seq));
    for (const s of plan.decode) {
      if (this.decoding.has(s.seq) || this.pieces.some((p) => p.id === `r${s.seq}`)) continue;
      this.decoding.add(s.seq);
      void this.decodeOne(ctx, s).finally(() => this.decoding.delete(s.seq));
    }
    // Decoded audio far from the playhead goes (a few minutes of PCM is tens of MB).
    this.pieces = this.pieces.filter((p) => keep.has(Number(p.id.slice(1))) || this.playing.has(p.id));
    // Fetched bytes outside the window go too (refetched if the playhead comes back).
    const near = new Set(plan.fetch.map((s) => s.seq));
    for (const seq of [...this.fetched.keys()]) if (!near.has(seq) && !keep.has(seq)) this.fetched.delete(seq);
  }

  private async fetchOne(seq: number): Promise<ArrayBuffer | null> {
    try {
      const res = await clanFetch(this.fetchUrl!(seq), { cache: 'no-store', credentials: 'same-origin' });
      if (!res.ok) return null;
      const buf = await res.arrayBuffer();
      this.bytesFetched += buf.byteLength;
      return buf;
    } catch {
      return null;
    }
  }

  private async decodeOne(ctx: BaseAudioContext, s: RecordedSegment): Promise<void> {
    let p = this.fetched.get(s.seq);
    if (!p) {
      p = this.fetchOne(s.seq);
      this.fetched.set(s.seq, p);
    }
    const bytes = await p;
    if (!bytes || this.disposed) return;
    try {
      // decodeAudioData detaches its input: a copy, so the fetched bytes stay for a later decode.
      const buffer = await ctx.decodeAudioData(bytes.slice(0));
      if (!this.disposed) this.pieces.push({ id: `r${s.seq}`, fromMs: s.fromMs, toMs: s.toMs, buffer });
      this.pieces.sort((a, b) => a.fromMs - b.fromMs);
    } catch {
      // Unreadable: this stretch stays silent.
    }
  }

  /** Whether the audio under `ms` is ready (for the buffering note). */
  readyAt(ms: number): boolean {
    if (this.live) return true;
    const want = this.segments.find((s) => s.fromMs <= ms && s.toMs > ms);
    return !want || this.pieces.some((p) => p.id === `r${want.seq}`);
  }

  /**
   * Schedules what is due: the pieces reaching [ms, ms + lookahead), on the audio clock where
   * `anchor` (audio-clock seconds at tape `base`) puts them.
   */
  schedule(ctx: AudioContext, ms: number, anchor: number, base: number): void {
    if (!this.out) return;
    const now = ctx.currentTime;
    const horizon = ms + LOOKAHEAD_S * 1000;
    for (let i = 0; i < this.pieces.length; i++) {
      const p = this.pieces[i];
      if (p.fromMs >= horizon) break;
      if (p.toMs <= ms || this.playing.has(p.id)) continue;
      const place = placePiece(p, ms);
      if (!place) continue;
      // A piece ends where the next one starts (a recorder restart overlaps the next by a few ms).
      const next = this.pieces[i + 1];
      const end = Math.min(p.toMs, next && next.fromMs > p.fromMs ? next.fromMs : Infinity, p.fromMs + p.buffer.duration * 1000);
      const due = anchor + (p.fromMs - base) / 1000 + place.offsetS;
      // Already due: start now, that much further into it.
      const when = Math.max(now, due);
      const offsetS = place.offsetS + Math.max(0, now - due);
      const duration = (end - p.fromMs) / 1000 - offsetS;
      if (duration <= 0.005) continue;
      const src = ctx.createBufferSource();
      src.buffer = p.buffer;
      const gain = ctx.createGain();
      // A piece placed part-way, or after a gap, comes in over a few ms so it never clicks; one carrying
      // straight on from the piece before is joined as is (a live stream's pieces are 200 ms each).
      const seamless = offsetS === 0 && Math.abs(this.scheduledTo - p.fromMs) < 3;
      if (!seamless) {
        gain.gain.setValueAtTime(0, when);
        gain.gain.linearRampToValueAtTime(1, when + 0.006);
      }
      this.scheduledTo = end;
      src.connect(gain).connect(this.out);
      src.start(when, offsetS, duration);
      const id = p.id;
      src.onended = () => {
        gain.disconnect();
        if (this.playing.get(id)?.src === src) this.playing.delete(id);
      };
      this.playing.set(id, { src, gain });
    }
    if (this.live) {
      // Old live pieces go.
      const cut = ms - LIVE_KEEP_BACK_MS;
      if (this.pieces.length && this.pieces[0].toMs < cut) this.pieces = this.pieces.filter((p) => p.toMs >= cut || this.playing.has(p.id));
    }
  }

  stop(): void {
    this.scheduledTo = -Infinity;
    for (const v of this.playing.values()) {
      try {
        v.gain.gain.cancelScheduledValues(0);
        v.src.stop();
      } catch {
        // Already stopped.
      }
      v.gain.disconnect();
    }
    this.playing.clear();
  }

  dispose(): void {
    this.disposed = true;
    this.stop();
    this.out?.disconnect();
    this.out = null;
    this.pieces = [];
    this.fetched.clear();
  }
}

/**
 * The page's voice: every voice track of what is on screen, following one clock. `attach` starts it
 * (a frame loop); `dispose` stops it.
 */
export class VoicePlayer {
  readonly tracks = new Map<string, VoiceTrackPlayer>();
  private ctx: AudioContext | null = null;
  private master: GainNode | null = null;
  private raf = 0;
  private timer: ReturnType<typeof setInterval> | null = null;
  /** Audio-clock seconds at tape `base` ms, while in step; null when stopped. */
  private anchor: number | null = null;
  private base = 0;
  private unsubs: (() => void)[] = [];
  private readonly clock: VoiceClock;
  private readonly driftMs: number;

  constructor(clock: VoiceClock, opts: { driftMs?: number } = {}) {
    this.clock = clock;
    this.driftMs = opts.driftMs ?? VOICE_DRIFT_MS;
  }

  add(t: VoiceTrackPlayer): void {
    this.tracks.get(t.key)?.dispose();
    this.tracks.set(t.key, t);
    if (this.ctx && this.master) t.connect(this.ctx, this.master);
    // Placed afresh so the new one starts in step.
    this.resync();
  }

  remove(key: string): void {
    this.tracks.get(key)?.dispose();
    this.tracks.delete(key);
  }

  attach(): this {
    const applyMaster = () => {
      const p = getSoundPrefs();
      if (this.master) this.master.gain.value = p.muted ? 0 : p.master;
    };
    this.unsubs.push(subscribeSoundPrefs(applyMaster));
    this.unsubs.push(
      subscribeVoicePrefs(() => {
        for (const t of this.tracks.values()) t.applyLevel();
      }),
    );
    const loop = () => {
      this.update();
      this.raf = requestAnimationFrame(loop);
    };
    this.raf = requestAnimationFrame(loop);
    // A hidden tab draws no frames; a slow timer keeps live voice going for a listener in another tab.
    this.timer = setInterval(() => {
      if (document.hidden) this.update();
    }, 250);
    return this;
  }

  private ensure(): AudioContext | null {
    if (this.ctx) return this.ctx;
    const ctx = sharedAudioContext();
    if (!ctx) return null;
    this.ctx = ctx;
    this.master = ctx.createGain();
    const p = getSoundPrefs();
    this.master.gain.value = p.muted ? 0 : p.master;
    this.master.connect(ctx.destination);
    for (const t of this.tracks.values()) t.connect(ctx, this.master);
    ctx.addEventListener('statechange', this.resync);
    return ctx;
  }

  /** Stops every track; the next frame places them again from the clock. */
  resync = (): void => {
    for (const t of this.tracks.values()) t.stop();
    this.anchor = null;
  };

  update(): void {
    const ctx = this.ensure();
    if (!ctx) return;
    const ms = this.clock.tapeMs();
    if (ms == null) {
      if (this.anchor != null) this.resync();
      return;
    }
    for (const t of this.tracks.values()) {
      t.prepare(ctx, ms);
      if (t.levelOverride) t.applyLevel();
    }
    if (ctx.state !== 'running' || !this.clock.playing() || !voiceAudible(this.clock.speed())) {
      if (this.anchor != null) this.resync();
      return;
    }
    const want = ctx.currentTime - (ms - this.base) / 1000;
    if (this.anchor == null || Math.abs(want + LEAD_S - this.anchor) * 1000 > this.driftMs) {
      if (this.anchor != null) for (const t of this.tracks.values()) t.stop();
      this.base = ms;
      // A small lead: what is scheduled "now" is heard a frame later anyway.
      this.anchor = ctx.currentTime + LEAD_S;
    }
    for (const t of this.tracks.values()) t.schedule(ctx, ms, this.anchor, this.base);
  }

  dispose(): void {
    cancelAnimationFrame(this.raf);
    if (this.timer) clearInterval(this.timer);
    for (const u of this.unsubs) u();
    this.ctx?.removeEventListener('statechange', this.resync);
    for (const t of this.tracks.values()) t.dispose();
    this.tracks.clear();
    this.master?.disconnect();
  }
}
