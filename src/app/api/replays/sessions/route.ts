import { NextResponse } from 'next/server';

import { mySessions } from '@/lib/replaySession';

import { noStore, sessionGate } from './gate';

export const dynamic = 'force-dynamic';

/** GET /api/replays/sessions — your recorded sessions, newest first (the studio's Media panel lists them). */
export async function GET(request: Request) {
  const g = await sessionGate(request, 'sessions-list', 30);
  if (g instanceof NextResponse) return g;
  return NextResponse.json({ sessions: await mySessions(g.userId) }, { headers: noStore });
}
