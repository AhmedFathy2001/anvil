import { NextResponse } from 'next/server';

import { viewerIsClanInsider } from '@/lib/clanInsider';
import { voteFromChat } from '@/lib/livePolls';
import { voteOfLine } from '@/lib/livePollRules';
import { rateLimitByKey } from '@/lib/rate-limit';
import { chatState, deleteLine, lift, sanction, sendLine } from '@/lib/streamChat';

import { noStore, streamGate } from '../gate';
import { recordingApiGate } from '@/lib/recordingSwitch';

export const dynamic = 'force-dynamic';

const idOf = (v: unknown): number | null => (typeof v === 'number' && Number.isInteger(v) && v > 0 && v <= 2_147_483_647 ? v : null);

/**
 * GET  /api/live/:key/chat?after=<id> — the stream's chat lines (oldest first) and what this viewer
 *      may do. Read by whoever may watch the stream.
 * POST /api/live/:key/chat {action: 'send', msg} | {action: 'delete', id} | {action: 'timeout', userId, minutes}
 *      | {action: 'ban', userId} | {action: 'lift', userId} — signed in; moderation by the streamer and
 *      their mods only (lib/streamChat checks every act). A sent "!N" while a poll is open is a vote (lib/livePolls).
 */
export async function GET(request: Request, { params }: { params: Promise<{ key: string }> }) {
  // The recording module is off for this caller (lib/recordingSwitch): 403 { error: 'recording_off' }.
  const recordingOff = await recordingApiGate();
  if (recordingOff) return recordingOff;
  const g = await streamGate(request, 'live-chat', 90, params);
  if (g instanceof NextResponse) return g;
  const after = Number(new URL(request.url).searchParams.get('after') ?? 0);
  const state = await chatState(g.stream, g.userId, Number.isInteger(after) && after > 0 ? after : null, Date.now(), viewerIsClanInsider);
  return NextResponse.json(state, { headers: noStore });
}

export async function POST(request: Request, { params }: { params: Promise<{ key: string }> }) {
  // The recording module is off for this caller (lib/recordingSwitch): 403 { error: 'recording_off' }.
  const recordingOff = await recordingApiGate();
  if (recordingOff) return recordingOff;
  const g = await streamGate(request, 'live-chat-write', 40, params);
  if (g instanceof NextResponse) return g;
  if (g.userId == null) return NextResponse.json({ error: 'Sign in to chat.' }, { status: 401, headers: noStore });
  if (!(await rateLimitByKey('live-chat-user', String(g.userId), { limit: 30, windowMs: 60_000 })).ok) {
    return NextResponse.json({ error: 'Too many requests' }, { status: 429, headers: { 'Retry-After': '60', ...noStore } });
  }
  const body = (await request.json().catch(() => null)) as Record<string, unknown> | null;
  const action = body?.action;
  const target = idOf(body?.userId);
  // "!2" while a poll is open is a vote, not a line (lib/livePolls: the same bans and who-may-chat hold).
  const vote = action === 'send' ? voteOfLine(body?.msg) : null;
  if (vote != null) {
    const v = await voteFromChat(g.stream, g.userId, vote, Date.now(), viewerIsClanInsider);
    if (v) return v.ok ? NextResponse.json({ ok: true, voted: true }, { headers: noStore }) : NextResponse.json({ error: v.error }, { status: v.status, headers: noStore });
  }
  const r =
    action === 'send'
      ? await sendLine(g.stream, g.userId, body?.msg, Date.now(), viewerIsClanInsider)
      : action === 'delete' && idOf(body?.id)
        ? await deleteLine(g.stream, g.userId, idOf(body?.id)!)
        : (action === 'timeout' || action === 'ban') && target
          ? await sanction(g.stream, g.userId, target, action, body?.minutes)
          : action === 'lift' && target
            ? await lift(g.stream, g.userId, target)
            : { ok: false as const, status: 400, error: 'Unknown action' };
  return r.ok ? NextResponse.json({ ok: true }, { headers: noStore }) : NextResponse.json({ error: r.error }, { status: r.status, headers: noStore });
}
