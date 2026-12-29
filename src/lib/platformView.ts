// What the platform surfaces read. Every cross-clan query in the app lives here or in the staff
// routes, and nowhere else.
//
// These are the only reads in the codebase that are SUPPOSED to span clans, which is why they are
// gathered rather than scattered: the clan-scope lint rule flags an unfiltered read everywhere else,
// and a file full of `clan-scope: global` escapes elsewhere in the tree would be the tell that
// something had gone wrong. Here it is the job.
//
// Counting rules worth stating once, because the numbers are wrong in quiet ways otherwise:
//   - A person is counted once, however many clans they are in. That is the entire point of the
//     identity remodel and the number nobody could produce before it.
//   - Roster size counts SEATS (accounts on a roster), because that is what a clan's own pages show
//     and a main plus an alt is genuinely two seats.
//   - `leftAt IS NULL` everywhere: a clan's size is who is there now, not who ever was.

import { and, asc, count, countDistinct, desc, eq, ne, inArray, isNull, like, not, notInArray, or, sql } from 'drizzle-orm';

import { findHost } from '@/lib/hostRow';
import { notFriendsEvent, notGoalsEvent } from '@/lib/friendEventsSql';
import { db } from '@/db';
import { accounts, clanAuditLog, clanMemberships, clanStaff, hosts, errorEvents, events as eventsTable, players, supporterSubscriptions, users, weeklyCompetitions, clans } from '@/db/schema';
import { apexDomain } from '@/lib/clanContext';
import { subscriptionFacts } from '@/lib/clanBilling';
import { rankOf } from '@/lib/clanRoles';
import { LAB_CLAN_SLUG, LAB_DUMMY_LOGIN } from '@/lib/labRules';
import { clanSeat } from '@/lib/seatScope';
import { clanBasePath } from '@/lib/clanScopedPaths';
import { slugIn } from '@/lib/clanSlugLookup';
import { escapeLike, normalRsn, pastNamesMatch } from '@/lib/staffAccessRules';

// THE LAB IS NOT A CLAN. Staff test boards in a hidden clan (lib/lab) with dummy logins; counting
// either here put "Anvil Tile Lab" under "No owner" and "Unverified" and inflated every total.
const notLab = (clanIdCol: unknown) => sql`${clanIdCol} is distinct from (select id from hosts where slug = ${LAB_CLAN_SLUG} and kind <> 'creator')`;
// The lab is a clan; a creator space may legitimately hold the same slug.
// Not a clan at all: the tile lab, and the hidden hosts behind friends events and goals boards
// (lib/friendEvents, lib/goalBoards). Every staff count and list here is about real clans, so a
// character's goals host turned up as an "unverified clan" with nobody to verify it.
const notLabRow = and(not(slugIn(LAB_CLAN_SLUG, 'clan')), notInArray(hosts.kind, ['friends', 'goals']))!;
const labDummyPlayers = sql`(select u.player_id from users u where u.discord_id like ${LAB_DUMMY_LOGIN + '%'} and u.player_id is not null)`;

export interface PlatformTotals {
  clans: number;
  activeClans: number;
  suspendedClans: number;
  archivedClans: number;
  /** Distinct PEOPLE, not seats — one human in four clans is one. */
  people: number;
  accounts: number;
  /** Seats: (clan, account) pairs currently on a roster. Exceeds `people` by design. */
  seats: number;
  logins: number;
  events: number;
  competitions: number;
  bannedPeople: number;
  platformStaff: number;
}

export async function platformTotals(): Promise<PlatformTotals> {
  // clan-scope: global -- the platform overview counts every clan by definition.
  const [
    [clanRows],
    [active],
    [suspended],
    [archived],
    [peopleRow],
    [accountRow],
    [seatRow],
    [loginRow],
    [eventRow],
    [compRow],
    [bannedRow],
    [staffRow],
  ] = await Promise.all([
    db.select({ n: count() }).from(hosts).where(notLabRow),
    db.select({ n: count() }).from(hosts).where(and(eq(hosts.status, 'active'), notLabRow)),
    db.select({ n: count() }).from(hosts).where(and(eq(hosts.status, 'suspended'), notLabRow)),
    db.select({ n: count() }).from(hosts).where(and(eq(hosts.status, 'archived'), notLabRow)),
    db.select({ n: count() }).from(players).where(sql`${players.id} not in ${labDummyPlayers}`),
    db.select({ n: count() }).from(accounts).where(sql`${accounts.playerId} not in ${labDummyPlayers}`),
    // Roster seats: an event player's seat is not on a roster.
    db.select({ n: count() }).from(clanMemberships).where(and(isNull(clanMemberships.leftAt), notLab(clanMemberships.clanId), notGoalsEvent(clanMemberships.clanId), clanSeat())),
    db.select({ n: count() }).from(users).where(sql`coalesce(${users.discordId}, '') not like ${LAB_DUMMY_LOGIN + '%'}`),
    db.select({ n: count() }).from(eventsTable).where(and(notLab(eventsTable.clanId), notGoalsEvent(eventsTable.clanId))),
    db.select({ n: count() }).from(weeklyCompetitions).where(notLab(weeklyCompetitions.clanId)),
    db.select({ n: count() }).from(players).where(eq(players.banned, true)),
    db.select({ n: count() }).from(users).where(sql`${users.platformRole} <> 'none'`),
  ]);

  return {
    clans: clanRows?.n ?? 0,
    activeClans: active?.n ?? 0,
    suspendedClans: suspended?.n ?? 0,
    archivedClans: archived?.n ?? 0,
    people: peopleRow?.n ?? 0,
    accounts: accountRow?.n ?? 0,
    seats: seatRow?.n ?? 0,
    logins: loginRow?.n ?? 0,
    events: eventRow?.n ?? 0,
    competitions: compRow?.n ?? 0,
    bannedPeople: bannedRow?.n ?? 0,
    platformStaff: staffRow?.n ?? 0,
  };
}

export interface ClanRow {
  id: number;
  slug: string;
  name: string;
  host: string;
  status: string;
  plan: string;
  /** 'clan' | 'creator' — which plan catalogue `plan` comes from (lib/billingCatalog). */
  kind: string;
  memberCap: number | null;
  createdAt: string;
  /** The in-game clan name, and whether anybody has proved it. */
  inGameName: string | null;
  verified: boolean;
  members: number;
  guests: number;
  events: number;
  owner: string | null;
  /** The owner's Discord snowflake — `discord.com/users/<id>` is a profile you can message. */
  ownerDiscordId: string | null;
  ownerDiscordUsername: string | null;
  /** From their Discord account, captured at every login by the `email` OAuth scope. */
  ownerEmail: string | null;

  // ── Billing, which this surface could not see at all ────────────────────────────────────────
  //
  // Every one of these was already on the row — the Gumroad webhook writes them — and the only
  // place that read them was /portal, which is the CUSTOMER's view of their own subscription. So
  // the operator surface for a hosting business could show `plan` and nothing else: not who is on
  // trial, not whose trial ends on Thursday, not who cancelled but is still inside the term they
  // paid for, not whose period end went by while their plan still said Gold.
  //
  // ISO strings, straight off the row, because two timestamp formats live in these columns and only
  // the date prefix means the same thing in both (see lib/dbTime). The callers compare days.
  contactEmail: string | null;
  trialEndsAt: string | null;
  currentPeriodEnd: string | null;
  cancelAtPeriodEnd: boolean;
  /** A Gumroad subscription is paying for the plan — as opposed to a plan put on by hand. */
  subscribed: boolean;
  /** Had one, and it ended: back on free. Worth seeing apart from a clan that never paid. */
  subscriptionEnded: boolean;

  // ── Liveness ────────────────────────────────────────────────────────────────────────────────
  //
  // The directory carried `createdAt` and nothing else about time, so a clan that stopped running
  // events in March looked exactly like one that ran a board yesterday. For churn, and for knowing
  // who is worth checking on, "when did anything last happen here" is the whole question.
  /** The most recent event or competition START, whichever is later. Null for a clan that never ran one. */
  lastEventAt: string | null;
  /**
   * When this clan last synced a roster.
   *
   * `last_seen_in_clan` is bumped for EVERY member on every sync, so the max across the clan is
   * exactly "when did a push last arrive" — which is the liveness question here. It is deliberately
   * not "when did anyone last play"; that is liveStatsAt, and it is a clan's own business.
   */
  lastRosterSyncAt: string | null;
}

/**
 * Every clan, with the numbers you would want before acting on one.
 *
 * Aggregated in SQL rather than per-clan in a loop: the directory did that once and it was 509ms for
 * a handful of clans, which does not survive a hundred.
 */
export async function allClans(): Promise<ClanRow[]> {
  // clan-scope: global -- the clan directory IS the list of every clan.
  const rows = await db
    .select({
      id: hosts.id,
      slug: hosts.slug,
      name: hosts.name,
      customDomain: hosts.customDomain,
      status: hosts.status,
      plan: hosts.plan,
      kind: hosts.kind,
      memberCap: hosts.memberCap,
      createdAt: hosts.createdAt,
      inGameName: clans.inGameName,
      verifiedAt: clans.ingameNameVerifiedAt,
      // `hosts.id` is written out rather than interpolated: drizzle renders an interpolated column
      // unqualified inside a raw fragment, and every one of these subqueries has an `id` of its own,
      // so it comes back as "column reference id is ambiguous" — at run time, from Postgres, since
      // nothing about the fragment is typed.
      members: sql<number>`(
        select count(*) from ${clanMemberships} m
        where m.clan_id = hosts.id and m.left_at is null and m.kind = 'member'
      )`,
      guests: sql<number>`(
        select count(*) from ${clanMemberships} m
        where m.clan_id = hosts.id and m.left_at is null and m.kind = 'guest'
      )`,
      events: sql<number>`(select count(*) from ${eventsTable} e where e.clan_id = hosts.id)`,
      owner: sql<string | null>`(
        select u.display_name from ${clanStaff} cs
        join ${users} u on u.id = cs.user_id
        where cs.clan_id = hosts.id and cs.role = 'owner' limit 1
      )`,
      // HOW TO REACH THEM, which this surface could not say. The operator's first move on a new clan
      // — a hello, a nudge to verify, an answer to whatever stopped them — needed a Discord handle or
      // an email, and the table offered a display name. Both are on `users` already: the OAuth scope
      // is `identify email`, so an email arrives with every login and nothing ever read it.
      //
      // The ID rather than only the username, because `discord.com/users/<id>` opens a profile you
      // can message, and an id is stable where a username is not.
      ownerDiscordId: sql<string | null>`(
        select u.discord_id from ${clanStaff} cs
        join ${users} u on u.id = cs.user_id
        where cs.clan_id = hosts.id and cs.role = 'owner' limit 1
      )`,
      ownerDiscordUsername: sql<string | null>`(
        select u.discord_username from ${clanStaff} cs
        join ${users} u on u.id = cs.user_id
        where cs.clan_id = hosts.id and cs.role = 'owner' limit 1
      )`,
      ownerEmail: sql<string | null>`(
        select u.email from ${clanStaff} cs
        join ${users} u on u.id = cs.user_id
        where cs.clan_id = hosts.id and cs.role = 'owner' limit 1
      )`,
      contactEmail: hosts.contactEmail,
      trialEndsAt: hosts.trialEndsAt,
      currentPeriodEnd: hosts.currentPeriodEnd,
      cancelAtPeriodEnd: hosts.cancelAtPeriodEnd,
      gumroadSubscriptionId: hosts.gumroadSubscriptionId,
      // The later of the two things a clan "runs". Written out rather than interpolated for the
      // same reason as the counts above — an interpolated column renders unqualified inside a raw
      // fragment and collides with the subquery's own columns.
      lastEventAt: sql<string | null>`greatest(
        (select max(e.start_date) from ${eventsTable} e where e.clan_id = hosts.id),
        (select max(w.start_date) from ${weeklyCompetitions} w where w.clan_id = hosts.id)
      )`,
      lastRosterSyncAt: sql<string | null>`(
        select max(m.last_seen_in_clan) from ${clanMemberships} m where m.clan_id = hosts.id
      )`,
    })
    .from(hosts)
    .leftJoin(clans, eq(clans.id, hosts.id))
    .where(notLabRow)
    .orderBy(hosts.name);

  return rows.map((r) => ({
    id: r.id,
    slug: r.slug,
    name: r.name,
    // THE ADDRESS A CLAN ACTUALLY HAS. This built `<slug>.<apex>`, which is the retired shape:
    // clans live at `<apex>/c/<slug>` and the subdomain only survives as a 301 for old plugins. So
    // the operator table described every clan by a URL that redirects, and the "subdomain" reading
    // of a clan leaked back out of here into how the product looked from the inside.
    host: r.customDomain || `${apexDomain()}${clanBasePath(r)}`,
    status: r.status,
    plan: r.plan,
    kind: r.kind,
    memberCap: r.memberCap,
    createdAt: r.createdAt,
    inGameName: r.inGameName,
    verified: r.verifiedAt != null,
    members: Number(r.members ?? 0),
    guests: Number(r.guests ?? 0),
    events: Number(r.events ?? 0),
    owner: r.owner,
    ownerDiscordId: r.ownerDiscordId,
    ownerDiscordUsername: r.ownerDiscordUsername,
    ownerEmail: r.ownerEmail,
    contactEmail: r.contactEmail,
    trialEndsAt: r.trialEndsAt,
    currentPeriodEnd: r.currentPeriodEnd,
    cancelAtPeriodEnd: r.cancelAtPeriodEnd,
    ...subscriptionFacts(r.gumroadSubscriptionId, r.plan),
    lastEventAt: r.lastEventAt,
    lastRosterSyncAt: r.lastRosterSyncAt,
  }));
}

export interface PersonHit {
  playerId: number;
  displayName: string | null;
  banned: boolean;
  bannedReason: string | null;
  /** Every OSRS account this person owns, across every clan. */
  accounts: { id: number; rsn: string; status: string; verified: boolean }[];
  /**
   * ONE ROW PER CLAN, not per seat.
   *
   * A seat is (account × clan), so somebody playing three characters in one clan holds three seats
   * there — and the page listed each of them as a separate clan. It read "Clans (5)" for a person in
   * two, three of the rows saying "The AFK Spot" with nothing to say which character each was, since
   * the query joined accounts and then never selected the RSN.
   *
   * Authority is folded in for the same reason. It used to be its own list, so a clan somebody runs
   * WITHOUT a roster seat — which is ordinary for staff — appeared under authority and was missing
   * from the clan list entirely, as though they were not involved with it.
   */
  clans: {
    clanId: number;
    clanName: string;
    /** Their seats here, one per character. Empty when they hold only a grant. */
    seats: { rsn: string; kind: string; rank: string | null; left: boolean }[];
    /** Clan authority here, if any. A separate axis from platform role, and from holding a seat. */
    grant: string | null;
  }[];
  discordId: string | null;
  platformRole: string;
  /** May write the Anvil guide library (users.platform_guide_editor). */
  platformGuideEditor: boolean;
  userId: number | null;
  /**
   * Every Supporter membership this person has held, newest first: the tier, how they got it (paid,
   * a gift somebody bought, staff time), when it began and when it ends or ended, and whether it is
   * in force now. Absent on a row built without it.
   */
  supporter?: PersonSupporter[];
}

export interface PersonSupporter {
  tier: string;
  how: 'paid' | 'gift' | 'staff' | 'invite';
  recurrence: string | null;
  status: string;
  startedAt: string;
  /** The end of the paid or gifted period; null = no end date. */
  endsAt: string | null;
  endedAt: string | null;
  inForce: boolean;
}

/** How a Supporter row was come by, from its recurrence (lib/supporter). Pure. */
export function supporterHow(recurrence: string | null, status?: string): PersonSupporter['how'] {
  // A granted row nobody bought is staff time, whatever its recurrence says (older ones carry none).
  if (status === 'granted' && recurrence !== 'gift-paid' && recurrence !== 'invite') return 'staff';
  return recurrence === 'gift' ? 'staff' : recurrence === 'gift-paid' ? 'gift' : recurrence === 'invite' ? 'invite' : 'paid';
}

/** Is this row giving its tier right now? The same rule the list's filter uses. Pure. */
export function membershipInForce(r: { status: string; currentPeriodEnd: string | null }, nowIso: string): boolean {
  const end = r.currentPeriodEnd ? r.currentPeriodEnd.replace(' ', 'T') : null;
  if (r.status === 'active' || r.status === 'cancelling') return true;
  if (r.status === 'granted') return end == null || end > nowIso;
  if (r.status === 'ended') return end != null && end > nowIso;
  return false;
}

/**
 * Find people by RSN, Discord name, display name, or Discord id.
 *
 * Searches ACCOUNTS and LOGINS and resolves both to the person, because the operator asking has one
 * of those strings and not the other: a clan reports an RSN, a Discord report names a handle, and
 * they are the same human.
 */
export async function findPeople(query: string, limit = 25): Promise<PersonHit[]> {
  const q = query.trim();
  if (!q) return [];
  const like = `%${q.toLowerCase()}%`;
  // A printed person id is written as either `531` or `#531`. Do not coerce Discord snowflakes to
  // numbers: they are larger than JS can represent exactly and already have their own text match.
  const idText = q.replace(/^#/, '');
  const possibleId = /^\d{1,10}$/.test(idText) ? Number(idText) : null;
  const personId = possibleId != null && Number.isSafeInteger(possibleId) && possibleId > 0 && possibleId <= 2_147_483_647
    ? possibleId
    : null;

  // clan-scope: global -- finding a person across every clan is the whole purpose of this tool.
  const ids = await db
    .select({ id: players.id })
    .from(players)
    .leftJoin(accounts, eq(accounts.playerId, players.id))
    .leftJoin(users, eq(users.playerId, players.id))
    .where(
      sql`${personId ? sql`${players.id} = ${personId} or` : sql``}
        lower(${players.displayName}) like ${like}
        or lower(${accounts.rsn}) like ${like}
        or lower(${accounts.rsnNormalized}) like ${like}
        or lower(${users.displayName}) like ${like}
        or lower(${users.discordUsername}) like ${like}
        or ${users.discordId} = ${q}`,
    )
    .groupBy(players.id)
    // Exact person ids first, then exact visible names, before substring matches. This matters in
    // the merge picker: choosing the wrong Alex is substantially worse than scrolling one row.
    .orderBy(
      sql`case
        when ${personId ? sql`${players.id} = ${personId}` : sql`false`} then 0
        when lower(coalesce(${players.displayName}, '')) = ${q.toLowerCase()} then 1
        when exists (select 1 from ${accounts} exact_account
          where exact_account.player_id = ${players.id}
            and lower(exact_account.rsn_normalized) = ${q.toLowerCase()}) then 1
        else 2
      end`,
      asc(players.displayName),
      asc(players.id),
    )
    .limit(limit);

  return Promise.all(ids.map((r) => personDetail(r.id))).then((rows) =>
    rows.filter((r): r is PersonHit => r != null),
  );
}

/** One person, fully assembled: their accounts, their seats, their clan grants. */
export async function personDetail(playerId: number): Promise<PersonHit | null> {
  const person = await db.query.players.findFirst({ where: eq(players.id, playerId) });
  if (!person) return null;

  // clan-scope: global -- a person's accounts and seats span clans by definition; that is the point.
  const [accts, seats, grants, login] = await Promise.all([
    db
      .select({
        id: accounts.id,
        rsn: accounts.rsn,
        status: accounts.status,
        verifiedAt: accounts.verifiedAt,
      })
      .from(accounts)
      .where(eq(accounts.playerId, playerId))
      .orderBy(desc(accounts.isPrimary), accounts.rsn),
    db
      .select({
        clanId: clanMemberships.clanId,
        clanName: hosts.name,
        // THE CHARACTER. The join was already here; the column was not, so every seat row was
        // anonymous and three seats in one clan rendered as three identical lines.
        rsn: accounts.rsn,
        kind: clanMemberships.kind,
        rank: clanMemberships.rank,
        leftAt: clanMemberships.leftAt,
      })
      .from(clanMemberships)
      .innerJoin(accounts, eq(accounts.id, clanMemberships.accountId))
      .innerJoin(hosts, eq(hosts.id, clanMemberships.clanId))
      // A goals board's hidden host is not a clan they are in.
      .where(and(eq(accounts.playerId, playerId), notGoalsEvent(clanMemberships.clanId)))
      .orderBy(hosts.name),
    db
      .select({ clanId: clanStaff.clanId, clanName: hosts.name, role: clanStaff.role })
      .from(clanStaff)
      .innerJoin(users, eq(users.id, clanStaff.userId))
      .innerJoin(hosts, eq(hosts.id, clanStaff.clanId))
      .where(and(eq(users.playerId, playerId), notGoalsEvent(clanStaff.clanId)))
      .orderBy(hosts.name),
    db.query.users.findFirst({ where: eq(users.playerId, playerId) }),
  ]);
  // clan-scope: global -- a membership belongs to a person's login, not to a clan
  const memberships = await db
    .select({ tier: supporterSubscriptions.tier, status: supporterSubscriptions.status, recurrence: supporterSubscriptions.recurrence, startedAt: supporterSubscriptions.startedAt, currentPeriodEnd: supporterSubscriptions.currentPeriodEnd, endedAt: supporterSubscriptions.endedAt })
    .from(supporterSubscriptions)
    .innerJoin(users, eq(users.id, supporterSubscriptions.userId))
    .where(and(eq(users.playerId, playerId), ne(supporterSubscriptions.status, 'queued')))
    .orderBy(desc(supporterSubscriptions.startedAt))
    .catch(() => []);
  const nowIso = new Date().toISOString();

  return {
    playerId,
    displayName: person.displayName,
    banned: person.banned,
    bannedReason: person.bannedReason,
    accounts: accts.map((a) => ({
      id: a.id,
      rsn: a.rsn,
      status: a.status,
      verified: a.verifiedAt != null,
    })),
    clans: groupByClan(seats, grants),
    discordId: login?.discordId ?? null,
    platformRole: login?.platformRole ?? 'none',
    platformGuideEditor: login?.platformGuideEditor === true,
    userId: login?.id ?? null,
    supporter: memberships.map((m) => ({ tier: m.tier, how: supporterHow(m.recurrence, m.status), recurrence: m.recurrence, status: m.status, startedAt: m.startedAt, endsAt: m.currentPeriodEnd, endedAt: m.endedAt, inForce: membershipInForce(m, nowIso) })),
  };
}

/**
 * People in more than one clan — the population the whole conversion exists to serve, and the
 * cheapest sanity check that identity actually merged rather than duplicating.
 */
export async function multiClanPeople(limit = 20): Promise<{ playerId: number; name: string | null; clans: number }[]> {
  // clan-scope: global -- "how many clans is this person in" is not answerable within one.
  const rows = await db
    .select({
      playerId: players.id,
      name: players.displayName,
      clans: countDistinct(clanMemberships.clanId),
    })
    .from(accounts)
    .innerJoin(players, eq(accounts.playerId, players.id))
    // Clans they belong to: an event player's seat is not one.
    .innerJoin(clanMemberships, and(eq(clanMemberships.accountId, accounts.id), isNull(clanMemberships.leftAt), notLab(clanMemberships.clanId), notGoalsEvent(clanMemberships.clanId), clanSeat()))
    .groupBy(players.id, players.displayName)
    .having(sql`count(distinct ${clanMemberships.clanId}) > 1`)
    .orderBy(desc(countDistinct(clanMemberships.clanId)))
    .limit(limit);
  return rows.map((r) => ({ playerId: r.playerId, name: r.name, clans: Number(r.clans) }));
}


/**
 * Seats and grants, folded into one row per clan.
 *
 * Both lists are keyed by clan and were rendered as two, which made a person look like they were in
 * more clans than they are — and hid the ordinary case of somebody who RUNS a clan without holding a
 * roster seat in it, since that clan appeared only under authority.
 */
function groupByClan(
  seats: { clanId: number; clanName: string; rsn: string; kind: string; rank: string | null; leftAt: string | null }[],
  grants: { clanId: number; clanName: string; role: string }[],
): PersonHit['clans'] {
  const by = new Map<number, PersonHit['clans'][number]>();

  const ensure = (clanId: number, clanName: string) => {
    const found = by.get(clanId);
    if (found) return found;
    const made = { clanId, clanName, seats: [], grant: null };
    by.set(clanId, made);
    return made;
  };

  for (const s of seats) {
    ensure(s.clanId, s.clanName).seats.push({
      rsn: s.rsn,
      kind: s.kind,
      rank: s.rank,
      left: s.leftAt != null,
    });
  }
  for (const g of grants) ensure(g.clanId, g.clanName).grant = g.role;

  return [...by.values()].sort((a, b) => a.clanName.localeCompare(b.clanName));
}

// ── What operators have done ──────────────────────────────────────────────────────────────────

export interface PlatformAction {
  id: number;
  at: string;
  /** 'platform_banned', 'platform_role_changed', … */
  eventType: string;
  /** Who did it, by display name. Null when nobody did, and also when their login is gone. */
  actor: string | null;
  /**
   * Whether an actor was recorded at all.
   *
   * The distinction the page could not draw: an audit row written by the roster sync has no actor
   * because no person acted, and one whose account was later deleted has an actor we can no longer
   * name. Both arrive as a null name, and calling both of them "a deleted login" invents a person.
   */
  hadActor: boolean;
  /** The clan it was done to, when it was done to one. */
  clan: { id: number; slug: string; name: string; kind: string } | null;
  before: string | null;
  after: string | null;
  notes: string | null;
}

/**
 * Every action taken with platform authority.
 *
 * THE TRAIL ALREADY EXISTED AND NOTHING READ IT. Bans, role grants, owner appointments and borrowed
 * grants have all been writing to `clan_audit_log` since they were built — with `clan_id` NULL when
 * the action belongs to no clan — and there was no page anywhere that showed them. An audit log
 * nobody can read is a log that does not exist: the point of recording who suspended a clan is that
 * somebody can later ask.
 *
 * MATCHED BY PREFIX, not by an enumerated list. Every platform writer names its event
 * `platform_*`, and a list here would silently miss the next one — which is the failure mode an
 * audit view can least afford. `clan_id IS NULL` is kept alongside it as a belt: an entry belonging
 * to no clan is a platform entry whatever it calls itself, and it appears on no clan's own history
 * page, so this is the only place it could ever be seen.
 */
/**
 * What operators did, optionally narrowed.
 *
 * MODERATING NEEDS MORE THAN "EVERYTHING, NEWEST FIRST". Two hundred undifferentiated rows answer
 * "what has happened" and nothing else — not "what did this operator do", not "what has been done to
 * this clan", which are the two questions anyone actually opens a log with. The filters are the
 * whole difference between a record and a tool.
 *
 * `scope: 'moderation'` narrows to the acts that change what somebody can DO — bans, role changes,
 * ownership. Those are the ones worth reading a week later.
 */
export interface ActionFilters {
  clanId?: number | null;
  actorUserId?: number | null;
  type?: string | null;
  scope?: 'all' | 'moderation';
  /** One clan's History tab: also the staff acts recorded under a clan's own event names. */
  clanHistory?: boolean;
}

export const MODERATION_TYPES = [
  'platform_banned',
  'platform_unbanned',
  'platform_role_changed',
  'platform_owner_appointed',
  'platform_ownership_transfer_blocked',
  'platform_webhook_blocked',
  'platform_act_as_granted',
  'platform_act_as_revoked',
] as const;

/**
 * Events that legitimately belong to no clan: an account being created, and a login claiming a seat
 * before any clan is in the picture, and staff giving or ending free Supporter time (lib/supporterGifts:
 * a person's membership, not a clan's). Everything else with a null clan is a writer that forgot.
 */
const CLANLESS_TYPES = ['user_signed_up', 'claimed', 'supporter_gift_granted', 'supporter_gift_ended'] as const;

/** Staff acts on one clan that are stored under the clan's own event names, for its History tab. */
const CLAN_HISTORY_TYPES = ['staff_message_owner', 'owner_trial_granted', 'owner_trial_revoked', 'owner_trial_extended'] as const;

export async function platformActions(
  limit = 100,
  filters: ActionFilters = {},
): Promise<PlatformAction[]> {
  // clan-scope: global -- reading what operators did ACROSS clans is the entire purpose here, and
  // the platform-only entries belong to no clan at all.
  const rows = await db
    .select({
      id: clanAuditLog.id,
      at: clanAuditLog.occurredAt,
      eventType: clanAuditLog.eventType,
      actor: users.displayName,
      // The ID as well as the name, because a null NAME has two meanings and only one of them is a
      // deleted account. No actor at all means a person did not do this — a roster sync did.
      actorUserId: clanAuditLog.actorUserId,
      clanId: hosts.id,
      clanSlug: hosts.slug,
      clanKind: hosts.kind,
      clanName: hosts.name,
      before: clanAuditLog.oldValue,
      after: clanAuditLog.newValue,
      notes: clanAuditLog.notes,
    })
    .from(clanAuditLog)
    .leftJoin(users, eq(users.id, clanAuditLog.actorUserId))
    .leftJoin(hosts, eq(hosts.id, clanAuditLog.clanId))
    .where(
      and(
        // WHAT COUNTS AS AN OPERATOR ACTION. Anything prefixed `platform_`, plus the handful of
        // events that genuinely belong to no clan — signing up, claiming an account.
        //
        // It used to be `platform_%` OR "has no clan", which sounds like the same rule and is not:
        // a writer that forgot to stamp its clan had its rows silently promoted to platform actions.
        // The roster sync forgot, so every join, departure and rank change on the platform landed in
        // this log, where an operator cannot act on them and the clan they belong to could not see
        // them. A missing clan is now a bug rather than a category.
        or(
          like(clanAuditLog.eventType, 'platform\\_%'),
          inArray(clanAuditLog.eventType, [...CLANLESS_TYPES, ...(filters.clanHistory ? CLAN_HISTORY_TYPES : [])]),
        ),
        filters.clanId ? eq(clanAuditLog.clanId, filters.clanId) : sql`true`,
        filters.actorUserId ? eq(clanAuditLog.actorUserId, filters.actorUserId) : sql`true`,
        filters.type ? eq(clanAuditLog.eventType, filters.type) : sql`true`,
        filters.scope === 'moderation'
          ? inArray(clanAuditLog.eventType, [...MODERATION_TYPES])
          : sql`true`,
      ),
    )
    .orderBy(desc(clanAuditLog.occurredAt), desc(clanAuditLog.id))
    .limit(limit);

  return rows.map((r) => ({
    id: r.id,
    at: r.at,
    eventType: r.eventType,
    actor: r.actor,
    hadActor: r.actorUserId != null,
    clan: r.clanId != null ? { id: r.clanId, slug: r.clanSlug!, name: r.clanName!, kind: r.clanKind! } : null,
    before: r.before,
    after: r.after,
    notes: r.notes,
  }));
}


// ── Disputed names ────────────────────────────────────────────────────────────────────────────

export interface NameCollision {
  /** The in-game name two or more clans are claiming, as the verified holder spells it. */
  inGameName: string;
  clans: {
    id: number;
    slug: string;
    name: string;
    verified: boolean;
    /** Refused claims recorded against this clan for this name. */
    refusedAttempts: number;
  }[];
}

/**
 * Where two clans claim one in-game clan.
 *
 * S6 refuses the second claimant with a 409 and points them at /staff — and until now /staff had
 * nothing to point AT. The mechanism to resolve a dispute existed (verify or unverify by hand); the
 * dispute itself was invisible, so an operator could only act on one somebody emailed them about.
 *
 * MATCHED CASE-INSENSITIVELY, because that is how the claim check matches. An impersonator picking
 * "the afk spot" against "The AFK Spot" is exactly the case worth catching, and a case-sensitive
 * grouping would show two tidy rows and no collision.
 *
 * Unverified clans are included on purpose. A name held by nobody but claimed by three is not a
 * dispute the 409 has fired on yet, and it is the moment an operator would rather hear about it.
 *
 * AND THE REFUSALS, which is the case this missed entirely. `clan_details.in_game_name` is written by a
 * SUCCESSFUL claim and by nothing else — the settings form writes the setting, not the column — so a
 * clan turned away from a name it really owns never gets the column set, the group has one member,
 * and the squat that caused the refusal is invisible here. Which is the exact shape a squatter
 * produces: they claim first, the real clan is refused, and the only trace was an audit row nothing
 * read. The refusal log is therefore a second source of contested names, not merely an annotation on
 * names found some other way.
 */
export async function nameCollisions(): Promise<NameCollision[]> {
  // clan-scope: global -- a collision is by definition between clans; there is no clan to scope to.
  const rows = await db
    .select({
      id: hosts.id,
      slug: hosts.slug,
      name: hosts.name,
      inGameName: clans.inGameName,
      verifiedAt: clans.ingameNameVerifiedAt,
    })
    .from(hosts)
    .leftJoin(clans, eq(clans.id, hosts.id))
    .where(and(sql`${clans.inGameName} is not null and ${clans.inGameName} <> ''`, notLabRow));

  const byName = new Map<string, typeof rows>();
  for (const r of rows) {
    const key = (r.inGameName ?? '').trim().toLowerCase();
    if (!key) continue;
    byName.set(key, [...(byName.get(key) ?? []), r]);
  }

  // Every refusal, with the name it was refused for. clan_id is the clan that ATTEMPTED; the name
  // and the holder ride in the payload.
  //
  // clan-scope: global -- a refusal is a fact about two clans, and the operator arbitrating is the
  // one surface that is allowed to see both.
  const refusals = await db
    .select({ clanId: clanAuditLog.clanId, newValue: clanAuditLog.newValue })
    .from(clanAuditLog)
    // A goals or friends host is not a clan: the refusals logged against them (before the sync stopped
    // reaching them) were never two clans disagreeing.
    .where(and(eq(clanAuditLog.eventType, 'ingame_name_claim_refused'), notFriendsEvent(clanAuditLog.clanId)));

  const attemptsBy = new Map<number, number>();
  const refusedNameFor = new Map<string, string>();
  const byId = new Map(rows.map((r) => [r.id, r]));
  for (const r of refusals) {
    if (r.clanId != null) {
      attemptsBy.set(r.clanId, (attemptsBy.get(r.clanId) ?? 0) + 1);
    }
    let name = '';
    try {
      name = String((JSON.parse(r.newValue ?? '{}') as { inGameName?: unknown }).inGameName ?? '');
    } catch {
      continue; // a payload we cannot read is not a dispute we can describe
    }
    const key = name.trim().toLowerCase();
    if (!key || r.clanId == null) continue;
    // Remember how the refusal spelled it, so a group assembled purely from refusals still has a
    // name to show — the attempter's own row carries none, that being the point.
    if (!refusedNameFor.has(key)) refusedNameFor.set(key, name.trim());

    // Fold the refused clan into the group for that name. It has no in_game_name of its own — being
    // refused is precisely why — so it is carried here with a null one and reads as unverified,
    // which is what it is.
    const group = byName.get(key) ?? [];
    if (!group.some((g) => g.id === r.clanId)) {
      const known = byId.get(r.clanId);
      if (known) {
        byName.set(key, [...group, known]);
      } else {
        const [row] = await db
          .select({
            id: hosts.id,
            slug: hosts.slug,
            name: hosts.name,
            inGameName: clans.inGameName,
            verifiedAt: clans.ingameNameVerifiedAt,
          })
          .from(hosts)
    .leftJoin(clans, eq(clans.id, hosts.id))
          .where(eq(hosts.id, r.clanId))
          .limit(1);
        if (row) {
          byId.set(row.id, row);
          byName.set(key, [...group, row]);
        }
      }
    }
  }

  // Keyed, not just grouped: the key IS the lowercased name, so a group assembled purely from
  // refusals still knows what it is called even though no member row carries the name.
  const contested = [...byName.entries()].filter(([, g]) => g.length > 1);
  if (contested.length === 0) return [];

  return contested.map(([key, group]) => ({
    // Spelled as the verified holder spells it; then as anybody holding it does; then as the refusal
    // recorded it. The last one carries a group whose only members were turned away.
    inGameName:
      (group.find((g) => g.verifiedAt) ?? group.find((g) => g.inGameName))?.inGameName ??
      refusedNameFor.get(key) ??
      '',
    clans: group
      .map((g) => ({
        id: g.id,
        slug: g.slug,
        name: g.name,
        verified: g.verifiedAt != null,
        refusedAttempts: attemptsBy.get(g.id) ?? 0,
      }))
      // The holder first; it is the one an operator is deciding for or against.
      .sort((a, b) => Number(b.verified) - Number(a.verified) || a.name.localeCompare(b.name)),
  }));
}

// ── Browsing people, as opposed to searching for one ─────────────────────────────────────────────
//
// The People tool was search-only: an empty box showed an empty page, which is the right shape for
// "somebody reported this name" and useless for "who is on this platform". With 494 people behind
// it, the answer to the second question was a blank screen.
//
// The row here is deliberately LIGHT. findPeople assembles each hit through personDetail — four
// queries per person, which is fine for the handful a search returns and is a hundred queries for a
// page of twenty-five. Browsing needs a count and a name, and the full assembly stays where it was:
// behind picking one.

export interface PeopleBrowseRow {
  playerId: number;
  name: string | null;
  accounts: number;
  clans: number;
  hasLogin: boolean;
  banned: boolean;
  /** Their Supporter tier in force (the best one), how they hold it, and when it ends. */
  supporter: { tier: string; how: 'paid' | 'gift' | 'staff'; endsAt: string | null } | null;
  /** The newest plugin build any of their characters was seen on, and when any was last playing. */
  pluginVersion: string | null;
  lastSeenAt: string | null;
  /** Their characters and the clans they are in now, by name, so a row says who it is without opening it. */
  characters: string[];
  clanNames: string[];
  /** Past character names the search matched (empty when a current name did, or without a search). */
  wasCalled: string[];
  login: { userId: number; discordUsername: string | null; platformRole: string } | null;
  bannedReason: string | null;
}

export interface PeopleBrowseFilters {
  q?: string;
  /** Only people holding a seat in this clan. */
  clanId?: number | null;
  /** Only people who have signed in with Discord, or only those who never have. */
  login?: 'yes' | 'no' | null;
  /** Only people with characters, or only login-only people without one. */
  accounts?: 'yes' | 'no' | null;
  banned?: 'yes' | 'no' | null;
  /** Only people who hold seats in more than one clan. */
  multiClan?: boolean;
  /** 'any' = any Supporter tier in force, a tier's own id, or 'none'. */
  supporter?: string | null;
  /** Only people first seen on or after this day, YYYY-MM-DD. */
  createdSince?: string | null;
  /** Only these people (the possible-duplicates view, lib/duplicatePeople). */
  onlyIds?: number[] | null;
  sort?: PeopleSort;
}

export type PeopleSort =
  | 'connected'
  | 'name_asc'
  | 'name_desc'
  | 'newest'
  | 'oldest'
  | 'accounts_desc'
  | 'clans_desc'
  | 'seen';

export const PEOPLE_SORTS: readonly PeopleSort[] = [
  'connected',
  'name_asc',
  'name_desc',
  'newest',
  'oldest',
  'accounts_desc',
  'clans_desc',
  'seen',
] as const;

export const PEOPLE_PAGE_SIZE = 25;

// THE OUTER ROW'S ID, SPELLED OUT.
//
// Every subquery below correlates against the player being listed, and `${players.id}` is not a safe
// way to say so: inside `.select()` and `.orderBy()` Drizzle renders a column with no table on it —
// `a4.player_id = "id"` — and Postgres then has two candidates for `"id"`, the outer row and the
// subquery's own table. It only qualifies inside `.where()`, which is why the filters worked and the
// page did not: `column reference "id" is ambiguous`, 500, on /staff/people.
const PLAYER_ID = sql.raw('"players"."id"');

/** People holding a Supporter tier in force right now: paid, cancelling inside the term, or a live gift. */
export async function supportersInForce(now: number = Date.now()): Promise<number> {
  const iso = new Date(now).toISOString();
  // clan-scope: global -- Supporter belongs to the login, never to a clan.
  const res = await db.execute(sql`
    select count(distinct ss.user_id)::int as n from supporter_subscriptions ss
     where ss.status = 'active'
        or (ss.status = 'cancelling' and replace(coalesce(ss.current_period_end, ''), ' ', 'T') > ${iso})
        or (ss.status = 'granted' and (ss.current_period_end is null or replace(ss.current_period_end, ' ', 'T') > ${iso}))
  `);
  const rows = ((res as unknown as { rows?: { n: number }[] }).rows ?? (res as unknown as { n: number }[])) as { n: number }[];
  return Number(rows[0]?.n ?? 0);
}

export const SUPPORTER_FILTERS = ['any', 'supporter', 'champion', 'patron', 'none'] as const;

/**
 * A Supporter membership still in force (lib/supporter, lib/supporterGifts): active, cancelling
 * inside the term that was paid for, or a gift ('granted') that has not run out. `tier` narrows it to one tier. Correlates on the person being listed.
 */
function supporterInForce(alias: string, tier?: string) {
  const a = sql.raw(alias);
  const now = new Date().toISOString();
  return sql`exists (
    select 1 from supporter_subscriptions ${a} join users ${sql.raw(`${alias}_u`)} on ${sql.raw(`${alias}_u`)}.id = ${a}.user_id
     where ${sql.raw(`${alias}_u`)}.player_id = ${PLAYER_ID}
       and (${a}.status = 'active'
            or (${a}.status = 'cancelling' and replace(coalesce(${a}.current_period_end, ''), ' ', 'T') > ${now})
            or (${a}.status = 'granted' and (${a}.current_period_end is null or replace(${a}.current_period_end, ' ', 'T') > ${now})))
       ${tier ? sql`and ${a}.tier = ${tier}` : sql``}
  )`;
}

export async function browsePeople(
  filters: PeopleBrowseFilters = {},
  page = 1,
  /** Rows to a page; the export asks for the whole filtered list in one. */
  pageSize: number = PEOPLE_PAGE_SIZE,
): Promise<{ rows: PeopleBrowseRow[]; total: number; page: number; pages: number }> {
  const q = filters.q?.trim().toLowerCase() ?? '';
  const like = `%${q}%`;
  // A past name, underscores read as spaces.
  const pastLike = `%${escapeLike(normalRsn(q)).replace(/ /g, '_')}%`;
  const idText = q.replace(/^#/, '');
  const possibleId = /^\d{1,10}$/.test(idText) ? Number(idText) : null;
  const personId = possibleId != null && Number.isSafeInteger(possibleId) && possibleId > 0 && possibleId <= 2_147_483_647
    ? possibleId
    : null;

  // Built as one expression so the count and the page agree by construction: two queries with
  // hand-copied predicates drift, and a pager that disagrees with its own total is worse than none.
  const where = sql`
    ${q ? sql`(
      ${personId ? sql`${players.id} = ${personId} or` : sql``}
      exists (
      select 1 from ${accounts} a where a.player_id = ${PLAYER_ID}
        and (lower(a.rsn) like ${like} or lower(a.rsn_normalized) like ${like}
          ${q.length >= 2 ? sql`or replace(lower(coalesce(a.previous_rsns, '')), ' ', '_') like ${pastLike}` : sql``})
    ) or exists (
      select 1 from ${users} u where u.player_id = ${PLAYER_ID}
        and (lower(u.display_name) like ${like} or lower(u.discord_username) like ${like} or u.discord_id = ${filters.q?.trim() ?? ''})
    ) or lower(${players.displayName}) like ${like}
    )` : sql`true`}
    and ${filters.clanId ? sql`exists (
      select 1 from ${clanMemberships} m join ${accounts} a2 on a2.id = m.account_id
       where a2.player_id = ${PLAYER_ID} and m.clan_id = ${filters.clanId} and m.left_at is null and m.kind <> 'event'
    )` : sql`true`}
    and ${
      filters.login === 'yes'
        ? sql`exists (select 1 from ${users} u2 where u2.player_id = ${PLAYER_ID})`
        : filters.login === 'no'
          ? sql`not exists (select 1 from ${users} u2 where u2.player_id = ${PLAYER_ID})`
          : sql`true`
    }
    and ${
      filters.accounts === 'yes'
        ? sql`exists (select 1 from ${accounts} owned where owned.player_id = ${PLAYER_ID})`
        : filters.accounts === 'no'
          ? sql`not exists (select 1 from ${accounts} owned where owned.player_id = ${PLAYER_ID})`
          : sql`true`
    }
    and ${
      filters.banned === 'yes'
        ? sql`${players.banned} = true`
        : filters.banned === 'no'
          ? sql`${players.banned} = false`
          : sql`true`
    }
    and ${
      filters.supporter === 'none'
        ? sql`not ${supporterInForce('sup_f')}`
        : filters.supporter === 'any'
          ? supporterInForce('sup_f')
          : filters.supporter
            ? supporterInForce('sup_f', filters.supporter)
            : sql`true`
    }
    and ${filters.createdSince ? sql`left(${players.createdAt}, 10) >= ${filters.createdSince}` : sql`true`}
    and ${filters.onlyIds ? (filters.onlyIds.length ? inArray(players.id, filters.onlyIds) : sql`false`) : sql`true`}
    and ${filters.multiClan ? sql`(
      select count(distinct m3.clan_id) from ${clanMemberships} m3
        join ${accounts} a3 on a3.id = m3.account_id
       where a3.player_id = ${PLAYER_ID} and m3.left_at is null and m3.kind <> 'event'
    ) > 1` : sql`true`}
  `;

  // clan-scope: global -- the platform's people list spans every clan by definition.
  const [{ n: total }] = await db
    .select({ n: sql<number>`count(*)::int` })
    .from(players)
    .where(where);

  const pages = Math.max(1, Math.ceil(Number(total) / pageSize));
  const safePage = Math.min(Math.max(1, page), pages);

  const accountCount = sql<number>`(
    select count(*)::int from ${accounts} sort_accounts where sort_accounts.player_id = ${PLAYER_ID}
  )`;
  const clanCount = sql<number>`(
    select count(distinct sort_membership.clan_id)::int from ${clanMemberships} sort_membership
      join ${accounts} sort_account on sort_account.id = sort_membership.account_id
     where sort_account.player_id = ${PLAYER_ID} and sort_membership.left_at is null and sort_membership.kind <> 'event'
  )`;
  const nameOrder = sql`lower(coalesce(${players.displayName}, ''))`;
  // When any of their characters last pushed from the plugin (accounts.live_stats_at).
  const lastSeen = sql<string | null>`(select max(seen_a.live_stats_at) from ${accounts} seen_a where seen_a.player_id = ${PLAYER_ID})`;
  const sort = filters.sort ?? 'connected';
  const requestedOrder = (() => {
    switch (sort) {
      case 'name_asc': return [asc(nameOrder), asc(players.id)];
      case 'name_desc': return [desc(nameOrder), desc(players.id)];
      case 'newest': return [desc(players.createdAt), desc(players.id)];
      case 'oldest': return [asc(players.createdAt), asc(players.id)];
      case 'accounts_desc': return [desc(accountCount), desc(clanCount), asc(nameOrder), asc(players.id)];
      case 'clans_desc': return [desc(clanCount), desc(accountCount), asc(nameOrder), asc(players.id)];
      case 'seen': return [sql`${lastSeen} desc nulls last`, asc(nameOrder), asc(players.id)];
      default: return [desc(clanCount), desc(accountCount), asc(nameOrder), asc(players.id)];
    }
  })();
  const exactMatchOrder = q
    ? [sql`case
        when ${personId ? sql`${players.id} = ${personId}` : sql`false`} then 0
        when lower(coalesce(${players.displayName}, '')) = ${q} then 1
        when exists (select 1 from ${accounts} exact_browse
          where exact_browse.player_id = ${PLAYER_ID}
            and lower(exact_browse.rsn_normalized) = ${q}) then 1
        else 2
      end`]
    : [];

  const rows = await db
    .select({
      playerId: players.id,
      name: players.displayName,
      banned: players.banned,
      accounts: sql<number>`(select count(*)::int from ${accounts} a4 where a4.player_id = ${PLAYER_ID})`,
      clans: sql<number>`(
        select count(distinct m4.clan_id)::int from ${clanMemberships} m4
          join ${accounts} a5 on a5.id = m4.account_id
         where a5.player_id = ${PLAYER_ID} and m4.left_at is null and m4.kind <> 'event'
      )`,
      hasLogin: sql<boolean>`exists (select 1 from ${users} u3 where u3.player_id = ${PLAYER_ID})`,
      // The best membership in force, as "tier|recurrence|period end": one subquery, split below.
      supporter: sql<string | null>`(
        select ss.tier || '|' || coalesce(ss.recurrence, '') || '|' || coalesce(ss.current_period_end, '')
          from supporter_subscriptions ss join ${users} su on su.id = ss.user_id
         where su.player_id = ${PLAYER_ID}
           and (ss.status = 'active'
                or (ss.status = 'cancelling' and replace(coalesce(ss.current_period_end, ''), ' ', 'T') > ${new Date().toISOString()})
                or (ss.status = 'granted' and (ss.current_period_end is null or replace(ss.current_period_end, ' ', 'T') > ${new Date().toISOString()})))
         order by case ss.tier when 'patron' then 0 when 'champion' then 1 else 2 end
         limit 1
      )`,
      pluginVersion: sql<string | null>`(
        select ps.plugin_version from account_plugin_seen ps join ${accounts} pa on pa.id = ps.account_id
         where pa.player_id = ${PLAYER_ID} order by ps.seen_at desc limit 1
      )`,
      lastSeenAt: lastSeen,
      bannedReason: players.bannedReason,
    })
    .from(players)
    .where(where)
    .orderBy(...exactMatchOrder, ...requestedOrder)
    .limit(pageSize)
    .offset((safePage - 1) * pageSize);

  // Names for the page's rows, in one read each. The export takes thousands of rows and only counts.
  const ids = pageSize <= PEOPLE_PAGE_SIZE ? rows.map((r) => r.playerId) : [];
  const [chars, seats, logins] = ids.length
    ? await Promise.all([
        db.select({ playerId: accounts.playerId, rsn: accounts.rsn, previousRsns: accounts.previousRsns }).from(accounts).where(inArray(accounts.playerId, ids)).orderBy(desc(accounts.isPrimary), asc(accounts.rsn)),
        db
          .selectDistinct({ playerId: accounts.playerId, name: hosts.name })
          .from(clanMemberships)
          .innerJoin(accounts, eq(accounts.id, clanMemberships.accountId))
          .innerJoin(hosts, eq(hosts.id, clanMemberships.clanId))
          .where(and(inArray(accounts.playerId, ids), isNull(clanMemberships.leftAt), ne(clanMemberships.kind, 'event'), notGoalsEvent(clanMemberships.clanId)))
          .orderBy(asc(hosts.name)),
        db.select({ playerId: users.playerId, userId: users.id, discordUsername: users.discordUsername, platformRole: users.platformRole }).from(users).where(inArray(users.playerId, ids)).orderBy(asc(users.id)),
      ])
    : [[], [], []];

  return {
    rows: rows.map((r) => {
      const [tier, recurrence, endsAt] = (r.supporter ?? '').split('|');
      const mine = chars.filter((c) => c.playerId === r.playerId);
      const login = logins.find((l) => l.playerId === r.playerId);
      const nq = normalRsn(q);
      return {
        ...r,
        characters: mine.map((c) => c.rsn),
        clanNames: seats.filter((x) => x.playerId === r.playerId).map((x) => x.name),
        wasCalled: nq.length >= 2 && !mine.some((c) => normalRsn(c.rsn).includes(nq)) ? [...new Set(mine.flatMap((c) => pastNamesMatch(c.previousRsns, q)))] : [],
        login: login ? { userId: login.userId, discordUsername: login.discordUsername, platformRole: login.platformRole ?? 'none' } : null,
        accounts: Number(r.accounts),
        clans: Number(r.clans),
        banned: !!r.banned,
        // 'gift' is a staff gift, 'gift-paid' one somebody bought; anything else is their own membership.
        supporter: tier ? { tier, how: recurrence === 'gift' ? ('staff' as const) : recurrence === 'gift-paid' ? ('gift' as const) : ('paid' as const), endsAt: endsAt || null } : null,
      };
    }),
    total: Number(total),
    page: safePage,
    pages,
  };
}

/* ---------------------------------------------------------------------------
   One clan, whole.

   THE DIRECTORY IS A COMPARISON AND THIS IS AN ANSWER. /staff/clans exists to put clans beside each
   other — four editable fields in a row, sorted by name — and that is the right shape for deciding a
   plan or spotting an outlier. It is the wrong shape for the question an operator actually arrives
   with, which is always about ONE of them: somebody opened a ticket, a trial is ending, a name is
   disputed. Answering that meant a directory row, the errors tab, the operator log, and a guess at
   what their staff looks like — four surfaces, none of which agreed to be about the same clan.
   --------------------------------------------------------------------------- */

export interface ClanDetail {
  clan: ClanRow;
  /** Everyone holding authority here, strongest first. */
  staff: { userId: number; name: string | null; role: string; canEditTiles: boolean }[];
  /** Their last few boards and competitions, newest first — what this clan actually does. */
  recentEvents: { id: number; name: string; kind: 'board' | 'weekly'; startDate: string | null; endDate: string | null }[];
  /** Failures recorded against this clan that nobody has resolved. */
  openErrors: { id: number; name: string; message: string; path: string | null; count: number; lastSeenAt: string }[];
  /** All of them; the list above is the newest few. */
  openErrorCount: number;
}

export async function clanDetail(clanId: number): Promise<ClanDetail | null> {
  // clan-scope: global -- an operator page about a named clan, reached only from /staff.
  const row = await findHost(eq(hosts.id, clanId));
  if (!row) return null;

  const [counts, staffRows, boards, comps, errs, eventCount, errorCount] = await Promise.all([
    db
      .select({
        members: sql<number>`count(*) filter (where m.kind = 'member' and m.left_at is null)`,
        guests: sql<number>`count(*) filter (where m.kind = 'guest' and m.left_at is null)`,
        lastSync: sql<string | null>`max(m.last_seen_in_clan)`,
      })
      .from(sql`${clanMemberships} m`)
      .where(sql`m.clan_id = ${clanId}`)
      .then((r) => r[0]),
    db
      .select({
        userId: clanStaff.userId,
        name: users.displayName,
        role: clanStaff.role,
        canEditTiles: clanStaff.canEditTiles,
        discordId: users.discordId,
        discordUsername: users.discordUsername,
        email: users.email,
      })
      .from(clanStaff)
      .innerJoin(users, eq(users.id, clanStaff.userId))
      // Anything below moderator is an ordinary seat rather than authority, and listing three
      // hundred of those would bury the four people this section exists to name.
      .where(and(eq(clanStaff.clanId, clanId), inArray(clanStaff.role, ['owner', 'admin', 'treasurer', 'moderator', 'editor']))),
    db
      .select({ id: eventsTable.id, name: eventsTable.name, startDate: eventsTable.startDate, endDate: eventsTable.endDate })
      .from(eventsTable)
      .where(eq(eventsTable.clanId, clanId))
      .orderBy(desc(eventsTable.startDate))
      .limit(10),
    db
      .select({
        id: weeklyCompetitions.id,
        name: weeklyCompetitions.title,
        startDate: weeklyCompetitions.startDate,
        endDate: weeklyCompetitions.endDate,
      })
      .from(weeklyCompetitions)
      .where(eq(weeklyCompetitions.clanId, clanId))
      .orderBy(desc(weeklyCompetitions.startDate))
      .limit(10),
    db
      .select({
        id: errorEvents.id,
        name: errorEvents.name,
        message: errorEvents.message,
        path: errorEvents.path,
        count: errorEvents.count,
        lastSeenAt: errorEvents.lastSeenAt,
      })
      .from(errorEvents)
      .where(and(eq(errorEvents.clanId, clanId), isNull(errorEvents.resolvedAt)))
      .orderBy(desc(errorEvents.lastSeenAt))
      .limit(20),
    db.select({ n: sql<number>`count(*)` }).from(eventsTable).where(eq(eventsTable.clanId, clanId)).then((r) => Number(r[0]?.n ?? 0)),
    db.select({ n: sql<number>`count(*)` }).from(errorEvents).where(and(eq(errorEvents.clanId, clanId), isNull(errorEvents.resolvedAt))).then((r) => Number(r[0]?.n ?? 0)),
  ]);
  const staff = staffRows.sort((a, b) => rankOf(b.role) - rankOf(a.role) || a.userId - b.userId);

  const recentEvents = [
    ...boards.map((b) => ({ ...b, kind: 'board' as const })),
    ...comps.map((c) => ({ ...c, kind: 'weekly' as const })),
  ]
    .sort((a, b) => (b.startDate ?? '').localeCompare(a.startDate ?? ''))
    .slice(0, 15);

  const lastEventAt = recentEvents[0]?.startDate ?? null;

  return {
    clan: {
      id: row.id,
      slug: row.slug,
      name: row.name,
      host: row.customDomain || `${apexDomain()}${clanBasePath(row)}`,
      status: row.status,
      plan: row.plan,
      kind: row.kind,
      memberCap: row.memberCap,
      createdAt: row.createdAt,
      inGameName: row.inGameName,
      verified: row.ingameNameVerifiedAt != null,
      members: Number(counts?.members ?? 0),
      guests: Number(counts?.guests ?? 0),
      events: eventCount,
      owner: staff.find((s) => s.role === 'owner')?.name ?? null,
      ownerDiscordId: staff.find((s) => s.role === 'owner')?.discordId ?? null,
      ownerDiscordUsername: staff.find((s) => s.role === 'owner')?.discordUsername ?? null,
      ownerEmail: staff.find((s) => s.role === 'owner')?.email ?? null,
      contactEmail: row.contactEmail,
      trialEndsAt: row.trialEndsAt,
      currentPeriodEnd: row.currentPeriodEnd,
      cancelAtPeriodEnd: row.cancelAtPeriodEnd,
      ...subscriptionFacts(row.gumroadSubscriptionId, row.plan),
      lastEventAt,
      lastRosterSyncAt: counts?.lastSync ?? null,
    },
    staff,
    recentEvents,
    openErrors: errs,
    openErrorCount: errorCount,
  };
}
