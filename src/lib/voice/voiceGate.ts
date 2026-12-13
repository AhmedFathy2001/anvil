import { NextResponse } from 'next/server';

import { verifyUser } from '@/lib/auth';
import { rateLimit } from '@/lib/rate-limit';
import { publicOrigin } from '@/lib/request-origin';
import { pushHost } from '@/lib/serverInfo';
import { voiceOn } from '@/lib/voice/voiceDropped';

/** Voice is private until it is shown: never kept by a browser or anything between. */
export const noStore = { 'Cache-Control': 'private, no-store' };
export const notFound = () => NextResponse.json({ error: 'Not found' }, { status: 404, headers: noStore });
export const bad = (error: string, status = 400) => NextResponse.json({ error }, { status, headers: noStore });

/**
 * Voice is dropped (lib/voice/voiceDropped): every voice route a viewer or streamer calls answers a 404,
 * as though it were not there. Null while voice is on.
 *
 *   const dropped = voiceDroppedGate();
 *   if (dropped) return dropped;
 */
export function voiceDroppedGate(): NextResponse | null {
  return voiceOn() ? null : notFound();
}

/** The signed-in person for a /api/voice route, rate-limited per person under `bucket`. */
export async function voiceGate(request: Request, bucket: string, limit: number): Promise<{ userId: number } | NextResponse> {
  const session = await verifyUser();
  if (!session?.userId) return NextResponse.json({ error: 'Sign in first.' }, { status: 401, headers: noStore });
  if (!(await rateLimit(request, `${bucket}:${session.userId}`, { limit, windowMs: 60_000 })).ok) {
    return NextResponse.json({ error: 'Too many requests' }, { status: 429, headers: { 'Retry-After': '60', ...noStore } });
  }
  return { userId: session.userId };
}

/** A positive int32 id from a route param, or 0. */
export function idParam(raw: string): number {
  const n = /^\d{1,10}$/.test(raw) ? Number(raw) : 0;
  return n > 0 && n <= 2_147_483_647 ? n : 0;
}

/** The push socket's address for a browser (the push host when there is one, else this site's). */
export function voiceSocketUrl(request: Request): string {
  const path = '/api/plugin/push/ws';
  if (process.env.PUSH_WS_URL) return process.env.PUSH_WS_URL;
  const host = pushHost();
  return host ? `wss://${host}${path}` : publicOrigin(request).replace(/^http/, 'ws') + path;
}

/** A request body as bytes, refused (null) past `max`: by its declared length, then while reading. */
export async function readCappedBytes(req: Request, max: number): Promise<Buffer | null> {
  const declared = Number(req.headers.get('content-length') ?? NaN);
  if (Number.isFinite(declared) && declared > max) return null;
  if (!req.body) return Buffer.alloc(0);
  const reader = req.body.getReader();
  const parts: Uint8Array[] = [];
  let size = 0;
  for (;;) {
    const { done, value } = await reader.read();
    if (done) break;
    size += value.byteLength;
    if (size > max) {
      await reader.cancel().catch(() => undefined);
      return null;
    }
    parts.push(value);
  }
  return Buffer.concat(parts);
}
