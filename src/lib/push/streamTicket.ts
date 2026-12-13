import crypto from 'node:crypto';

/**
 * A watch page's pass onto a live stream's room on the push socket (lib/push/liveRoom). The site signs it
 * after the very checks its feed makes (api/live/<key>/push: the recording switch, the stream's own gate);
 * the push server only verifies it. Its own key, derived from the shared secret under its own label, so
 * no push, voice or other ticket can pass as one.
 *
 *   s  the stream's id      o  1 when the viewer is the streamer (they watch even while hidden)
 *   d  the stream's delay   x  expiry (epoch ms)
 *
 * The socket it opens lives LIVE_SOCKET_MAX_MS at most, then the page asks again: who may watch is
 * decided again by the site at least that often (a clan stream's viewer who left the clan, say).
 */
export interface StreamScope {
  streamId: number;
  owner: boolean;
  delayMs: number;
}

/** Rides in the socket's address (a browser can't set headers on one): short. */
export const STREAM_TICKET_TTL_MS = 2 * 60_000;
export const LIVE_SOCKET_MAX_MS = 10 * 60_000;

export function streamTicketKey(sessionSecret: string): Buffer {
  return crypto.createHmac('sha256', sessionSecret).update('anvil-live-ticket:v1').digest();
}

const mac = (body: string, key: Buffer) => crypto.createHmac('sha256', key).update(body).digest('base64url');

export function signStreamTicket(scope: StreamScope, key: Buffer, nowMs: number, ttlMs = STREAM_TICKET_TTL_MS): string {
  const body = Buffer.from(JSON.stringify({ s: scope.streamId, o: scope.owner ? 1 : 0, d: Math.max(0, Math.round(scope.delayMs)), x: nowMs + Math.min(ttlMs, STREAM_TICKET_TTL_MS) })).toString('base64url');
  return `${body}.${mac(body, key)}`;
}

export function verifyStreamTicket(ticket: string, key: Buffer, nowMs: number): (StreamScope & { expiresMs: number }) | null {
  if (typeof ticket !== 'string' || ticket.length > 512) return null;
  const dot = ticket.indexOf('.');
  if (dot <= 0) return null;
  const body = ticket.slice(0, dot);
  const given = Buffer.from(ticket.slice(dot + 1));
  const want = Buffer.from(mac(body, key));
  if (given.length !== want.length || !crypto.timingSafeEqual(given, want)) return null;
  try {
    const p = JSON.parse(Buffer.from(body, 'base64url').toString('utf8'));
    if (typeof p.x !== 'number' || p.x <= nowMs) return null;
    if (!Number.isInteger(p.s) || p.s <= 0 || !Number.isInteger(p.d) || p.d < 0) return null;
    return { streamId: p.s, owner: p.o === 1, delayMs: p.d, expiresMs: p.x };
  } catch {
    return null;
  }
}
