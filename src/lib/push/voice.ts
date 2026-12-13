import { peekVoiceFrame, readVoiceText, VOICE_FRAME_MAX_BYTES, type VoiceTrackInfo } from './voiceWire.ts';

/**
 * Live voice rooms (push/server.ts): one per live stream that has a voice page open. The streamer's
 * page sends its tracks' Opus frames; the room HOLDS each one until the stream's delay has passed
 * over its tape time (the same cut the live feed makes on ticks: lib/liveStreamRules liveGate), so a
 * watch page never receives a word sooner than it may see the picture. Then every listener gets it
 * at once. A listener joining gets the last few released seconds too, to fill its buffer behind the
 * live edge. A mute is queued like audio, so viewers hear it land with the picture.
 *
 * Memory only: a restart empties the rooms and both sides reconnect.
 */

/** Released audio a joining listener is handed (it plays a few seconds behind the edge). */
export const VOICE_JOIN_BACK_MS = 12_000;
/** Most audio one room holds, released and waiting: 5 min of delay at both tracks' rates is under 5 MB. */
export const VOICE_ROOM_MAX_BYTES = 8 << 20;
/** Every room together. */
export const VOICE_TOTAL_MAX_BYTES = 256 << 20;
/** A frame stamped further ahead of the server's clock than this is refused (a clock far off). */
export const VOICE_FUTURE_MS = 10_000;
/** Frames per second one sender may send (two tracks at five a second, with room for a catch-up). */
export const VOICE_FRAMES_PER_SEC = 30;
/** The largest text message a sender may send (a track list of VOICE_TRACKS_MAX tracks fits well). */
export const VOICE_TEXT_MAX_BYTES = 2_048;
/** Listeners in one room. */
export const VOICE_LISTENERS_MAX = 2_000;

export interface VoiceListener {
  send(data: Uint8Array | string): void;
  /** May hear PC audio. */
  pc: boolean;
}

export interface VoiceSender {
  close(code: number, why: string): void;
}

interface Item {
  at: number;
  /** Audio bytes, or a text message. */
  data: Uint8Array | string;
  track: number;
  /** PC audio (or about it): fixed when it came in, never looked up again, so a later track list can't remap it. */
  pc: boolean;
  bytes: number;
}

interface Room {
  delayMs: number;
  sender: VoiceSender | null;
  listeners: Set<VoiceListener>;
  tracks: VoiceTrackInfo[];
  /** Each track index's kind, from the first list that named it: an index never changes kind in a room. */
  kinds: Map<number, VoiceTrackInfo['kind']>;
  /** The last track list as sent (an unchanged one is ignored). */
  tracksText: string;
  /** Waiting for the delay, by tape time. */
  queue: Item[];
  /** Released, for joiners: oldest first. */
  held: Item[];
  bytes: number;
  /** Rate window: when it began and frames in it. */
  winAt: number;
  winN: number;
}

export class VoiceHub {
  private rooms = new Map<number, Room>();
  private total = 0;
  private readonly now: () => number;

  constructor(opts: { now?: () => number } = {}) {
    this.now = opts.now ?? Date.now;
  }

  get size(): number {
    return this.rooms.size;
  }

  get bytes(): number {
    return this.total;
  }

  /** Why the last message was refused (receive said false): logged by the push server. */
  lastRefused: string | null = null;

  private refuse(why: string): false {
    this.lastRefused = why;
    return false;
  }

  private room(streamId: number, delayMs: number): Room {
    let r = this.rooms.get(streamId);
    if (!r) {
      r = { delayMs, sender: null, listeners: new Set(), tracks: [], kinds: new Map(), tracksText: '', queue: [], held: [], bytes: 0, winAt: 0, winN: 0 };
      this.rooms.set(streamId, r);
    }
    return r;
  }

  /** The streamer's page joined: it replaces any earlier page of theirs (closed). Returns the leave. */
  addSender(streamId: number, delayMs: number, sender: VoiceSender): () => void {
    const r = this.room(streamId, delayMs);
    r.delayMs = delayMs;
    if (r.sender && r.sender !== sender) r.sender.close(4002, 'replaced');
    r.sender = sender;
    return () => {
      if (r.sender !== sender) return;
      r.sender = null;
      // What it sent still plays out behind the delay; listeners hear it has gone once that passes.
      this.queueItem(r, { at: this.now(), data: JSON.stringify({ t: 'gone' }), track: -1, pc: false, bytes: 16 });
      this.drop(streamId, r);
    };
  }

  /** A watch page joined. False when the room is full. Returns the leave. */
  addListener(streamId: number, delayMs: number, l: VoiceListener): (() => void) | null {
    const r = this.room(streamId, delayMs);
    if (r.listeners.size >= VOICE_LISTENERS_MAX) {
      this.drop(streamId, r);
      return null;
    }
    r.listeners.add(l);
    l.send(JSON.stringify({ t: 'hello', delayMs: r.delayMs, tracks: this.visibleTracks(r, l) }));
    for (const it of r.held) this.deliver(l, r, it);
    return () => {
      r.listeners.delete(l);
      this.drop(streamId, r);
    };
  }

  /** A text or binary message from the sender. False when it was refused (bad, too fast, too far off). */
  receive(streamId: number, data: Uint8Array | string): boolean {
    const r = this.rooms.get(streamId);
    if (!r) return this.refuse('no room');
    const now = this.now();
    // Text and audio share one rate window: text fans out to every listener too.
    if (now - r.winAt >= 1000) {
      r.winAt = now;
      r.winN = 0;
    }
    if (++r.winN > VOICE_FRAMES_PER_SEC) return this.refuse('rate');
    if (typeof data === 'string') {
      if (data.length > VOICE_TEXT_MAX_BYTES) return this.refuse('text size');
      const m = readVoiceText(data);
      if (!m) return this.refuse('text');
      if (m.t === 'tracks') {
        const text = JSON.stringify(m.tracks);
        if (text === r.tracksText) return true;
        // An index keeps the kind it was first given: PC audio can't be relabelled as the mic.
        if (m.tracks.some((t) => (r.kinds.get(t.i) ?? t.kind) !== t.kind)) return this.refuse('relabel');
        for (const t of m.tracks) r.kinds.set(t.i, t.kind);
        r.tracks = m.tracks;
        r.tracksText = text;
        // Not held back: a list of track names says nothing the delay protects.
        for (const l of r.listeners) l.send(JSON.stringify({ t: 'tracks', tracks: this.visibleTracks(r, l) }));
        return true;
      }
      const kind = r.kinds.get(m.i);
      if (!kind || m.at > now + VOICE_FUTURE_MS) return this.refuse('mute');
      this.queueItem(r, { at: m.at, data: JSON.stringify(m), track: m.i, pc: kind === 'pc', bytes: 64 });
      return true;
    }
    if (data.length > VOICE_FRAME_MAX_BYTES) return this.refuse('size');
    const head = peekVoiceFrame(data);
    if (!head || !r.tracks.some((t) => t.i === head.track)) return this.refuse('track');
    if (head.at > now + VOICE_FUTURE_MS) return this.refuse('future');
    // Too old to ever be heard: the delayed edge (and the joiners' window) has already passed it.
    if (head.at < now - r.delayMs - VOICE_JOIN_BACK_MS) return this.refuse('late');
    this.queueItem(r, { at: head.at, data, track: head.track, pc: r.kinds.get(head.track) === 'pc', bytes: data.length });
    return true;
  }

  /** Releases what the delay now allows, in every room (the server calls this about ten times a second). */
  pump(): void {
    const now = this.now();
    for (const [id, r] of this.rooms) {
      const gate = now - r.delayMs;
      let n = 0;
      while (n < r.queue.length && r.queue[n].at <= gate) n++;
      if (n) {
        const out = r.queue.splice(0, n);
        for (const it of out) {
          for (const l of r.listeners) this.deliver(l, r, it);
          r.held.push(it);
        }
      }
      // Joiners get the last few seconds only.
      let k = 0;
      while (k < r.held.length && r.held[k].at < gate - VOICE_JOIN_BACK_MS) k++;
      if (k) this.forget(r, r.held.splice(0, k));
      this.drop(id, r);
    }
  }

  /** Staff turned this stream's voice off: everyone is let go, the audio held is thrown away. */
  /** Every room at once: the recording switch went off (lib/recordingSwitch). */
  closeAll(): number {
    const ids = [...this.rooms.keys()];
    for (const id of ids) this.closeRoom(id);
    return ids.length;
  }

  closeRoom(streamId: number): void {
    const r = this.rooms.get(streamId);
    if (!r) return;
    r.sender?.close(4003, 'voice off');
    r.sender = null;
    for (const l of r.listeners) l.send(JSON.stringify({ t: 'gone' }));
    r.listeners.clear();
    this.forget(r, r.queue.splice(0));
    this.forget(r, r.held.splice(0));
    this.rooms.delete(streamId);
  }

  private visibleTracks(r: Room, l: VoiceListener): VoiceTrackInfo[] {
    return l.pc ? r.tracks : r.tracks.filter((t) => t.kind !== 'pc');
  }

  private deliver(l: VoiceListener, r: Room, it: Item): void {
    if (!l.pc && it.pc) return;
    l.send(it.data);
  }

  private queueItem(r: Room, it: Item): void {
    // Room or server full: the oldest waiting audio goes first (the listeners skip a moment, never stall).
    while (r.queue.length && (r.bytes + it.bytes > VOICE_ROOM_MAX_BYTES || this.total + it.bytes > VOICE_TOTAL_MAX_BYTES)) this.forget(r, r.queue.splice(0, 1));
    if (r.bytes + it.bytes > VOICE_ROOM_MAX_BYTES || this.total + it.bytes > VOICE_TOTAL_MAX_BYTES) return;
    // Sorted by tape time; frames come in order, so this is nearly always a push.
    let i = r.queue.length;
    while (i > 0 && r.queue[i - 1].at > it.at) i--;
    r.queue.splice(i, 0, it);
    r.bytes += it.bytes;
    this.total += it.bytes;
  }

  private forget(r: Room, items: Item[]): void {
    for (const it of items) {
      r.bytes -= it.bytes;
      this.total -= it.bytes;
    }
  }

  /** A room with nobody in it and nothing left to play goes. */
  private drop(id: number, r: Room): void {
    if (r.sender || r.listeners.size || r.queue.length) return;
    this.forget(r, r.held.splice(0));
    this.rooms.delete(id);
  }
}
