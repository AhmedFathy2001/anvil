import { NextResponse } from 'next/server';

import { hostEnd } from '@/lib/liveMod';
import { rateLimitByKey } from '@/lib/rate-limit';

import { noStore, streamGate } from '../gate';
import { recordingApiGate } from '@/lib/recordingSwitch';

export const dynamic = 'force-dynamic';

/**
 * POST /api/live/:key/end — the streamer ends their running stream from the host bar: it ends on
 * Anvil now and their Anvil Reel is told to stop (lib/liveMod endStream). The streamer only; their
 * mods get 403. 409 once it has ended.
 */
export async function POST(request: Request, { params }: { params: Promise<{ key: string }> }) {
  // The recording module is off for this caller (lib/recordingSwitch): 403 { error: 'recording_off' }.
  const recordingOff = await recordingApiGate();
  if (recordingOff) return recordingOff;
  const g = await streamGate(request, 'live-end', 10, params);
  if (g instanceof NextResponse) return g;
  if (g.userId == null) return NextResponse.json({ error: 'Sign in first.' }, { status: 401, headers: noStore });
  if (!(await rateLimitByKey('live-end-user', String(g.userId), { limit: 6, windowMs: 60_000 })).ok) {
    return NextResponse.json({ error: 'Too many requests' }, { status: 429, headers: { 'Retry-After': '60', ...noStore } });
  }
  const r = await hostEnd(g.stream, g.userId);
  return r.ok ? NextResponse.json({ ok: true }, { headers: noStore }) : NextResponse.json({ error: r.error }, { status: r.status, headers: noStore });
}
