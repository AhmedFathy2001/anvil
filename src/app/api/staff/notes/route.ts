import { NextResponse } from 'next/server';

import { CAN_WRITE, requirePlatformApi } from '@/lib/platformAccess';
import { addStaffNote } from '@/lib/staffNotes';

const id = (v: unknown) => (Number.isInteger(v) && (v as number) > 0 ? (v as number) : null);

/** POST { clanId | playerId, body }: a note only Anvil staff can read. */
export async function POST(request: Request) {
  const gate = await requirePlatformApi(CAN_WRITE);
  if ('response' in gate) return gate.response;
  const body = (await request.json().catch(() => null)) as { clanId?: unknown; playerId?: unknown; body?: unknown } | null;
  const clanId = id(body?.clanId);
  const playerId = id(body?.playerId);
  if ((clanId == null) === (playerId == null)) return NextResponse.json({ error: 'A note is about one clan or one person.' }, { status: 400 });
  const res = await addStaffNote(clanId != null ? { clanId } : { playerId: playerId! }, gate.actor.user.userId, String(body?.body ?? ''));
  if (!res.ok) return NextResponse.json({ error: res.error }, { status: res.status });
  return NextResponse.json(res);
}
