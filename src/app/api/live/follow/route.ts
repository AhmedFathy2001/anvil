import { NextResponse } from 'next/server';

import { verifyUser } from '@/lib/auth';
import { streamerByName } from '@/lib/liveFollow';
import { rateLimit } from '@/lib/rate-limit';

import { followWrite } from '../followWrite';

export const dynamic = 'force-dynamic';

/**
 * POST /api/live/follow {name, follow?: boolean, alerts?: boolean} — follow a streamer from their page
 * when they aren't live (/live/<name>): a verified character that has streamed. The same answers as
 * /api/live/:key/follow; an unknown name is 404.
 */
export async function POST(request: Request) {
  if (!(await rateLimit(request, 'live-follow-name', { limit: 30, windowMs: 60_000 })).ok) {
    return NextResponse.json({ error: 'Too many requests' }, { status: 429, headers: { 'Retry-After': '60' } });
  }
  const body = (await request.clone().json().catch(() => null)) as { name?: unknown } | null;
  const name = typeof body?.name === 'string' ? body.name.slice(0, 40) : '';
  const streamer = name ? await streamerByName(name) : null;
  if (!streamer) return NextResponse.json({ error: 'Not found' }, { status: 404 });
  const session = await verifyUser().catch(() => null);
  return followWrite(request, session?.userId ?? null, streamer.userId);
}
