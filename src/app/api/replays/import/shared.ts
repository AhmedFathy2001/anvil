import { NextResponse } from 'next/server';

import { verifyUser } from '@/lib/auth';
import { rateLimit, rateLimitHeaders } from '@/lib/rate-limit';
import { recordingApiGate } from '@/lib/recordingSwitch';

export const noStore = { 'Cache-Control': 'private, no-store' };

export const fail = (status: number, error: string, extra: Record<string, unknown> = {}) => NextResponse.json({ error, ...extra }, { status, headers: noStore });

/**
 * Who may upload a recording file (POST /api/replays/import*): signed in, the recording module open to them
 * (lib/recordingSwitch), and under the per-person limits of `bucket` (per minute, and per day when `perDay`).
 */
export async function importGate(request: Request, bucket: string, perMin: number, perDay?: number): Promise<{ userId: number } | NextResponse> {
  const session = await verifyUser().catch(() => null);
  if (!session?.userId) return fail(401, 'Sign in first.');
  const off = await recordingApiGate(session.userId);
  if (off) return off;
  const minute = await rateLimit(request, `${bucket}:${session.userId}`, { limit: perMin, windowMs: 60_000 });
  if (!minute.ok) return NextResponse.json({ error: 'Too many uploads, slowing down.' }, { status: 429, headers: { ...noStore, ...rateLimitHeaders(minute) } });
  if (perDay) {
    const day = await rateLimit(request, `${bucket}-day:${session.userId}`, { limit: perDay, windowMs: 86_400_000 });
    if (!day.ok) return NextResponse.json({ error: 'You’ve uploaded as much as one day allows. Try again tomorrow.', today: true }, { status: 429, headers: { ...noStore, ...rateLimitHeaders(day) } });
  }
  return { userId: session.userId };
}

/** Binary bodies only: never a form or JSON posing as a file. */
export function binaryBody(request: Request, types: readonly string[]): boolean {
  const type = (request.headers.get('content-type') ?? '').split(';')[0].trim().toLowerCase();
  return types.includes(type);
}

/** The body, or null once it passes `max` bytes (reading stops there; a false or missing length never matters). */
export async function readCapped(request: Request, max: number): Promise<Buffer | null> {
  if (Number(request.headers.get('content-length') || 0) > max) return null;
  const reader = request.body?.getReader();
  if (!reader) return Buffer.alloc(0);
  const parts: Uint8Array[] = [];
  let size = 0;
  for (;;) {
    const { done, value } = await reader.read();
    if (done) return Buffer.concat(parts);
    size += value.byteLength;
    if (size > max) {
      await reader.cancel().catch(() => undefined);
      return null;
    }
    parts.push(value);
  }
}
