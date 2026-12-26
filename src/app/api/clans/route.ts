import { NextResponse } from 'next/server';
import { headers } from 'next/headers';
import { and, count, eq, ne } from 'drizzle-orm';

import { db } from '@/db';
import { clanStaff, clans, users } from '@/db/schema';
import { verifyUser } from '@/lib/auth';
import { isApexHost } from '@/lib/clanContext';
import { checkDomain, checkInGameName, checkSlug, availabilityMessage, createClan } from '@/lib/clanCreate';
import { parseClanListing } from '@/lib/clanListingStart';
import { parseFoundVia } from '@/lib/noticeRules';
import { notifyClanCreated } from '@/lib/opsEvents';
import { rateLimitByKey } from '@/lib/rate-limit';
import { track } from '@/lib/analytics';
import { PLANS, checkoutUrlWithRef } from '@/lib/plans';
import { freemiumEnforced } from '@/lib/entitlements';
import { parseBillingInterval } from '@/lib/billingInterval';
import { welcomeLater } from '@/lib/welcomeDm';
import { autoTrialDays } from '@/lib/planTrialRules';
import { latestPlanTrial, ownerDeletedTrialedClan, trialWaitingForSync } from '@/lib/planTrials';

/**
 * Creating a clan, and checking whether a name is free.
 *
 * ON THE APEX ONLY. Creating a clan is a platform act, not something you do from inside another
 * clan's site — and allowing it from a clan host would mean a clan's own subdomain could mint
 * others, which reads as that clan's doing.
 *
 * SIGNED IN, because a clan without an owner is a clan nobody can administer. The session is the
 * only thing that says who to make owner.
 */

/** GET /api/clans?slug=x&domain=y&inGameName=z — availability, for typing into the form. */
export async function GET(request: Request) {
  if (!isApexHost((await headers()).get('host'))) {
    return NextResponse.json({ error: 'Not found' }, { status: 404 });
  }

  // SIGNED IN ONLY. The form that calls this is behind sign-in anyway, and answering a stranger
  // "a clan on Anvil already uses that name" lets anyone enumerate which clans exist (including ones
  // that keep to themselves). Bounded per person too, since typing fires it on every pause.
  const session = await verifyUser();
  if (!session) return NextResponse.json({ error: 'Sign in first.' }, { status: 401 });
  const budget = await rateLimitByKey('clan-name-check', String(session.userId), { limit: 120, windowMs: 60_000 });
  if (!budget.ok) return NextResponse.json({ error: 'Slow down a little.' }, { status: 429 });

  const url = new URL(request.url);
  const slug = (url.searchParams.get('slug') ?? '').trim().toLowerCase();
  const domain = (url.searchParams.get('domain') ?? '').trim().toLowerCase();
  const inGameName = (url.searchParams.get('inGameName') ?? '').trim();

  const out: Record<string, unknown> = {};
  if (slug) {
    // `kind=creator` asks about the space namespace (/s/<slug>): a space and a clan may share a slug.
    const r = await checkSlug(slug, undefined, url.searchParams.get('kind') === 'creator' ? 'creator' : 'clan');
    out.slug = { ok: r.ok, message: r.ok ? '' : availabilityMessage('Address', r) };
  }
  if (domain) {
    const r = await checkDomain(domain);
    out.domain = { ok: r.ok, message: r.ok ? '' : availabilityMessage('Domain', r) };
  }
  if (inGameName) {
    // Said plainly rather than through availabilityMessage: "In-game clan name is taken" reads like
    // a naming race, and this is not one — the other clan is claiming to BE this clan.
    const r = await checkInGameName(inGameName);
    out.inGameName = {
      ok: r.ok,
      message: r.ok ? '' : 'A clan on Anvil already uses that in-game name — roster sync matches on it, so it can only belong to one.',
    };
  }
  return NextResponse.json(out);
}

/** How many clans one person may own. A limit, not a business rule — see below. */
const MAX_OWNED = 5;

export async function POST(request: Request) {
  if (!isApexHost((await headers()).get('host'))) {
    return NextResponse.json({ error: 'Not found' }, { status: 404 });
  }

  const session = await verifyUser();
  if (!session) {
    return NextResponse.json({ error: 'Sign in first' }, { status: 401 });
  }

  // Creating a clan is cheap for us and cheap to abuse: one signed-in account could mint subdomains
  // in a loop, and each one squats a name nobody else can have.
  // Keyed on the USER, not the request IP: the same person behind one address should share a
  // budget, and one person on many addresses should not get many budgets.
  const limited = await rateLimitByKey('clan-create', String(session.userId), {
    limit: 3,
    windowMs: 3600_000,
  });
  if (!limited.ok) {
    return NextResponse.json({ error: 'Too many clans created just now. Try again later.' }, { status: 429 });
  }

  // Not a paid-tier gate — free clans are the point. It is a squatting bound: someone with a
  // genuine sixth clan is a conversation, not a form submission.
  //
  // Both halves of the WHERE matter. Filtering on role alone counts every owner row on the
  // platform, so the sixth clan anyone created would lock the form for everyone.
  const ownedOwner = await db
    .select({ n: count() })
    .from(clanStaff)
    // A friends host (lib/friendEventRules) is not a clan anybody owns in this sense.
    .innerJoin(clans, eq(clans.id, clanStaff.clanId))
    .where(and(eq(clanStaff.userId, session.userId), eq(clanStaff.role, 'owner'), ne(clans.kind, 'friends')))
    .then((r) => r[0]?.n ?? 0);
  if (ownedOwner >= MAX_OWNED) {
    return NextResponse.json(
      { error: 'You already own the maximum number of clans. Get in touch if you need another.' },
      { status: 400 },
    );
  }

  const body = await request.json().catch(() => null);
  if (!body || typeof body !== 'object') {
    return NextResponse.json({ error: 'Bad body' }, { status: 400 });
  }

  // "Just list my clan" (/clans/list): checked before anything is made, so a bad invite link is a
  // message on the form and not a clan with half a profile.
  const listing = body.listing != null ? parseClanListing(body.listing) : null;
  if (listing && !listing.ok) return NextResponse.json({ error: listing.error }, { status: 400 });

  const result = await createClan({
    slug: String(body.slug ?? ''),
    name: String(body.name ?? ''),
    inGameName: body.inGameName ? String(body.inGameName) : null,
    ownerUserId: session.userId,
    listing: listing?.listing ?? null,
  });

  if (!result.ok) return NextResponse.json({ error: result.error }, { status: 400 });

  // "Where did you find Anvil?" — optional, one answer, kept on the clan for /staff/clans.
  const found = parseFoundVia(body.foundVia, body.foundViaNote);
  if (found.foundVia) {
    await db.update(clans).set({ foundVia: found.foundVia, foundViaNote: found.note }).where(eq(clans.id, result.clanId));
  }

  const row = await db.query.clans.findFirst({ where: eq(clans.id, result.clanId) });

  // The welcome DM, in Ahmed's voice (lib/welcomeDm). Tried now in case the bot already shares a
  // server with them; when it doesn't, it goes out after "Join the Anvil Discord" instead.
  welcomeLater(session.userId, { kind: 'clan', clanName: row?.name ?? result.slug });

  // TELL THE OPERATOR, because nothing did. A clan created at midnight was recorded in
  // `clan_audit_log` and announced to nobody — so it sat unverified until its owner either worked
  // the flow out alone or gave up, and the first anyone knew was a clan that never started an event.
  //
  // After the response is decided and never awaited: this is a notification, and a Discord outage
  // must not be able to fail the creation it is reporting. See lib/opsEvents.
  const owner = await db.query.users.findFirst({ where: eq(users.id, session.userId) });
  notifyClanCreated({
    clanId: result.clanId,
    slug: result.slug,
    name: row?.name ?? result.slug,
    inGameName: row?.inGameName ?? null,
    owner: {
      displayName: owner?.displayName ?? null,
      discordId: owner?.discordId ?? null,
      discordUsername: owner?.discordUsername ?? null,
      email: owner?.email ?? null,
    },
  });

  track('clan.created', { clanId: result.clanId, userId: session.userId });

  // Came from a paid tier on /pricing: hand back that tier's checkout, carrying this clan's ref so the
  // webhook can find it. The clan itself still starts free — Gumroad starting the trial is what moves it.
  const picked = typeof body.plan === 'string' ? PLANS[body.plan as keyof typeof PLANS] : undefined;
  // `billing: 'yearly'` (the /pricing switch) takes the yearly checkout; unconfigured → the monthly one.
  const billing = parseBillingInterval(typeof body.billing === 'string' ? body.billing : null);
  // Not while automatic trials are on: the clan just started Anvil's own trial with no card, and a
  // clan that has had a trial is never sent to the product that starts Gumroad's (lib/buyOffer).
  const checkoutUrl =
    autoTrialDays() <= 0 && freemiumEnforced() && picked?.priceUsd
      ? (billing === 'yearly' ? checkoutUrlWithRef(picked, row?.gumroadRef, 'yearly') : null) ?? checkoutUrlWithRef(picked, row?.gumroadRef)
      : null;

  // What the finished screen says about the automatic trial: granted and until when, or why not
  // (a reused in-game name and a deleted trialed clan both start on Free).
  const started = await latestPlanTrial(result.clanId);
  // A clan made to be listed gets its trial at the first roster sync instead.
  const waitingDays = started ? null : await trialWaitingForSync(result.clanId);
  const trial =
    started && !started.revoked && started.endsAt > Date.now()
      ? { granted: true as const, tierName: PLANS[started.tier as keyof typeof PLANS]?.name ?? started.tier, endsAt: started.endsAt }
      : waitingDays != null
        ? { granted: false as const, reason: 'at-first-sync' as const, tierName: PLANS.gold.name, days: waitingDays }
        : { granted: false as const, reason: autoTrialDays() <= 0 ? ('off' as const) : (await ownerDeletedTrialedClan(session.userId)) ? ('owner-deleted-trialed' as const) : ('name-had-trial' as const) };

  return NextResponse.json({ ok: true, clan: row, checkoutUrl, trial });
}
