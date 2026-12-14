import { Deflate } from 'fflate';

import { encodeLiveBatch, LIVE_POLL_EVERY_MS, livePollMessage, type LiveNotice, type LivePollNotice } from './liveWire.ts';

/**
 * Live stream rooms (push/server.ts): one per stream that has a watch page on the socket. Each batch the
 * site keeps is announced (NOTIFY, lib/push/liveWire); the room holds it until the stream's delay has
 * passed over its last tick (the cut the feed makes: lib/liveStreamRules liveGate), in seq order, waiting
 * a moment for a batch that is late (as the feed does: feedPicks, LIVE_HOLE_WAIT_MS) before marking the
 * next one `gap`. Only then does it ask the site for the batch (its bytes as the ring keeps them, already
 * made fit for this stream's audience when it was stored: lib/liveStream storeLiveBatch) and whether the
 * streamer is now hidden, deflates it ONCE on the room's compressor and sends those same bytes to every
 * page in the room.
 *
 * A page whose socket isn't draining (bufferedAmount past LIVE_SEND_HIGH) is skipped, not queued for;
 * once it drains it is told to resync and handed the batches since the compressor last started afresh
 * (a key batch, at most LIVE_SEGMENT_MAX_BYTES back), which it can always read.
 *
 * Memory only: a restart empties the rooms and the pages reconnect (catching up over HTTP).
 */

/** lib/liveStreamRules LIVE_HOLE_WAIT_MS (pure modules only here: the push server can't follow `@/`). */
export const LIVE_ROOM_HOLE_WAIT_MS = 2_500;
/** Past this many bytes queued on a page's socket it is skipped until it drains below LIVE_SEND_LOW. */
export const LIVE_SEND_HIGH = 256 * 1024;
export const LIVE_SEND_LOW = 64 * 1024;
/** A compressor run longer than this (a key batch should come every 30 s) starts afresh anyway. */
export const LIVE_SEGMENT_MAX_BYTES = 512 * 1024;
/** Batches one room waits on: five minutes of delay at two a second, with room. */
export const LIVE_PENDING_MAX = 1_200;
/** Pages in one room. */
export const LIVE_VIEWERS_MAX = 5_000;
/** The site didn't answer for a batch: asked again after this, given up after LIVE_FETCH_TRIES. */
export const LIVE_FETCH_RETRY_MS = 1_000;
export const LIVE_FETCH_TRIES = 3;

export interface LiveViewer {
  send(data: Uint8Array | string): void;
  /** Bytes queued on its socket, not yet sent. */
  buffered(): number;
  close(code: number, why: string): void;
  /** The streamer themself: they watch even while staff hide them. */
  owner: boolean;
}

/** A batch from the site: its JSON as the ring keeps it, and whether its streamer is now hidden from viewers. */
export interface LiveFetched {
  json: Uint8Array;
  hidden: boolean;
}

/** null: the site didn't answer (asked again); 'gone': it no longer holds that batch (skipped, a gap). */
export type LiveFetch = (streamId: number, seq: number) => Promise<LiveFetched | 'gone' | null>;

interface Pending {
  n: LiveNotice;
  landed: number;
  tries: number;
  retryAt: number;
}

interface Room {
  delayMs: number;
  /** A clan stream's clan (from its pages' tickets): a revoke for that clan lets its pages go. */
  clanId: number | null;
  viewers: Map<LiveViewer, { behind: boolean }>;
  pending: Map<number, Pending>;
  /** The seq that should be released next (null: none released yet). */
  next: number | null;
  gapNext: boolean;
  deflate: Deflate | null;
  out: Uint8Array[];
  /** Every message since the compressor last started afresh, for pages that join or resync. */
  segment: Uint8Array[];
  segBytes: number;
  busy: boolean;
  /** The newest poll change not yet sent, and when one last went (lib/push/liveWire live-poll). */
  poll: LivePollNotice | null;
  pollAt: number;
}

const HELLO = (delayMs: number) => JSON.stringify({ t: 'hello', delayMs });
const RESYNC = JSON.stringify({ t: 'resync' });
const GONE = JSON.stringify({ t: 'gone' });
const NEXT = JSON.stringify({ t: 'next' });

export class LiveHub {
  private rooms = new Map<number, Room>();
  private readonly now: () => number;
  private readonly fetch: LiveFetch;
  /** Messages sent and bytes, all pages together (the health check). */
  sent = 0;
  sentBytes = 0;

  constructor(opts: { fetch: LiveFetch; now?: () => number }) {
    this.fetch = opts.fetch;
    this.now = opts.now ?? Date.now;
  }

  get size(): number {
    return this.rooms.size;
  }

  get viewers(): number {
    let n = 0;
    for (const r of this.rooms.values()) n += r.viewers.size;
    return n;
  }

  /** A watch page joined: hello, then the batches since the compressor last started afresh. Null when full. */
  addViewer(streamId: number, v: LiveViewer, delayMs = 0, clanId: number | null = null): (() => void) | null {
    let r = this.rooms.get(streamId);
    if (!r) {
      r = { delayMs, clanId, viewers: new Map(), pending: new Map(), next: null, gapNext: false, deflate: null, out: [], segment: [], segBytes: 0, busy: false, poll: null, pollAt: 0 };
      this.rooms.set(streamId, r);
    }
    if (r.viewers.size >= LIVE_VIEWERS_MAX) return null;
    if (clanId != null) r.clanId = clanId;
    r.viewers.set(v, { behind: false });
    v.send(HELLO(r.delayMs));
    for (const m of r.segment) this.put(v, m);
    const room = r;
    return () => {
      room.viewers.delete(v);
      if (!room.viewers.size && this.rooms.get(streamId) === room) this.rooms.delete(streamId);
    };
  }

  /** A batch was kept (its NOTIFY). Rooms nobody watches ignore it: a page that joins catches up over HTTP. */
  notice(n: LiveNotice): void {
    const r = this.rooms.get(n.streamId);
    if (!r) return;
    r.delayMs = n.delayMs;
    if (r.next != null && n.seq < r.next) return;
    if (r.pending.has(n.seq)) return;
    if (r.pending.size >= LIVE_PENDING_MAX) {
      const oldest = Math.min(...r.pending.keys());
      r.pending.delete(oldest);
    }
    r.pending.set(n.seq, { n, landed: this.now(), tries: 0, retryAt: 0 });
  }

  /** A stream's chat poll changed: its room passes the newest on at the next pump (at most every LIVE_POLL_EVERY_MS). */
  poll(n: LivePollNotice): void {
    const r = this.rooms.get(n.streamId);
    if (r) r.poll = n;
  }

  /** Releases what the delay now allows, in every room (the server calls this about ten times a second). */
  pump(): Promise<void> {
    const runs: Promise<void>[] = [];
    const now = this.now();
    for (const [id, r] of this.rooms) {
      this.catchUp(r);
      this.sendPoll(r, now);
      if (!r.busy && r.pending.size) runs.push(this.drain(id, r));
    }
    return Promise.all(runs).then(() => undefined);
  }

  /**
   * Who may watch may have narrowed (lib/push/liveWire live-revoke): every page but the streamer's own in
   * these rooms, or in a clan's clan-stream rooms, is closed with 4001 and asks the site again (its whole
   * gate). Returns how many pages were let go.
   */
  revoke(r: { streams: number[] } | { clanId: number }): number {
    let n = 0;
    for (const [id, room] of this.rooms) {
      if ('streams' in r ? !r.streams.includes(id) : room.clanId !== r.clanId) continue;
      for (const v of [...room.viewers.keys()]) {
        if (v.owner) continue;
        room.viewers.delete(v);
        v.close(4001, 'rescope');
        n++;
      }
      if (!room.viewers.size) this.rooms.delete(id);
    }
    return n;
  }

  /**
   * The streamer of these streams opened a new one (lib/push/liveWire live-next): each page in their rooms is
   * told, and asks the site whether it may watch it. Returns how many pages were told.
   */
  next(streams: number[]): number {
    let n = 0;
    for (const id of streams) {
      const r = this.rooms.get(id);
      if (!r) continue;
      for (const v of r.viewers.keys()) {
        v.send(NEXT);
        this.sent++;
        this.sentBytes += NEXT.length;
        n++;
      }
    }
    return n;
  }

  /** The recording switch went off: everyone is let go. */
  closeAll(code = 4003, why = 'off'): number {
    const ids = [...this.rooms.keys()];
    for (const id of ids) this.closeRoom(id, code, why);
    return ids.length;
  }

  closeRoom(streamId: number, code = 4003, why = 'gone'): void {
    const r = this.rooms.get(streamId);
    if (!r) return;
    this.rooms.delete(streamId);
    for (const v of r.viewers.keys()) {
      v.send(GONE);
      v.close(code, why);
    }
    r.viewers.clear();
  }

  /** The batch to release next, or null: none waiting, a hole still being waited on, or the delay not passed. */
  private head(r: Room, now: number): Pending | null {
    if (r.next != null) for (const s of r.pending.keys()) if (s < r.next) r.pending.delete(s);
    if (!r.pending.size) return null;
    let p = r.next != null ? r.pending.get(r.next) : undefined;
    if (!p) {
      let low: Pending | undefined;
      for (const q of r.pending.values()) if (!low || q.n.seq < low.n.seq) low = q;
      if (!low) return null;
      // A batch before this one hasn't come: waited for a moment, then counted as dropped.
      if (r.next != null) {
        if (now - low.landed < LIVE_ROOM_HOLE_WAIT_MS) return null;
        r.gapNext = true;
        r.next = low.n.seq;
      }
      p = low;
    }
    if (p.n.toMs > now - r.delayMs) return null;
    if (p.retryAt > now) return null;
    return p;
  }

  private async drain(id: number, r: Room): Promise<void> {
    r.busy = true;
    try {
      for (;;) {
        if (this.rooms.get(id) !== r) return;
        const p = this.head(r, this.now());
        if (!p) return;
        const seq = p.n.seq;
        let got: LiveFetched | 'gone' | null;
        try {
          got = await this.fetch(id, seq);
        } catch {
          got = null;
        }
        if (this.rooms.get(id) !== r) return;
        if (got === null && ++p.tries < LIVE_FETCH_TRIES) {
          p.retryAt = this.now() + LIVE_FETCH_RETRY_MS;
          return;
        }
        r.pending.delete(seq);
        r.next = seq + 1;
        if (got === null || got === 'gone') {
          // Not to be had: the pages play across it (the next batch says so).
          r.gapNext = true;
          continue;
        }
        if (got.hidden) {
          // Staff hid the streamer (or banned them): only they watch on.
          for (const v of [...r.viewers.keys()])
            if (!v.owner) {
              r.viewers.delete(v);
              v.send(GONE);
              v.close(4003, 'gone');
            }
          if (!r.viewers.size) {
            this.rooms.delete(id);
            return;
          }
        }
        this.release(r, p.n, got.json);
      }
    } finally {
      r.busy = false;
    }
  }

  /** Deflates one batch on the room's compressor (afresh at a key batch) and sends it to every page. */
  private release(r: Room, n: LiveNotice, json: Uint8Array): void {
    const reset = !r.deflate || n.key || r.segBytes > LIVE_SEGMENT_MAX_BYTES;
    if (reset) {
      r.deflate = new Deflate({ level: 6 }, (c) => r.out.push(c));
      r.segment = [];
      r.segBytes = 0;
    }
    r.out = [];
    r.deflate!.push(json);
    // A sync flush: byte-aligned, so the page can read all of it now (a plain flush leaves bits behind).
    r.deflate!.flush(true);
    const body = r.out.length === 1 ? r.out[0] : concat(r.out);
    r.out = [];
    const msg = encodeLiveBatch({ seq: n.seq, key: n.key, gap: r.gapNext, reset, end: n.end }, body);
    r.gapNext = false;
    r.segment.push(msg);
    r.segBytes += msg.length;
    for (const [v, st] of r.viewers) {
      if (st.behind) continue;
      if (v.buffered() > LIVE_SEND_HIGH) {
        st.behind = true;
        continue;
      }
      this.put(v, msg);
    }
  }

  /** The room's newest poll change to every page, if one waits and the last went long enough ago. */
  private sendPoll(r: Room, now: number): void {
    if (!r.poll || now - r.pollAt < LIVE_POLL_EVERY_MS) return;
    const msg = livePollMessage(r.poll);
    r.poll = null;
    r.pollAt = now;
    for (const [v, st] of r.viewers) {
      if (st.behind) continue;
      v.send(msg);
      this.sent++;
      this.sentBytes += msg.length;
    }
  }

  /** Pages that fell behind and have drained since: told so, then handed what they can read on from. */
  private catchUp(r: Room): void {
    for (const [v, st] of r.viewers) {
      if (!st.behind || v.buffered() > LIVE_SEND_LOW) continue;
      st.behind = false;
      v.send(RESYNC);
      for (const m of r.segment) this.put(v, m);
    }
  }

  private put(v: LiveViewer, m: Uint8Array): void {
    v.send(m);
    this.sent++;
    this.sentBytes += m.length;
  }
}

function concat(parts: Uint8Array[]): Uint8Array {
  let n = 0;
  for (const p of parts) n += p.length;
  const out = new Uint8Array(n);
  let at = 0;
  for (const p of parts) {
    out.set(p, at);
    at += p.length;
  }
  return out;
}
