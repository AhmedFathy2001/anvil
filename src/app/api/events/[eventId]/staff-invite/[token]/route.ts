import { NextResponse } from 'next/server';
import { eq } from 'drizzle-orm';

import { db } from '@/db';
import { clanAuditLog, hosts, events, users } from '@/db/schema';
import { verifyUser } from '@/lib/auth';
import { clanPathOf } from '@/lib/clanScopedPaths';
import { acceptStaffInvite } from '@/lib/eventStaffInvites';
import { refusePractice } from '@/lib/practiceGuard';
import { rateLimitByKey } from '@/lib/rate-limit';

/** What each job is logged as, and the page of the event it opens on. */
const TAKEN = {
  editor: { audit: 'editor_granted', page: 'tiles' },
  treasurer: { audit: 'board_treasurer_granted', page: 'payouts' },
  settings: { audit: 'board_settings_granted', page: 'settings' },
} as const;

// POST: take the board job a link offers (lib/eventStaffInvites). Reached with no clan in the address:
// whoever was sent the link is, by definition, somebody the clan does not have yet.
export async function POST(request: Request, { params }: { params: Promise<{ eventId: string; token: string }> }) {
  if (request.headers.get('sec-fetch-site') === 'cross-site') {
    return NextResponse.json({ error: 'Not allowed from another site.' }, { status: 403 });
  }
  // A practice board (lib/practice) has none of this (lib/practiceGuard).
  const practiceRefused = await refusePractice(params);
  if (practiceRefused) return practiceRefused;
  const session = await verifyUser();
  if (!session || session.userId <= 0) return NextResponse.json({ error: 'Sign in first' }, { status: 401 });
  const rl = await rateLimitByKey('event-staff-accept', String(session.userId), { limit: 20, windowMs: 3600_000 });
  if (!rl.ok) return NextResponse.json({ error: 'Too many tries. Wait a while.' }, { status: 429 });
  const me = await db.query.users.findFirst({ where: eq(users.id, session.userId), columns: { banned: true } });
  if (!me || me.banned) return NextResponse.json({ error: 'Not allowed' }, { status: 403 });

  const { eventId, token } = await params;
  const id = parseInt(eventId, 10);
  // clan-scope: global -- the token names one event, and holding it is what lets an outsider in.
  const event = Number.isInteger(id) ? await db.query.events.findFirst({ where: eq(events.id, id), columns: { id: true, clanId: true } }) : null;
  if (!event) return NextResponse.json({ error: 'Not found' }, { status: 404 });

  const out = await acceptStaffInvite(event, token, session.userId);
  if (!out.ok) return NextResponse.json({ error: out.error }, { status: out.status });

  db.insert(clanAuditLog)
    .values({
      clanId: event.clanId,
      eventType: TAKEN[out.role].audit,
      newValue: JSON.stringify({ userId: session.userId, eventId: event.id, role: out.role, via: 'link' }),
      actorUserId: session.userId,
    })
    .catch(() => {});
  // clan-scope: global -- the event above names its own clan; this is only that clan's address.
  const clan = await db.query.hosts.findFirst({ where: eq(hosts.id, event.clanId), columns: { slug: true, kind: true } });
  const page = `/admin/events/${event.id}/${TAKEN[out.role].page}`;
  return NextResponse.json({ ok: true, href: clan ? clanPathOf(clan, page) : '/' });
}
