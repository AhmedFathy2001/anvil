import { MEMBERSHIP_OWNS_PLAN } from '@/lib/clanFundRules';
import { NextResponse } from 'next/server';
import { and, eq } from 'drizzle-orm';

import { db } from '@/db';
import { hosts, clanAuditLog, retiredClanSlugs } from '@/db/schema';
import { requirePlatformApi, CAN_WRITE, CAN_DELETE_CLAN } from '@/lib/platformAccess';
import { billingTierOf, planIdsFor } from '@/lib/billingCatalog';
import { availabilityMessage, normalizeSlug } from '@/lib/clanNames';
import { checkSlug } from '@/lib/clanCreate';
import type { AddressKind } from '@/lib/clanScopedPaths';
import { ClanDeleteBlocked, deleteClan } from '@/lib/clanDelete';
import { renewingClanPlan } from '@/lib/clanPlanRenewal';
import { log } from '@/lib/logger';
import { forgetLinkCards } from '@/lib/ogKit';
import { findHost } from '@/lib/hostRow';

/**
 * Clan lifecycle, the platform half.
 *
 * What an operator may change here is deliberately narrow: the things that belong to running the
 * platform (does this clan serve, what is it entitled to, what is it called and where does it live)
 * and nothing that belongs to running the clan. There is no route here that edits a clan's events,
 * roster, boards or settings — that is the clan's, and reaching it requires the clan's own grant.
 * The one exception is DELETE, which removes the clan and all of it, and is root's alone.
 *
 * Guarded here rather than by middleware, which never covers /api/*.
 */

const STATUSES = new Set(['active', 'suspended', 'archived']);

export async function PATCH(request: Request, { params }: { params: Promise<{ id: string }> }) {
  const gate = await requirePlatformApi(CAN_WRITE);
  if ('response' in gate) return gate.response;
  const { actor } = gate;

  const clanId = Number((await params).id);
  if (!Number.isInteger(clanId) || clanId <= 0) {
    return NextResponse.json({ error: 'Bad clan id' }, { status: 400 });
  }

  const before = await findHost(eq(hosts.id, clanId));
  if (!before) return NextResponse.json({ error: 'Not found' }, { status: 404 });

  const body = await request.json().catch(() => null);
  if (!body || typeof body !== 'object') {
    return NextResponse.json({ error: 'Bad body' }, { status: 400 });
  }

  const patch: Partial<typeof hosts.$inferInsert> = {};
  // Why, when the page asked for it. The clan reads this log line, so it is what they learn from it.
  const reason = typeof body.reason === 'string' ? body.reason.trim().slice(0, 500) : '';

  if ('status' in body) {
    if (!STATUSES.has(body.status)) return NextResponse.json({ error: 'Bad status' }, { status: 400 });
    patch.status = body.status;
  }
  if ('plan' in body) {
    // Validated against the row's OWN catalogue (lib/billingCatalog): the clan ladder for a clan,
    // the creator one for a creator space — never a copy of either, so a new tier is settable at once,
    // and never the other's, which the database would refuse anyway (clans_plan_matches_kind).
    const plan = String(body.plan ?? '');
    if (!planIdsFor(before.kind).includes(plan)) return NextResponse.json({ error: 'Bad plan' }, { status: 400 });
    patch.plan = plan;
    // A plan set by hand is not the clan fund's (lib/clanFund); a fund recompute re-applies its own.
    Object.assign(patch, MEMBERSHIP_OWNS_PLAN);
    // The cap follows the plan unless this same request overrides it. An operator moving a clan to
    // Silver means the Silver cap; leaving a stale cap behind is the bug this prevents.
    if (!('memberCap' in body)) patch.memberCap = billingTierOf(before.kind, plan).memberCap;
  }
  if ('name' in body) {
    const name = String(body.name ?? '').trim();
    if (!name) return NextResponse.json({ error: 'Name required' }, { status: 400 });
    patch.name = name;
  }
  // Which address namespace this tenant's slug lives in: /s/ for a creator space, /c/ otherwise.
  const addressKind: AddressKind = before.kind === 'creator' ? 'creator' : 'clan';
  if ('slug' in body) {
    // The clan's address. Every old link — /c/<slug>, <slug>.<apex>, shared Discord posts — stops
    // working, which the page says before it sends this.
    // The old one is retired, not freed: it keeps reaching this clan and is never given to another.
    const slug = normalizeSlug(String(body.slug ?? ''));
    if (slug !== before.slug) {
      const avail = await checkSlug(slug, clanId, addressKind);
      if (!avail.ok) {
        return NextResponse.json({ error: availabilityMessage('Slug', avail) }, { status: avail.reason === 'taken' ? 409 : 400 });
      }
      patch.slug = slug;
    }
  }
  if ('memberCap' in body) {
    // null is meaningful: no cap. Distinguished from absent, which means leave it alone.
    if (body.memberCap === null) patch.memberCap = null;
    else {
      const cap = Number(body.memberCap);
      if (!Number.isInteger(cap) || cap <= 0) {
        return NextResponse.json({ error: 'Cap must be a positive integer or null' }, { status: 400 });
      }
      patch.memberCap = cap;
    }
  }

  if ('platformHidden' in body) {
    // Off every public listing and no Discord card for outsiders, whatever the clan itself chose
    // (lib/clanListing, lib/clanHall). The clan keeps serving its own members exactly as before.
    if (typeof body.platformHidden !== 'boolean') return NextResponse.json({ error: 'platformHidden must be true or false' }, { status: 400 });
    patch.platformHidden = body.platformHidden;
  }

  if (Object.keys(patch).length === 0) {
    return NextResponse.json({ error: 'Nothing to change' }, { status: 400 });
  }

  const after = await db.transaction(async (tx) => {
    if (patch.slug) {
      await tx
        .insert(retiredClanSlugs)
        .values({ slug: before.slug, kind: addressKind, clanId })
        .onConflictDoUpdate({ target: [retiredClanSlugs.kind, retiredClanSlugs.slug], set: { clanId } });
      // Moving back to an address it gave up earlier: it is the clan's live one again.
      await tx
        .delete(retiredClanSlugs)
        .where(and(eq(retiredClanSlugs.slug, patch.slug), eq(retiredClanSlugs.kind, addressKind)));
    }
    const [row] = await tx.update(hosts).set(patch).where(eq(hosts.id, clanId)).returning();
    return row;
  });

  // Logged into the CLAN's own audit log, not a separate operator log the clan cannot see. A
  // platform action on a clan is something that clan's owner is entitled to find out about.
  await db
    .insert(clanAuditLog)
    .values({
      clanId,
      eventType: 'platform_clan_updated',
      actorUserId: actor.user.userId,
      oldValue: JSON.stringify(
        Object.fromEntries(Object.keys(patch).map((k) => [k, (before as Record<string, unknown>)[k]])),
      ),
      newValue: JSON.stringify(reason ? { ...patch, reason } : patch),
      notes: reason ? `platform ${actor.role}: ${reason}` : `platform ${actor.role}`,
    })
    .catch(() => {});

  // Link cards cache whether a clan may be named; a hidden clan must stop being named now.
  if ('platformHidden' in patch) forgetLinkCards();

  return NextResponse.json({ ok: true, clan: after });
}

/**
 * Delete the clan and everything under it. Root only, and the body must name the clan's slug — the
 * typed confirmation is checked here, not just in the page, so a stray request cannot do it.
 */
export async function DELETE(request: Request, { params }: { params: Promise<{ id: string }> }) {
  const gate = await requirePlatformApi(CAN_DELETE_CLAN);
  if ('response' in gate) return gate.response;
  const { actor } = gate;

  const clanId = Number((await params).id);
  if (!Number.isInteger(clanId) || clanId <= 0) {
    return NextResponse.json({ error: 'Bad clan id' }, { status: 400 });
  }
  const body = await request.json().catch(() => null);
  const confirm = typeof body?.confirm === 'string' ? body.confirm.trim() : '';
  const reason = typeof body?.reason === 'string' ? body.reason.trim().slice(0, 500) : '';
  if (!reason) return NextResponse.json({ error: 'Say why — it goes in the platform log' }, { status: 400 });

  const clan = await db.query.hosts.findFirst({ where: eq(hosts.id, clanId), columns: { slug: true, plan: true, gumroadSubscriptionId: true, cancelAtPeriodEnd: true } });
  if (!clan) return NextResponse.json({ error: 'Not found' }, { status: 404 });
  if (confirm !== clan.slug) {
    return NextResponse.json({ error: `Type the clan's slug (${clan.slug}) to confirm` }, { status: 400 });
  }
  // Staff may delete a clan whose plan still renews (abuse, a dead clan), but only having said they
  // saw it: the delete doesn't cancel the Gumroad membership, so they cancel or refund it by hand.
  const renewing = renewingClanPlan(clan);
  if (renewing && body?.ackRenewing !== true) {
    return NextResponse.json(
      { error: `This clan's plan still renews on Gumroad (membership ${renewing}). Deleting it won't stop the charges: cancel or refund it by hand, then confirm.`, renewing },
      { status: 409 },
    );
  }

  try {
    const deleted = await deleteClan(clanId, actor.user.userId, reason);
    if (!deleted) return NextResponse.json({ error: 'Not found' }, { status: 404 });
    log.warn('staff.clan-deleted', { clanId, slug: deleted.slug, by: actor.user.userId, ...deleted.counts, ...(renewing ? { renewingSubscription: renewing } : {}) });
    return NextResponse.json({ ok: true, deleted });
  } catch (e) {
    if (e instanceof ClanDeleteBlocked) {
      return NextResponse.json(
        {
          error:
            "Something outside this clan still points at it, usually a member signed up to another clan's event. Take them off that event first.",
          detail: e.detail,
        },
        { status: 409 },
      );
    }
    throw e;
  }
}
