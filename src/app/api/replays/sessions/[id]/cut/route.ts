import { NextResponse } from 'next/server';

import { cutSession } from '@/lib/replaySession';

import { noStore, recordingGate } from '../../gate';
import { recordingApiGate } from '@/lib/recordingSwitch';

export const dynamic = 'force-dynamic';

/**
 * POST /api/replays/sessions/:id/cut {from, to, title?} — keeps a stretch of your session (ms from
 * its start, at most 5 minutes) as a replay of its own: 200 { id }, the replay id the studio opens.
 * It is private, outlives the session, and can go in sequences like any replay.
 */
export async function POST(request: Request, { params }: { params: Promise<{ id: string }> }) {
  // The recording module is off for this caller (lib/recordingSwitch): 403 { error: 'recording_off' }.
  const recordingOff = await recordingApiGate();
  if (recordingOff) return recordingOff;
  const g = await recordingGate(request, 'sessions-write', 20, params, 'edit');
  if (g instanceof NextResponse) return g;
  const body = (await request.json().catch(() => null)) as { from?: unknown; to?: unknown; title?: unknown } | null;
  const from = typeof body?.from === 'number' ? body.from : NaN;
  const to = typeof body?.to === 'number' ? body.to : NaN;
  if (!Number.isFinite(from) || !Number.isFinite(to) || to <= from) return NextResponse.json({ error: 'Pick a stretch first.' }, { status: 400, headers: noStore });
  const title = typeof body?.title === 'string' ? body.title.slice(0, 80) : null;
  // The owner's clip either way; a mod's is credited to them (clips.clipped_by).
  const r = await cutSession(g.ownerId, g.id, from, to, title, g.viewerId, g.access.range);
  return r.ok ? NextResponse.json({ id: r.clipId }, { headers: noStore }) : NextResponse.json({ error: r.error }, { status: r.status, headers: noStore });
}
