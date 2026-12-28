// The clan directory, shared by the apex home and /clans.
//
// Lifted out of app/page.tsx so both surfaces read it the same way. They existed as one before only
// because there was one of them; a second copy of a counting query is how two pages start
// disagreeing about how many members a clan has.

import { and, count, eq, gte, inArray, isNotNull, isNull, sql } from 'drizzle-orm';

import { db } from '@/db';
import { accounts, clanMemberships, hosts, events as eventsTable, memberDailyStats, settings, clans } from '@/db/schema';
import { listedClanWhere, showcaseJoinOn } from '@/lib/clanListing';
import { clanBasePath } from '@/lib/clanScopedPaths';
import { apexDomain } from '@/lib/clanContext';
import { asFocus } from '@/lib/clanHome';
import { featuredListing } from '@/lib/creatorPlans';
import { clanSeat } from '@/lib/seatScope';
import type { DirectoryClan } from '@/components/ApexDirectory';

/**
 * Every clan a stranger may browse.
 *
 * Counted in SQL rather than per clan in a loop: the per-clan version measured 509ms for a handful,
 * which does not survive a hundred.
 */
export async function directoryClans(): Promise<DirectoryClan[]> {
  // clan-scope: global -- the directory IS the list of every clan.
  const rows = await db
    .select({
      id: hosts.id,
      slug: hosts.slug,
      name: hosts.name,
      logoUrl: hosts.logoUrl,
      bannerUrl: hosts.bannerUrl,
      bannerPosition: hosts.bannerPosition,
      tagline: hosts.tagline,
      focus: hosts.focus,
      recruiting: clans.recruiting,
      openToChallenges: clans.openToChallenges,
      createdAt: hosts.createdAt,
      customDomain: hosts.customDomain,
      verified: clans.ingameNameVerifiedAt,
      guestPolicy: hosts.guestPolicy,
      kind: hosts.kind,
      plan: hosts.plan,
      members: count(clanMemberships.id),
    })
    .from(hosts)
    // A LEFT join: creator spaces are listed here too, and have no clan half.
    .leftJoin(clans, eq(clans.id, hosts.id))
    .leftJoin(
      clanMemberships,
      and(
        eq(clanMemberships.clanId, hosts.id),
        isNull(clanMemberships.leftAt),
        eq(clanMemberships.kind, 'member'),
      ),
    )
    // A CLAN THAT KEEPS TO ITSELF IS NOT IN THE DIRECTORY. This filtered on `status` alone, so a
    // clan set to `members` — which is a clan saying a stranger may not read it at all — was still
    // listed here by name, member count, weekly activity and whether it was recruiting, on the most
    // public page the platform has. See lib/clanListing for why this is two gates and not two
    // switches.
    .leftJoin(settings, showcaseJoinOn())
    .where(listedClanWhere())
    .groupBy(
      hosts.id,
      hosts.slug,
      hosts.name,
      hosts.logoUrl,
      hosts.bannerUrl,
      hosts.bannerPosition,
      hosts.tagline,
      hosts.focus,
      clans.recruiting,
      clans.openToChallenges,
      hosts.createdAt,
      hosts.customDomain,
      clans.ingameNameVerifiedAt,
      hosts.guestPolicy,
      hosts.kind,
      hosts.plan,
    )
    .orderBy(hosts.name);

  const eventCounts = await db
    .select({ clanId: eventsTable.clanId, n: count() })
    .from(eventsTable)
    .where(eq(eventsTable.practice, false))
    .groupBy(eventsTable.clanId);
  const eventsByClan = new Map(eventCounts.map((e) => [e.clanId, Number(e.n)]));

  // IS IT ALIVE? The one thing a stranger most wants to know and the directory never said. A clan
  // with 400 members and nobody playing reads identically to a clan of 30 who all do, until you can
  // see how many of them moved this week. One grouped query for every clan, not one per clan.
  const weekAgo = new Date(Date.now() - 7 * 86_400_000).toISOString().slice(0, 10);
  const clanIds = rows.map((r) => r.id);
  const activity = clanIds.length
    ? await db
        .select({
          clanId: clanMemberships.clanId,
          actives: sql<number>`count(distinct ${memberDailyStats.accountId})`,
          xp: sql<number>`coalesce(sum(${memberDailyStats.xpGained}), 0)`,
        })
        .from(memberDailyStats)
        .innerJoin(accounts, eq(accounts.id, memberDailyStats.accountId))
        // Joined by ACCOUNT, as every stats read must be — see lib/memberProfile for what came of
        // matching account-keyed rows against a seat id.
        // An event player's seat is not the clan's people (and would double-count a guest's XP).
        .innerJoin(
          clanMemberships,
          and(eq(clanMemberships.accountId, accounts.id), isNull(clanMemberships.leftAt), clanSeat()),
        )
        .where(and(inArray(clanMemberships.clanId, clanIds), gte(memberDailyStats.day, weekAgo)))
        .groupBy(clanMemberships.clanId)
    : [];
  const activeBy = new Map(activity.map((a) => [a.clanId, { actives: Number(a.actives), xp: Number(a.xp) }]));

  return rows.map((r) => ({
    id: r.id,
    slug: r.slug,
    name: r.name,
    logoUrl: r.logoUrl ?? null,
    bannerUrl: r.bannerUrl ?? null,
    bannerPosition: r.bannerPosition ?? null,
    tagline: r.tagline?.trim() || null,
    focus: asFocus(r.focus),
    recruiting: r.recruiting ?? false,
    openToChallenges: r.openToChallenges ?? false,
    createdAt: r.createdAt,
    // The path form, not the retired subdomain — `<slug>.<apex>` only 301s now.
    host: r.customDomain || `${apexDomain()}${clanBasePath(r)}`,
    members: Number(r.members ?? 0),
    events: eventsByClan.get(r.id) ?? 0,
    verified: r.verified != null,
    guestPolicy: r.guestPolicy,
    /** 'creator' for a creator space (lib/creatorSpaces) — no members to count. */
    kind: r.kind,
    featured: featuredListing(r.kind, r.plan),
    activeThisWeek: activeBy.get(r.id)?.actives ?? 0,
    xpThisWeek: activeBy.get(r.id)?.xp ?? 0,
  }));
}
