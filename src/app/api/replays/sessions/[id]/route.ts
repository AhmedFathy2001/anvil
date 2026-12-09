import { NextResponse } from 'next/server';

import { deleteSession, sessionOverview } from '@/lib/replaySession';

import { noStore, notFound, sessionGate } from '../gate';

export const dynamic = 'force-dynamic';

/** GET /api/replays/sessions/:id — your session's overview: length, the stretches held, its marked moments. Not yours answers 404. */
export async function GET(request: Request, { params }: { params: Promise<{ id: string }> }) {
  const g = await sessionGate(request, 'sessions-read', 60, params);
  if (g instanceof NextResponse) return g;
  const o = await sessionOverview(g.userId, g.id);
  return o ? NextResponse.json({ session: o }, { headers: noStore }) : notFound();
}

/** DELETE /api/replays/sessions/:id — deletes your session now (clips cut from it stay). */
export async function DELETE(request: Request, { params }: { params: Promise<{ id: string }> }) {
  const g = await sessionGate(request, 'sessions-write', 20, params);
  if (g instanceof NextResponse) return g;
  return (await deleteSession(g.userId, g.id)) ? NextResponse.json({ ok: true }, { headers: noStore }) : notFound();
}
