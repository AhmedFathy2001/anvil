import { NextResponse } from 'next/server';

import { CAN_WRITE, requirePlatformApi } from '@/lib/platformAccess';
import { idParam } from '@/lib/voice/voiceGate';
import { staffVoiceAction, type StaffVoiceAction } from '@/lib/voice/voiceStore';

export const dynamic = 'force-dynamic';

const ACTIONS: readonly StaffVoiceAction[] = ['mute', 'unmute', 'delete', 'block', 'unblock', 'dismiss'];

/**
 * POST /api/staff/voice-reports/:id {action} — staff acting on a voice report: mute or unmute the
 * track, delete it, turn the streamer's live voice off (or back on), or dismiss the report.
 */
export async function POST(request: Request, { params }: { params: Promise<{ id: string }> }) {
  const gate = await requirePlatformApi(CAN_WRITE);
  if ('response' in gate) return gate.response;
  const id = idParam((await params).id);
  const body = (await request.json().catch(() => null)) as { action?: unknown } | null;
  const action = ACTIONS.find((a) => a === body?.action);
  if (!id || !action) return NextResponse.json({ error: 'Bad request' }, { status: 400 });
  const ok = await staffVoiceAction(gate.actor.user.userId, id, action);
  return ok ? NextResponse.json({ ok: true }) : NextResponse.json({ error: 'That does not apply to this report' }, { status: 409 });
}
