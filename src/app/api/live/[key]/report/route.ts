import { NextResponse } from 'next/server';

import { reportStream } from '@/lib/liveStaff';
import { rateLimitByKey } from '@/lib/rate-limit';

import { noStore, streamGate } from '../gate';
import { recordingApiGate } from '@/lib/recordingSwitch';

export const dynamic = 'force-dynamic';

/**
 * POST /api/live/:key/report {reason, note?, lineId?} — a signed-in viewer reports the stream, or one
 * of its chat lines, to Anvil staff (/staff/live). Who may report is who may watch. The same report
 * again within a few minutes is taken once; a person sends at most 5 a minute and 30 a day.
 */
export async function POST(request: Request, { params }: { params: Promise<{ key: string }> }) {
  // The recording module is off for this caller (lib/recordingSwitch): 403 { error: 'recording_off' }.
  const recordingOff = await recordingApiGate();
  if (recordingOff) return recordingOff;
  const g = await streamGate(request, 'live-report', 10, params);
  if (g instanceof NextResponse) return g;
  if (g.userId == null) return NextResponse.json({ error: 'Sign in to report.' }, { status: 401, headers: noStore });
  const minute = await rateLimitByKey('live-report-user', String(g.userId), { limit: 5, windowMs: 60_000 });
  const day = minute.ok ? await rateLimitByKey('live-report-day', String(g.userId), { limit: 30, windowMs: 86_400_000 }) : minute;
  if (!day.ok) return NextResponse.json({ error: 'You have sent a lot of reports. Try again later.' }, { status: 429, headers: { 'Retry-After': '60', ...noStore } });
  const body = await request.json().catch(() => null);
  const r = await reportStream(g.stream, g.userId, body);
  return r.ok ? NextResponse.json({ ok: true }, { headers: noStore }) : NextResponse.json({ error: r.error }, { status: r.status, headers: noStore });
}
