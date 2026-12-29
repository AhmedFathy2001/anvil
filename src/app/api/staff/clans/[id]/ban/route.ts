import { NextResponse } from 'next/server';

import { CAN_WRITE, requirePlatformApi } from '@/lib/platformAccess';
import { staffClanBan } from '@/lib/staffClanPeople';

/** POST { playerId, banned, reason }: bar a person from this one clan, or lift it. Not a platform ban. */
export async function POST(request: Request, { params }: { params: Promise<{ id: string }> }) {
  const gate = await requirePlatformApi(CAN_WRITE);
  if ('response' in gate) return gate.response;
  const clanId = Number((await params).id);
  const body = (await request.json().catch(() => null)) as { playerId?: unknown; banned?: unknown; reason?: unknown } | null;
  const playerId = Number(body?.playerId);
  if (!Number.isInteger(clanId) || clanId <= 0 || !Number.isInteger(playerId) || playerId <= 0) return NextResponse.json({ error: 'Bad id' }, { status: 400 });
  if (typeof body?.banned !== 'boolean') return NextResponse.json({ error: 'banned must be true or false' }, { status: 400 });
  const res = await staffClanBan({ clanId, playerId, banned: body.banned, reason: String(body.reason ?? ''), actorUserId: gate.actor.user.userId });
  if (!res.ok) return NextResponse.json({ error: res.error }, { status: res.status });
  return NextResponse.json(res);
}
