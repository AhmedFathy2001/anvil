// WHERE a slash command was typed, and WHOSE board it should answer about.
//
// A Discord command carries less context than a web request does. There's no session, no host
// header, no page you were already on — just a guild id, a channel id and a user id. Three things
// have to be re-established before any command can answer safely:
//
//   1. WHICH CLAN. Managed clans share one Anvil bot application, so the same bot is in many
//      servers at once and the guild id is the only thing distinguishing them. The control plane
//      routes on it (Admin /api/discord/interactions) and this module re-checks it here, because a
//      routing bug that served clan A's board into clan B's Discord would leak a private board to
//      the wrong clan. Belt and braces: the site knows its own guild id and refuses anything else.
//
//   2. WHICH EVENT. "the board" means the one running right now; failing that the next one
//      scheduled; failing that the one that just ended. Anything else and a command answers about
//      a board nobody is playing.
//
//   3. WHO ELSE IS IN IT. An Anvil event is not always one clan's — federation lets members of
//      other clans join as guests, so a leaderboard can contain teams built out of visiting
//      players. A reader in one clan's Discord needs to see that, or they'll read a cross-clan
//      board as if it were their own.
//
// Everything here is read-only and cheap; commands compose it and never re-derive it.

import { notPractice } from '@/lib/practiceScope';
import { db } from '@/db';
import { clanRoster, clans, eventCohosts, eventParticipants, events, settings, teams, users } from '@/db/schema';
import { eq, and, isNull, inArray, or, ne, desc, ilike, asc } from 'drizzle-orm';
import { normalizeRsn } from '@/lib/auth';
import { clanVisibilityOf } from '@/lib/clanVisibility';
import { getClanDisplayName } from '@/lib/pluginConfig';
import { configuredOrigin } from '@/lib/request-origin';
import { eventStage } from '@/lib/eventStage';
import { rosterClanSeat } from '@/lib/seatScope';
import { seatDiscordSources } from '@/lib/discord-roles';
import { nicknameMatchingOn, ROLE_MATCH_BY_NICKNAME_KEY, seatTrustsDiscordId } from '@/lib/discordRoleSafety';
import { getSetting } from '@/lib/settings';
import {
  checkGuild,
  contextLine,
  type ClanContext,
  type CrossClanContext,
  type EventContext,
  type EventPhase,
} from '@/lib/discordScope';

// Re-exported so every importer keeps its single import of this module; the definitions live in
// lib/discordScope, which is free of `@/db`.
export { checkGuild, contextLine };
export type { ClanContext, CrossClanContext, EventContext, EventPhase };

/**
 * The clan a Discord interaction belongs to, found BY GUILD.
 *
 * One Anvil app serves every clan, so "which clan is this?" cannot be read from a global setting
 * any more — it is whichever clan claimed this server. The guild id is stored per clan, so the
 * lookup is by VALUE rather than by key, and a guild nobody claimed resolves to nothing rather than
 * to whichever row happened to come back first.
 *
 * Null means: the bot is in a server no clan on this platform has bound. Refusing is the only safe
 * answer — being installed somewhere is not the same as being that clan.
 */
export async function getClanContext(guildId: string | null): Promise<ClanContext | null> {
  const wanted = guildId?.trim() || '';
  if (!wanted) return null;

  // clan-scope: global -- a Discord guild maps to exactly one clan, and this lookup IS that mapping.
  const verifiedClans = db
    .select({ clanId: settings.clanId })
    .from(settings)
    .where(and(eq(settings.key, 'discord_guild_verified_id'), eq(settings.value, wanted)));
  const guildRows = await db
    .select({ clanId: settings.clanId })
    .from(settings)
    .where(
      and(
        eq(settings.key, 'discord_guild_id'),
        eq(settings.value, wanted),
        inArray(settings.clanId, verifiedClans),
      ),
    )
    .limit(2);
  // Zero means unbound/unverified. Two means legacy/corrupt duplicate ownership; refusing is safer
  // than whichever row findFirst happened to return, which could route one clan's command to another.
  if (guildRows.length !== 1) return null;

  const ctx = await clanContextById(guildRows[0].clanId);
  return { ...ctx, guildId: wanted };
}

/**
 * The clan to answer for in a server NO clan has bound — the joint server of a co-hosted event, or a
 * friend's server a member runs a command in.
 *
 * It is the INVOKER's own clan, and only when that clan is public: a public clan's boards and stats
 * are already readable by anybody on the site, so answering for it elsewhere reveals nothing new,
 * while a members-only clan stays inside its own server. When the server is a co-hosted event's,
 * the clans running that event come first; otherwise their full member seat beats a guest seat.
 * Null when they have no public clan — the caller then refuses as before. `guildId` is null in a DM.
 */
export async function resolveForeignClan(guildId: string | null, discordId: string | null): Promise<ClanContext | null> {
  if (!discordId) return null;
  const user = await db.query.users.findFirst({ where: eq(users.discordId, discordId), columns: { playerId: true } });
  if (user?.playerId == null) return null;

  // clan-scope: global -- the invoker's own seats, across every clan they belong to; that is the question.
  const seats = await db
    .select({ clanId: clanRoster.clanId, kind: clanRoster.kind, visibility: clans.visibility })
    .from(clanRoster)
    .innerJoin(clans, eq(clans.id, clanRoster.clanId))
    // Clans they belong to: an event player's seat is not one.
    .where(and(eq(clanRoster.playerId, user.playerId), isNull(clanRoster.leftAt), eq(clans.status, 'active'), rosterClanSeat()));
  const publicSeats = seats.filter((s) => clanVisibilityOf(s.visibility) === 'public');
  if (publicSeats.length === 0) return null;

  // A co-hosted event whose server this is: its host and accepted co-hosts.
  // clan-scope: global -- events are matched by the server they set up, then narrowed to their clans.
  const eventHere = guildId
    ? await db
        .select({ id: events.id, clanId: events.clanId })
        .from(events)
        .where(and(eq(events.eventGuildId, guildId), ne(events.discordLayout, 'own')))
        .orderBy(desc(events.id))
        .limit(1)
    : [];
  const running = new Set<number>();
  if (eventHere[0]) {
    running.add(eventHere[0].clanId);
    const cohosts = await db
      .select({ clanId: eventCohosts.clanId })
      .from(eventCohosts)
      .where(and(eq(eventCohosts.eventId, eventHere[0].id), eq(eventCohosts.status, 'accepted')));
    for (const c of cohosts) running.add(c.clanId);
  }

  const score = (s: (typeof publicSeats)[number]) => (running.has(s.clanId) ? 2 : 0) + (s.kind === 'member' ? 1 : 0);
  const best = [...publicSeats].sort((a, b) => score(b) - score(a))[0];
  const ctx = await clanContextById(best.clanId);
  // This server, so checkGuild passes; `visiting` keeps it read-only.
  return { ...ctx, guildId: guildId ?? '', visiting: true };
}

/**
 * A clan's Discord context by id rather than by guild — for posts Anvil makes on its own (the rules
 * post to every clan on a board), where nobody typed anything. `guildId` is the stored one, or empty.
 */
export async function clanContextById(clanId: number): Promise<ClanContext> {
  const [name, settingRows, clanRow] = await Promise.all([
    getClanDisplayName(clanId),
    db
      .select({ key: settings.key, value: settings.value })
      .from(settings)
      .where(and(eq(settings.clanId, clanId), inArray(settings.key, ['discord_language', 'discord_guild_id']))),
    db.query.clans.findFirst({ columns: { slug: true, logoUrl: true }, where: eq(clans.id, clanId) }),
  ]);
  const map = new Map(settingRows.map((r) => [r.key, r.value?.trim() || null]));
  return {
    clanId,
    name,
    origin: configuredOrigin(),
    slug: clanRow?.slug,
    logoUrl: clanRow?.logoUrl ?? null,
    guildId: map.get('discord_guild_id') ?? '',
    // Federation was removed; clans live in one app now.
    language: map.get('discord_language') ?? null,
  };
}

function phaseOf(e: typeof events.$inferSelect, at: number): EventPhase {
  const stage = eventStage(e, at);
  if (stage === 'run') return 'running';
  if (stage === 'wrap') return 'ended';
  return e.startDate ? 'upcoming' : 'draft';
}

/** Build the public EventContext (with team/player counts) from a raw events row. */
async function toEventContext(row: typeof events.$inferSelect, now: Date, viewerClanId?: number): Promise<EventContext> {
  const cohosted = viewerClanId != null && row.clanId !== viewerClanId;
  const [teamRows, playerRows, hostClanName] = await Promise.all([
    db.select({ id: teams.id }).from(teams).where(eq(teams.eventId, row.id)),
    db.select({ id: eventParticipants.id }).from(eventParticipants).where(eq(eventParticipants.eventId, row.id)),
    cohosted ? getClanDisplayName(row.clanId).catch(() => null) : Promise.resolve(null),
  ]);
  return {
    id: row.id,
    name: row.name,
    phase: phaseOf(row, now.getTime()),
    format: row.format,
    scoringMode: row.scoringMode,
    boardSize: row.boardSize,
    boardCols: row.boardCols,
    rules: row.rules,
    startDate: row.startDate,
    endDate: row.endDate,
    forceEndedAt: row.forceEndedAt,
    tilesRevealed: row.tilesRevealed === 1,
    teamCount: teamRows.length,
    playerCount: playerRows.length,
    hostClanId: row.clanId,
    hostClanName,
  };
}

/**
 * The events a clan's Discord answers about: its own, plus every board it holds an ACCEPTED co-host
 * seat on. A co-host plays the board from home, so its members type `/bingo board` in their own
 * server and expect the shared board — not "no events". Pending and declined seats see nothing.
 */
async function eventsVisibleTo(clanId: number): Promise<(typeof events.$inferSelect)[]> {
  // clan-scope: global -- own rows by clanId, plus co-hosted rows by an accepted event_cohosts seat
  // held by this same clan; no other clan's board can match either arm.
  const cohosted = db
    .select({ id: eventCohosts.eventId })
    .from(eventCohosts)
    .where(and(eq(eventCohosts.clanId, clanId), eq(eventCohosts.status, 'accepted')));
  // Never a practice board (lib/practice): /bingo answers about the clan's real boards only.
  return db.select().from(events).where(and(or(eq(events.clanId, clanId), inArray(events.id, cohosted)), notPractice()));
}

/**
 * The event a command should answer about: running first, then the soonest upcoming, then the most
 * recently ended. Drafts (no dates at all) are deliberately last — an unscheduled board is a work
 * in progress, not something to report standings for.
 *
 * SCOPED BY CLAN. One Anvil app serves every clan now (events carries clan_id), so an unscoped scan
 * would let clan A's `/bingo board` resolve clan B's event as "the board". The clanId is the whole
 * point of resolving the guild first.
 */
export async function pickEvent(clanId: number, now: Date = new Date()): Promise<EventContext | null> {
  const rows = await eventsVisibleTo(clanId);
  if (rows.length === 0) return null;

  const at = now.getTime();
  const rank: Record<EventPhase, number> = { running: 0, upcoming: 1, ended: 2, draft: 3 };
  const sorted = [...rows].sort((a, b) => {
    const pa = phaseOf(a, at);
    const pb = phaseOf(b, at);
    if (rank[pa] !== rank[pb]) return rank[pa] - rank[pb];
    // Within a phase: soonest-starting for upcoming, most-recent for everything else.
    if (pa === 'upcoming') return Date.parse(a.startDate ?? '') - Date.parse(b.startDate ?? '');
    return Date.parse(b.endDate ?? b.startDate ?? b.createdAt) - Date.parse(a.endDate ?? a.startDate ?? a.createdAt);
  });

  return toEventContext(sorted[0], now, clanId);
}

/**
 * Every board this clan has RUNNING right now, most-recently-started first — the multi-board answer.
 * A clan can run several bingos at once, and picking one silently is how a member reads the wrong
 * board's standings. Empty when nothing is live; the caller falls back to {@link pickEvent} then.
 */
export async function listLiveEvents(clanId: number, now: Date = new Date()): Promise<EventContext[]> {
  const rows = await eventsVisibleTo(clanId);
  const at = now.getTime();
  const live = rows
    .filter((e) => eventStage(e, at) === 'run')
    .sort((a, b) => Date.parse(b.startDate ?? b.createdAt) - Date.parse(a.startDate ?? a.createdAt));
  return Promise.all(live.map((r) => toEventContext(r, now, clanId)));
}

/**
 * Load one event by id — but only if it belongs to THIS clan (or this clan co-hosts it). The clanId check is what stops a
 * shared button or a stale id from reaching across into another clan's board.
 */
export async function loadEvent(eventId: number, clanId: number, now: Date = new Date()): Promise<EventContext | null> {
  // clan-scope: global -- read by id, then held to this clan: its own, or an accepted co-host seat.
  const row = await db.query.events.findFirst({ where: eq(events.id, eventId) });
  if (!row) return null;
  if (row.clanId !== clanId) {
    // A board this clan co-hosts is as much its own here as one it hosts; any other clan's is not.
    const seat = await db
      .select({ id: eventCohosts.id })
      .from(eventCohosts)
      .where(and(eq(eventCohosts.eventId, eventId), eq(eventCohosts.clanId, clanId), eq(eventCohosts.status, 'accepted')))
      .limit(1);
    if (seat.length === 0) return null;
  }
  return toEventContext(row, now, clanId);
}

export async function getCrossClanContext(eventId: number): Promise<CrossClanContext> {
  // clan-scope: global -- the event being described, by its own id; its clanId is what every row
  // below is compared against.
  const event = await db.query.events.findFirst({
    where: eq(events.id, eventId),
    columns: { clanId: true },
  });
  if (!event) {
    return { shared: false, visitingPlayers: 0, visitingTeamIds: new Set(), visitingTeamNames: [] };
  }

  // clan-scope: global -- a Discord guild maps to exactly one clan, and this lookup IS that mapping.
  const rows = await db
    .select({
      participantId: eventParticipants.id,
      teamId: eventParticipants.teamId,
      seatClanId: clanRoster.clanId,
    })
    .from(eventParticipants)
    .leftJoin(clanRoster, eq(eventParticipants.clanMemberId, clanRoster.id))
    .where(eq(eventParticipants.eventId, eventId));

  // Seated somewhere else. A row with no seat at all is not evidence of anything, so it is not
  // counted either way.
  const isVisiting = (r: (typeof rows)[number]) => r.seatClanId != null && r.seatClanId !== event.clanId;

  const visitingTeamIds = new Set<number>();
  const perTeam = new Map<number, { total: number; visiting: number }>();
  let visitingPlayers = 0;

  for (const r of rows) {
    if (isVisiting(r)) visitingPlayers++;
    if (r.teamId == null) continue;
    const bucket = perTeam.get(r.teamId) ?? { total: 0, visiting: 0 };
    bucket.total++;
    if (isVisiting(r)) {
      bucket.visiting++;
      visitingTeamIds.add(r.teamId);
    }
    perTeam.set(r.teamId, bucket);
  }

  const wholeVisitingTeamIds = [...perTeam.entries()]
    .filter(([, b]) => b.total > 0 && b.visiting === b.total)
    .map(([id]) => id);

  // The CLAN's name where the team is a co-host's, falling back to the team's own. A board whose
  // visiting side is "LFL" reads better than one whose visiting side is "Team 2", and the tag is
  // exactly what makes it knowable.
  const visitingTeamNames = wholeVisitingTeamIds.length
    ? (
        await db
          .select({ name: teams.name, clanName: clans.name })
          .from(teams)
          .leftJoin(clans, eq(clans.id, teams.clanId))
          .where(inArray(teams.id, wholeVisitingTeamIds))
      ).map((t) => t.clanName ?? t.name)
    : [];

  return {
    shared: visitingPlayers > 0,
    visitingPlayers,
    visitingTeamIds,
    visitingTeamNames,
  };
}

/** Resolve the Discord user who typed the command to their roster rows IN THIS CLAN. */
export interface InvokerIdentity {
  /** Their site-user id, when they've signed in on the web. Null for a roster-only member. The key
   *  a write command (e.g. /coffer add) checks authority against. */
  userId: number | null;
  displayName: string | null;
  /** Their seats on THIS clan's roster (clan_roster ids). Empty = not on this roster. */
  memberIds: number[];
  /** The ACCOUNTS behind those seats — the key clog/luck/stat history is stored under. */
  accountIds: number[];
  /** Each account with its RSN — for naming a specific account and the `account:` picker. */
  accounts: { accountId: number; rsn: string }[];
  /** The account behind their primary seat, for the single-account commands. */
  primaryAccountId: number | null;
  /** Primary RSN for prose, when they have one. */
  rsn: string | null;
  /**
   * True when this Discord account is only STORED on a character here, by something that does not
   * prove it (a nickname match, an id of unknown source, another clan's hand link) while the clan's
   * nickname matching is off. They are answered as not linked: no seats, and the personal commands
   * point them at signing in.
   */
  unconfirmedLink?: boolean;
}

/**
 * Resolve the invoker WITHIN a clan. Every roster read is filtered by clanId: the same person can
 * hold a seat in several clans, and a command answering in clan A must never surface their clan B
 * accounts. `clanId` comes from the guild the command was typed in (see {@link getClanContext}).
 */
export async function resolveInvoker(discordId: string, clanId: number): Promise<InvokerIdentity> {
  const user = await db.query.users.findFirst({ where: eq(users.discordId, discordId) });

  // A Discord login points at a PERSON (users.player_id → players.id), and every account belongs to
  // the person. So the roster is matched by the login's PLAYER id — never by the login's own id.
  // They were seeded 1:1, so `user.id` happened to work until someone held a second account; from
  // that point `player_id = user.id` matches nobody and the member wrongly reads as "no accounts".
  //
  // Two fallbacks to the id STORED on a character (clan_roster.discord_id): no login at all, or a
  // login not yet linked to a player. A stored id is not always a link, so each such seat is held to
  // the rule role sync uses for this clan (lib/discordRoleSafety seatTrustsDiscordId): with the
  // clan's nickname matching off it counts only when a sign-in, sign-up or plugin report proves it,
  // or an admin of THIS clan linked it by hand. Anything else answers as "not linked", never as
  // that member. With matching on the stored id counts as before.
  // Member and guest seats only: an event player's seat is not a place on this roster.
  const cols = { id: clanRoster.id, accountId: clanRoster.accountId, rsn: clanRoster.rsn, isPrimary: clanRoster.isPrimary, playerId: clanRoster.playerId };
  let unconfirmedLink = false;
  let rows: { id: number; accountId: number; rsn: string; isPrimary: number }[];
  if (user?.playerId != null) {
    rows = await db
      .select(cols)
      .from(clanRoster)
      .where(and(eq(clanRoster.clanId, clanId), eq(clanRoster.playerId, user.playerId), isNull(clanRoster.leftAt), rosterClanSeat()));
  } else {
    const stored = await db
      .select(cols)
      .from(clanRoster)
      .where(and(eq(clanRoster.clanId, clanId), eq(clanRoster.discordId, discordId), isNull(clanRoster.leftAt), rosterClanSeat()));
    const matchByNickname = stored.length ? nicknameMatchingOn(await getSetting(clanId, ROLE_MATCH_BY_NICKNAME_KEY)) : false;
    rows = [];
    for (const seat of stored) {
      const sources = await seatDiscordSources({ id: seat.id, rsn: seat.rsn, playerId: seat.playerId, discordId });
      if (seatTrustsDiscordId(discordId, sources, matchByNickname)) rows.push(seat);
    }
    unconfirmedLink = stored.length > 0 && rows.length === 0;
  }

  const primary = rows.find((m) => m.isPrimary === 1) ?? rows[0];
  const seen = new Set<number>();
  const accounts = rows
    .filter((m) => !seen.has(m.accountId) && seen.add(m.accountId))
    .map((m) => ({ accountId: m.accountId, rsn: m.rsn }));
  return {
    userId: user?.id ?? null,
    displayName: user?.displayName ?? null,
    memberIds: rows.map((m) => m.id),
    accountIds: accounts.map((a) => a.accountId),
    accounts,
    primaryAccountId: primary?.accountId ?? null,
    rsn: primary?.rsn ?? null,
    ...(unconfirmedLink ? { unconfirmedLink } : {}),
  };
}

// ── The `player` option: a clan member named by RSN ──────────────────────────────────────────────
//
// The `member` option is Discord's own user picker, and Discord searches a big server's member list
// itself — slow, and it finds people by their Discord name, not their RSN. `player` is a type-ahead
// over this clan's roster instead, answered from one indexed query, and it names the ACCOUNT the
// asker meant rather than whichever account the person marked primary.

/** Roster members whose RSN contains `query`, prefix matches first. Up to 25 (Discord's cap). */
export async function searchRosterPlayers(query: string, clanId: number): Promise<{ rsn: string }[]> {
  const q = normalizeRsn(query);
  if (!q) {
    return db
      .select({ rsn: clanRoster.rsn })
      .from(clanRoster)
      .where(and(eq(clanRoster.clanId, clanId), isNull(clanRoster.leftAt), eq(clanRoster.kind, 'member')))
      .orderBy(asc(clanRoster.rsnNormalized))
      .limit(25);
  }
  const like = `%${q.replace(/[\\%_]/g, (c) => `\\${c}`)}%`;
  const rows = await db
    .select({ rsn: clanRoster.rsn, key: clanRoster.rsnNormalized })
    .from(clanRoster)
    // The clan's roster and guests; an event player's seat is not on it.
    .where(and(eq(clanRoster.clanId, clanId), isNull(clanRoster.leftAt), ilike(clanRoster.rsnNormalized, like), rosterClanSeat()))
    .limit(100);
  return rows
    .sort((a, b) => Number(!a.key.startsWith(q)) - Number(!b.key.startsWith(q)) || a.key.localeCompare(b.key))
    .slice(0, 25)
    .map((r) => ({ rsn: r.rsn }));
}

/**
 * A clan member named by RSN → the same identity {@link resolveInvoker} builds, with the NAMED
 * account as the one answered for. Their other accounts in this clan ride along for the `account:`
 * picker. Null when nobody on this clan's roster has that name.
 */
export async function resolveRosterPlayer(rsn: string, clanId: number): Promise<InvokerIdentity | null> {
  const key = normalizeRsn(rsn);
  if (!key) return null;
  const cols = { id: clanRoster.id, accountId: clanRoster.accountId, rsn: clanRoster.rsn, playerId: clanRoster.playerId };
  const [named] = await db
    .select(cols)
    .from(clanRoster)
    // An event player's seat is not on this clan's roster.
    .where(and(eq(clanRoster.clanId, clanId), isNull(clanRoster.leftAt), eq(clanRoster.rsnNormalized, key), rosterClanSeat()))
    .limit(1);
  if (!named) return null;
  const rows =
    named.playerId != null
      ? await db
          .select(cols)
          .from(clanRoster)
          .where(and(eq(clanRoster.clanId, clanId), isNull(clanRoster.leftAt), eq(clanRoster.playerId, named.playerId), rosterClanSeat()))
      : [named];
  const seen = new Set<number>();
  const accounts = rows
    .filter((m) => !seen.has(m.accountId) && seen.add(m.accountId))
    .map((m) => ({ accountId: m.accountId, rsn: m.rsn }));
  return {
    userId: null,
    displayName: null,
    memberIds: rows.map((m) => m.id),
    accountIds: accounts.map((a) => a.accountId),
    accounts,
    primaryAccountId: named.accountId,
    rsn: named.rsn,
  };
}
