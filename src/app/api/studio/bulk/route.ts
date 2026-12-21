import { NextResponse } from 'next/server';

import { verifyUser } from '@/lib/auth';
import { rateLimit } from '@/lib/rate-limit';
import { recordingApiGate } from '@/lib/recordingSwitch';
import { runBulk } from '@/lib/studioBulk';
import { readBulk } from '@/lib/studioRules';

export const dynamic = 'force-dynamic';

const noStore = { 'Cache-Control': 'private, no-store' };

/**
 * POST /api/studio/bulk {action: 'hide' | 'show' | 'delete' | 'visibility', visibility?, items: [{kind: 'clip' | 'recording', id}]}
 * — Your studio's bulk edit. Each item runs through the checks of its own route (lib/studioBulk), so only
 * the signed-in person's own items change; the rest come back skipped. 200 {results: [{kind, id, result}]}.
 */
export async function POST(request: Request) {
  // The recording module is off for this caller (lib/recordingSwitch): 403 { error: 'recording_off' }.
  const recordingOff = await recordingApiGate();
  if (recordingOff) return recordingOff;
  const session = await verifyUser().catch(() => null);
  if (!session?.userId) return NextResponse.json({ error: 'Sign in first.' }, { status: 401, headers: noStore });
  if (!(await rateLimit(request, `studio-bulk:${session.userId}`, { limit: 10, windowMs: 60_000 })).ok) {
    return NextResponse.json({ error: 'Too many requests' }, { status: 429, headers: { 'Retry-After': '60' } });
  }
  const read = readBulk(await request.json().catch(() => null));
  if (!read.ok) return NextResponse.json({ error: read.error }, { status: 400, headers: noStore });
  return NextResponse.json({ results: await runBulk(session.userId, read.action, read.items) }, { headers: noStore });
}
