import { NextResponse } from 'next/server';

import { verifyUser } from '@/lib/auth';
import { weeklyBroadcast } from '@/lib/broadcast';
import { viewerIsClanInsider } from '@/lib/clanInsider';
import { competitionStandingsReadableBy } from '@/lib/competitionTeamsDb';
import { competitionForRequest } from '@/lib/eventScope';
import { competitionBoard } from '@/lib/itemHuntDb';
import { rateLimit } from '@/lib/rate-limit';
import { recordingApiGate } from '@/lib/recordingSwitch';
import { getEffectiveParticipants } from '@/lib/weekly';

export const dynamic = 'force-dynamic';

const noStore = { 'Cache-Control': 'private, no-store' };

/**
 * GET /api/weekly/:id/broadcast — a boss (or skill) of the week's broadcast page state
 * (lib/broadcast weeklyBroadcast): the leaderboard with each streamer's count held to their own stream
 * delay, and the streams this viewer may watch. Same gates as the competition's own API, behind the
 * recording switch.
 */
export async function GET(request: Request, { params }: { params: Promise<{ id: string }> }) {
  const off = await recordingApiGate();
  if (off) return off;
  if (!(await rateLimit(request, 'broadcast-state', { limit: 40, windowMs: 60_000 })).ok) {
    return NextResponse.json({ error: 'Too many requests' }, { status: 429, headers: { 'Retry-After': '60', ...noStore } });
  }
  const id = Number((await params).id);
  const comp = Number.isInteger(id) ? await competitionForRequest(request, id) : null;
  if (!comp) return NextResponse.json({ error: 'Not found' }, { status: 404, headers: noStore });
  const session = await verifyUser().catch(() => null);
  if (!(await competitionStandingsReadableBy(comp, { playerId: session?.playerId ?? null, userId: session?.userId ?? null }))) {
    return NextResponse.json({ error: 'Not found' }, { status: 404, headers: noStore });
  }
  const participants = await getEffectiveParticipants(comp.id);
  const board = await competitionBoard(comp, participants);
  const state = await weeklyBroadcast(comp, board, participants, { userId: session?.userId ?? null, insider: viewerIsClanInsider });
  return NextResponse.json(state, { headers: noStore });
}
