import { NextResponse } from 'next/server';

import { deleteSession, sessionOverview } from '@/lib/replaySession';

import { noStore, notFound, recordingGate } from '../gate';
import { recordingApiGate } from '@/lib/recordingSwitch';

export const dynamic = 'force-dynamic';

/**
 * GET /api/replays/sessions/:id — a recording's overview: length, the stretches held, its marked
 * moments. Its owner and their mods, or anyone it is shared with (lib/recordingRules); the clips cut
 * from it only to those who may edit it. Anyone else answers 404.
 */
export async function GET(request: Request, { params }: { params: Promise<{ id: string }> }) {
  // The recording module is off for this caller (lib/recordingSwitch): 403 { error: 'recording_off' }.
  const recordingOff = await recordingApiGate();
  if (recordingOff) return recordingOff;
  const g = await recordingGate(request, 'sessions-read', 60, params, 'watch');
  if (g instanceof NextResponse) return g;
  // Shared by a live stream: the part that was live only (lib/recordingAccess ShareRange).
  const o = await sessionOverview(g.ownerId, g.id, g.access.range);
  if (!o) return notFound();
  return NextResponse.json({ session: g.access.rights.edit ? o : { ...o, cuts: [] } }, { headers: noStore });
}

/** DELETE /api/replays/sessions/:id — its owner deletes it now (clips cut from it stay). */
export async function DELETE(request: Request, { params }: { params: Promise<{ id: string }> }) {
  // The recording module is off for this caller (lib/recordingSwitch): 403 { error: 'recording_off' }.
  const recordingOff = await recordingApiGate();
  if (recordingOff) return recordingOff;
  const g = await recordingGate(request, 'sessions-write', 20, params, 'owner');
  if (g instanceof NextResponse) return g;
  return (await deleteSession(g.ownerId, g.id)) ? NextResponse.json({ ok: true }, { headers: noStore }) : notFound();
}
