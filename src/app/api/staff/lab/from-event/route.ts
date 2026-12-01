import { NextResponse } from 'next/server';
import { eq } from 'drizzle-orm';

import { db } from '@/db';
import { events, staffAccessLog } from '@/db/schema';
import { isLabClan } from '@/lib/lab';
import { labSessionFromEvent } from '@/lib/labFromBoard';
import { CAN_WRITE, requirePlatformApi } from '@/lib/platformAccess';
import { normalTerm } from '@/lib/staffAccessRules';

// POST /api/staff/lab/from-event { eventId } — "Copy to lab" on /staff/boards: the whole board, its
// tiles and rules, onto a fresh lab session on the caller's main character (lib/labFromBoard). The
// source board is only read. Every copy is written to the staff access log (/staff/audit).
export async function POST(request: Request) {
  const gate = await requirePlatformApi(CAN_WRITE);
  if ('response' in gate) return gate.response;
  const body = (await request.json().catch(() => ({}))) as { eventId?: unknown };
  const eventId = Number(body.eventId);
  if (!Number.isInteger(eventId) || eventId <= 0) return NextResponse.json({ error: 'eventId is required' }, { status: 400 });
  // clan-scope: global -- platform staff, copying any clan's board into the lab; nothing is written back.
  const source = await db.query.events.findFirst({ where: eq(events.id, eventId) });
  if (!source) return NextResponse.json({ error: 'Board not found' }, { status: 404 });
  if (await isLabClan(source.clanId)) return NextResponse.json({ error: 'That is already a lab board.' }, { status: 400 });
  const labId = await labSessionFromEvent(gate.actor.user.userId, source);
  if (labId == null) {
    return NextResponse.json({ error: 'You have no character on Anvil yet — connect the plugin on one first.' }, { status: 400 });
  }
  // Every copy, not one per ten minutes like a page view (lib/staffAccess): each is its own act.
  await db.insert(staffAccessLog).values({
    actorUserId: gate.actor.user.userId,
    kind: 'board_to_lab',
    clanId: source.clanId,
    term: normalTerm(`#${source.id} ${source.name}`),
  });
  return NextResponse.json({ eventId: labId }, { status: 201 });
}
