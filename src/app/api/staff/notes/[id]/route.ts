import { NextResponse } from 'next/server';

import { hasPlatformRole } from '@/lib/clanRoles';
import { CAN_WRITE, requirePlatformApi } from '@/lib/platformAccess';
import { deleteStaffNote } from '@/lib/staffNotes';

export async function DELETE(_request: Request, { params }: { params: Promise<{ id: string }> }) {
  const gate = await requirePlatformApi(CAN_WRITE);
  if ('response' in gate) return gate.response;
  const id = Number((await params).id);
  if (!Number.isInteger(id) || id <= 0) return NextResponse.json({ error: 'Bad id' }, { status: 400 });
  const res = await deleteStaffNote(id, { userId: gate.actor.user.userId, root: hasPlatformRole(gate.actor.role, 'root') });
  if (res === 'missing') return NextResponse.json({ error: 'Not found' }, { status: 404 });
  if (res === 'not-yours') return NextResponse.json({ error: 'Only the person who wrote it can delete it.' }, { status: 403 });
  return NextResponse.json({ ok: true });
}
