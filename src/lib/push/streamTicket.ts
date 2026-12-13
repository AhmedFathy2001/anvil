import crypto from 'node:crypto';

/**
 * A watch page's pass onto a live stream's room on the push socket (lib/push/liveRoom). The site signs it
 * after the very checks its feed makes (api/live/<key>/push: the recording switch, the stream's own gate);
 * the push server only verifies it. Its own key, derived from the shared secret under its own label, so
 * no push, voice or other ticket can pass as one.
 *
 *   s  the stream's id      o  1 when the viewer is the streamer (they watch even while hidden)
 *   d  the stream's delay   v  'p', 'c' or 'l': public, clan or link when signed
 *   c  the stream's clan (a clan stream: its pages are let go when someone leaves that clan)
 *   x  expiry (epoch ms)
 *
 * The socket it opens lives liveSocketMaxMs at most, then the page asks again: who may watch is decided
 * again by the site at least that often. Changes that narrow who may watch also close it at once
 * (lib/push/liveWire live-revoke); the short life on clan and link streams is the backstop.
 */
export interface StreamScope {
  streamId: number;
  owner: boolean;
  delayMs: number;
  visibility: 'public' | 'clan' | 'link';
  clanId: number | null;
}

/** Rides in the socket's address (a browser can't set headers on one): short. */
export const STREAM_TICKET_TTL_MS = 2 * 60_000;
export const LIVE_SOCKET_MAX_MS = 10 * 60_000;
/** A clan or link stream's socket: a minute at most, so a missed revoke can't keep anyone watching long. */
export const LIVE_SOCKET_MAX_NARROW_MS = 60_000;

export const liveSocketMaxMs = (visibility: StreamScope['visibility']): number => (visibility === 'public' ? LIVE_SOCKET_MAX_MS : LIVE_SOCKET_MAX_NARROW_MS);

const VIS = { public: 'p', clan: 'c', link: 'l' } as const;
const SIV: Record<string, StreamScope['visibility']> = { p: 'public', c: 'clan', l: 'link' };

export function streamTicketKey(sessionSecret: string): Buffer {
  return crypto.createHmac('sha256', sessionSecret).update('anvil-live-ticket:v1').digest();
}

const mac = (body: string, key: Buffer) => crypto.createHmac('sha256', key).update(body).digest('base64url');

export function signStreamTicket(scope: StreamScope, key: Buffer, nowMs: number, ttlMs = STREAM_TICKET_TTL_MS): string {
  const body = Buffer.from(JSON.stringify({ s: scope.streamId, o: scope.owner ? 1 : 0, d: Math.max(0, Math.round(scope.delayMs)), v: VIS[scope.visibility], c: scope.clanId, x: nowMs + Math.min(ttlMs, STREAM_TICKET_TTL_MS) })).toString('base64url');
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
    if (!Number.isInteger(p.s) || p.s <= 0 || !Number.isInteger(p.d) || p.d < 0 || !SIV[p.v]) return null;
    if (p.c !== null && !(Number.isInteger(p.c) && p.c > 0)) return null;
    return { streamId: p.s, owner: p.o === 1, delayMs: p.d, visibility: SIV[p.v], clanId: p.c, expiresMs: p.x };
  } catch {
    return null;
  }
}
