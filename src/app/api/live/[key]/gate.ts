import { NextResponse } from 'next/server';

import { verifyUser } from '@/lib/auth';
import { viewerIsClanInsider } from '@/lib/clanInsider';
import { mayWatch, streamByKey, type StreamRow } from '@/lib/liveStream';
import { isStreamKey } from '@/lib/liveStreamRules';
import { rateLimit } from '@/lib/rate-limit';

export const noStore = { 'Cache-Control': 'private, no-store' };
export const notFound = () => NextResponse.json({ error: 'Not found' }, { status: 404, headers: noStore });

/**
 * A stream this viewer may watch, for a /api/live/<key> route, rate-limited per address under
 * `bucket`. Not there, not theirs to see and a malformed key all answer the same 404, so nothing
 * about a stream is learned without its key.
 */
export async function streamGate(request: Request, bucket: string, limit: number, params: Promise<{ key: string }>): Promise<{ stream: StreamRow; userId: number | null } | NextResponse> {
  if (!(await rateLimit(request, bucket, { limit, windowMs: 60_000 })).ok) {
    return NextResponse.json({ error: 'Too many requests' }, { status: 429, headers: { 'Retry-After': '60', ...noStore } });
  }
  const key = (await params).key;
  if (!isStreamKey(key)) return notFound();
  const stream = await streamByKey(key);
  if (!stream) return notFound();
  const session = await verifyUser().catch(() => null);
  const userId = session?.userId ?? null;
  if (!(await mayWatch(stream, userId, viewerIsClanInsider))) return notFound();
  return { stream, userId };
}
