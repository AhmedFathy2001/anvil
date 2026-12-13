import { NextResponse } from 'next/server';

import { verifyUser } from '@/lib/auth';
import { rateLimitByKey, rateLimitHeaders } from '@/lib/rate-limit';
import { recordingApiGate } from '@/lib/recordingSwitch';
import { removeStreamOverlayKey, rotateStreamOverlayKey, saveStreamTools, streamToolsFor } from '@/lib/streamTools/db';
import { isOverlayLayer } from '@/lib/streamTools/rules';

// /api/stream-tools — the signed-in streamer's own tools (Settings → Account → Your stream tools,
// lib/streamTools). Part of the recording module: 403 { error: 'recording_off' } while it is off for them.
//
//   GET                                          their settings
//   PATCH  { layer: 'board', on: boolean }       one overlay layer on or off
//   PATCH  { twitchBot | kickBot | twitchPanel: boolean }
//   POST   { action: 'rotate' }                  make the overlay link, or replace it (the old one stops)
//   POST   { action: 'remove' }                  turn the overlay link off

const noStore = { 'Cache-Control': 'no-store' };

async function who() {
  const session = await verifyUser();
  if (!session) return { error: NextResponse.json({ error: 'Sign in first' }, { status: 401 }) } as const;
  const off = await recordingApiGate(session.userId);
  if (off) return { error: off } as const;
  return { userId: session.userId } as const;
}

export async function GET() {
  const w = await who();
  if ('error' in w) return w.error;
  return NextResponse.json(await streamToolsFor(w.userId), { headers: noStore });
}

export async function PATCH(request: Request) {
  const w = await who();
  if ('error' in w) return w.error;
  const body = (await request.json().catch(() => null)) as Record<string, unknown> | null;
  if (!body) return NextResponse.json({ error: 'Bad request' }, { status: 400 });
  if (body.layer !== undefined) {
    if (!isOverlayLayer(body.layer) || typeof body.on !== 'boolean') return NextResponse.json({ error: 'Bad layer' }, { status: 400 });
    return NextResponse.json(await saveStreamTools(w.userId, { layers: { [body.layer]: body.on } }), { headers: noStore });
  }
  const patch: { twitchBot?: boolean; kickBot?: boolean; twitchPanel?: boolean } = {};
  for (const k of ['twitchBot', 'kickBot', 'twitchPanel'] as const) {
    if (body[k] === undefined) continue;
    if (typeof body[k] !== 'boolean') return NextResponse.json({ error: `${k} must be true or false` }, { status: 400 });
    patch[k] = body[k] as boolean;
  }
  if (!Object.keys(patch).length) return NextResponse.json({ error: 'Nothing to change' }, { status: 400 });
  return NextResponse.json(await saveStreamTools(w.userId, patch), { headers: noStore });
}

export async function POST(request: Request) {
  const w = await who();
  if ('error' in w) return w.error;
  const rl = await rateLimitByKey('stream-tools-key', String(w.userId), { limit: 20, windowMs: 60 * 60_000 });
  if (!rl.ok) return NextResponse.json({ error: 'Too many tries. Wait a bit.' }, { status: 429, headers: rateLimitHeaders(rl) });
  const body = (await request.json().catch(() => null)) as { action?: unknown } | null;
  if (body?.action === 'rotate') return NextResponse.json({ overlayKey: await rotateStreamOverlayKey(w.userId) }, { headers: noStore });
  if (body?.action === 'remove') {
    await removeStreamOverlayKey(w.userId);
    return NextResponse.json({ ok: true }, { headers: noStore });
  }
  return NextResponse.json({ error: 'Bad action' }, { status: 400 });
}
