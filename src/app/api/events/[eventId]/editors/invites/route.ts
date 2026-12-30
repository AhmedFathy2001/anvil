import { NextResponse } from 'next/server';

import { db } from '@/db';
import { clanAuditLog } from '@/db/schema';
import { verifyUser } from '@/lib/auth';
import { atLeast } from '@/lib/clanRoles';
import { isBoardRole } from '@/lib/eventEditors';
import { eventForRequest } from '@/lib/eventScope';
import { createStaffInvite, openStaffInvites, revokeStaffInvite } from '@/lib/eventStaffInvites';
import { refusePractice } from '@/lib/practiceGuard';
import { STAFF_HIDE_GRANT_ERROR, editorGrantBlocked } from '@/lib/raceHideAheadDb';
import { rateLimit, rateLimitHeaders } from '@/lib/rate-limit';

// Links that hand one board job to a helper from outside the clan (lib/eventStaffInvites). The same
// people who may add board staff by name may make and turn off a link: admins and up.
// POST   { role }  → a new one-use link for that job
// DELETE ?id=      → turn a link off

type Ctx = { params: Promise<{ eventId: string }> };

async function gate(request: Request, params: Ctx['params']) {
  // A practice board (lib/practice) has none of this (lib/practiceGuard).
  const practiceRefused = await refusePractice(params);
  if (practiceRefused) return { refused: practiceRefused };
  const session = await verifyUser();
  if (!session || session.userId <= 0 || !atLeast(session.role, 'admin')) return { refused: NextResponse.json({ error: 'Unauthorized' }, { status: 401 }) };
  // Whose event is this? Ids are global and this one came from the URL.
  const event = await eventForRequest(request, parseInt((await params).eventId, 10));
  if (!event) return { refused: NextResponse.json({ error: 'Not found' }, { status: 404 }) };
  return { session, event };
}

export async function POST(request: Request, { params }: Ctx) {
  const rl = await rateLimit(request, 'event-staff-invite', { limit: 20, windowMs: 60_000 });
  if (!rl.ok) return NextResponse.json({ error: 'Too many links. Wait a minute.' }, { status: 429, headers: rateLimitHeaders(rl) });
  const ctx = await gate(request, params);
  if ('refused' in ctx) return ctx.refused;
  const { session, event } = ctx;

  const body = (await request.json().catch(() => null)) as { role?: unknown } | null;
  const role = body?.role;
  if (!isBoardRole(role)) {
    return NextResponse.json({ error: "role must be 'editor', 'treasurer' or 'settings'" }, { status: 400 });
  }
  // "Also hide from event staff" (lib/raceHideAhead): a tile job sees through it, so only the owner hands it out.
  if (role === 'editor' && (await editorGrantBlocked([event.id], session))) {
    return NextResponse.json({ error: STAFF_HIDE_GRANT_ERROR }, { status: 403 });
  }
  await createStaffInvite(event.id, role, session.userId);
  db.insert(clanAuditLog)
    .values({
      clanId: event.clanId,
      eventType: 'board_staff_link_made',
      newValue: JSON.stringify({ eventId: event.id, role }),
      actorUserId: session.userId,
    })
    .catch(() => {});
  return NextResponse.json({ invites: await openStaffInvites(event.id, session.userId) }, { status: 201 });
}

export async function DELETE(request: Request, { params }: Ctx) {
  const ctx = await gate(request, params);
  if ('refused' in ctx) return ctx.refused;
  const id = parseInt(new URL(request.url).searchParams.get('id') ?? '', 10);
  if (!Number.isInteger(id)) return NextResponse.json({ error: 'id query param is required' }, { status: 400 });
  await revokeStaffInvite(ctx.event.id, id);
  return NextResponse.json({ invites: await openStaffInvites(ctx.event.id, ctx.session.userId) });
}
