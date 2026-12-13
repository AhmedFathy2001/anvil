import crypto from 'node:crypto';
import { NextResponse } from 'next/server';

import { requireSecret } from '@/lib/env';
import { internalSecret } from '@/lib/push/ticket';
import { overlayOwner } from '@/lib/streamTools/db';

const SECRET = Buffer.from(internalSecret(requireSecret('PLAYER_SESSION_SECRET', 'dev-player-secret')));

// GET /api/internal/push/stream-overlay?key=<stream tools overlay key> → { userId } — the push server
// asking whose room a streamer's OBS overlay socket joins (lib/push/streamOverlayRoom). Only the push
// server's derived secret; a 404 for anything else, and for a key that is unknown, replaced, or whose
// owner the tools are closed to (the recording switch off for them, banned, suspended from live).
export async function GET(request: Request) {
  const given = Buffer.from(request.headers.get('x-push-secret') ?? '');
  if (given.length !== SECRET.length || !crypto.timingSafeEqual(given, SECRET)) {
    return NextResponse.json({ error: 'Not found' }, { status: 404 });
  }
  const owner = await overlayOwner(new URL(request.url).searchParams.get('key') ?? '');
  if (!owner) return NextResponse.json({ error: 'Not found' }, { status: 404 });
  return NextResponse.json({ userId: owner.userId }, { headers: { 'Cache-Control': 'no-store' } });
}
