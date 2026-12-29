import { NextResponse } from 'next/server';

import { requirePlatformApi, CAN_WRITE } from '@/lib/platformAccess';
import { checkDiscordName } from '@/lib/staffPeopleActions';

/** POST: ask Discord what this person is called now, instead of waiting for the daily check. */
export async function POST(_request: Request, { params }: { params: Promise<{ id: string }> }) {
  const gate = await requirePlatformApi(CAN_WRITE);
  if ('response' in gate) return gate.response;
  const playerId = Number((await params).id);
  if (!Number.isInteger(playerId) || playerId <= 0) return NextResponse.json({ error: 'Bad person id' }, { status: 400 });
  const res = await checkDiscordName(playerId);
  if (!res.ok) return NextResponse.json({ error: res.error }, { status: res.status });
  return NextResponse.json({ ok: true, name: res.name, renamed: res.renamed });
}
