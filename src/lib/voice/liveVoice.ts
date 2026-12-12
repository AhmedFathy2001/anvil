'use client';

/**
 * A watch page's live voice: the stream's voice room on the push socket (push/server.ts, held back by
 * the stream's delay there), each Opus packet decoded with WebCodecs and handed to the page's
 * VoicePlayer as small pieces on the tape's clock, so it sounds with the picture. Reconnects with a
 * fresh ticket (api/live/<key>/voice) when the socket goes.
 */
import { decodeVoiceFrame, readVoiceTracks, VOICE_PACKET_MS, type VoiceFrame, type VoiceTrackInfo } from '@/lib/push/voiceWire';

import { VoiceTrackPlayer, type VoicePlayer } from './voicePlayer';

export interface LiveVoiceState {
  /** 'off': this deployment or this stream has no live voice; 'unsupported': this browser can't play it. */
  status: 'connecting' | 'on' | 'off' | 'unsupported';
  tracks: (VoiceTrackInfo & { mutedByStreamer: boolean })[];
}

const SAMPLE_RATE = 48_000;

interface Collect {
  frame: VoiceFrame;
  want: Set<number>;
  got: AudioData[];
}

class TrackDecoder {
  private dec: AudioDecoder | null = null;
  private pending: Collect[] = [];
  private readonly ch: number;
  private readonly onPiece: (fromMs: number, buf: AudioBuffer) => void;
  private readonly ctx: BaseAudioContext;

  constructor(ctx: BaseAudioContext, ch: number, onPiece: (fromMs: number, buf: AudioBuffer) => void) {
    this.ctx = ctx;
    this.ch = ch;
    this.onPiece = onPiece;
  }

  private ensure(): AudioDecoder {
    if (this.dec && this.dec.state !== 'closed') return this.dec;
    const dec = new AudioDecoder({
      output: (d) => this.took(d),
      error: () => {
        this.pending = [];
        this.dec = null;
      },
    });
    dec.configure({ codec: 'opus', sampleRate: SAMPLE_RATE, numberOfChannels: this.ch });
    this.dec = dec;
    return dec;
  }

  push(f: VoiceFrame): void {
    const dec = this.ensure();
    const c: Collect = { frame: f, want: new Set(f.packets.map((p) => Math.round(p.at * 1000))), got: [] };
    this.pending.push(c);
    if (this.pending.length > 50) this.pending.splice(0, this.pending.length - 50).forEach((x) => x.got.forEach((d) => d.close()));
    for (const p of f.packets) dec.decode(new EncodedAudioChunk({ type: 'key', timestamp: Math.round(p.at * 1000), duration: VOICE_PACKET_MS * 1000, data: p.data }));
  }

  private took(d: AudioData): void {
    const c = this.pending.find((x) => x.want.has(d.timestamp));
    if (!c) return d.close();
    c.want.delete(d.timestamp);
    c.got.push(d);
    if (c.want.size) return;
    this.pending.splice(this.pending.indexOf(c), 1);
    this.emit(c);
  }

  /** One frame's packets as one buffer from its start, the gaps DTX left filled with silence. */
  private emit(c: Collect): void {
    const start = c.frame.at;
    let endMs = start;
    for (const d of c.got) endMs = Math.max(endMs, d.timestamp / 1000 + (d.numberOfFrames / d.sampleRate) * 1000);
    const len = Math.max(1, Math.round(((endMs - start) / 1000) * SAMPLE_RATE));
    const buf = this.ctx.createBuffer(this.ch, len, SAMPLE_RATE);
    for (const d of c.got) {
      const at = Math.round(((d.timestamp / 1000 - start) / 1000) * SAMPLE_RATE);
      const n = Math.min(d.numberOfFrames, len - at);
      if (n > 0 && d.sampleRate === SAMPLE_RATE) {
        for (let ch = 0; ch < this.ch; ch++) {
          const tmp = new Float32Array(d.numberOfFrames);
          d.copyTo(tmp, { planeIndex: Math.min(ch, d.numberOfChannels - 1), format: 'f32-planar' });
          buf.copyToChannel(tmp.subarray(0, n), ch, at);
        }
      }
      d.close();
    }
    this.onPiece(start, buf);
  }

  close(): void {
    try {
      this.dec?.close();
    } catch {
      // Closed already.
    }
    this.pending.forEach((c) => c.got.forEach((d) => d.close()));
    this.pending = [];
  }
}

/**
 * Starts hearing a stream's live voice into `player`. `onState` is told what tracks there are and
 * whether the streamer muted one. Returns the stop.
 */
export function startLiveVoice(streamKey: string, player: VoicePlayer, ctx: () => BaseAudioContext | null, onState: (s: LiveVoiceState) => void): () => void {
  if (typeof AudioDecoder === 'undefined' || typeof WebSocket === 'undefined') {
    onState({ status: 'unsupported', tracks: [] });
    return () => {};
  }
  let stopped = false;
  let ws: WebSocket | null = null;
  let retry = 1_000;
  let timer: ReturnType<typeof setTimeout> | null = null;
  let tracks: LiveVoiceState['tracks'] = [];
  const decoders = new Map<number, TrackDecoder>();
  const tell = (status: LiveVoiceState['status']) => onState({ status, tracks });

  const setTracks = (list: VoiceTrackInfo[]) => {
    const old = new Map(tracks.map((t) => [t.i, t]));
    tracks = list.map((t) => ({ ...t, mutedByStreamer: old.get(t.i)?.mutedByStreamer ?? false }));
    const keep = new Set(list.map((t) => `live:${t.i}:${t.kind}`));
    for (const key of [...player.tracks.keys()]) if (key.startsWith('live:') && !keep.has(key)) player.remove(key);
    for (const t of list) {
      const key = `live:${t.i}:${t.kind}`;
      if (!player.tracks.has(key)) player.add(new VoiceTrackPlayer({ key, kind: t.kind, label: t.label, live: true }));
      const old = decoders.get(t.i);
      if (old) old.close();
      const c = ctx();
      if (c) decoders.set(t.i, new TrackDecoder(c, t.ch, (from, buf) => player.tracks.get(key)?.addLive(from, buf)));
    }
  };

  const connect = async () => {
    if (stopped) return;
    tell('connecting');
    let got: { url: string; ticket: string } | null = null;
    try {
      const res = await fetch(`/api/live/${encodeURIComponent(streamKey)}/voice`, { cache: 'no-store' });
      if (res.status === 204 || res.status === 404) {
        tell('off');
        // Asked again now and then: the streamer may open their voice page later.
        timer = setTimeout(() => void connect(), 60_000);
        return;
      }
      if (res.ok) got = await res.json();
    } catch {
      got = null;
    }
    if (stopped) return;
    if (!got) {
      timer = setTimeout(() => void connect(), (retry = Math.min(retry * 2, 30_000)));
      return;
    }
    const sock = new WebSocket(`${got.url}?voice=${encodeURIComponent(got.ticket)}`);
    sock.binaryType = 'arraybuffer';
    ws = sock;
    sock.onmessage = (e) => {
      if (typeof e.data === 'string') {
        let m: { t?: string; tracks?: unknown; i?: number; on?: boolean };
        try {
          m = JSON.parse(e.data);
        } catch {
          return;
        }
        if (m.t === 'hello' || m.t === 'tracks') {
          retry = 1_000;
          setTracks(readVoiceTracks(m.tracks) ?? []);
          tell('on');
        } else if (m.t === 'mute') {
          tracks = tracks.map((t) => (t.i === m.i ? { ...t, mutedByStreamer: !!m.on } : t));
          tell('on');
        } else if (m.t === 'gone') {
          setTracks([]);
          tell('on');
        }
        return;
      }
      const f = decodeVoiceFrame(new Uint8Array(e.data as ArrayBuffer));
      if (f) decoders.get(f.track)?.push(f);
    };
    sock.onclose = () => {
      if (ws === sock) ws = null;
      if (stopped) return;
      timer = setTimeout(() => void connect(), retry);
      retry = Math.min(retry * 2, 30_000);
    };
  };
  void connect();
  return () => {
    stopped = true;
    if (timer) clearTimeout(timer);
    ws?.close();
    for (const d of decoders.values()) d.close();
    for (const key of [...player.tracks.keys()]) if (key.startsWith('live:')) player.remove(key);
  };
}
