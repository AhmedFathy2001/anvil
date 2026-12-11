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
