// What one Discord call can be pointed at (lib/discordActivityCall), checked without the database.

export type WatchKind = 'live' | 'replay' | 'clip';
export interface WatchPick {
  kind: WatchKind;
  ref: string;
}

const INSTANCE_RE = /^[A-Za-z0-9_-]{1,80}$/;
const REF_RE = /^[A-Za-z0-9_-]{1,64}$/;

export function isInstanceId(v: unknown): v is string {
  return typeof v === 'string' && INSTANCE_RE.test(v);
}

export function parsePick(kind: unknown, ref: unknown): WatchPick | null {
  if ((kind !== 'live' && kind !== 'replay' && kind !== 'clip') || typeof ref !== 'string' || !REF_RE.test(ref)) return null;
  return { kind, ref };
}

/**
 * One call's state: what it watches, who hosts it (their Discord id), and whether anyone in the call
 * may switch it ("anyone") or only the host. The first person in the call to open the Activity hosts.
 */
export interface CallState {
  pick: WatchPick | null;
  host: string | null;
  anyone: boolean;
}

const DISCORD_ID_RE = /^\d{5,25}$/;
export const isDiscordUserId = (v: unknown): v is string => typeof v === 'string' && DISCORD_ID_RE.test(v);

/** The state spelled as the tail of a stored key: kind:ref:host:anyone ('-' for nothing). */
export function encodeCallState(s: CallState): string {
  return [s.pick?.kind ?? '-', s.pick?.ref ?? '-', s.host ?? '-', s.anyone ? '1' : '0'].join(':');
}

export function decodeCallState(tail: string): CallState {
  const [kind, ref, host, anyone] = tail.split(':');
  return { pick: kind === '-' ? null : parsePick(kind, ref), host: isDiscordUserId(host) ? host : null, anyone: anyone === '1' };
}

/**
 * Whether `me` may point the whole call at something: the host may, anyone may when the host has
 * opened it to everyone, and with no host yet the first to pick becomes the host.
 */
export function maySwitch(s: CallState, me: string): boolean {
  return !s.host || s.host === me || s.anyone;
}
