import crypto from 'node:crypto';
import { NextResponse } from 'next/server';

import { requireSecret } from '@/lib/env';
import { internalSecret } from '@/lib/push/ticket';
import { gainTiles } from '@/lib/push/views';

const SECRET = Buffer.from(internalSecret(requireSecret('PLAYER_SESSION_SECRET', 'dev-player-secret')));

// GET /api/internal/push/gain-tiles?event=<id>&team=<id> — the push server's read for live gains
// (lib/push/gain): the team's TEAM gain tiles its plugins may relay picks for. Answers only to the push
// server's derived secret and 404s anything else, like api/internal/push/view.
export async function GET(request: Request) {
  const given = Buffer.from(request.headers.get('x-push-secret') ?? '');
  if (given.length !== SECRET.length || !crypto.timingSafeEqual(given, SECRET)) {
    return NextResponse.json({ error: 'Not found' }, { status: 404 });
  }
  const params = new URL(request.url).searchParams;
  const eventId = Number(params.get('event'));
  const teamId = Number(params.get('team'));
  if (!Number.isInteger(eventId) || eventId <= 0 || !Number.isInteger(teamId) || teamId <= 0) {
    return NextResponse.json({ error: 'Not found' }, { status: 404 });
  }
  const tiles = await gainTiles(eventId, teamId);
  if (!tiles) return NextResponse.json({ error: 'Not found' }, { status: 404 });
  return NextResponse.json({ tiles }, { headers: { 'Cache-Control': 'no-store' } });
}
