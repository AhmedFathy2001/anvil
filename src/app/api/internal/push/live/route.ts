import crypto from 'node:crypto';
import { NextResponse } from 'next/server';

import { requireSecret } from '@/lib/env';
import { liveBatchForPush } from '@/lib/liveStream';
import { internalSecret } from '@/lib/push/ticket';

const SECRET = Buffer.from(internalSecret(requireSecret('PLAYER_SESSION_SECRET', 'dev-player-secret')));

export const dynamic = 'force-dynamic';

// GET /api/internal/push/live?s=<stream id>&q=<seq> → the batch's JSON as the ring keeps it, for the push
// server to hand the stream's watch pages (lib/push/liveRoom). `x-live-hidden: 1` when the streamer is now
// hidden from everyone else (only their own page keeps it). Same gate as the other internal push routes:
// only the push server's derived secret, and a 404 for anything else, so it advertises nothing. A batch
// the ring no longer holds is a 404 too (the room counts it dropped).
export async function GET(request: Request) {
  const given = Buffer.from(request.headers.get('x-push-secret') ?? '');
  if (given.length !== SECRET.length || !crypto.timingSafeEqual(given, SECRET)) {
    return NextResponse.json({ error: 'Not found' }, { status: 404 });
  }
  const q = new URL(request.url).searchParams;
  const streamId = Number(q.get('s'));
  const seq = Number(q.get('q'));
  if (!Number.isSafeInteger(streamId) || streamId <= 0 || !Number.isSafeInteger(seq) || seq < 0) return NextResponse.json({ error: 'Not found' }, { status: 404 });
  const got = await liveBatchForPush(streamId, seq);
  if (!got) return NextResponse.json({ error: 'Not found' }, { status: 404 });
  return new NextResponse(new Uint8Array(got.json), {
    headers: { 'content-type': 'application/json', 'cache-control': 'no-store', 'x-live-hidden': got.hidden ? '1' : '0' },
  });
}
