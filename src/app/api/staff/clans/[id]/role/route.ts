import { NextResponse } from 'next/server';

import { CAN_WRITE, requirePlatformApi } from '@/lib/platformAccess';
import { staffSetClanRole } from '@/lib/staffClanPeople';

/** PUT { userId, role, reason }: staff set someone's role in this clan. The clan's owner is told. */
export async function PUT(request: Request, { params }: { params: Promise<{ id: string }> }) {
  const gate = await requirePlatformApi(CAN_WRITE);
  if ('response' in gate) return gate.response;
  const clanId = Number((await params).id);
  const body = (await request.json().catch(() => null)) as { userId?: unknown; role?: unknown; reason?: unknown } | null;
  const userId = Number(body?.userId);
  if (!Number.isInteger(clanId) || clanId <= 0 || !Number.isInteger(userId) || userId <= 0) return NextResponse.json({ error: 'Bad id' }, { status: 400 });
  const res = await staffSetClanRole({ clanId, userId, role: String(body?.role ?? ''), reason: String(body?.reason ?? ''), actorUserId: gate.actor.user.userId });
  if (!res.ok) return NextResponse.json({ error: res.error }, { status: res.status });
  return NextResponse.json(res);
}
