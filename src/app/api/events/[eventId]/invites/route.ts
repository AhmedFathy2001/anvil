import { NextResponse } from 'next/server';
import { and, eq } from 'drizzle-orm';

import { db } from '@/db';
import { hosts, eventInvites, events, players } from '@/db/schema';
import { verifyUser } from '@/lib/auth';
import { atLeast } from '@/lib/clanRoles';
import { parseTypedSlug, slugIn } from '@/lib/clanSlugLookup';
import { eventForRequest } from '@/lib/eventScope';
import { isEntry, isVisibility } from '@/lib/eventAccess';
import { forgetLinkCards } from '@/lib/ogKit';
import { mayAdvertiseEvents } from '@/lib/eventsDirectory';
import { forgetDirectory } from '@/lib/eventsDirectoryDb';
import { isFriendsHost } from '@/lib/friendEventRules';
import { refusePractice } from '@/lib/practiceGuard';
import { findHost } from '@/lib/hostRow';

/**
 * Inviting another clan — or one person — to an event, and setting who may see it.
 *
 * Admin of the HOSTING clan only. eventForRequest is what ties the event to the clan whose site this
 * is; without it an admin of one clan could invite people to another clan's event, since event ids
 * are global.
 */

export async function GET(request: Request, { params }: { params: Promise<{ eventId: string }> }) {
  // A practice board (lib/practice) has none of this (lib/practiceGuard).
  const practiceRefused = await refusePractice(params);
  if (practiceRefused) return practiceRefused;
  const session = await verifyUser();
  if (!session || !atLeast(session.role, 'admin')) {
    return NextResponse.json({ error: 'Admin only' }, { status: 403 });
  }

  const eventId = Number((await params).eventId);
  const event = await eventForRequest(request, eventId);
  if (!event) return NextResponse.json({ error: 'Not found' }, { status: 404 });

  const rows = await db
    .select({
      id: eventInvites.id,
      clanId: eventInvites.clanId,
      playerId: eventInvites.playerId,
      note: eventInvites.note,
      invitedAt: eventInvites.invitedAt,
      clanName: hosts.name,
      clanSlug: hosts.slug,
      playerName: players.displayName,
    })
    .from(eventInvites)
    .leftJoin(hosts, eq(hosts.id, eventInvites.clanId))
    .leftJoin(players, eq(players.id, eventInvites.playerId))
    .where(eq(eventInvites.eventId, eventId));

  // The clan's own guest policy rides along: it overrides event entry in lib/guestAdmission and
  // always has, so a panel that did not know it could promise entry the roster then refused.
  const hostClan = await db.query.hosts.findFirst({
    where: eq(hosts.id, event.clanId),
    columns: { guestPolicy: true, visibility: true },
  });

  return NextResponse.json({
    visibility: event.visibility,
    entry: event.entry,
    advertised: event.advertised,
    guestPolicy: hostClan?.guestPolicy ?? null,
    // Whether strangers may read the clan at all — the public events directory lists nothing from
    // a clan that refuses them, so the "Advertise on Anvil" switch says so.
    clanPublic: hostClan?.visibility === 'public',
    invites: rows,
  });
}

/** Change visibility/entry/advertised, or add an invite. */
export async function POST(request: Request, { params }: { params: Promise<{ eventId: string }> }) {
  // A practice board (lib/practice) has none of this (lib/practiceGuard).
  const practiceRefused = await refusePractice(params);
  if (practiceRefused) return practiceRefused;
  const session = await verifyUser();
  if (!session || !atLeast(session.role, 'admin')) {
    return NextResponse.json({ error: 'Admin only' }, { status: 403 });
  }

  const eventId = Number((await params).eventId);
  const event = await eventForRequest(request, eventId);
  if (!event) return NextResponse.json({ error: 'Not found' }, { status: 404 });

  const body = await request.json().catch(() => null);
  if (!body) return NextResponse.json({ error: 'Bad body' }, { status: 400 });

  // ── Settings ──────────────────────────────────────────────────────────────────────────────
  if ('visibility' in body || 'entry' in body || 'advertised' in body) {
    // A friends event (lib/friendEventRules) is invite-only and never advertised, by what it is: its
    // host has no switch for either, and a typed-in request does not get one.
    // clan-scope: this clan -- the event's own host, already matched to the request by eventForRequest.
    const host = await db.query.hosts.findFirst({ where: eq(hosts.id, event.clanId), columns: { kind: true } });
    if (isFriendsHost(host)) {
      return NextResponse.json({ error: 'A friends event stays private: only people with its invite link can join.' }, { status: 400 });
    }
    const patch: Partial<typeof events.$inferInsert> = {};
    if ('visibility' in body) {
      if (!isVisibility(body.visibility)) return NextResponse.json({ error: 'Bad visibility' }, { status: 400 });
      patch.visibility = body.visibility;
    }
    if ('entry' in body) {
      if (!isEntry(body.entry)) return NextResponse.json({ error: 'Bad entry' }, { status: 400 });
      patch.entry = body.entry;
    }
    if ('advertised' in body) {
      if (typeof body.advertised !== 'boolean') return NextResponse.json({ error: 'Bad advertised' }, { status: 400 });
      // "Advertise on Anvil" puts the event on anvilosrs.com/events: the host's admins decide that,
      // checked here on its own so loosening the route's guard for invites can never loosen this.
      if (!mayAdvertiseEvents(session.role)) return NextResponse.json({ error: 'Admin only' }, { status: 403 });
      patch.advertised = body.advertised;
    }
    await db.update(events).set(patch).where(eq(events.id, eventId));
    // Who may see it just changed: no link card drawn under the old rule may be served again.
    if ('visibility' in patch) forgetLinkCards();
    // Either one changes what the public directory may list; show the host their change at once.
    if ('visibility' in patch || 'advertised' in patch) forgetDirectory();
    return NextResponse.json({ ok: true, ...patch });
  }

  // ── An invitation ─────────────────────────────────────────────────────────────────────────
  const clanSlug = typeof body.clanSlug === 'string' ? body.clanSlug.trim().toLowerCase() : null;
  const playerId = Number.isInteger(body.playerId) ? Number(body.playerId) : null;

  if ((clanSlug && playerId) || (!clanSlug && !playerId)) {
    return NextResponse.json({ error: 'Invite a clan or a person, not both' }, { status: 400 });
  }

  let inviteClanId: number | null = null;
  if (clanSlug) {
    // Typed by a person: an explicit /c/ or /s/ wins, a bare slug means the clan and then the space.
    const typed = parseTypedSlug(clanSlug);
    const find = (kind: 'clan' | 'creator') => findHost(slugIn(typed!.slug, kind));
    const target = typed ? await (typed.kind ? find(typed.kind) : find('clan').then((c) => c ?? find('creator'))) : undefined;
    if (!target) return NextResponse.json({ error: 'No clan with that address' }, { status: 404 });
    if (target.id === event.clanId) {
      return NextResponse.json({ error: 'That is the clan hosting this event' }, { status: 400 });
    }
    // A friends event is for the friends its link reaches, never a whole clan (and a friends host is
    // nobody's to invite: it has no members).
    // clan-scope: this clan -- the event's own host, already matched to the request by eventForRequest.
    const host = await db.query.hosts.findFirst({ where: eq(hosts.id, event.clanId), columns: { kind: true } });
    if (isFriendsHost(host) || isFriendsHost(target)) {
      return NextResponse.json({ error: 'A friends event is shared by its invite link, not with whole clans.' }, { status: 400 });
    }
    inviteClanId = target.id;
  }

  try {
    const [row] = await db
      .insert(eventInvites)
      .values({
        eventId,
        clanId: inviteClanId,
        playerId,
        invitedByUserId: session.userId,
        note: typeof body.note === 'string' ? body.note.trim().slice(0, 300) || null : null,
      })
      .returning();
    return NextResponse.json({ ok: true, invite: row });
  } catch (e) {
    // The unique indexes are the arbiter — inviting the same clan twice is a no-op worth saying
    // plainly rather than a server error.
    if ((e as { cause?: { code?: string } }).cause?.code === '23505') {
      return NextResponse.json({ error: 'Already invited' }, { status: 409 });
    }
    throw e;
  }
}

export async function DELETE(request: Request, { params }: { params: Promise<{ eventId: string }> }) {
  // A practice board (lib/practice) has none of this (lib/practiceGuard).
  const practiceRefused = await refusePractice(params);
  if (practiceRefused) return practiceRefused;
  const session = await verifyUser();
  if (!session || !atLeast(session.role, 'admin')) {
    return NextResponse.json({ error: 'Admin only' }, { status: 403 });
  }

  const eventId = Number((await params).eventId);
  const event = await eventForRequest(request, eventId);
  if (!event) return NextResponse.json({ error: 'Not found' }, { status: 404 });

  const body = await request.json().catch(() => null);
  const id = Number(body?.id);
  if (!Number.isInteger(id)) return NextResponse.json({ error: 'Bad id' }, { status: 400 });

  // Scoped to this event as well as the id: invite ids are global, and this route already knows
  // which event the caller is allowed to touch.
  const [gone] = await db
    .delete(eventInvites)
    .where(and(eq(eventInvites.id, id), eq(eventInvites.eventId, eventId)))
    .returning();

  if (!gone) return NextResponse.json({ error: 'Not found' }, { status: 404 });

  // Deliberately does NOT remove anyone who already entered. They were invited, they accepted, and
  // they are a guest of the clan now — withdrawing the invitation is not the same as removing a
  // person, which is a roster decision with its own path.
  return NextResponse.json({ ok: true });
}
