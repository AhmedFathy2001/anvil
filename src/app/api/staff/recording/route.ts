import { NextResponse } from 'next/server';

import { CAN_GRANT, requirePlatformApi } from '@/lib/platformAccess';
import { recordingSwitch, setRecordingSwitch } from '@/lib/recordingSwitch';
import { parseRecordingAllow } from '@/lib/recordingSwitchRules';

export const dynamic = 'force-dynamic';

// The "Recording and live (beta)" switch (lib/recordingSwitch). Anyone with a platform role reads it;
// only root changes it, and every change lands in the operator log (/staff/audit).

// GET /api/staff/recording — { on, stored, byDefault, allow }.
export async function GET() {
  const gate = await requirePlatformApi();
  if ('response' in gate) return gate.response;
  return NextResponse.json(await recordingSwitch(true), { headers: { 'Cache-Control': 'no-store' } });
}

// PUT /api/staff/recording — { on?: boolean, allow?: number[] | string }; only the fields sent change.
export async function PUT(request: Request) {
  const gate = await requirePlatformApi(CAN_GRANT);
  if ('response' in gate) return gate.response;
  const body = (await request.json().catch(() => null)) as { on?: unknown; allow?: unknown } | null;
  if (!body) return NextResponse.json({ error: 'Bad body' }, { status: 400 });
  const on = typeof body.on === 'boolean' ? body.on : undefined;
  let allow: number[] | undefined;
  if (Array.isArray(body.allow)) allow = parseRecordingAllow(body.allow.map(String).join(','));
  else if (typeof body.allow === 'string') allow = parseRecordingAllow(body.allow);
  if (on === undefined && allow === undefined) return NextResponse.json({ error: 'Send on or allow' }, { status: 400 });
  const state = await setRecordingSwitch({ on, allow, actorUserId: gate.actor.user.userId, actorRole: gate.actor.role });
  return NextResponse.json({ ok: true, ...state });
}
