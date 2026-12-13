import { NextResponse } from 'next/server';

import { setRecordingVisibility } from '@/lib/recordingAccess';
import { RECORDING_VISIBILITIES, recordingPath, type RecordingVisibility } from '@/lib/recordingRules';

import { noStore, recordingGate } from '../../gate';
import { recordingApiGate } from '@/lib/recordingSwitch';

export const dynamic = 'force-dynamic';

/**
 * PATCH /api/replays/sessions/:id/visibility {visibility, clanId?} — its owner chooses who else may
 * watch it: 'private' (them and their mods), 'public', 'clan' (a clan they are in) or 'link' (a fresh
 * unguessable code). Answers its address to share.
 */
export async function PATCH(request: Request, { params }: { params: Promise<{ id: string }> }) {
  // The recording module is off for this caller (lib/recordingSwitch): 403 { error: 'recording_off' }.
  const recordingOff = await recordingApiGate();
  if (recordingOff) return recordingOff;
  const g = await recordingGate(request, 'sessions-write', 20, params, 'owner');
  if (g instanceof NextResponse) return g;
  const body = (await request.json().catch(() => null)) as { visibility?: unknown; clanId?: unknown } | null;
  const v = body?.visibility;
  if (typeof v !== 'string' || !(RECORDING_VISIBILITIES as readonly string[]).includes(v)) return NextResponse.json({ error: 'Pick who may watch it.' }, { status: 400, headers: noStore });
  const clanId = typeof body?.clanId === 'number' && Number.isInteger(body.clanId) && body.clanId > 0 ? body.clanId : null;
  const r = await setRecordingVisibility(g.ownerId, g.id, v as RecordingVisibility, clanId);
  if (!r.ok) return NextResponse.json({ error: r.error }, { status: r.status, headers: noStore });
  return NextResponse.json({ visibility: r.visibility, clanId: r.clanId, path: recordingPath(g.id, r.visibility, r.code) }, { headers: noStore });
}
