import { NextResponse } from 'next/server';

import { saveVersion, versionsOf } from '@/lib/recordingAccess';

import { noStore, recordingGate } from '../../gate';
import { recordingApiGate } from '@/lib/recordingSwitch';

export const dynamic = 'force-dynamic';

/**
 * GET /api/replays/sessions/:id/versions — the versions saved on top of a recording (its owner and
 * their mods only). POST {title, aspect, segments, audio} — saves a new one, every clip in it cut from
 * this recording. The recording itself is never changed.
 */
export async function GET(request: Request, { params }: { params: Promise<{ id: string }> }) {
  // The recording module is off for this caller (lib/recordingSwitch): 403 { error: 'recording_off' }.
  const recordingOff = await recordingApiGate();
  if (recordingOff) return recordingOff;
  const g = await recordingGate(request, 'sessions-read', 60, params, 'edit');
  if (g instanceof NextResponse) return g;
  return NextResponse.json({ versions: await versionsOf(g.id) }, { headers: noStore });
}

export async function POST(request: Request, { params }: { params: Promise<{ id: string }> }) {
  // The recording module is off for this caller (lib/recordingSwitch): 403 { error: 'recording_off' }.
  const recordingOff = await recordingApiGate();
  if (recordingOff) return recordingOff;
  const g = await recordingGate(request, 'sessions-write', 20, params, 'edit');
  if (g instanceof NextResponse) return g;
  const r = await saveVersion(g.access, g.viewerId!, null, await request.json().catch(() => null));
  return r.ok ? NextResponse.json({ version: r.version }, { headers: noStore }) : NextResponse.json({ error: r.error }, { status: r.status, headers: noStore });
}
