import { NextResponse } from 'next/server';

import { requirePlatformApi, CAN_WRITE } from '@/lib/platformAccess';
import { issueClaimLink, staffDecide, type StaffAction } from '@/lib/spaceHandovers';

const ACTIONS: readonly (StaffAction | 'link')[] = ['link', 'approve', 'decline', 'revoke', 'reopen'];

/**
 * One prepared space: { action: 'link' } makes a new claim link (returned once), 'approve' hands it
 * to whoever is waiting, 'decline' turns them away, 'revoke' calls the hand-over off, 'reopen' undoes that.
 */
export async function POST(request: Request, { params }: { params: Promise<{ id: string }> }) {
  const gate = await requirePlatformApi(CAN_WRITE);
  if ('response' in gate) return gate.response;
  const id = Number((await params).id);
  if (!Number.isInteger(id) || id <= 0) return NextResponse.json({ error: 'Bad id' }, { status: 400 });
  const body = (await request.json().catch(() => null)) as { action?: unknown } | null;
  const action = body?.action;
  if (!ACTIONS.includes(action as StaffAction)) return NextResponse.json({ error: 'Bad action' }, { status: 400 });
  const staffUserId = gate.actor.user.userId;
  if (action === 'link') {
    const link = await issueClaimLink(id, staffUserId);
    if (!link.ok) return NextResponse.json({ error: link.error }, { status: 409 });
    return NextResponse.json({ ok: true, path: `/claim/${link.token}`, expiresAt: link.expiresAt });
  }
  const res = await staffDecide(id, action as StaffAction, staffUserId);
  if (!res.ok) return NextResponse.json({ error: res.error }, { status: 409 });
  return NextResponse.json({ ok: true });
}
