import { NextResponse } from 'next/server';

import { viewerIsClanInsider } from '@/lib/clanInsider';
import { closePoll, pollState, startPoll, votePoll } from '@/lib/livePolls';
import { rateLimitByKey } from '@/lib/rate-limit';
import { recordingApiGate } from '@/lib/recordingSwitch';

import { noStore, streamGate } from '../gate';

export const dynamic = 'force-dynamic';

/**
 * GET  /api/live/:key/poll — the stream's chat poll (the open one, or the one just finished), this
 *      viewer's vote and whether they may vote. Read by whoever may watch the stream.
 * POST /api/live/:key/poll {action: 'start', question, answers, duration, overlay} | {action: 'vote', pollId, answer}
 *      | {action: 'end', pollId} | {action: 'delete', pollId} — signed in; start, end and delete by the
 *      streamer and their mods only; a vote held to the chat's bans and who-may-chat (lib/livePolls).
 */
export async function GET(request: Request, { params }: { params: Promise<{ key: string }> }) {
  // The recording module is off for this caller (lib/recordingSwitch): 403 { error: 'recording_off' }.
  const recordingOff = await recordingApiGate();
  if (recordingOff) return recordingOff;
  const g = await streamGate(request, 'live-poll', 90, params);
  if (g instanceof NextResponse) return g;
  return NextResponse.json(await pollState(g.stream, g.userId, Date.now(), viewerIsClanInsider), { headers: noStore });
}

export async function POST(request: Request, { params }: { params: Promise<{ key: string }> }) {
  // The recording module is off for this caller (lib/recordingSwitch): 403 { error: 'recording_off' }.
  const recordingOff = await recordingApiGate();
  if (recordingOff) return recordingOff;
  const g = await streamGate(request, 'live-poll-write', 40, params);
  if (g instanceof NextResponse) return g;
  if (g.userId == null) return NextResponse.json({ error: 'Sign in first.' }, { status: 401, headers: noStore });
  if (!(await rateLimitByKey('live-poll-user', String(g.userId), { limit: 20, windowMs: 60_000 })).ok) {
    return NextResponse.json({ error: 'Too many requests' }, { status: 429, headers: { 'Retry-After': '60', ...noStore } });
  }
  const body = (await request.json().catch(() => null)) as Record<string, unknown> | null;
  const pollId = typeof body?.pollId === 'number' ? body.pollId : null;
  const r =
    body?.action === 'start'
      ? await startPoll(g.stream, g.userId, body)
      : body?.action === 'vote'
        ? await votePoll(g.stream, g.userId, body.answer, pollId, Date.now(), viewerIsClanInsider)
        : body?.action === 'end' || body?.action === 'delete'
          ? await closePoll(g.stream, g.userId, body.pollId, body.action)
          : { ok: false as const, status: 400, error: 'Unknown action' };
  return r.ok ? NextResponse.json({ ok: true, pollId: r.pollId ?? null }, { headers: noStore }) : NextResponse.json({ error: r.error }, { status: r.status, headers: noStore });
}
