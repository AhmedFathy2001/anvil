// Making a clan.
//
// This used to be provisioning: reserve a row, take a payment, build a container, mount a volume,
// generate secrets, register a Discord app, invite a bot, wait for it to come up, flip it live. It
// is now an INSERT and a grant, and that difference is most of the point of the conversion.
//
// WHAT DISAPPEARED, and why none of it is missed:
//   - the container, volume and per-clan secrets — there is one deployment
//   - the payment gate — a clan starts free, so there is nothing to wait for
//   - the per-clan Discord app and bot invite — one shared app, one shared bot
//   - the awaiting_payment / provisioning states — the clan is simply there
//
// What remains is the part that was always the real work: the name has to be free, and somebody has
// to own it. The naming RULES live in lib/clanNames, which has no database import; this file is the
// half that has to ask.

import { startAutoTrial } from '@/lib/planTrials';
import { and, count, eq, ne, sql } from 'drizzle-orm';

import { db } from '@/db';
import { clanAuditLog, clanStaff, clans, retiredClanSlugs, settings } from '@/db/schema';
import { PLANS } from '@/lib/plans';
import { CREATOR_PLANS } from '@/lib/creatorCatalog';
import { newCheckoutRef } from '@/lib/billing';
import { setSetting } from '@/lib/settings';
import { FEATURES, FEATURES_OFF_SETTING, defaultFeaturesOffForNewClan, serializeFeaturesOff, type FeatureKey } from '@/lib/features';
import { PUBLIC_SHOWCASE_KEY } from '@/lib/clanListing';
import { LISTING_START_SETTING, type ClanListing } from '@/lib/clanListingStart';
import { MAX_CREATOR_SPACES, mayCreateCreatorSpace } from '@/lib/creatorSpaces';
import type { AddressKind } from '@/lib/clanScopedPaths';
import {
  availabilityMessage,
  domainRuleFailure,
  normalizeSlug,
  slugRuleFailure,
  type AvailabilityResult,
} from '@/lib/clanNames';

export { availabilityMessage } from '@/lib/clanNames';
export type { AvailabilityResult } from '@/lib/clanNames';

/**
 * Is this address free? Format and reserved list first, then not already taken IN ITS NAMESPACE.
 *
 * `kind` is the namespace: clans (and friends hosts) at /c/<slug>, creator spaces at /s/<slug>. A
 * space and a clan may hold the same slug (clans_namespace_slug_unique).
 */
export async function checkSlug(
  slug: string,
  exceptClanId?: number,
  kind: AddressKind = 'clan',
): Promise<AvailabilityResult> {
  const s = normalizeSlug(slug);
  const ruleFailure = slugRuleFailure(s);
  if (ruleFailure) return ruleFailure;

  const inNamespace = kind === 'creator' ? eq(clans.kind, 'creator') : ne(clans.kind, 'creator');
  const existing = await db.query.clans.findFirst({
    where: exceptClanId
      ? and(eq(clans.slug, s), inNamespace, ne(clans.id, exceptClanId))
      : and(eq(clans.slug, s), inNamespace),
  });
  // No "reclaimable reservation" case any more: there are no unpaid placeholder rows to reclaim,
  // because a clan is never created pending a payment. A slug that exists is taken.
  if (existing) return { ok: false, reason: 'taken' };
  // So is one a clan gave up (renamed away from, or deleted): old links still point at it. Only the
  // clan that gave it up may take it back.
  const retired = await db.query.retiredClanSlugs.findFirst({
    where: and(eq(retiredClanSlugs.slug, s), eq(retiredClanSlugs.kind, kind)),
  });
  if (retired && (exceptClanId == null || retired.clanId !== exceptClanId)) return { ok: false, reason: 'taken' };
  return { ok: true };
}

/** The same for a custom domain. */
/**
 * Is this in-game clan name free?
 *
 * The in-game name is not a label, it is a CLAIM about a real OSRS clan, and roster sync gates on
 * it: a member list is accepted only when the plugin reports this exact name. Two clans holding the
 * same one means one real clan's roster can land on either site, and the clan that did not ask for
 * it has no way to tell.
 *
 * Case- and whitespace-insensitive, because "The AFK Spot" and "The Afk Spot" are the same clan in
 * game and matching already ignores case (see clan-sync). The database index that mirrors this is
 * `clans_ingame_name_unique`.
 *
 * There WAS a unique index here, but only over rows with `ingame_name_verified_at is not null` —
 * first VERIFIED claim wins. That leaves the window this closes: two unverified clans can both hold
 * a name, and nothing tells either of them until one tries to verify.
 */
export async function checkInGameName(name: string, exceptClanId?: number): Promise<AvailabilityResult> {
  const wanted = name.trim().toLowerCase();
  if (!wanted) return { ok: false, reason: 'invalid' };

  const clash = await db
    .select({ id: clans.id })
    .from(clans)
    .where(
      exceptClanId
        ? and(sql`lower(trim(${clans.inGameName})) = ${wanted}`, ne(clans.id, exceptClanId))
        : sql`lower(trim(${clans.inGameName})) = ${wanted}`,
    )
    .limit(1);

  return clash.length ? { ok: false, reason: 'taken' } : { ok: true };
}

export async function checkDomain(domain: string, exceptClanId?: number): Promise<AvailabilityResult> {
  const d = normalizeSlug(domain);
  if (!d) return { ok: true };
  const ruleFailure = domainRuleFailure(d);
  if (ruleFailure) return ruleFailure;

  const existing = await db.query.clans.findFirst({
    where: exceptClanId
      ? and(eq(clans.customDomain, d), ne(clans.id, exceptClanId))
      : eq(clans.customDomain, d),
  });
  return existing ? { ok: false, reason: 'taken' } : { ok: true };
}

export interface CreateClanInput {
  slug: string;
  name: string;
  inGameName?: string | null;
  /** The person creating it. They become its owner. */
  ownerUserId: number;
  contactEmail?: string | null;
  /** Made at /clans/list: created already recruiting, with this profile (lib/clanListingStart). */
  listing?: ClanListing | null;
}

export type CreateClanResult =
  | { ok: true; clanId: number; slug: string }
  | { ok: false; error: string };

/**
 * Create a clan and give it an owner, in one transaction.
 *
 * THE GRANT IS NOT OPTIONAL AND NOT DEFERRED. A clan whose creation succeeded but whose owner grant
 * failed is the ownerless deadlock — the transfer flow needs a current owner to move ownership, so
 * nobody inside the clan could ever fix it. theafkspot arrived in exactly that state by another
 * route, which is how we know it is not hypothetical. One transaction means the clan and its owner
 * exist together or not at all.
 */
/**
 * A single-clan instance adopts its box's Discord configuration, ONCE, at creation.
 *
 * This is what replaced the env fallbacks that `clanGuildId` used to have. Reading
 * `DISCORD_GUILD_ID` at request time answered "which server does this clan post to?" with a value
 * belonging to whoever owns the box, so on a managed instance every new clan silently pointed at
 * the operator's server. Writing it once, and only into the first clan an instance ever has, keeps
 * self-hosting a matter of filling in an env file while making the value visible and editable on
 * the settings page rather than an invisible default that outranked it.
 *
 * Second and later clans get nothing: on a multi-clan instance the env var describes the host, not
 * them.
 */
async function adoptEnvDiscordIfFirstClan(clanId: number): Promise<void> {
  const guild = process.env.DISCORD_GUILD_ID?.trim();
  const invite = process.env.DISCORD_INVITE_URL?.trim();
  if (!guild && !invite) return;

  const total = await db.select({ n: count() }).from(clans).then((r) => r[0]?.n ?? 0);
  if (total !== 1) return;

  if (guild) await setSetting(clanId, 'discord_guild_id', guild);
  if (invite) await setSetting(clanId, 'discord_invite_url', invite);
}

export async function createClan(input: CreateClanInput): Promise<CreateClanResult> {
  const slug = normalizeSlug(input.slug);
  // The in-game clan name is now the required one — roster sync matches on it, so a clan without it
  // can never receive a roster. The display name is optional and reuses the in-game name when blank.
  const inGameName = input.inGameName?.trim() || null;
  if (!inGameName) {
    return { ok: false, error: 'Enter your in-game clan name — roster sync needs it to match your clan.' };
  }
  const name = input.name.trim() || inGameName;
  const listing = input.listing ?? null;

  const avail = await checkSlug(slug);
  if (!avail.ok) return { ok: false, error: availabilityMessage('Address', avail) };

  const nameFree = await checkInGameName(inGameName);
  if (!nameFree.ok) {
    return {
      ok: false,
      error:
        'A clan on Anvil already uses that in-game name. Two clans cannot share one, because roster ' +
        'sync matches on it — if this is your clan, get in touch and we will sort it out.',
    };
  }

  try {
    const created = await db.transaction(async (tx) => {
      const [clan] = await tx
        .insert(clans)
        .values({
          slug,
          name,
          inGameName,
          contactEmail: input.contactEmail?.trim().toLowerCase() || null,
          // Free and active from the first moment. Nothing to pay for, nothing to wait for.
          plan: 'free',
          memberCap: PLANS.free.memberCap,
          status: 'active',
          ...(listing
            ? {
                recruiting: true,
                tagline: listing.tagline,
                description: listing.description,
                focus: listing.focus,
                welcomeTypes: listing.welcomeTypes,
                requirements: listing.requirements,
              }
            : {}),
          // The stable token that ties this clan to any future Gumroad checkout (lib/billing).
          gumroadRef: newCheckoutRef(),
        })
        .returning();

      await tx.insert(clanStaff).values({
        clanId: clan.id,
        userId: input.ownerUserId,
        role: 'owner',
        canEditTiles: true,
      });

      await tx.insert(clanAuditLog).values({
        clanId: clan.id,
        eventType: 'clan_created',
        actorUserId: input.ownerUserId,
        newValue: JSON.stringify({ slug, name, plan: 'free' }),
      });

      // Every new clan starts Anvil's own trial of the top tier, no card (lib/planTrials). The clan
      // row itself stays on free: the trial is a separate, dated entitlement. One made only to be listed
      // starts it at its first roster sync (startTrialAtFirstSync), which this marker is read for.
      if (listing) await tx.insert(settings).values({ clanId: clan.id, key: LISTING_START_SETTING, value: new Date().toISOString() });
      else await startAutoTrial(tx, clan, input.ownerUserId);

      return { ok: true as const, clanId: clan.id, slug };
    });

    if (created.ok) {
      // A new clan starts with the core switched on and the extras off (Admin → Features), so a
      // first-time admin meets a short menu. Clans from before the Features page keep everything.
      await setSetting(created.clanId, FEATURES_OFF_SETTING, defaultFeaturesOffForNewClan());
      await adoptEnvDiscordIfFirstClan(created.clanId);
      if (listing) {
        // They came to be listed: the first dashboard visit is not sent to the roster wizard.
        await setSetting(created.clanId, 'setup_wizard_shown', new Date().toISOString());
        if (listing.inviteUrl) await setSetting(created.clanId, 'discord_invite_url', listing.inviteUrl);
      }
    }
    return created;
  } catch (e) {
    // The unique index on slug is the real arbiter: two people can pass checkSlug at the same moment
    // and only one insert can win. Reported as "taken" rather than a server error, because from the
    // loser's point of view that is exactly what happened.
    if ((e as { cause?: { code?: string } }).cause?.code === '23505') {
      return { ok: false, error: 'That address was just taken — pick another.' };
    }
    throw e;
  }
}

// ── Creator spaces ───────────────────────────────────────────────────────────────────────────────
//
// The same row and the same owner grant as a clan, with what a clan's in-game half needs left out.
// See lib/creatorSpaces for what a creator space is and why its rules differ.

/** How many creator spaces this person owns. The cap reads this; so does the /host page. */
export async function ownedCreatorSpaceCount(userId: number): Promise<number> {
  const [row] = await db
    .select({ n: count() })
    .from(clanStaff)
    .innerJoin(clans, eq(clans.id, clanStaff.clanId))
    .where(and(eq(clanStaff.userId, userId), eq(clanStaff.role, 'owner'), eq(clans.kind, 'creator')));
  return row?.n ?? 0;
}

/** The creator space this person owns, if any — for "you already have one, here it is". */
export async function ownedCreatorSpace(userId: number): Promise<{ id: number; slug: string; name: string } | null> {
  const [row] = await db
    .select({ id: clans.id, slug: clans.slug, name: clans.name })
    .from(clanStaff)
    .innerJoin(clans, eq(clans.id, clanStaff.clanId))
    .where(and(eq(clanStaff.userId, userId), eq(clanStaff.role, 'owner'), eq(clans.kind, 'creator')))
    .limit(1);
  return row ?? null;
}

/**
 * What a creator space starts with switched off: a new clan's defaults, plus the parts that only
 * mean something for an in-game clan — weeklies enter "the roster", the coffer is a clan's gp, the
 * Clan Hall card counts a clan's Discord members.
 */
export const CREATOR_FEATURES_OFF: readonly FeatureKey[] = ['weekly', 'coffer', 'clanHall'];

function creatorFeaturesOff(): string {
  return serializeFeaturesOff([...FEATURES.filter((f) => f.offForNewClans).map((f) => f.key), ...CREATOR_FEATURES_OFF]);
}

export interface CreateCreatorSpaceInput {
  slug: string;
  name: string;
  ownerUserId: number;
  /**
   * Made by Anvil staff to hand over (lib/spaceHandovers): the one-space-each cap is the creator's
   * rule, not staff's, so it is not counted. The caller is a staff-only route.
   */
  prepared?: boolean;
}

/**
 * Create a creator space and make its creator the owner, in one transaction (the same no-ownerless
 * rule as createClan). No in-game name, guests let straight in (`open`), readable by anyone — and
 * UNLISTED (`public_showcase = off`) until the creator turns on "Advertise on Anvil".
 */
export async function createCreatorSpace(input: CreateCreatorSpaceInput): Promise<CreateClanResult> {
  const verdict = mayCreateCreatorSpace({
    signedIn: input.ownerUserId > 0,
    ownedCreatorSpaces: input.prepared ? 0 : await ownedCreatorSpaceCount(input.ownerUserId),
  });
  if (!verdict.ok) return { ok: false, error: verdict.message };

  const name = input.name.trim().slice(0, 64);
  if (!name) return { ok: false, error: 'Give your space a name.' };

  const slug = normalizeSlug(input.slug);
  const avail = await checkSlug(slug, undefined, 'creator');
  if (!avail.ok) return { ok: false, error: availabilityMessage('Address', avail) };

  try {
    const created = await db.transaction(async (tx) => {
      // A second guard INSIDE the transaction, against two tabs pressing create together: the count
      // above ran before either insert. A per-person advisory lock makes the second wait for the
      // first to commit, so its count sees the first space.
      await tx.execute(sql`select pg_advisory_xact_lock(7187, ${input.ownerUserId}::int)`);
      const [owned] = await tx
        .select({ n: count() })
        .from(clanStaff)
        .innerJoin(clans, eq(clans.id, clanStaff.clanId))
        .where(and(eq(clanStaff.userId, input.ownerUserId), eq(clanStaff.role, 'owner'), eq(clans.kind, 'creator')));
      if (!input.prepared && (owned?.n ?? 0) >= MAX_CREATOR_SPACES) return { ok: false as const, error: 'You already have a creator space.' };

      const [clan] = await tx
        .insert(clans)
        .values({
          slug,
          name,
          kind: 'creator',
          inGameName: null,
          // The creator catalogue's own free tier (lib/creatorCatalog), never the clan one.
          plan: CREATOR_PLANS.creator_free.id,
          memberCap: CREATOR_PLANS.creator_free.memberCap,
          status: 'active',
          guestPolicy: 'open',
          visibility: 'public',
          gumroadRef: newCheckoutRef(),
        })
        .returning();

      await tx.insert(clanStaff).values({ clanId: clan.id, userId: input.ownerUserId, role: 'owner', canEditTiles: true });

      await tx.insert(clanAuditLog).values({
        clanId: clan.id,
        eventType: 'clan_created',
        actorUserId: input.ownerUserId,
        newValue: JSON.stringify({ slug, name, plan: CREATOR_PLANS.creator_free.id, kind: 'creator' }),
      });

      // The space's own automatic trial of the top creator tier (lib/planTrials).
      await startAutoTrial(tx, clan, input.ownerUserId);

      return { ok: true as const, clanId: clan.id, slug };
    });

    if (created.ok) {
      await setSetting(created.clanId, FEATURES_OFF_SETTING, creatorFeaturesOff());
      // Unlisted by default; the creator opts in from their settings.
      await setSetting(created.clanId, PUBLIC_SHOWCASE_KEY, 'off');
      // There is no setup wizard for a creator — the event wizard is where they start.
      await setSetting(created.clanId, 'setup_wizard_shown', new Date().toISOString());
      // No stream links here: a space links only to the channels it connects later (and so proves),
      // lib/creatorSpaces verifiedStreamLinks.
    }
    return created;
  } catch (e) {
    if ((e as { cause?: { code?: string } }).cause?.code === '23505') {
      return { ok: false, error: 'That address was just taken — pick another.' };
    }
    throw e;
  }
}
