import { NextResponse } from 'next/server';
import { eq } from 'drizzle-orm';

import { db } from '@/db';
import { hosts, events } from '@/db/schema';
import { parseTypedSlug, slugIn } from '@/lib/clanSlugLookup';
import { eventForRequest } from '@/lib/eventScope';
import { verifyUser } from '@/lib/auth';
import { atLeast } from '@/lib/clanRoles';
import { coHostKindRefusal, cohostsForEvent, inviteCoHost, setCohostBoardAccess, setCohostStaffCanEditBoard, setCohostStaffCanEditSettings } from '@/lib/coHost';
import { refuseForCreatorSpace } from '@/lib/creatorGuard';
import { settlementForEvent } from '@/lib/coHostSettlement';
import { clanCan, minPlanNameFor } from '@/lib/entitlements';
import { creatorCan, creatorMinPlanNameFor } from '@/lib/creatorCatalog';
import { isCreatorSpace } from '@/lib/creatorSpaces';
import { withPlanInForce } from '@/lib/planTrials';
import { refusePractice } from '@/lib/practiceGuard';
import { clanTeamsOf, setClanTeams } from '@/lib/perClanTeams';
import { findHost } from '@/lib/hostRow';

export const CASH_POLICIES = ['host-holds', 'each-settles', 'clans-collect-host-pays'] as const;
export type CashPolicy = (typeof CASH_POLICIES)[number];

/**
 * The co-hosts on an event, and inviting a clan to be one.
 *
 * HOST-admin only — bringing another clan onto your board is a host decision. `eventForRequest` ties
 * the event to the clan whose site this is, so an admin of one clan can't co-host another's event.
 */
export async function GET(request: Request, { params }: { params: Promise<{ eventId: string }> }) {
  // A practice board (lib/practice) has none of this (lib/practiceGuard).
  const practiceRefused = await refusePractice(params);
  if (practiceRefused) return practiceRefused;
  const eventId = Number((await params).eventId);
  const event = await eventForRequest(request, eventId);
  if (!event) return NextResponse.json({ error: 'Not found' }, { status: 404 });
  // The co-host list carries the money settlement: host admins only, like every write here. It used
  // to answer anyone at the host's address, signed in or not.
  const session = await verifyUser();
  if (!session || !atLeast(session.role, 'admin')) return NextResponse.json({ error: 'Unauthorized' }, { status: 401 });
  return NextResponse.json({
    cohosts: await cohostsForEvent(eventId),
    cashPolicy: event.cashPolicy,
    settlement: await settlementForEvent(eventId),
    clanTeams: await clanTeamsOf(event),
  });
}

/**
 * Host-admin settings on the event's co-hosting: who holds the cash (`cashPolicy`), whether players go
 * on their own clan's team (`clanTeams`), or whether one
 * co-host's staff may author the board (`cohostId` + `staffCanEditBoard`) or change its settings
 * (`cohostId` + `staffCanEditSettings`).
 */
export async function PATCH(request: Request, { params }: { params: Promise<{ eventId: string }> }) {
  // A practice board (lib/practice) has none of this (lib/practiceGuard).
  const practiceRefused = await refusePractice(params);
  if (practiceRefused) return practiceRefused;
  const session = await verifyUser();
  if (!session || !atLeast(session.role, 'admin')) return NextResponse.json({ error: 'Admin only' }, { status: 403 });
  // A creator space has no co-hosts to configure (lib/creatorSpaces).
  const refused = await refuseForCreatorSpace();
  if (refused) return refused;

  const eventId = Number((await params).eventId);
  const event = await eventForRequest(request, eventId);
  if (!event) return NextResponse.json({ error: 'Not found' }, { status: 404 });

  const body = await request.json().catch(() => null);
  if (body && 'clanTeams' in body) {
    if (typeof body.clanTeams !== 'boolean') return NextResponse.json({ error: 'clanTeams must be true or false' }, { status: 400 });
    const r = await setClanTeams(event, body.clanTeams, session.userId);
    return r.ok ? NextResponse.json(r) : NextResponse.json({ error: r.error }, { status: 409 });
  }
  if (body && 'boardAccess' in body) {
    const cohostId = Number(body.cohostId);
    if (!Number.isInteger(cohostId)) return NextResponse.json({ error: 'cohostId is required' }, { status: 400 });
    const access = await setCohostBoardAccess(eventId, cohostId, body.boardAccess);
    if (!access) return NextResponse.json({ error: 'Not found' }, { status: 404 });
    return NextResponse.json({ ok: true, boardAccess: access });
  }
  if (body && 'staffCanEditSettings' in body) {
    const cohostId = Number(body.cohostId);
    if (!Number.isInteger(cohostId) || typeof body.staffCanEditSettings !== 'boolean') {
      return NextResponse.json({ error: 'cohostId and staffCanEditSettings (boolean) are required' }, { status: 400 });
    }
    if (!(await setCohostStaffCanEditSettings(eventId, cohostId, body.staffCanEditSettings))) {
      return NextResponse.json({ error: 'Not found' }, { status: 404 });
    }
    return NextResponse.json({ ok: true });
  }
  if (body && 'staffCanEditBoard' in body) {
    const cohostId = Number(body.cohostId);
    if (!Number.isInteger(cohostId) || typeof body.staffCanEditBoard !== 'boolean') {
      return NextResponse.json({ error: 'cohostId and staffCanEditBoard (boolean) are required' }, { status: 400 });
    }
    // Keyed on the event too, so a co-host row of another event can't be flipped from here.
    if (!(await setCohostStaffCanEditBoard(eventId, cohostId, body.staffCanEditBoard))) {
      return NextResponse.json({ error: 'Not found' }, { status: 404 });
    }
    return NextResponse.json({ ok: true });
  }
  const cashPolicy = body?.cashPolicy;
  if (!(CASH_POLICIES as readonly string[]).includes(cashPolicy)) {
    return NextResponse.json({ error: 'Unknown cash policy' }, { status: 400 });
  }
  await db.update(events).set({ cashPolicy }).where(eq(events.id, eventId));
  return NextResponse.json({ ok: true });
}

export async function POST(request: Request, { params }: { params: Promise<{ eventId: string }> }) {
  // A practice board (lib/practice) has none of this (lib/practiceGuard).
  const practiceRefused = await refusePractice(params);
  if (practiceRefused) return practiceRefused;
  const session = await verifyUser();
  if (!session || !atLeast(session.role, 'admin')) return NextResponse.json({ error: 'Admin only' }, { status: 403 });

  const eventId = Number((await params).eventId);
  const event = await eventForRequest(request, eventId);
  if (!event) return NextResponse.json({ error: 'Not found' }, { status: 404 });

  const refused = await refuseForCreatorSpace();
  if (refused) return refused;

  // "Free to join, paid to host": hosting a co-hosted event is a premium capability. Generous now —
  // clanCan is true for everyone until FREEMIUM_ENFORCED flips (lib/entitlements) — so this door is
  // wired but does not bite yet.
  // Each kind asks its own catalogue: a creator space's tier is a creator one (lib/creatorCatalog).
  const host = await withPlanInForce(event.clanId, await db.query.hosts.findFirst({ where: eq(hosts.id, event.clanId), columns: { kind: true, plan: true } }));
  const creator = isCreatorSpace(host);
  const mayHost = creator ? creatorCan(host?.plan, 'host-multi-clan') : clanCan(host?.plan, 'host-multi-clan');
  if (!mayHost) {
    const tier = creator ? creatorMinPlanNameFor('host-multi-clan') : minPlanNameFor('host-multi-clan');
    return NextResponse.json(
      { error: `Hosting a multi-clan event is a ${tier} feature.`, upgrade: true },
      { status: 402 },
    );
  }

  const body = await request.json().catch(() => null);
  const clanSlug = typeof body?.clanSlug === 'string' ? body.clanSlug.trim().toLowerCase() : '';
  if (!clanSlug) return NextResponse.json({ error: 'Which clan?' }, { status: 400 });

  // Typed by a person: an explicit /c/ or /s/ wins, a bare slug means the clan and then the space
  // (which coHostKindRefusal below then turns down with its own reason).
  const typed = parseTypedSlug(clanSlug);
  const find = (kind: 'clan' | 'creator') => findHost(slugIn(typed!.slug, kind));
  const target = typed ? await (typed.kind ? find(typed.kind) : find('clan').then((c) => c ?? find('creator'))) : undefined;
  if (!target) return NextResponse.json({ error: 'No clan with that address' }, { status: 404 });
  if (target.id === event.clanId) return NextResponse.json({ error: 'That clan is the host' }, { status: 400 });
  // Co-hosting is between in-game clans: not from a creator space, and not to one.
  const kindRefusal = await coHostKindRefusal(eventId, target.id);
  if (kindRefusal) return NextResponse.json({ error: kindRefusal }, { status: 400 });

  const { id, created, refused: gate } = await inviteCoHost(eventId, target.id, session.userId);
  if (gate) return NextResponse.json({ error: gate.error }, { status: gate.status });
  return NextResponse.json({ ok: true, id, created });
}
