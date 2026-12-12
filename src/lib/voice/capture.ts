'use client';

/**
 * The voice page's capture (components/voice/VoicePage): each source (mic, PC audio) is its own
 * track, captured twice from the same stream:
 *
 *   - Recorded: MediaRecorder, Opus in WebM, restarted every VOICE_SEGMENT_MS so every stored segment
 *     is a whole file of its own (a crashed tab loses at most one). The next recorder starts before
 *     the last one stops, so nothing falls between them; playback cuts the overlap.
 *   - Live: an AudioWorklet taps the PCM, WebCodecs encodes it to 20 ms Opus packets (DTX on the mic),
 *     sent about every 200 ms. MediaRecorder's own slices can't be joined part-way by a listener who
 *     comes in late, separate packets can.
 *
 * Every piece is placed on the tape's clock (epoch ms, the same machine's wall clock the plugin
 * stamps its ticks with) through clock samples (lib/voice/voiceRules epochAt), taken every few
 * seconds and stored with each segment. Muting a source silences it at the source (nothing of it is
 * sent or kept) and records the stretch.
 */
import { encodeVoiceFrame, VOICE_PACKET_MS, VOICE_WIRE_INDEX, type VoicePacket } from '@/lib/push/voiceWire';

import { pcInputConstraints } from './pcSource';
import { epochAt, liveFlushDue, VOICE_CLOCK_EVERY_MS, VOICE_ENCODING, VOICE_LIVE_FRAME_MS, VOICE_SEGMENT_MS, type ClockSample, type VoiceTrackKind } from './voiceRules';

export const sample = (): ClockSample => [performance.now(), Date.now()];

/** The page's clock samples: one now and every few seconds, the newest few hundred kept. */
export class PageClock {
  samples: ClockSample[] = [sample()];
  private timer: ReturnType<typeof setInterval>;
  constructor() {
    this.timer = setInterval(() => {
      this.samples.push(sample());
      if (this.samples.length > 400) this.samples.splice(0, this.samples.length - 400);
    }, VOICE_CLOCK_EVERY_MS);
  }
  epoch(perf: number): number {
    return epochAt(this.samples, perf) ?? perf + performance.timeOrigin;
  }
  /** The samples taken over [fromPerf, toPerf], with the one before it. */
  between(fromPerf: number, toPerf: number): ClockSample[] {
    const out = this.samples.filter((s) => s[0] >= fromPerf && s[0] <= toPerf);
    const before = [...this.samples].reverse().find((s) => s[0] < fromPerf);
    return before ? [before, ...out] : out;
  }
  stop(): void {
    clearInterval(this.timer);
  }
}

export interface FinishedSegment {
  kind: VoiceTrackKind;
  blob: Blob;
  fromMs: number;
  toMs: number;
  clock: ClockSample[];
  /** The session it was recorded for (stopping finishes it after the page has moved on). */
  session: number | null;
}

const MIME = 'audio/webm;codecs=opus';
export const canRecord = (): boolean => typeof MediaRecorder !== 'undefined' && MediaRecorder.isTypeSupported(MIME);
export const canGoLive = (): boolean => typeof AudioEncoder !== 'undefined' && typeof AudioData !== 'undefined' && typeof AudioWorkletNode !== 'undefined';

/** The worklet: hands the main thread 20 ms of PCM at a time with the context time it began at. */
const TAP_SOURCE = `
class AnvilTap extends AudioWorkletProcessor {
  constructor() { super(); this.n = 0; this.bufs = null; this.t = 0; }
  process(inputs) {
    const ins = inputs[0];
    if (!ins || !ins.length) return true;
    const frames = ins[0].length;
    if (!this.bufs || this.bufs.length !== ins.length) { this.bufs = ins.map(() => new Float32Array(960)); this.n = 0; }
    for (let i = 0; i < frames; ) {
      if (this.n === 0) this.t = currentTime + i / sampleRate;
      const take = Math.min(frames - i, 960 - this.n);
      for (let c = 0; c < ins.length; c++) this.bufs[c].set(ins[c].subarray(i, i + take), this.n);
      this.n += take;
      i += take;
      if (this.n === 960) {
        const out = this.bufs;
        this.port.postMessage({ t: this.t, data: out }, out.map((b) => b.buffer));
        this.bufs = ins.map(() => new Float32Array(960));
        this.n = 0;
      }
    }
    return true;
  }
}
registerProcessor('anvil-tap', AnvilTap);
`;

let tapUrl: string | null = null;
const tapModule = () => (tapUrl ??= URL.createObjectURL(new Blob([TAP_SOURCE], { type: 'application/javascript' })));

/** One source captured: its recorder segments, its live packets, its meter. */
export class VoiceSource {
  readonly kind: VoiceTrackKind;
  readonly stream: MediaStream;
  muted = false;
  /** Recording segments: on while a session records. */
  private recording = false;
  private session: number | null = null;
  private rec: { r: MediaRecorder; fromPerf: number; parts: Blob[]; session: number | null } | null = null;
  private rotate: ReturnType<typeof setInterval> | null = null;
  private node: AudioWorkletNode | null = null;
  private src: MediaStreamAudioSourceNode | null = null;
  private analyser: AnalyserNode | null = null;
  private enc: AudioEncoder | null = null;
  private packets: VoicePacket[] = [];
  private flushTimer: ReturnType<typeof setInterval> | null = null;
  private muteFrom: number | null = null;
  private readonly ctx: AudioContext;
  private readonly clock: PageClock;
  private readonly onSegment: (s: FinishedSegment) => void;
  private readonly onFrame: (kind: VoiceTrackKind, frame: Uint8Array) => void;
  private readonly onMuteRange: (kind: VoiceTrackKind, from: number, to: number) => void;
  /** Live sending on (the stream runs). */
  live = false;
  liveError: string | null = null;

  constructor(o: {
    kind: VoiceTrackKind;
    stream: MediaStream;
    ctx: AudioContext;
    clock: PageClock;
    onSegment: (s: FinishedSegment) => void;
    onFrame: (kind: VoiceTrackKind, frame: Uint8Array) => void;
    onMuteRange: (kind: VoiceTrackKind, from: number, to: number) => void;
    onEnded?: () => void;
  }) {
    this.kind = o.kind;
    this.stream = o.stream;
    this.ctx = o.ctx;
    this.clock = o.clock;
    this.onSegment = o.onSegment;
    this.onFrame = o.onFrame;
    this.onMuteRange = o.onMuteRange;
    for (const t of o.stream.getAudioTracks()) t.addEventListener('ended', () => o.onEnded?.());
  }

  async start(): Promise<void> {
    this.src = this.ctx.createMediaStreamSource(this.stream);
    this.analyser = this.ctx.createAnalyser();
    this.analyser.fftSize = 512;
    this.src.connect(this.analyser);
    if (canGoLive()) {
      try {
        await this.ctx.audioWorklet.addModule(tapModule());
        const ch = VOICE_ENCODING[this.kind].channels;
        this.node = new AudioWorkletNode(this.ctx, 'anvil-tap', { numberOfInputs: 1, numberOfOutputs: 0, channelCount: ch, channelCountMode: 'explicit', channelInterpretation: 'speakers' });
        this.node.port.onmessage = (e) => this.tapped(e.data as { t: number; data: Float32Array[] });
        this.src.connect(this.node);
        await this.openEncoder();
      } catch (err) {
        this.liveError = (err as Error).message || 'Live voice is not available in this browser';
      }
    } else this.liveError = 'Live voice needs a newer browser (Chrome, Edge or Firefox)';
    // A fallback for a quiet mic (DTX sends few packets): whatever waits goes out at least this often.
    this.flushTimer = setInterval(() => this.flush(), VOICE_LIVE_FRAME_MS);
  }

  private async openEncoder(): Promise<void> {
    const { bitrate, channels } = VOICE_ENCODING[this.kind];
    const base: AudioEncoderConfig = { codec: 'opus', sampleRate: 48_000, numberOfChannels: channels, bitrate };
    const full = { ...base, opus: { frameDuration: VOICE_PACKET_MS * 1000, usedtx: this.kind === 'mic', application: this.kind === 'mic' ? 'voip' : 'audio' } } as AudioEncoderConfig;
    const config = (await AudioEncoder.isConfigSupported(full).catch(() => ({ supported: false }))).supported ? full : base;
    this.enc = new AudioEncoder({
      output: (chunk) => {
        if (this.muted || !this.live) return;
        const data = new Uint8Array(chunk.byteLength);
        chunk.copyTo(data);
        this.packets.push({ at: chunk.timestamp / 1000, data });
        // Sent as soon as a frame's worth is in, from the encoder's own callback (not the timer: a
        // background tab's timers are held back to once a minute, and late frames are refused).
        if (liveFlushDue(this.packets)) this.flush();
      },
      error: (e) => {
        this.liveError = e.message;
      },
    });
    this.enc.configure(config);
  }

  private tapped(m: { t: number; data: Float32Array[] }): void {
    if (!this.enc || this.enc.state !== 'configured' || !this.live || this.muted) return;
    const ts = this.ctx.getOutputTimestamp();
    const perf = (ts.performanceTime ?? performance.now()) + (m.t - (ts.contextTime ?? this.ctx.currentTime)) * 1000;
    const epoch = this.clock.epoch(perf);
    const ch = m.data.length;
    const frames = m.data[0].length;
    const planar = new Float32Array(frames * ch);
    m.data.forEach((d, i) => planar.set(d, i * frames));
    const ad = new AudioData({ format: 'f32-planar', sampleRate: this.ctx.sampleRate, numberOfFrames: frames, numberOfChannels: ch, timestamp: Math.round(epoch * 1000), data: planar });
    this.enc.encode(ad);
    ad.close();
  }

  private flush(): void {
    if (!this.packets.length) return;
    const all = this.packets.splice(0);
    // In frames of at most 32 packets that fit the wire's offsets.
    for (let i = 0; i < all.length; ) {
      const head = all[i];
      const group: VoicePacket[] = [];
      while (i < all.length && group.length < 32 && all[i].at - head.at < 60_000) group.push(all[i++]);
      const f = encodeVoiceFrame({ track: 0, stereo: VOICE_ENCODING[this.kind].channels === 2, at: head.at, packets: group });
      if (f) this.onFrame(this.kind, f);
    }
  }

  /** 0..1, the loudness now (the page's meter). */
  level(): number {
    if (!this.analyser) return 0;
    const buf = new Float32Array(this.analyser.fftSize);
    this.analyser.getFloatTimeDomainData(buf);
    let sum = 0;
    for (const v of buf) sum += v * v;
    return Math.min(1, Math.sqrt(sum / buf.length) * 4);
  }

  /** Mutes or unmutes it: silent at the source, nothing sent, the stretch kept as a mute range. */
  setMuted(on: boolean): void {
    if (on === this.muted) return;
    this.muted = on;
    for (const t of this.stream.getAudioTracks()) t.enabled = !on;
    const now = Date.now();
    if (on) this.muteFrom = now;
    else if (this.muteFrom != null) {
      this.onMuteRange(this.kind, this.muteFrom, now);
      this.muteFrom = null;
    }
  }

  /** Starts or stops the recorded segments (a session records or not). */
  setRecording(on: boolean, session: number | null = null): void {
    if (on === this.recording || !canRecord()) return;
    this.recording = on;
    if (on) {
      this.session = session;
      this.next();
      this.rotate = setInterval(() => this.next(), VOICE_SEGMENT_MS);
    } else {
      if (this.rotate) clearInterval(this.rotate);
      this.rotate = null;
      this.finish(this.rec);
      this.rec = null;
    }
  }

  /** The next segment's recorder starts, then the current one stops (no gap between them). */
  private next(): void {
    const prev = this.rec;
    const r = new MediaRecorder(this.stream, { mimeType: MIME, audioBitsPerSecond: VOICE_ENCODING[this.kind].bitrate });
    const cur = { r, fromPerf: performance.now(), parts: [] as Blob[], session: this.session };
    r.ondataavailable = (e) => e.data.size && cur.parts.push(e.data);
    r.start(10_000);
    this.rec = cur;
    this.finish(prev);
  }

  private finish(cur: { r: MediaRecorder; fromPerf: number; parts: Blob[]; session: number | null } | null): void {
    if (!cur || cur.r.state === 'inactive') return;
    const toPerf = performance.now();
    // A stretch muted right now is closed at the cut and opened again after it, so each segment knows its own.
    if (this.muted && this.muteFrom != null) {
      const now = Date.now();
      this.onMuteRange(this.kind, this.muteFrom, now);
      this.muteFrom = now;
    }
    cur.r.onstop = () => {
      const blob = new Blob(cur.parts, { type: 'audio/webm' });
      if (blob.size) this.onSegment({ kind: this.kind, blob, fromMs: this.clock.epoch(cur.fromPerf), toMs: this.clock.epoch(toPerf), clock: this.clock.between(cur.fromPerf, toPerf), session: cur.session });
    };
    cur.r.stop();
  }

  stop(): void {
    this.setRecording(false);
    if (this.muted) this.setMuted(false);
    this.flush();
    if (this.flushTimer) clearInterval(this.flushTimer);
    try {
      this.enc?.close();
    } catch {
      // Closed.
    }
    this.node?.disconnect();
    this.src?.disconnect();
    for (const t of this.stream.getTracks()) t.stop();
  }
}

/** The mic, with the browser's echo cancelling, noise suppression and level control on. */
export async function openMic(): Promise<MediaStream> {
  return navigator.mediaDevices.getUserMedia({ audio: { echoCancellation: true, noiseSuppression: true, autoGainControl: true, channelCount: 1 }, video: false });
}

/** The capture handle a watch page (/live/<key>) sets, so a voice page sharing it can tell. */
export const LIVE_CAPTURE_PREFIX = 'anvil-live:';
export const liveCaptureHandle = (streamKey: string): string => `${LIVE_CAPTURE_PREFIX}${streamKey}`;
/** The stream key a shared tab's capture handle names, or null when it isn't a watch page. */
export function liveTabKey(handle: unknown): string | null {
  return typeof handle === 'string' && handle.startsWith(LIVE_CAPTURE_PREFIX) && handle.length > LIVE_CAPTURE_PREFIX.length ? handle.slice(LIVE_CAPTURE_PREFIX.length) : null;
}
const liveTabShares = new WeakMap<MediaStream, string>();
/**
 * The stream key when the PC audio shared is a watch page's tab: its sound is the stream itself
 * (the game, the voice played back), so sending it echoes everything back to the viewers.
 */
export const sharedLiveTab = (s: MediaStream): string | null => liveTabShares.get(s) ?? null;

/**
 * PC audio from an audio input (lib/voice/pcSource): a "Monitor of …" input on Linux, Stereo Mix or
 * a virtual cable on Windows, a loopback driver on macOS. Echo cancelling, noise suppression and
 * level control are off: echo cancelling would take out the very sound this track is for.
 */
export async function openPcInput(deviceId: string): Promise<MediaStream> {
  return navigator.mediaDevices.getUserMedia(pcInputConstraints(deviceId));
}

/**
 * PC audio through the screen-share picker. 'screen' asks for the entire screen with system sound
 * ticked (only Chromium on Windows and ChromeOS has it); 'tab' asks for a tab's sound. The picture is
 * dropped at once; only the sound is kept. Null when nothing with sound was shared.
 */
export async function openPcAudio(mode: 'screen' | 'tab'): Promise<MediaStream | null> {
  const opts = {
    video: mode === 'screen' ? { displaySurface: 'monitor' } : { displaySurface: 'browser' },
    audio: { echoCancellation: false, noiseSuppression: false, autoGainControl: false, channelCount: 2, suppressLocalAudioPlayback: false },
    systemAudio: mode === 'screen' ? 'include' : 'exclude',
    monitorTypeSurfaces: 'include',
    selfBrowserSurface: 'exclude',
    surfaceSwitching: 'include',
  } as DisplayMediaStreamOptions;
  const s = await navigator.mediaDevices.getDisplayMedia(opts);
  for (const v of s.getVideoTracks()) {
    // Read before the picture goes: the shared tab's capture handle (a watch page sets one).
    const handle = (v as MediaStreamTrack & { getCaptureHandle?: () => { handle?: string } | null }).getCaptureHandle?.()?.handle;
    const key = liveTabKey(handle);
    if (key) liveTabShares.set(s, key);
    v.stop();
    s.removeTrack(v);
  }
  if (!s.getAudioTracks().length) return null;
  return s;
}

/**
 * Uploads finished segments to their track, in order, again after a failure (a few times, waiting
 * longer each time). Tracks are made on first use for (session, kind).
 */
export class SegmentUploader {
  private queue: { s: FinishedSegment; sessionId: number; tries: number; seq?: number }[] = [];
  private tracks = new Map<string, Promise<number | null>>();
  private seqs = new Map<number, number>();
  private busy = false;
  failed = 0;
  sent = 0;
  bytes = 0;
  private readonly onChange: () => void;
  constructor(onChange: () => void) {
    this.onChange = onChange;
  }

  get pending(): number {
    return this.queue.length + (this.busy ? 1 : 0);
  }

  /** The track for a kind on a session (made once). */
  trackFor(sessionId: number, kind: VoiceTrackKind): Promise<number | null> {
    const k = `${sessionId}:${kind}`;
    let p = this.tracks.get(k);
    if (!p) {
      p = fetch('/api/voice/tracks', { method: 'POST', headers: { 'content-type': 'application/json' }, body: JSON.stringify({ sessionId, kind }) })
        .then(async (r) => (r.ok ? ((await r.json()) as { id: number }).id : null))
        .catch(() => null);
      this.tracks.set(k, p);
      void p.then((id) => id == null && this.tracks.delete(k));
    }
    return p;
  }

  add(s: FinishedSegment, sessionId: number): void {
    this.queue.push({ s, sessionId, tries: 0 });
    this.onChange();
    void this.pump();
  }

  /** A live mute's stretch, kept on the track. */
  async mute(sessionId: number, kind: VoiceTrackKind, from: number, to: number): Promise<void> {
    const id = await this.trackFor(sessionId, kind);
    if (id == null) return;
    await fetch(`/api/voice/tracks/${id}/mutes`, { method: 'POST', headers: { 'content-type': 'application/json' }, body: JSON.stringify({ from, to }) }).catch(() => undefined);
  }

  private async pump(): Promise<void> {
    if (this.busy) return;
    this.busy = true;
    try {
      while (this.queue.length) {
        const job = this.queue[0];
        const id = await this.trackFor(job.sessionId, job.s.kind);
        let ok = false;
        let fatal = false;
        if (id != null) {
          // Its number is fixed on its first try, so a retry lands on the same one (the site answers a repeat ok).
          if (job.seq == null) {
            job.seq = this.seqs.get(id) ?? 0;
            this.seqs.set(id, job.seq + 1);
          }
          const seq = job.seq;
          const res = await fetch(`/api/voice/tracks/${id}/segments/${seq}`, {
            method: 'PUT',
            headers: { 'content-type': 'audio/webm', 'x-from-ms': String(Math.round(job.s.fromMs)), 'x-to-ms': String(Math.round(job.s.toMs)), 'x-voice-clock': JSON.stringify(job.s.clock.map((c) => [Math.round(c[0] * 10) / 10, c[1]])) },
            body: job.s.blob,
          }).catch(() => null);
          ok = !!res?.ok;
          // A refusal that trying again won't change (too big, outside the session): dropped.
          fatal = !!res && (res.status === 400 || res.status === 404 || res.status === 409 || res.status === 413);
        }
        if (ok || fatal || ++job.tries >= 6) {
          this.queue.shift();
          if (ok) {
            this.sent++;
            this.bytes += job.s.blob.size;
          } else this.failed++;
          this.onChange();
        } else {
          await new Promise((r) => setTimeout(r, Math.min(30_000, 1_000 * 2 ** job.tries)));
        }
      }
    } finally {
      this.busy = false;
      this.onChange();
    }
  }
}

/**
 * The streamer's side of the live voice socket (push/server.ts): sends its tracks and their frames,
 * reconnects with a fresh ticket (api/voice/live/ticket) when the socket goes.
 */
export class LiveSender {
  private ws: WebSocket | null = null;
  private stopped = false;
  private retry = 1_000;
  private timer: ReturnType<typeof setTimeout> | null = null;
  private kinds: VoiceTrackKind[] = [];
  status: 'off' | 'connecting' | 'on' | 'blocked' | 'unavailable' = 'connecting';
  delayMs = 0;
  streamKey: string | null = null;
  private readonly onChange: () => void;

  constructor(onChange: () => void) {
    this.onChange = onChange;
    void this.connect();
  }

  /** Which sources there are now (each kind keeps its own fixed index on the wire, VOICE_WIRE_INDEX). */
  setTracks(kinds: VoiceTrackKind[]): void {
    this.kinds = kinds;
    this.sendTracks();
  }

  private sendTracks(): void {
    if (this.ws?.readyState !== WebSocket.OPEN) return;
    this.ws.send(JSON.stringify({ t: 'tracks', tracks: this.kinds.map((kind) => ({ i: VOICE_WIRE_INDEX[kind], kind, label: kind === 'mic' ? 'Mic' : 'PC audio', ch: VOICE_ENCODING[kind].channels })) }));
  }

  frame(kind: VoiceTrackKind, f: Uint8Array): void {
    const i = VOICE_WIRE_INDEX[kind];
    if (!this.kinds.includes(kind) || this.ws?.readyState !== WebSocket.OPEN || this.ws.bufferedAmount > 256 * 1024) return;
    f[1] = i;
    this.ws.send(f);
  }

  mute(kind: VoiceTrackKind, on: boolean): void {
    const i = VOICE_WIRE_INDEX[kind];
    if (this.kinds.includes(kind) && this.ws?.readyState === WebSocket.OPEN) this.ws.send(JSON.stringify({ t: 'mute', i, on, at: Date.now() }));
  }

  private async connect(): Promise<void> {
    if (this.stopped) return;
    this.status = 'connecting';
    this.onChange();
    let got: { url: string; ticket: string; delayMs: number; streamKey: string } | null = null;
    let status = 0;
    try {
      const res = await fetch('/api/voice/live/ticket', { cache: 'no-store' });
      status = res.status;
      if (res.ok) got = await res.json();
    } catch {
      got = null;
    }
    if (this.stopped) return;
    if (!got) {
      this.status = status === 204 ? 'unavailable' : status === 403 ? 'blocked' : 'off';
      this.onChange();
      // Not live yet (or the site didn't answer): asked again shortly.
      this.timer = setTimeout(() => void this.connect(), status === 404 ? 5_000 : (this.retry = Math.min(this.retry * 2, 30_000)));
      return;
    }
    this.delayMs = got.delayMs;
    this.streamKey = got.streamKey;
    const ws = new WebSocket(`${got.url}?voice=${encodeURIComponent(got.ticket)}`);
    ws.binaryType = 'arraybuffer';
    this.ws = ws;
    ws.onopen = () => {
      this.retry = 1_000;
      this.status = 'on';
      this.sendTracks();
      this.onChange();
    };
    ws.onclose = (e) => {
      if (this.ws === ws) this.ws = null;
      if (this.stopped) return;
      this.status = e.code === 4003 ? 'blocked' : 'connecting';
      this.onChange();
      this.timer = setTimeout(() => void this.connect(), e.code === 4003 ? 60_000 : this.retry);
      this.retry = Math.min(this.retry * 2, 30_000);
    };
  }

  stop(): void {
    this.stopped = true;
    if (this.timer) clearTimeout(this.timer);
    this.ws?.close();
  }
}
