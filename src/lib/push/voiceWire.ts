/**
 * Live voice on the push socket (push/server.ts, lib/push/voice): what a streamer's voice page sends
 * and what a watch page hears, about five times a second per track. Pure and import-free: the push
 * server runs it under Node's type stripping, the browser imports it too.
 *
 * Audio frame (binary, little-endian):
 *   0      u8   VOICE_MAGIC
 *   1      u8   track index (its place in the sender's track list)
 *   2      u8   flags (bit 0: stereo)
 *   3      u8   n, Opus packets in the frame (1..VOICE_FRAME_PACKETS_MAX)
 *   4..11  f64  tape time of the frame (epoch ms, the clock the plugin stamps its ticks with)
 *   12..   n x [u16 ms after the frame's time, u16 bytes]   then the n packets' bytes in order
 *
 * Each packet is one Opus frame of VOICE_PACKET_MS. DTX leaves the quiet ones out, so packets carry
 * their own offsets rather than being assumed back to back.
 *
 * Text messages (JSON):
 *   {"t":"tracks","tracks":[{"i":0,"kind":"mic","label":"Mic","ch":1}]}   sender: its tracks now
 *   {"t":"mute","i":0,"on":true,"at":<tape ms>}                            sender: muted or back on
 *   {"t":"hello","delayMs":60000,"tracks":[...]}                           server to a listener first
 *   {"t":"gone"}                                                           the sender left
 */

export const VOICE_MAGIC = 0xa1;
export const VOICE_HEADER_BYTES = 12;
export const VOICE_PACKET_MS = 20;
export const VOICE_FRAME_PACKETS_MAX = 32;
/** A frame is about 200 ms: 10 packets of at most a few hundred bytes. Anything bigger is refused. */
export const VOICE_FRAME_MAX_BYTES = 16 * 1024;
export const VOICE_TRACKS_MAX = 6;
export const VOICE_LABEL_MAX = 40;

export type VoiceKind = 'mic' | 'pc';
export const VOICE_KINDS: readonly VoiceKind[] = ['mic', 'pc'];
/** Each kind's fixed index on the wire (later kinds take the next ones; an index never changes meaning). */
export const VOICE_WIRE_INDEX: Record<VoiceKind, number> = { mic: 0, pc: 1 };

export interface VoiceTrackInfo {
  i: number;
  kind: VoiceKind;
  label: string;
  /** Channels: 1 or 2. */
  ch: number;
}

export interface VoicePacket {
  /** Tape time it starts at (epoch ms). */
  at: number;
  data: Uint8Array;
}

export interface VoiceFrame {
  track: number;
  stereo: boolean;
  at: number;
  packets: VoicePacket[];
}

/** One frame's bytes, or null when it can't be one (too many packets, too big, a packet too far on). */
export function encodeVoiceFrame(f: { track: number; stereo: boolean; at: number; packets: readonly VoicePacket[] }): Uint8Array | null {
  const n = f.packets.length;
  if (n < 1 || n > VOICE_FRAME_PACKETS_MAX || !Number.isInteger(f.track) || f.track < 0 || f.track >= VOICE_TRACKS_MAX || !Number.isFinite(f.at)) return null;
  let body = 0;
  for (const p of f.packets) {
    const off = Math.round(p.at - f.at);
    if (off < 0 || off > 0xffff || p.data.length < 1 || p.data.length > 0xffff) return null;
    body += p.data.length;
  }
  const size = VOICE_HEADER_BYTES + n * 4 + body;
  if (size > VOICE_FRAME_MAX_BYTES) return null;
  const out = new Uint8Array(size);
  const dv = new DataView(out.buffer);
  dv.setUint8(0, VOICE_MAGIC);
  dv.setUint8(1, f.track);
  dv.setUint8(2, f.stereo ? 1 : 0);
  dv.setUint8(3, n);
  dv.setFloat64(4, f.at, true);
  let at = VOICE_HEADER_BYTES + n * 4;
  f.packets.forEach((p, k) => {
    dv.setUint16(VOICE_HEADER_BYTES + k * 4, Math.round(p.at - f.at), true);
    dv.setUint16(VOICE_HEADER_BYTES + k * 4 + 2, p.data.length, true);
    out.set(p.data, at);
    at += p.data.length;
  });
  return out;
}

/** Just the header (the push server reads no further): null when it isn't a voice frame. */
export function peekVoiceFrame(b: Uint8Array): { track: number; at: number } | null {
  if (b.length < VOICE_HEADER_BYTES + 4 || b.length > VOICE_FRAME_MAX_BYTES || b[0] !== VOICE_MAGIC) return null;
  const dv = new DataView(b.buffer, b.byteOffset, b.byteLength);
  const track = b[1];
  const n = b[3];
  const at = dv.getFloat64(4, true);
  if (track >= VOICE_TRACKS_MAX || n < 1 || n > VOICE_FRAME_PACKETS_MAX || !Number.isFinite(at)) return null;
  let body = 0;
  for (let k = 0; k < n; k++) body += dv.getUint16(VOICE_HEADER_BYTES + k * 4 + 2, true);
  if (VOICE_HEADER_BYTES + n * 4 + body !== b.length) return null;
  return { track, at };
}

/** A whole frame, packets and all (the watch page), or null. */
export function decodeVoiceFrame(b: Uint8Array): VoiceFrame | null {
  const head = peekVoiceFrame(b);
  if (!head) return null;
  const dv = new DataView(b.buffer, b.byteOffset, b.byteLength);
  const n = b[3];
  const packets: VoicePacket[] = [];
  let at = VOICE_HEADER_BYTES + n * 4;
  for (let k = 0; k < n; k++) {
    const off = dv.getUint16(VOICE_HEADER_BYTES + k * 4, true);
    const len = dv.getUint16(VOICE_HEADER_BYTES + k * 4 + 2, true);
    packets.push({ at: head.at + off, data: b.subarray(at, at + len) });
    at += len;
  }
  return { track: head.track, stereo: (b[2] & 1) === 1, at: head.at, packets };
}

/** A sender's track list, checked; null when it isn't one. */
export function readVoiceTracks(raw: unknown): VoiceTrackInfo[] | null {
  if (!Array.isArray(raw) || raw.length > VOICE_TRACKS_MAX) return null;
  const out: VoiceTrackInfo[] = [];
  const seen = new Set<number>();
  for (const t of raw) {
    const o = t as Record<string, unknown> | null;
    if (!o || typeof o !== 'object') return null;
    const i = o.i;
    if (typeof i !== 'number' || !Number.isInteger(i) || i < 0 || i >= VOICE_TRACKS_MAX || seen.has(i)) return null;
    if (o.kind !== 'mic' && o.kind !== 'pc') return null;
    // Each kind on its own fixed index: what an index carries never depends on the list.
    if (i !== VOICE_WIRE_INDEX[o.kind]) return null;
    seen.add(i);
    const label = typeof o.label === 'string' ? o.label.replace(/[\u0000-\u001f]/g, '').slice(0, VOICE_LABEL_MAX) : '';
    out.push({ i, kind: o.kind, label: label || (o.kind === 'mic' ? 'Mic' : 'PC audio'), ch: o.ch === 2 ? 2 : 1 });
  }
  return out;
}

export type VoiceText = { t: 'tracks'; tracks: VoiceTrackInfo[] } | { t: 'mute'; i: number; on: boolean; at: number };

/** A sender's text message, checked; null when it isn't one. */
export function readVoiceText(raw: string): VoiceText | null {
  if (raw.length > 2048) return null;
  let m: Record<string, unknown>;
  try {
    m = JSON.parse(raw);
  } catch {
    return null;
  }
  if (!m || typeof m !== 'object') return null;
  if (m.t === 'tracks') {
    const tracks = readVoiceTracks(m.tracks);
    return tracks ? { t: 'tracks', tracks } : null;
  }
  if (m.t === 'mute') {
    const i = m.i;
    if (typeof i !== 'number' || !Number.isInteger(i) || i < 0 || i >= VOICE_TRACKS_MAX || typeof m.on !== 'boolean' || typeof m.at !== 'number' || !Number.isFinite(m.at)) return null;
    return { t: 'mute', i, on: m.on, at: m.at };
  }
  return null;
}
