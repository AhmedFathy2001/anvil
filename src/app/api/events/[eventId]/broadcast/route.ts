import { NextResponse } from 'next/server';

import { verifyUser } from '@/lib/auth';
import { eventBroadcast } from '@/lib/broadcast';
import { viewerIsClanInsider } from '@/lib/clanInsider';
import { readableEventForRequest } from '@/lib/eventScope';
import { rateLimit } from '@/lib/rate-limit';
import { recordingApiGate } from '@/lib/recordingSwitch';
import { standingsScopeForRequest } from '@/lib/standingsAccess';

export const dynamic = 'force-dynamic';

const noStore = { 'Cache-Control': 'private, no-store' };

/**
 * GET /api/events/:id/broadcast — the broadcast page's state (lib/broadcast eventBroadcast): the
 * board's teams, tiles and results, each team's results held to its own stream delay, and the
 * streams this viewer may watch. Asked every few seconds by the page.
 *
 * Gates, in order: the recording switch (403 recording_off), the event's own visibility (404 for
 * anyone who may not see it), then inside: hidden tiles, hidden standings and each stream's rules.
 */
export async function GET(request: Request, { params }: { params: Promise<{ eventId: string }> }) {
  const off = await recordingApiGate();
  if (off) return off;
  if (!(await rateLimit(request, 'broadcast-state', { limit: 40, windowMs: 60_000 })).ok) {
    return NextResponse.json({ error: 'Too many requests' }, { status: 429, headers: { 'Retry-After': '60', ...noStore } });
  }
  const id = Number((await params).eventId);
  const event = Number.isInteger(id) ? await readableEventForRequest(request, id) : null;
  if (!event) return NextResponse.json({ error: 'Not found' }, { status: 404, headers: noStore });
  const session = await verifyUser().catch(() => null);
  const scope = await standingsScopeForRequest(request, event);
  const state = await eventBroadcast(event, { userId: session?.userId ?? null, insider: viewerIsClanInsider }, scope);
  return NextResponse.json(state, { headers: noStore });
}
