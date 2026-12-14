import { Inflate, strFromU8 } from 'fflate';

import { decodeLiveBatch, readLivePollMessage } from '@/lib/push/liveWire';
import type { FeedBatchLike } from '@/lib/liveBuffer';

/**
 * A watch page's live batches over the push socket (lib/push/liveRoom), in place of asking the feed every
 * half second. The page still asks the feed now and then (it counts the viewer and reads the stream's
 * state) and whenever this says something may have been missed; while this is down it asks as before.
 *
 * Batches come in order, deflated on one compressor per stream that starts afresh at each key batch
 * (lib/push/liveWire): one inflater here, made anew at every reset; a batch before the first reset this
 * socket saw can't be read and is skipped (the server always starts a joiner at a reset).
 */

export interface PushBatch extends FeedBatchLike {
  /** The streamer's last batch: the page reads the stream's state at once. */
  end: boolean;
}

export interface LiveSocketEvents {
  /** The socket is open and the room said hello (true), or it is down (false: the page polls). */
  up(on: boolean): void;
  batch(b: PushBatch): void;
  /** The page fell behind and batches were skipped: what follows starts afresh. */
  resync(): void;
  /** The site refused a ticket (401, 403, 404): the page asks the feed now, which decides whether it stops. */
  denied?(): void;
}

/**
 * A stream's chat poll changed (the room's {"t":"poll"} message): told to the page as a window event, so the
 * rail's poll card and the stage overlay (components/live/LivePolls) hear it without the player in between.
 * Its detail: { streamKey, pollId, counts, open }.
 */
export const LIVE_POLL_EVENT = 'anvil:live-poll';

/**
 * The streamer opened a new stream (the room's {"t":"next"} message, lib/push/liveRoom next): told to the page
 * as a window event, so a page following them by name (components/live/useNextStream) asks the site at once.
 * Its detail: { streamKey } (the stream this socket is on). Nothing about the new stream rides on it.
 */
export const LIVE_NEXT_EVENT = 'anvil:live-next';

/** How long a refusal (no push server, recording off, not this viewer's to watch) is believed before asking again. */
const OFF_RETRY_MS = 5 * 60_000;

/** Opens and keeps open the socket for one stream. Returns the stop. */
export function startLiveSocket(streamKey: string, get: (url: string) => Promise<Response>, on: LiveSocketEvents): () => void {
  if (typeof WebSocket === 'undefined') return () => {};
  let stopped = false;
  let ws: WebSocket | null = null;
  let timer: ReturnType<typeof setTimeout> | null = null;
  let retry = 1_000;
  let inflate: Inflate | null = null;
  let chunks: Uint8Array[] = [];

  const later = (ms: number) => {
    if (stopped) return;
    timer = setTimeout(() => void connect(), ms);
  };

  const read = (data: ArrayBuffer) => {
    const m = decodeLiveBatch(new Uint8Array(data));
    if (!m) return;
    if (m.head.reset) {
      chunks = [];
      inflate = new Inflate((c) => chunks.push(c));
    }
    if (!inflate) return;
    chunks = [];
    inflate.push(m.body);
    const text = chunks.length === 1 ? strFromU8(chunks[0]) : strFromU8(join(chunks));
    chunks = [];
    const r = JSON.parse(text) as { frames?: unknown; looks?: Record<string, unknown> };
    const frames = Array.isArray(r.frames) ? (r.frames.filter((f) => Array.isArray(f) && typeof f[0] === 'number') as unknown[][]) : [];
    on.batch({ seq: m.head.seq, key: m.head.key, gap: m.head.gap, end: m.head.end, frames, ...(r.looks ? { looks: r.looks } : {}) });
  };

  const connect = async () => {
    if (stopped) return;
    let got: { url: string; ticket: string } | null = null;
    let status = 0;
    try {
      const res = await get(`/api/live/${encodeURIComponent(streamKey)}/push`);
      status = res.status;
      if (res.ok && res.status !== 204) got = (await res.json()) as { url: string; ticket: string };
    } catch {
      got = null;
    }
    if (stopped) return;
    if (!got) {
      // No push server here, the recording switch off, or not ours to watch: the feed alone (it says why).
      if (status === 401 || status === 403 || status === 404) on.denied?.();
      if (status === 204 || status === 401 || status === 403 || status === 404) return later(OFF_RETRY_MS);
      later(retry);
      retry = Math.min(retry * 2, 30_000);
      return;
    }
    const sock = new WebSocket(`${got.url}?live=${encodeURIComponent(got.ticket)}`);
    sock.binaryType = 'arraybuffer';
    ws = sock;
    inflate = null;
    sock.onmessage = (e) => {
      if (typeof e.data === 'string') {
        let t: unknown;
        let msg: unknown;
        try {
          msg = JSON.parse(e.data);
          t = (msg as { t?: unknown }).t;
        } catch {
          return;
        }
        const poll = t === 'poll' ? readLivePollMessage(msg) : null;
        if (poll) {
          window.dispatchEvent(new CustomEvent(LIVE_POLL_EVENT, { detail: { streamKey, ...poll } }));
          return;
        }
        if (t === 'next') {
          window.dispatchEvent(new CustomEvent(LIVE_NEXT_EVENT, { detail: { streamKey } }));
          return;
        }
        if (t === 'hello') {
          retry = 1_000;
          on.up(true);
        } else if (t === 'resync') {
          inflate = null;
          on.resync();
        }
        return;
      }
      try {
        read(e.data as ArrayBuffer);
      } catch {
        // Unreadable (a bad or missed part of the compressor's run): a new socket starts at a reset.
        sock.close();
      }
    };
    sock.onclose = (e) => {
      if (ws !== sock) return;
      ws = null;
      inflate = null;
      on.up(false);
      // 4001: the socket's time is up (or the server restarts): straight back with a fresh ticket.
      if (e.code === 4001) return later(0);
      later(retry);
      retry = Math.min(retry * 2, 30_000);
    };
  };
  void connect();
  return () => {
    stopped = true;
    if (timer) clearTimeout(timer);
    const s = ws;
    ws = null;
    s?.close();
  };
}

function join(parts: Uint8Array[]): Uint8Array {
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
