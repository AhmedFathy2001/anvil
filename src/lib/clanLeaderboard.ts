// Clans measured against each other.
//
// This is the first surface that only makes sense because clans share a platform, and it is built
// entirely from rows that already exist — the daily stat sweep has been writing them per account
// since long before any of this. Nothing new is collected.
//
// WHY IT IS WELL-DEFINED NOW AND WAS NOT BEFORE. "Which clan does this account's XP count for" has
// exactly one answer since an account holds one member seat (S5). Without that rule a player mid-
// transfer would be claimed by two clans and counted twice, and the table would be quietly wrong in
// the direction nobody checks.
//
// GUESTS DO NOT COUNT. A visitor's gains belong to the clan they are a MEMBER of, not the one whose
// event they turned up to. Otherwise hosting a popular open event would inflate your standing with
// other clans' members, which is the opposite of a clan leaderboard.
//
// WHO APPEARS. Verified clans that have not opted out of being listed. Verification is what stops an
// unverified clan claiming a famous name and topping a table under it — the badge is load-bearing
// here rather than decorative.

import { cache } from 'react';

import { and, desc, eq, gte, inArray, isNotNull, isNull, or, sql } from 'drizzle-orm';

import { db } from '@/db';
import { accounts, clanMemberships, clans, memberDailyStats, settings } from '@/db/schema';
import { ownerNotBanned } from '@/lib/bannedPeople';
import { notErasedStandIn } from '@/lib/erasedCharacters';
import { onHiscores } from '@/lib/offHiscores';
import { isClanListed, listedClanWhere, PUBLIC_SHOWCASE_KEY, showcaseJoinOn } from '@/lib/clanListing';
import { slugIn } from '@/lib/clanSlugLookup';
import { apexDomain } from '@/lib/clanContext';
import { HISCORES_MEMBERS_KEY } from '@/lib/hiscoresMembers';

export type LeaderboardWindow = '7d' | '30d' | 'all';

export interface ClanStanding {
  clanId: number;
  slug: string;
  name: string;
  /** The clan's own image; null = the crest. */
  logoUrl: string | null;
  host: string;
  /** Members who gained anything in the window — a clan's activity, not its size. */
  actives: number;
  /** Roster size, for context: 20 of 30 playing reads very differently from 20 of 300. */
  members: number;
  xpGained: number;
  ehpGained: number;
  ehbGained: number;
}

/**
 * How deep a ranking goes. High enough that every clan on the platform is placed for the
 * foreseeable future, and bounded so a page render cannot ask for an unbounded aggregate.
 */
const RANK_FIELD_CAP = 1000;

function sinceFor(window: LeaderboardWindow): string | null {
  if (window === 'all') return null;
  const days = window === '7d' ? 7 : 30;
  // The day column is a 'YYYY-MM-DD' string, so the cutoff is one too — comparing it as text is
  // correct for that format and avoids a cast on an indexed column.
  return new Date(Date.now() - days * 86400_000).toISOString().slice(0, 10);
}

/**
 * The table.
 *
 * One query, aggregated in SQL. The per-clan-in-a-loop version of this shape measured 509ms for a
 * handful of clans elsewhere in this codebase, and a leaderboard is precisely the page that grows
 * with the platform.
 */
export async function clanStandings(
  window: LeaderboardWindow = '7d',
  limit = 50,
  offset = 0,
): Promise<ClanStanding[]> {
  const since = sinceFor(window);

  // clan-scope: global -- comparing clans to each other is the entire purpose; there is no single
  // clan to scope this to.
  const rows = await db
    .select({
      clanId: clans.id,
      slug: clans.slug,
      name: clans.name,
      logoUrl: clans.logoUrl,
      customDomain: clans.customDomain,
      actives: sql<number>`count(distinct ${memberDailyStats.accountId})`,
      xpGained: sql<number>`coalesce(sum(${memberDailyStats.xpGained}), 0)`,
      ehpMilli: sql<number>`coalesce(sum(${memberDailyStats.ehpMilliGained}), 0)`,
      ehbMilli: sql<number>`coalesce(sum(${memberDailyStats.ehbMilliGained}), 0)`,
    })
    .from(clans)
    // MEMBER seats only, and live ones. A guest's gains are their own clan's.
    .innerJoin(
      clanMemberships,
      and(
        eq(clanMemberships.clanId, clans.id),
        eq(clanMemberships.kind, 'member'),
        isNull(clanMemberships.leftAt),
      ),
    )
    .innerJoin(accounts, eq(accounts.id, clanMemberships.accountId))
    .leftJoin(
      memberDailyStats,
      since
        ? and(eq(memberDailyStats.accountId, accounts.id), gte(memberDailyStats.day, since))
        : eq(memberDailyStats.accountId, accounts.id),
    )
    // Opted out of being listed, or not readable by strangers at all? Then not here either — the
    // shared predicate, rather than a second copy that would have to agree with it. It grew a
    // `visibility` gate this query never had: a private clan that happened to be verified was
    // ranked here by name. See lib/clanListing.
    .leftJoin(settings, showcaseJoinOn())
    .where(
      and(
        listedClanWhere(),
        // Verified only, which is this table's own extra demand. An unverified clan can claim any
        // name it likes, and a leaderboard is exactly where a claimed name would do damage.
        sql`${clans.ingameNameVerifiedAt} is not null`,
      ),
    )
    .groupBy(clans.id, clans.slug, clans.name, clans.logoUrl, clans.customDomain)
    // Tie-broken on the clan id for the same reason the player table is: a page boundary that falls
    // inside a run of equal totals must land in the same place on both queries.
    .orderBy(desc(sql`coalesce(sum(${memberDailyStats.xpGained}), 0)`), clans.id)
    .limit(limit)
    .offset(offset);

  // Roster size separately: folding it into the aggregate above would multiply it by the number of
  // daily rows joined per member, which is the classic way to get a plausible wrong number.
  const sizes = await db
    .select({ clanId: clanMemberships.clanId, n: sql<number>`count(*)` })
    .from(clanMemberships)
    .where(and(eq(clanMemberships.kind, 'member'), isNull(clanMemberships.leftAt)))
    .groupBy(clanMemberships.clanId);
  const sizeByClan = new Map(sizes.map((s) => [s.clanId, Number(s.n)]));

  return rows.map((r) => ({
    clanId: r.clanId,
    slug: r.slug,
    name: r.name,
    logoUrl: r.logoUrl ?? null,
    host: r.customDomain || `${r.slug}.${apexDomain()}`,
    actives: Number(r.actives ?? 0),
    members: sizeByClan.get(r.clanId) ?? 0,
    xpGained: Number(r.xpGained ?? 0),
    // Stored in thousandths to keep the sum in integers; presented as hours.
    ehpGained: Number(r.ehpMilli ?? 0) / 1000,
    ehbGained: Number(r.ehbMilli ?? 0) / 1000,
  }));
}

/**
 * Which game modes the player table shows. Ironman is every SOLO iron (the hiscores' own ironman
 * table counts hardcores and ultimates too); group irons are their own bucket. Regular includes
 * accounts whose mode the plugin has not reported yet — overwhelmingly regular accounts, and
 * leaving them out would empty the default view of anybody on an old plugin.
 */
export const PLAYER_MODES = ['all', 'regular', 'iron', 'hcim', 'uim', 'gim'] as const;
export type PlayerMode = (typeof PLAYER_MODES)[number];

export function isPlayerMode(v: unknown): v is PlayerMode {
  return typeof v === 'string' && (PLAYER_MODES as readonly string[]).includes(v);
}

function modeWhere(mode: PlayerMode) {
  switch (mode) {
    case 'regular':
      return or(isNull(accounts.accountType), eq(accounts.accountType, 'normal'));
    case 'iron':
      return inArray(accounts.accountType, ['ironman', 'hardcore', 'ultimate']);
    case 'hcim':
      return eq(accounts.accountType, 'hardcore');
    case 'uim':
      return eq(accounts.accountType, 'ultimate');
    case 'gim':
      return inArray(accounts.accountType, ['group', 'hardcore_group', 'unranked_group']);
    default:
      return sql`true`;
  }
}

/**
 * Who the Hall of Records ranks: everyone on Anvil, plus roster names nobody has claimed, whose XP we
 * read from the official hiscores. An unclaimed name is ranked only through a live member seat in a
 * verified clan that is publicly listed and reads those names, and never once they asked to be left
 * out. The one public place that names them (lib/hiscoresMembers "Mostly not public").
 *
 * Written against the plain `accounts` table, in SQL, so the list and "You are #N" count the same people.
 */
const rankedInHall = sql`("accounts"."claimed_at" is not null or ("accounts"."hiscores_opt_out_at" is null and exists (
  select 1
    from clan_memberships hall_seat
    join clans hall_clan on hall_clan.id = hall_seat.clan_id
    left join settings hall_show on hall_show.clan_id = hall_clan.id and hall_show.key = ${PUBLIC_SHOWCASE_KEY}
    left join settings hall_read on hall_read.clan_id = hall_clan.id and hall_read.key = ${HISCORES_MEMBERS_KEY}
   where hall_seat.account_id = "accounts"."id"
     and hall_seat.kind = 'member'
     and hall_seat.left_at is null
     and hall_clan.kind = 'clan'
     and hall_clan.status = 'active'
     and not hall_clan.platform_hidden
     and hall_clan.visibility = 'public'
     and hall_clan.ingame_name_verified_at is not null
     and hall_show.value is distinct from 'off'
     and coalesce(nullif(hall_read.value, ''), 'true') in ('true', '1')
)))`;

export interface LeaderboardPlayer {
  accountId: number;
  rsn: string;
  /** lib/accountType's name for the mode, or null when the plugin has not said. */
  accountType: string | null;
  clanName: string | null;
  clanSlug: string | null;
  xpGained: number;
  /** Somebody claimed it. False = a roster name read from the hiscores: no page to link to. */
  onAnvil: boolean;
}

/**
 * The players behind the clans.
 *
 * `everyone` is the Hall of Records: roster names not on Anvil too (rankedInHall), and only those who
 * gained something. Without it, characters on Anvil only: the plugin's Look up opens a card per row.
 *
 * The cross-clan player table, optionally narrowed to one clan.
 *
 * `clanSlug` narrows rather than re-scopes — kept for callers that want one clan's slice, though the
 * Hall of Records no longer offers it: a chip per clan does not survive a platform with a thousand
 * of them, and "how are my people doing" is already answered by the clan's own page, which lists its
 * members individually to anybody allowed to read it.
 *
 * `offset` pages it. Bounded by the caller; see the ordering note below for why it is safe to page.
 */
export async function topPlayers(
  window: LeaderboardWindow = '7d',
  limit = 25,
  clanSlug?: string | null,
  offset = 0,
  mode: PlayerMode = 'all',
  everyone = false,
): Promise<LeaderboardPlayer[]> {
  const since = sinceFor(window);

  // clan-scope: global -- a cross-clan player table spans clans by definition.
  const rows = await db
    .select({
      accountId: accounts.id,
      rsn: accounts.rsn,
      accountType: accounts.accountType,
      claimedAt: accounts.claimedAt,
      clanName: clans.name,
      clanSlug: clans.slug,
      // Read alongside the name so the row can be stripped below. Every character is on this table,
      // and that says nothing about whether their clan agreed to be named next to them.
      clanStatus: clans.status,
      clanVisibility: clans.visibility,
      clanHidden: clans.platformHidden,
      clanShowcase: settings.value,
      xpGained: sql<number>`coalesce(sum(${memberDailyStats.xpGained}), 0)`,
    })
    .from(memberDailyStats)
    .innerJoin(accounts, eq(accounts.id, memberDailyStats.accountId))
    .leftJoin(
      clanMemberships,
      and(
        eq(clanMemberships.accountId, accounts.id),
        eq(clanMemberships.kind, 'member'),
        isNull(clanMemberships.leftAt),
      ),
    )
    .leftJoin(clans, eq(clans.id, clanMemberships.clanId))
    .leftJoin(settings, showcaseJoinOn())
    .where(
      and(
        ownerNotBanned,
        // Gone from the hiscores (a Jagex ban, usually): their numbers stopped, so they aren't ranked.
        onHiscores,
        // An erased person's leftover character has no page to link to (lib/erasedCharacters).
        notErasedStandIn,
        everyone ? rankedInHall : isNotNull(accounts.claimedAt),
        since ? gte(memberDailyStats.day, since) : sql`true`,
        // Only a clan has members to rank; a same-slug space must not pull its namesake's rows in.
        clanSlug ? slugIn(clanSlug, 'clan') : sql`true`,
        modeWhere(mode),
      ),
    )
    .groupBy(accounts.id, accounts.rsn, accounts.accountType, accounts.claimedAt, clans.name, clans.slug, clans.status, clans.visibility, clans.platformHidden, settings.value)
    .having(everyone ? sql`coalesce(sum(${memberDailyStats.xpGained}), 0) > 0` : undefined)
    // A STABLE SECOND KEY, because paging without one is how a row appears on two pages and another
    // on neither. Equal totals are common at the quiet end of a long table — every account with no
    // gains in the window sums to the same zero — and Postgres is free to order those differently
    // between the two queries that render page 3 and page 4.
    .orderBy(desc(sql`coalesce(sum(${memberDailyStats.xpGained}), 0)`), accounts.id)
    .limit(limit)
    .offset(offset);

  return rows.map((r) => {
    // A player in an unlisted clan still ranks — they published their character. They just appear
    // unaffiliated, because naming the clan here would publish something the clan withheld.
    const listed = r.clanSlug != null && isClanListed(
      { status: r.clanStatus ?? '', visibility: r.clanVisibility, platformHidden: r.clanHidden },
      r.clanShowcase,
    );
    return {
      accountId: r.accountId,
      rsn: r.rsn,
      accountType: r.accountType ?? null,
      clanName: listed ? r.clanName : null,
      clanSlug: listed ? r.clanSlug : null,
      xpGained: Number(r.xpGained ?? 0),
      onAnvil: r.claimedAt != null,
    };
  });
}

/**
 * The first day anything was recorded — where "all time" actually starts. Without it a 63M total
 * reads as a lifetime figure when it is two months of gains. Read, not hardcoded, because every
 * self-hosted install began on its own day. An index lookup on `member_daily_stats_day_idx`.
 */
export async function trackingSince(): Promise<string | null> {
  // clan-scope: global -- the platform's first tracked day, not any clan's.
  const [row] = await db.select({ day: sql<string | null>`min(${memberDailyStats.day})` }).from(memberDailyStats);
  return row?.day ?? null;
}

// ── Where one person stands ──────────────────────────────────────────────────────────────────────

export interface PlayerStanding {
  /** 1-based, among every ranked character on the platform. */
  rank: number;
  /** How many characters are ranked at all — "3rd" means nothing without it. */
  field: number;
  /** The character doing the standing, and what it gained. */
  rsn: string;
  xpGained: number;
  /** XP to the place above, or null at the top. The number that makes a rank a target. */
  gapAhead: number | null;
  /** The place above, them, and the place below, in order: whoever of those there is. */
  near: { position: number; rsn: string; gained: number; you: boolean }[];
}

/**
 * This person's best placing on the platform table.
 *
 * A RANK IS ONLY MOTIVATING WITH ITS GAP. "14th" is a fact; "14th, 40K off 13th" is something to go
 * and do, and the second costs one more aggregate than the first.
 *
 * Their BEST character, not a sum: the table ranks characters, so adding a main and an alt together
 * would place a person somewhere no row exists. Somebody who wants their alt counted separately
 * already has it counted separately.
 *
 * Counted among the people the Hall of Records lists: the same filters as `topPlayers` with `everyone`.
 */
export async function standingFor(
  accountIds: number[],
  window: LeaderboardWindow = '7d',
): Promise<PlayerStanding | null> {
  if (accountIds.length === 0) return null;
  const since = sinceFor(window);

  // clan-scope: global -- the platform table spans clans by definition; that is what makes it the
  // platform's table rather than a clan's.
  const mine = await db
    .select({
      rsn: accounts.rsn,
      gained: sql<number>`coalesce(sum(${memberDailyStats.xpGained}), 0)`,
    })
    .from(memberDailyStats)
    .innerJoin(accounts, eq(accounts.id, memberDailyStats.accountId))
    .where(
      and(
        ownerNotBanned,
        inArray(accounts.id, accountIds),
        since ? gte(memberDailyStats.day, since) : sql`true`,
      ),
    )
    .groupBy(accounts.id, accounts.rsn)
    .orderBy(desc(sql`coalesce(sum(${memberDailyStats.xpGained}), 0)`))
    .limit(1)
    .then((r) => r[0]);

  if (!mine || Number(mine.gained) <= 0) return null;
  const gained = Number(mine.gained);

  // One pass for the three numbers that describe the placing: how many are ahead, how many are
  // ranked at all, and where the next one up sits. Done in SQL because doing it in JS would mean
  // reading every ranked character to answer a question about one.
  const sinceClause = since ? sql`and d.day >= ${since}` : sql``;
  type Near = { rsn: string; gained: number } | null;
  const rows = await db.execute<{ ahead: number; field: number; next_up: Near; next_down: Near }>(sql`
    with totals as (
      select d.account_id, accounts.rsn, coalesce(sum(d.xp_gained), 0) as gained
        from member_daily_stats d
        join accounts on accounts.id = d.account_id
       where ${ownerNotBanned} and ${onHiscores} and ${notErasedStandIn} and ${rankedInHall} ${sinceClause}
       group by d.account_id, accounts.rsn
    )
    select
      (select count(*) from totals where gained > ${gained})::int as ahead,
      (select count(*) from totals where gained > 0)::int          as field,
      (select json_build_object('rsn', rsn, 'gained', gained) from totals where gained > ${gained} order by gained, account_id limit 1) as next_up,
      (select json_build_object('rsn', rsn, 'gained', gained) from totals where gained < ${gained} and gained > 0 order by gained desc, account_id limit 1) as next_down
  `);

  const row = (rows as unknown as { rows?: Record<string, unknown>[] }).rows?.[0] ?? (rows as unknown as Record<string, unknown>[])[0];
  const ahead = Number(row?.ahead ?? 0);
  const field = Number(row?.field ?? 1);
  const up = (row?.next_up ?? null) as Near;
  const down = (row?.next_down ?? null) as Near;
  const nextUp = up && Number(up.gained);
  const near = [
    ...(up ? [{ position: ahead, rsn: up.rsn, gained: Number(up.gained), you: false }] : []),
    { position: ahead + 1, rsn: mine.rsn, gained, you: true },
    ...(down ? [{ position: ahead + 2, rsn: down.rsn, gained: Number(down.gained), you: false }] : []),
  ];

  return {
    near,
    rank: ahead + 1,
    field,
    rsn: mine.rsn,
    xpGained: gained,
    gapAhead: nextUp == null ? null : Math.max(0, nextUp - gained),
  };
}

// ── Where one CLAN stands ────────────────────────────────────────────────────────────────────────

export interface ClanRank {
  /** 1-based, among every clan that qualifies for the table. */
  rank: number;
  /** How many clans are ranked at all — "3rd" means nothing without it. */
  field: number;
  xpGained: number;
  /** XP to the clan above, or null at the top. The number that makes a rank a target. */
  gapAhead: number | null;
}

/**
 * This clan's placing on the platform table.
 *
 * A CLAN'S OWN PAGE NEVER SAID HOW IT WAS DOING AGAINST ANYONE. The leaderboard existed, the clan
 * page existed, and nothing joined them — so the one number a clan actually argues about, are we
 * ahead of them this week, lived on a page you had to go and find. It is also what makes a clan's
 * page worth linking to from outside: "3rd of 47 this week" is a claim, where "bingos and the
 * roster" is a description of software.
 *
 * Reads the same `clanStandings` the table does rather than a second ranking query, because two
 * rankings that disagree is worse than no ranking. Wrapped in React's `cache` so the page, its
 * metadata and its social card share one computation per request — three callers, one aggregate.
 *
 * Null for a clan that is not ON the table: unverified, unlisted, or private. Those are the same
 * clans lib/clanListing keeps off every other public surface, so this needs no rule of its own.
 */
export const clanRankFor = cache(
  async (clanId: number, window: LeaderboardWindow = '7d'): Promise<ClanRank | null> => {
    // The whole field, not the top 50: "12th" is only true if everyone above it was counted.
    const all = await clanStandings(window, RANK_FIELD_CAP);
    const idx = all.findIndex((c) => c.clanId === clanId);
    if (idx < 0) return null;
    const me = all[idx];
    return {
      rank: idx + 1,
      field: all.length,
      xpGained: me.xpGained,
      gapAhead: idx === 0 ? null : Math.max(0, all[idx - 1].xpGained - me.xpGained),
    };
  },
);
