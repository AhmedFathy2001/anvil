import { NextResponse } from 'next/server';

import { modAct, modPanel } from '@/lib/liveMod';
import { rateLimitByKey } from '@/lib/rate-limit';
import { lift } from '@/lib/streamChat';

import { noStore, streamGate } from '../gate';
import { recordingApiGate } from '@/lib/recordingSwitch';

export const dynamic = 'force-dynamic';

/**
 * GET  /api/live/:key/mod — the Moderation tab: chat settings, who is timed out or banned (time left),
 *      the stream's moderation log; for the streamer also their mods and who chatted. The streamer and
 *      their mods only (403 for anyone else; a stream they can't see is the gate's 404).
 * POST /api/live/:key/mod {action: 'slow', slowS} | {action: 'mode', mode} | {action: 'words', words}
 *      | {action: 'lift', userId} | {action: 'addMod', userId} | {action: 'removeMod', userId}.
 *      Mods set slow mode and who may chat and lift; words and mods are the streamer's (lib/liveModRules mayModAct).
 */
export async function GET(request: Request, { params }: { params: Promise<{ key: string }> }) {
  // The recording module is off for this caller (lib/recordingSwitch): 403 { error: 'recording_off' }.
  const recordingOff = await recordingApiGate();
  if (recordingOff) return recordingOff;
  const g = await streamGate(request, 'live-mod', 60, params);
  if (g instanceof NextResponse) return g;
  const panel = g.userId == null ? null : await modPanel(g.stream, g.userId);
  if (!panel) return NextResponse.json({ error: 'Only the streamer and their mods can see this.' }, { status: g.userId == null ? 401 : 403, headers: noStore });
  return NextResponse.json(panel, { headers: noStore });
}

export async function POST(request: Request, { params }: { params: Promise<{ key: string }> }) {
  // The recording module is off for this caller (lib/recordingSwitch): 403 { error: 'recording_off' }.
  const recordingOff = await recordingApiGate();
  if (recordingOff) return recordingOff;
  const g = await streamGate(request, 'live-mod-write', 30, params);
  if (g instanceof NextResponse) return g;
  if (g.userId == null) return NextResponse.json({ error: 'Sign in first.' }, { status: 401, headers: noStore });
  if (!(await rateLimitByKey('live-mod-user', String(g.userId), { limit: 30, windowMs: 60_000 })).ok) {
    return NextResponse.json({ error: 'Too many requests' }, { status: 429, headers: { 'Retry-After': '60', ...noStore } });
  }
  const body = await request.json().catch(() => null);
  const r = await modAct(g.stream, g.userId, body, lift);
  return r.ok ? NextResponse.json({ ok: true }, { headers: noStore }) : NextResponse.json({ error: r.error }, { status: r.status, headers: noStore });
}
