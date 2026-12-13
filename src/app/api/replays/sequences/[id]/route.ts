import { NextResponse } from 'next/server';

import { verifyUser } from '@/lib/auth';
import { rateLimit } from '@/lib/rate-limit';
import { deleteSequence, saveSequence } from '@/lib/replayStudio';
import { recordingApiGate } from '@/lib/recordingSwitch';

export const dynamic = 'force-dynamic';

const noStore = { 'Cache-Control': 'private, no-store' };
const notFound = () => NextResponse.json({ error: 'Not found' }, { status: 404, headers: noStore });

async function gate(request: Request, params: Promise<{ id: string }>): Promise<{ userId: number; id: number } | NextResponse> {
  const session = await verifyUser();
  if (!session?.userId) return NextResponse.json({ error: 'Sign in first.' }, { status: 401, headers: noStore });
  if (!(await rateLimit(request, `sequences-write:${session.userId}`, { limit: 20, windowMs: 60_000 })).ok) {
    return NextResponse.json({ error: 'Too many requests' }, { status: 429, headers: { 'Retry-After': '60' } });
  }
  const id = Number((await params).id);
  if (!Number.isInteger(id) || id <= 0) return notFound();
  return { userId: session.userId, id };
}

/** PUT /api/replays/sequences/:id — saves over your sequence. Someone else's answers 404. */
export async function PUT(request: Request, { params }: { params: Promise<{ id: string }> }) {
  // The recording module is off for this caller (lib/recordingSwitch): 403 { error: 'recording_off' }.
  const recordingOff = await recordingApiGate();
  if (recordingOff) return recordingOff;
  const g = await gate(request, params);
  if (g instanceof NextResponse) return g;
  const r = await saveSequence(g.userId, g.id, await request.json().catch(() => null));
  if (!r.ok) return NextResponse.json({ error: r.error }, { status: r.status, headers: noStore });
  return NextResponse.json({ sequence: r.sequence }, { headers: noStore });
}

/** DELETE /api/replays/sequences/:id — deletes your sequence. */
export async function DELETE(request: Request, { params }: { params: Promise<{ id: string }> }) {
  // The recording module is off for this caller (lib/recordingSwitch): 403 { error: 'recording_off' }.
  const recordingOff = await recordingApiGate();
  if (recordingOff) return recordingOff;
  const g = await gate(request, params);
  if (g instanceof NextResponse) return g;
  return (await deleteSequence(g.userId, g.id)) ? NextResponse.json({ ok: true }, { headers: noStore }) : notFound();
}
