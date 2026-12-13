/**
 * Live batches on the push socket (push/server.ts, lib/push/liveRoom): what a watch page hears instead of
 * asking /api/live/<key>/feed every half second. Pure and import-free: the push server runs it under Node's
 * type stripping, the browser imports it too.
 *
 * Batch (binary, big-endian):
 *   0     u8   LIVE_WIRE_V
 *   1     u8   flags: LIVE_KEY (a key batch: the whole interface), LIVE_GAP (a batch before it never came),
 *              LIVE_RESET (a new compressor starts here), LIVE_END (the streamer's last batch)
 *   2..5  u32  the batch's seq (the plugin's live batch number)
 *   6..        the batch's JSON ({v: 1, frames, looks}, as the ring keeps it) raw-deflated on the ROOM's
 *              compressor and sync-flushed: one compressor per stream, its window carried from batch to
 *              batch and started afresh at each key batch (LIVE_RESET). A delta batch is mostly the tick
 *              before it again, so it costs about half of what it costs gzipped on its own. A page reads
 *              them in order on one inflater (fflate Inflate), started afresh at every LIVE_RESET; a page
 *              that joins (or falls behind) is first handed the batches since the last reset, so it
 *              can always read on.
 *
 * Text messages (JSON):
 *   {"t":"hello","delayMs":0}   server to a page first
 *   {"t":"resync"}              the page fell too far behind: batches were skipped, the next starts afresh
 *   {"t":"gone"}                the stream is no longer this page's to watch (its ticket is asked again)
 *
 * NOTIFY (lib/liveStream storeLiveBatch → push server), one per batch kept:
 *   {"k":"live","s":<stream id>,"q":<seq>,"f":<first tick ms>,"t":<last tick ms>,"y":1 key,"e":1 end,"d":<delay ms>}
 * and when who may watch may have narrowed (the streamer changed who may watch, a mod banned or timed someone
 * out: lib/liveStream notifyLiveRevoke; someone left or was removed from a clan: migration 0375's trigger):
 *   {"k":"live-revoke","s":[<stream id>, ...]}   or   {"k":"live-revoke","c":<clan id>}
 * Every page but the streamer's own in those rooms (a clan's: its clan streams) is closed with 4001 and asks
 * the site for a new ticket, which runs the stream's whole gate again.
 */

export const LIVE_WIRE_V = 1;
export const LIVE_HEADER_BYTES = 6;
export const LIVE_KEY = 1;
export const LIVE_GAP = 2;
export const LIVE_RESET = 4;
export const LIVE_END = 8;

export interface LiveWireHead {
  seq: number;
  key: boolean;
  gap: boolean;
  reset: boolean;
  end: boolean;
}

/** One batch's message: the header, then its deflated bytes. */
export function encodeLiveBatch(h: LiveWireHead, body: Uint8Array): Uint8Array {
  const out = new Uint8Array(LIVE_HEADER_BYTES + body.length);
  out[0] = LIVE_WIRE_V;
  out[1] = (h.key ? LIVE_KEY : 0) | (h.gap ? LIVE_GAP : 0) | (h.reset ? LIVE_RESET : 0) | (h.end ? LIVE_END : 0);
  new DataView(out.buffer, out.byteOffset, out.byteLength).setUint32(2, h.seq >>> 0);
  out.set(body, LIVE_HEADER_BYTES);
  return out;
}

/** A batch message's header and body, or null when it isn't one this page reads (another version). */
export function decodeLiveBatch(b: Uint8Array): { head: LiveWireHead; body: Uint8Array } | null {
  if (b.length < LIVE_HEADER_BYTES || b[0] !== LIVE_WIRE_V) return null;
  const f = b[1];
  const seq = new DataView(b.buffer, b.byteOffset, b.byteLength).getUint32(2);
  return {
    head: { seq, key: (f & LIVE_KEY) !== 0, gap: (f & LIVE_GAP) !== 0, reset: (f & LIVE_RESET) !== 0, end: (f & LIVE_END) !== 0 },
    body: b.subarray(LIVE_HEADER_BYTES),
  };
}

/** A batch kept, as its NOTIFY says. */
export interface LiveNotice {
  streamId: number;
  seq: number;
  fromMs: number;
  toMs: number;
  key: boolean;
  end: boolean;
  delayMs: number;
}

export function liveNoticePayload(n: LiveNotice): string {
  return JSON.stringify({ k: 'live', s: n.streamId, q: n.seq, f: n.fromMs, t: n.toMs, y: n.key ? 1 : 0, e: n.end ? 1 : 0, d: n.delayMs });
}

export type LiveRevoke = { streams: number[] } | { clanId: number };

export function liveRevokePayload(r: LiveRevoke): string {
  return JSON.stringify('clanId' in r ? { k: 'live-revoke', c: r.clanId } : { k: 'live-revoke', s: r.streams });
}

/** A NOTIFY payload read as a revoke, or null when it is something else. */
export function parseLiveRevoke(payload: string): LiveRevoke | null {
  if (!payload.startsWith('{"k":"live-revoke"')) return null;
  try {
    const p = JSON.parse(payload) as Record<string, unknown>;
    if (Number.isSafeInteger(p.c) && (p.c as number) > 0) return { clanId: p.c as number };
    if (Array.isArray(p.s)) {
      const streams = p.s.filter((x): x is number => Number.isSafeInteger(x) && (x as number) > 0);
      return streams.length ? { streams } : null;
    }
    return null;
  } catch {
    return null;
  }
}

/** A NOTIFY payload read as a live batch notice, or null when it is something else. */
export function parseLiveNotice(payload: string): LiveNotice | null {
  if (!payload.startsWith('{"k":"live"')) return null;
  try {
    const p = JSON.parse(payload) as Record<string, unknown>;
    const int = (v: unknown) => typeof v === 'number' && Number.isSafeInteger(v);
    if (!int(p.s) || !int(p.q) || !int(p.f) || !int(p.t) || !int(p.d) || (p.s as number) <= 0 || (p.q as number) < 0 || (p.d as number) < 0) return null;
    return { streamId: p.s as number, seq: p.q as number, fromMs: p.f as number, toMs: p.t as number, key: p.y === 1, end: p.e === 1, delayMs: p.d as number };
  } catch {
    return null;
  }
}
