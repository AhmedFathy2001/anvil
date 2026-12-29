import { ownerNotBanned } from '@/lib/bannedPeople';
import { notErasedStandIn } from '@/lib/erasedCharacters';
import { NextResponse } from 'next/server';
import { and, asc, desc, eq, inArray, isNotNull, isNull, like, ne, or, sql } from 'drizzle-orm';

import { db } from '@/db';
import { accounts, clanMemberships, hosts } from '@/db/schema';
import { rosterTypeOf } from '@/lib/accountType';
import { listedBoardOfAccounts, unclaimedOnShow } from '@/lib/goalListing';
import { isSearchType, SEARCH_ACCOUNT_TYPES } from '@/lib/searchTypes';

/**
 * Look a character up by name.
 *
 * The platform could rank players and could render one, and had no way to GET from a name to the
 * page — you could reach a profile by being in the top twenty-five of a table or by already knowing
 * the URL. For a page whose whole job is to be looked at, that is the missing half.
 *
 * A platform-banned owner's characters, and characters left behind by an account deletion, are left
 * out: the same rule /p/ enforces.
 *
 * Claimed characters, plus an unclaimed one whose goals board staff put on show (a creator's).
 *
 * `type` narrows it to one account type (lib/searchTypes). Each result says its own type, and the goals
 * board its owner chose to list, if any.
 *
 * Public on purpose — everything it can return is already public — and capped so it cannot be walked
 * as an enumeration of the platform.
 */

export const dynamic = 'force-dynamic';

export async function GET(request: Request) {
  const params = new URL(request.url).searchParams;
  const q = (params.get('q') ?? '').trim().toLowerCase();
  const type = params.get('type');
  // Two characters, because one matches most of the platform and answering it is just a slow way of
  // printing a random page of names.
  if (q.length < 2) return NextResponse.json({ results: [] });

  const term = q.replace(/[\s_]+/g, ' ').replace(/[%_]/g, '');
  if (!term) return NextResponse.json({ results: [] });

  // Where they play wins over what the account was last reported as (lib/accountType rosterTypeOf).
  const ofType = !isSearchType(type)
    ? undefined
    : type === 'hardcore_worlds'
      ? isNotNull(accounts.hardcoreWorldsAt)
      : and(isNull(accounts.hardcoreWorldsAt), inArray(accounts.accountType, [...SEARCH_ACCOUNT_TYPES[type]]));

  // clan-scope: global -- a character belongs to a person, not a clan; looking one up spans clans.
  const rows = await db
    .select({
      id: accounts.id,
      accountType: accounts.accountType,
      hardcoreWorldsAt: accounts.hardcoreWorldsAt,
      claimedAt: accounts.claimedAt,
      rsn: accounts.rsn,
      overallXp: accounts.statsOverallXp,
      clanName: hosts.name,
    })
    .from(accounts)
    .leftJoin(
      clanMemberships,
      and(
        eq(clanMemberships.accountId, accounts.id),
        eq(clanMemberships.kind, 'member'),
        isNull(clanMemberships.leftAt),
      ),
    )
    // Only a clan a stranger may see named (a hidden friends host or lab never is) — and only a
    // PUBLIC one: a members-only clan's name, and who is in it, is not a search result. Anything
    // but exactly 'public' is closed, as lib/clanVisibility reads it.
    .leftJoin(
      hosts,
      and(
        eq(hosts.id, clanMemberships.clanId),
        eq(hosts.platformHidden, false),
        ne(hosts.kind, 'friends'),
        eq(hosts.status, 'active'),
        eq(hosts.visibility, 'public'),
      ),
    )
    // On Anvil only: a roster name nobody has claimed is its clan's to see, not a search result
    // (lib/hiscoresMembers).
    .where(and(ownerNotBanned, notErasedStandIn, or(isNotNull(accounts.claimedAt), inArray(accounts.id, await unclaimedOnShow())), like(accounts.rsnNormalized, `${term}%`), ofType))
    // A name that STARTS with what was typed, best-known first — somebody typing three letters is
    // far more often after the account with numbers on it than the one nobody has seen.
    .orderBy(desc(sql`coalesce(${accounts.statsOverallXp}, 0)`), asc(accounts.rsnNormalized))
    .limit(8);

  const boards = await listedBoardOfAccounts(rows.map((r) => r.id));
  return NextResponse.json({
    results: rows.map((r) => ({
      rsn: r.rsn,
      overallXp: r.overallXp,
      // Nobody has said this one is theirs: its clan isn't ours to name.
      clanName: r.claimedAt ? r.clanName : null,
      type: rosterTypeOf(r.accountType, r.hardcoreWorldsAt != null),
      boardId: boards.get(r.id) ?? null,
    })),
  });
}
