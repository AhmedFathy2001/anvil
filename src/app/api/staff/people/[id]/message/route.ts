import { NextResponse } from 'next/server';

import { requirePlatformApi, CAN_WRITE } from '@/lib/platformAccess';
import { messagePerson } from '@/lib/staffMessage';

/** Send one person a note from staff, as a Discord DM or an email (lib/staffMessage). */
export async function POST(request: Request, { params }: { params: Promise<{ id: string }> }) {
  const gate = await requirePlatformApi(CAN_WRITE);
  if ('response' in gate) return gate.response;
  const playerId = Number((await params).id);
  if (!Number.isInteger(playerId) || playerId <= 0) return NextResponse.json({ error: 'Bad person id' }, { status: 400 });
  const body = (await request.json().catch(() => null)) as { text?: unknown; via?: unknown } | null;
  const res = await messagePerson(playerId, gate.actor.user.userId, typeof body?.text === 'string' ? body.text : '', body?.via === 'email' ? 'email' : 'discord');
  if (!res.ok) return NextResponse.json({ error: res.error }, { status: 400 });
  return NextResponse.json({ ok: true, via: res.via });
}
