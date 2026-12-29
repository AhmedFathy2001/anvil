import { NextResponse } from 'next/server';

import { requirePlatformApi, CAN_WRITE } from '@/lib/platformAccess';
import { signOutEverywhere } from '@/lib/staffPeopleActions';

/** POST { reason }: end every website session this person has (lib/staffPeopleActions). */
export async function POST(request: Request, { params }: { params: Promise<{ id: string }> }) {
  const gate = await requirePlatformApi(CAN_WRITE);
  if ('response' in gate) return gate.response;
  const playerId = Number((await params).id);
  if (!Number.isInteger(playerId) || playerId <= 0) return NextResponse.json({ error: 'Bad person id' }, { status: 400 });
  const body = (await request.json().catch(() => null)) as { reason?: unknown } | null;
  const res = await signOutEverywhere({ playerId, reason: typeof body?.reason === 'string' ? body.reason : '', actor: { userId: gate.actor.user.userId, role: gate.actor.role } });
  if (!res.ok) return NextResponse.json({ error: res.error }, { status: res.status });
  return NextResponse.json({ ok: true });
}
