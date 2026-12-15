import { NextResponse } from 'next/server';

import { setRecordingTitle } from '@/lib/replayTitle';

import { noStore, recordingGate } from '../../gate';
import { recordingApiGate } from '@/lib/recordingSwitch';

export const dynamic = 'force-dynamic';

/**
 * PATCH /api/replays/sessions/:id/title {title} — its owner titles it (string, or null/empty for the default
 * name; lib/replayTitleRules). Anyone else gets the gate's 404. 200 {title, name}: the stored title and the
 * name it shows now. 400 {error} says why a title was refused.
 */
export async function PATCH(request: Request, { params }: { params: Promise<{ id: string }> }) {
  // The recording module is off for this caller (lib/recordingSwitch): 403 { error: 'recording_off' }.
  const recordingOff = await recordingApiGate();
  if (recordingOff) return recordingOff;
  const g = await recordingGate(request, 'sessions-write', 20, params, 'owner');
  if (g instanceof NextResponse) return g;
  const body = (await request.json().catch(() => null)) as { title?: unknown } | null;
  if (!body || typeof body !== 'object' || !('title' in body)) return NextResponse.json({ error: 'Send a title.' }, { status: 400, headers: noStore });
  const r = await setRecordingTitle(g.ownerId, g.id, body.title);
  if (!r.ok) return NextResponse.json({ error: r.error }, { status: r.status, headers: noStore });
  return NextResponse.json({ title: r.title, name: r.name }, { headers: noStore });
}
