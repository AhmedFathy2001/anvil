import { NextResponse } from 'next/server';

import { verifyAdminOrModerator } from '@/lib/auth';
import { requireClanFromRequest } from '@/lib/clanContext';
import { answerRequest, openRecruitRequests, type StaffAction } from '@/lib/recruit';

/**
 * Players asking to join this clan (lib/recruit), and staff's answer: accept, reply or decline.
 * Moderator tier and up, like every other part of Joining: it is the staff who manage members.
 */

export async function GET(request: Request) {
  const actor = await verifyAdminOrModerator();
  if (!actor) return NextResponse.json({ error: 'Staff only' }, { status: 403 });
  const clan = await requireClanFromRequest(request);
  return NextResponse.json({ requests: await openRecruitRequests(clan.id) });
}

export async function POST(request: Request) {
  const actor = await verifyAdminOrModerator();
  if (!actor) return NextResponse.json({ error: 'Staff only' }, { status: 403 });
  const clan = await requireClanFromRequest(request);
  const body = await request.json().catch(() => null);
  const id = Number(body?.id);
  const action = body?.action as StaffAction;
  if (!Number.isInteger(id) || id <= 0 || !['accept', 'decline', 'reply'].includes(action)) {
    return NextResponse.json({ error: 'id and action (accept|decline|reply) required' }, { status: 400 });
  }
  const out = await answerRequest({
    clan: { id: clan.id, name: clan.name, slug: clan.slug, kind: clan.kind },
    id,
    action,
    text: typeof body?.text === 'string' ? body.text : null,
    staffUserId: actor.userId,
  });
  if (!out.ok) return NextResponse.json({ error: out.error }, { status: out.status });
  return NextResponse.json({ ok: true });
}
