import crypto from 'node:crypto';

/**
 * A pass onto a live stream's voice room on the push socket (lib/push/voice). The site signs it
 * after its own checks (api/voice/live/ticket for the streamer, api/live/<key>/voice for a viewer);
 * the push server only verifies it. Its own key, derived from the shared secret under its own label,
 * so neither a push ticket nor any other token can pass as one.
 *
 *   s  the stream's id      r  's' (the streamer, sends) or 'l' (listens)
 *   d  the stream's delay   p  1 when this listener may hear PC audio
 *   x  expiry (epoch ms)
 */
export interface VoiceScope {
  streamId: number;
  role: 'send' | 'listen';
  delayMs: number;
  /** May hear PC audio (a listener on a public stream whose streamer keeps it off public ones may not). */
  pc: boolean;
}

/** Rides in the socket's address (a browser can't set headers on one): short. */
export const VOICE_TICKET_TTL_MS = 2 * 60_000;
/** A socket lives this long at most before it reconnects with a fresh ticket (re-checked by the site). */
export const VOICE_SOCKET_MAX_MS = 30 * 60_000;

export function voiceTicketKey(sessionSecret: string): Buffer {
  return crypto.createHmac('sha256', sessionSecret).update('anvil-voice-ticket:v1').digest();
}

const mac = (body: string, key: Buffer) => crypto.createHmac('sha256', key).update(body).digest('base64url');

export function signVoiceTicket(scope: VoiceScope, key: Buffer, nowMs: number, ttlMs = VOICE_TICKET_TTL_MS): string {
  const body = Buffer.from(
    JSON.stringify({ s: scope.streamId, r: scope.role === 'send' ? 's' : 'l', d: Math.max(0, Math.round(scope.delayMs)), p: scope.pc ? 1 : 0, x: nowMs + Math.min(ttlMs, VOICE_TICKET_TTL_MS) }),
  ).toString('base64url');
  return `${body}.${mac(body, key)}`;
}

export function verifyVoiceTicket(ticket: string, key: Buffer, nowMs: number): VoiceScope | null {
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
    if (!Number.isInteger(p.s) || p.s <= 0 || (p.r !== 's' && p.r !== 'l') || !Number.isInteger(p.d) || p.d < 0) return null;
    return { streamId: p.s, role: p.r === 's' ? 'send' : 'listen', delayMs: p.d, pc: p.p === 1 };
  } catch {
    return null;
  }
}
