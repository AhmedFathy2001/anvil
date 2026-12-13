import { NextResponse } from 'next/server';

import { deleteVersion, saveVersion } from '@/lib/recordingAccess';

import { noStore, notFound, recordingGate } from '../../../gate';
import { recordingApiGate } from '@/lib/recordingSwitch';

export const dynamic = 'force-dynamic';

type P = { params: Promise<{ id: string; vid: string }> };
const vidOf = async (params: P['params']) => {
  const raw = (await params).vid;
  return /^\d{1,10}$/.test(raw) && Number(raw) > 0 && Number(raw) <= 2_147_483_647 ? Number(raw) : null;
};

/** PUT /api/replays/sessions/:id/versions/:vid — saves over a version: its owner any, a mod their own. */
export async function PUT(request: Request, { params }: P) {
  // The recording module is off for this caller (lib/recordingSwitch): 403 { error: 'recording_off' }.
  const recordingOff = await recordingApiGate();
  if (recordingOff) return recordingOff;
  const g = await recordingGate(request, 'sessions-write', 20, params, 'edit');
  if (g instanceof NextResponse) return g;
  const vid = await vidOf(params);
  if (!vid) return notFound();
  const r = await saveVersion(g.access, g.viewerId!, vid, await request.json().catch(() => null));
  return r.ok ? NextResponse.json({ version: r.version }, { headers: noStore }) : NextResponse.json({ error: r.error }, { status: r.status, headers: noStore });
}

/** DELETE /api/replays/sessions/:id/versions/:vid — deletes a version (never the recording): its owner any, a mod their own. */
export async function DELETE(request: Request, { params }: P) {
  // The recording module is off for this caller (lib/recordingSwitch): 403 { error: 'recording_off' }.
  const recordingOff = await recordingApiGate();
  if (recordingOff) return recordingOff;
  const g = await recordingGate(request, 'sessions-write', 20, params, 'edit');
  if (g instanceof NextResponse) return g;
  const vid = await vidOf(params);
  if (!vid) return notFound();
  const r = await deleteVersion(g.access, g.viewerId!, vid);
  return r.ok ? NextResponse.json({ ok: true }, { headers: noStore }) : NextResponse.json({ error: r.status === 403 ? 'Only the owner and whoever saved it can delete this version.' : 'Not found' }, { status: r.status, headers: noStore });
}
