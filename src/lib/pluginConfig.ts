import { notPractice } from '@/lib/practiceScope';
import { parseWeeklyPrizes } from '@/lib/weeklyPrizes';
import { FEEDS_OFF_KEY, parseFeedsOff } from '@/lib/discordFeeds';
import { db } from '@/db';
import { getSetting, getSettingText, getSettingMap } from '@/lib/settings';
import { accounts, clanMemberships, clanStaff, clans, eventCohosts, eventParticipants, eventSignups, events, huntDrops, tiles, users, weeklyCompetitionClans, weeklyCompetitions } from '@/db/schema';
import { weeklyStatus } from '@/lib/weeklyStage';
import { competitionStat } from '@/lib/weeklyMetric';
import { huntLine, huntPets, isRush, parseHunt } from '@/lib/itemHunt';
import { rushRuleLines, type RushRuleRow } from '@/lib/bossRushRules';
import { and, count, eq, inArray, isNull, ne, or } from 'drizzle-orm';
import { inAcceptedCohostClan, invitedToEvent } from '@/lib/eventAccess';
import { BOSSES, FUN_DEATH_MESSAGES, weeklyMetricLabel, COUNTER_TARGETS, metricKeys } from '@/lib/constants';
import { DEFAULT_TIER_BANDS, normalizeTierBands, type TierBand } from '@/lib/tileFilter';
import { bossNotableIds, untradeableUniqueIds } from '@/lib/moments';
import { getItemMapping } from '@/lib/osrsItems';
import { getItemPrices } from '@/lib/itemPrices';
import { clogItemNames } from '@/lib/clogDataset';
import { guaranteedDropsFor, parseGuaranteedOverrides, petFacts, type DropFacts } from '@/lib/dropFacts';
import { ttlMemo } from '@/lib/ttlMemo';
import { DROP_MINIMUMS, storedCaTier, storedDiaryTier, storedQuestTier, type ClanDropSettings } from '@/lib/notifyPrefs';
import { parseClanKinds, type ClanKinds } from '@/lib/notifyKinds';
import { gatesApply, gatesShortLabel, parseGates } from '@/lib/entryGates';
import { clanSeat } from '@/lib/seatScope';
import { streamedEvent } from '@/lib/creatorSpaces';
import { ALWAYS_NOTIFY_LIST_KEY, effectiveAlwaysNotify } from '@/lib/alwaysNotify';
import { parsePrizeCurrency } from '@/lib/competitionGame';

// Shared builders for the plugin's read-bootstrap. These back both the standalone
// /api/plugin/schedule and /api/plugin/active-weekly routes (kept for older jars) and
// the merged GET /api/plugin/config response, so every consumer gets an identical shape.

export interface ScheduleBingo {
  id: number;
  title: string;
  startDate: string;
  /** Null when the event has no end date — it runs until the host ends it. */
  endDate: string | null;
  status: 'active' | 'upcoming';
  boardSize: number | null;
  /** A classic grid's columns when it isn't square (lib/gridDims). Absent = square or hidden. */
  boardCols?: number;
  /** Null until the host reveals the board — how big it is is part of what is hidden. */
  tileCount: number | null;
  /**
   * The LOGGED-IN CHARACTER's place in it: 'entered' (approved / on the board), 'pending' (signed up,
   * awaiting the host), or null (not signed up). Per character, not per person — the same person on
   * their main and their alt sees two different answers, because those are two different entries.
   */
  yourEntry?: 'entered' | 'pending' | null;
  // Lets the plugin pick the right in-game view without a second fetch:
  //   format='tilerace' → race track; format='bingo' + scoringMode='points' → accordion;
  //   format='bingo' + scoringMode='tiles' → square grid.
  format: string;
  scoringMode: string;
  /**
   * Who may join, in a few words ("Subs only (Twitch)", "Discord role: Raiders") when the host gates
   * entry (lib/entryGates gatesShortLabel). Absent on an open event. Old plugins ignore it; the side
   * panel (lib/pluginUi/homeUi) shows it under the event.
   */
  gate?: string;
}

/** A weekly's prize ladder as plain gp amounts, for the panel. */
function weeklyPrizeGp(raw: string | null | undefined): { prizeGp?: number[] } {
  const gp = parseWeeklyPrizes(raw).places.map((p) => p.gp).filter((n) => n > 0);
  return gp.length ? { prizeGp: gp } : {};
}

/** The id behind an item hunt's picture: its first item, or the first pet it counts. */
function huntIconItem(w: { type: string; hunt?: string | null }): { iconItem?: number } {
  if (w.type !== 'hunt') return {};
  const config = parseHunt(w.hunt);
  const id = config?.target === 'pets' ? huntPets(config)[0]?.id : config?.items[0]?.id;
  return id ? { iconItem: id } : {};
}

/** One thing an item hunt is after, for the panel's targets card: who got it first, once someone has. */
export interface HuntPanelItem {
  id: number;
  name: string;
  /** Its points, on a "most points" hunt. */
  pts?: number;
  /** Boss Rush: only each player's first one scores. */
  once?: true;
  /** Boss Rush: only the first player to get one scores it. */
  first?: true;
  /** The first counted drop of it: who, and when. */
  got?: { rsn: string; at: string };
  /** How many counted drops of it in all, when more than one. */
  n?: number;
  /** Its bounty, when it has one: the amounts by place and who has claimed them, in order (lib/itemHunt). */
  bounty?: { amounts: number[]; claimedBy: string[] };
}

/** A hunt's targets, in the order it lists them, with the first counted drop of each. */
/** A Boss Rush's rules for the panel; nothing on any other competition. */
function rushPanelRules(w: { type: string; hunt?: string | null }): { rushRules?: RushRuleRow[] } {
  const config = w.type === 'hunt' ? parseHunt(w.hunt) : null;
  return isRush(config) ? { rushRules: rushRuleLines(config.rush) } : {};
}

async function huntPanelItems(w: { id: number; type: string; hunt?: string | null }): Promise<{ huntItems?: HuntPanelItem[] }> {
  if (w.type !== 'hunt') return {};
  const config = parseHunt(w.hunt);
  if (!config) return {};
  const rows: { id: number; name: string; points?: number; bounty?: number[]; once?: true; first?: true }[] =
    config.target === 'pets' && config.v !== 2 ? huntPets(config) : config.items.map((it) => ({ id: it.id, name: it.name, points: it.points, bounty: it.bounty, once: it.once, first: it.first }));
  // A rush lists its priced drops first, so the cap below never cuts one that scores.
  if (config.rule === 'rush') rows.sort((a, b) => (b.points ?? 0) - (a.points ?? 0));
  if (!rows.length) return {};
  // clan-scope: this competition only -- its id came from the clan's own schedule above.
  const drops = await db
    .select({ itemId: huntDrops.itemId, rsn: huntDrops.rsn, at: huntDrops.occurredAt })
    .from(huntDrops)
    .where(and(eq(huntDrops.competitionId, w.id), eq(huntDrops.status, 'counted')));
  drops.sort((a, b) => a.at.localeCompare(b.at));
  return {
    huntItems: rows.slice(0, 40).map((r) => {
      const mine = drops.filter((d) => d.itemId === r.id);
      return {
        id: r.id,
        name: r.name,
        ...((config.rule === 'points' || config.rule === 'rush') && r.points ? { pts: r.points } : {}),
        ...(r.first ? { first: true as const } : r.once ? { once: true as const } : {}),
        ...(mine[0] ? { got: { rsn: mine[0].rsn, at: mine[0].at } } : {}),
        ...(mine.length > 1 ? { n: mine.length } : {}),
        // The first players to get it, once each, as many as the bounty pays (lib/itemHunt huntBountyClaims).
        ...(r.bounty?.length ? { bounty: { amounts: r.bounty, claimedBy: [...new Set(mine.map((d) => d.rsn))].slice(0, r.bounty.length) } } : {}),
      };
    }),
  };
}

export interface ScheduleWeekly {
  id: number;
  title: string;
  type: string;
  metric: string;
  /** The metric as a person writes it ("Phosani's Nightmare") — see weeklyMetricLabel. */
  metricLabel: string;
  status: string;
  startDate: string;
  endDate: string;
  /** 'solo' | 'teams' | 'clans' — teams/clans add `groups` to the weekly-leaderboard payload. */
  mode?: string;
  /** Set when another clan hosts this clan-vs-clan competition and this clan races in it. */
  hostedBy?: string;
  /** An item hunt (type 'hunt'): the id of the item or pet it hunts, for its picture. */
  iconItem?: number;
  /** An item hunt: everything it is after, and who got each one (the panel's targets card). */
  huntItems?: HuntPanelItem[];
  /** A Boss Rush: its rules, one short row each (lib/bossRushRules rushRuleLines), for the panel's rules card. */
  rushRules?: RushRuleRow[];
  /** Coffer prizes in gp, first place first (lib/weeklyPrizes). Absent when it pays nothing. */
  prizeGp?: number[];
  /** 'hcw': the prizes are paid in Hardcore Worlds gp, from the clan's Hardcore Worlds coffer. Absent = main game gp. */
  prizeCurrency?: 'hcw';
}

export interface PluginSchedule {
  bingos: ScheduleBingo[];
  weeklies: ScheduleWeekly[];
}

const SCHEDULE_CAP = 10;

/**
 * Not over yet: not force-ended, and either no end date (open-ended — runs until the host ends it)
 * or an end still ahead. Requiring an end date here used to drop every open-ended event from the
 * plugin's schedule, live or not.
 */
export function runsPast(e: { endDate: string | null; forceEndedAt: string | null }, nowIso: string): boolean {
  return !e.forceEndedAt && (e.endDate == null || e.endDate > nowIso);
}

/**
 * Active + upcoming bingo events and weekly competitions for ONE clan, sorted by start, capped so
 * we don't ship the whole archive.
 *
 * `clanId` is required, and that is the whole point. Until the multi-clan port this function ran on
 * a deployment that WAS one clan, so `select().from(events)` meant "this clan's events" and read as
 * correct. Afterwards the same line meant every clan on the platform, and since /api/plugin/schedule
 * takes no token, one anonymous request to the apex listed everybody's events and weeklies — under a
 * SCHEDULE_CAP of 10 that another clan's events could push you out of. The lint rule flagged it from
 * the day it was written; it sat in the warning pile.
 *
 * `invited` events are excluded outright: those are addressed to specific people, and a schedule is
 * an advertisement. `clan` events ARE listed, because naming the clan is what this endpoint has
 * always treated as standing to ask, every event in the wild carries the default `clan`, and jars in
 * the field cannot be updated — filtering them out would empty the panel on every installed plugin
 * rather than close a hole. The authenticated caller in /api/plugin/config gets the same list; what
 * a member sees beyond it comes from the event surfaces, which do consult lib/eventAccess.
 */
/**
 * What this caller may know is running.
 *
 * BEING READABLE BY LINK IS NOT BEING ENUMERABLE, and this is the one place that difference bites.
 * canSeeEvent guards ACCESS — somebody pastes a board link into Discord and it opens, which is why
 * `clan` there means "this clan's event" rather than "logged-in only", and why reading it the strict
 * way once 404'd every board for every signed-out visitor.
 *
 * This is DISCOVERY. It answers "what is this clan running", unauthenticated, to anyone who knows
 * the hostname — and it filtered on `invited` alone, so it listed every clan board on the platform
 * to anybody who asked. A stranger holding a link to one board was never an argument for handing
 * them the index.
 *
 * So: `public` is advertised because that is what the word is for, `invited` never is, and `clan`
 * is listed to the clan. Access is unchanged — every one of these boards still opens for anyone
 * holding its link, exactly as before.
 */
/**
 * How long a clan's schedule rows are shared between config polls. Production only: tests (and dev)
 * create or end a board and read the schedule straight back, and should see the query, not a memo.
 */
const SCHEDULE_ROWS_TTL_MS = process.env.NODE_ENV === 'production' ? 15_000 : 0;

export async function buildSchedule(
  clanId: number,
  opts: {
    member?: boolean;
    viewerPlayerId?: number | null;
    /** The character the plugin is logged in as (X-RSN / X-Account-Hash) — for `yourEntry`. */
    viewerRsn?: string | null;
    viewerAccountHash?: string | null;
  } = {},
): Promise<PluginSchedule> {
  const nowIso = new Date().toISOString();

  // This clan's events AND the ones it CO-HOSTS (an accepted seat on another clan's board): a
  // co-host's members play those from their own clan, so their schedule has to list them.
  //
  // The same three reads for every member of the clan, on every config poll — so they are shared
  // for SCHEDULE_ROWS_TTL_MS. Everything that depends on the viewer or on the clock is still worked
  // out below, per request, against `nowIso`; a newly created or edited event shows within the TTL.
  const { cohostedIds, allEvents, allWeeklies } = await ttlMemo(
    `schedule-rows:${clanId}`,
    async () => {
      const cohostedIds = (
        await db
          .select({ eventId: eventCohosts.eventId })
          .from(eventCohosts)
          .where(and(eq(eventCohosts.clanId, clanId), eq(eventCohosts.status, 'accepted')))
      ).map((r) => r.eventId);
      const [allEvents, allWeeklies] = await Promise.all([
        // clan-scope: this clan -- its own events, plus the ones it holds an accepted co-host seat on.
        // Never a practice board (lib/practice): the plugin hears of it as a board, not in the schedule.
        db.select().from(events).where(and(cohostedIds.length ? or(eq(events.clanId, clanId), inArray(events.id, cohostedIds)) : eq(events.clanId, clanId), notPractice())),
        // clan-scope: this clan -- its own weeklies, plus clan-vs-clan ones it accepted an invite into.
        db
          .select()
          .from(weeklyCompetitions)
          .where(
            or(
              eq(weeklyCompetitions.clanId, clanId),
              and(
                eq(weeklyCompetitions.mode, 'clans'),
                inArray(
                  weeklyCompetitions.id,
                  db
                    .select({ id: weeklyCompetitionClans.competitionId })
                    .from(weeklyCompetitionClans)
                    .where(and(eq(weeklyCompetitionClans.clanId, clanId), eq(weeklyCompetitionClans.status, 'accepted'))),
                ),
              ),
            ),
          ),
      ]);
      return { cohostedIds, allEvents, allWeeklies };
    },
    SCHEDULE_ROWS_TTL_MS,
  );
  const cohosted = new Set(cohostedIds);

  const member = opts.member === true;
  // Somebody who is NOT a member here but holds some standing on specific boards — a guest who
  // entered one, a co-host clan's player, someone invited — sees those `clan` boards and no others.
  const viaStanding =
    !member && opts.viewerPlayerId != null
      ? await boardsWithStanding(
          opts.viewerPlayerId,
          allEvents.filter((e) => e.visibility === 'clan' && runsPast(e, nowIso)).map((e) => e.id),
        )
      : new Set<number>();
  const bingoCandidates = allEvents.filter(
    (e) =>
      e.startDate &&
      runsPast(e, nowIso) &&
      // 'invited' is never advertised — the invite is the only way in, for anyone.
      e.visibility !== 'invited' &&
      // `clan` is the DEFAULT, so this is most boards. A member gets the index; a stranger gets
      // whatever the clan deliberately marked public.
      // A co-hosted board is this clan's to play: its members see it like one of their own.
      (member || e.visibility === 'public' || viaStanding.has(e.id)) &&
      (e.clanId === clanId || cohosted.has(e.id)),
  );

  // Tile counts per event in one query — avoids N+1 against the tiles table.
  const tileCountMap = new Map<number, number>();
  if (bingoCandidates.length > 0) {
    const tileCounts = await db
      .select({ eventId: tiles.eventId, count: count() })
      .from(tiles)
      .where(and(inArray(tiles.eventId, bingoCandidates.map((e) => e.id)), isNull(tiles.parentTileId)))
      .groupBy(tiles.eventId);
    for (const row of tileCounts) tileCountMap.set(row.eventId, row.count);
  }

  const entries = await entriesForCharacter(
    opts.viewerPlayerId ?? null,
    opts.viewerRsn ?? null,
    opts.viewerAccountHash ?? null,
    bingoCandidates.map((e) => e.id),
  );

  // Entry gates only bind on streamed events — a creator space's, or a Streaming clan's open to viewers
  // (lib/entryGates gatesApply) — so the host is read for the gated ones alone: usually none, no query.
  const gatedHosts = [...new Set(bingoCandidates.filter((e) => e.entryGates).map((e) => e.clanId))];
  const hostOf = new Map<number, { kind: string; streaming: boolean }>();
  if (gatedHosts.length) {
    // clan-scope: global -- the hosts of events already filtered to this clan's own and co-hosted boards.
    const rows = await db.select({ id: clans.id, kind: clans.kind, streaming: clans.streaming }).from(clans).where(inArray(clans.id, gatedHosts));
    for (const r of rows) hostOf.set(r.id, r);
  }
  const gateOf = (e: (typeof bingoCandidates)[number]): string | null => {
    const gates = e.entryGates ? parseGates(e.entryGates) : null;
    const host = hostOf.get(e.clanId);
    return gatesApply(host?.kind, gates, streamedEvent(host, e)) ? gatesShortLabel(gates) : null;
  };

  const bingos: ScheduleBingo[] = bingoCandidates.map((e) => {
    const gate = gateOf(e);
    return {
      id: e.id,
      title: e.name,
      startDate: e.startDate!,
      // Null on an open-ended event: it runs until the host ends it.
      endDate: e.endDate ?? null,
      status: e.startDate! > nowIso ? 'upcoming' : 'active',
      boardSize: e.tilesRevealed ? e.boardSize : null,
      ...(e.tilesRevealed && e.boardCols != null ? { boardCols: e.boardCols } : {}),
      // Hidden until revealed: the board's size is part of what the host is keeping back.
      tileCount: e.tilesRevealed ? tileCountMap.get(e.id) ?? 0 : null,
      yourEntry: entries ? entries.get(e.id) ?? null : undefined,
      format: e.format,
      scoringMode: e.scoringMode,
      ...(gate ? { gate } : {}),
    };
  });

  // Clan vs clan competitions another clan hosts and this one races in: name the host.
  const foreignHosts = [...new Set(allWeeklies.filter((w) => w.clanId !== clanId).map((w) => w.clanId))];
  const hostNames = new Map(
    foreignHosts.length
      ? (await db.select({ id: clans.id, name: clans.name }).from(clans).where(inArray(clans.id, foreignHosts))).map((h) => [h.id, h.name])
      : [],
  );
  const live = allWeeklies.filter((w) => weeklyStatus(w) !== 'completed');
  const huntItems = new Map(await Promise.all(live.map(async (w) => [w.id, await huntPanelItems(w)] as const)));
  const weeklies: ScheduleWeekly[] = live
    .map((w) => ({
      id: w.id,
      title: w.title,
      type: w.type,
      metric: w.metric,
      // An item hunt reads "Uncut onyx from Zulrah · most by the end" (lib/itemHunt).
      metricLabel: w.type === 'hunt' ? huntLine(parseHunt(w.hunt), w.metric) : weeklyMetricLabel(w.type, w.metric),
      ...huntIconItem(w),
      ...huntItems.get(w.id),
      ...rushPanelRules(w),
      ...weeklyPrizeGp(w.prizes),
      ...(parsePrizeCurrency(w.prizeCurrency) === 'hcw' ? { prizeCurrency: 'hcw' as const } : {}),
      status: weeklyStatus(w),
      startDate: w.startDate,
      endDate: w.endDate,
      mode: w.mode,
      ...(w.clanId !== clanId ? { hostedBy: hostNames.get(w.clanId) ?? 'another clan' } : {}),
    }));

  const sortByStart = (a: { startDate: string }, b: { startDate: string }) =>
    a.startDate.localeCompare(b.startDate);

  bingos.sort(sortByStart);
  weeklies.sort(sortByStart);

  return {
    bingos: bingos.slice(0, SCHEDULE_CAP),
    weeklies: weeklies.slice(0, SCHEDULE_CAP),
  };
}

/**
 * Where ONE CHARACTER stands in each of these events: 'entered' (approved sign-up or a place on the
 * board) or 'pending' (signed up, waiting on the host). Undefined when the character can't be
 * resolved — the field is then omitted rather than claiming "not signed up".
 *
 * The character is the one the plugin is logged in as, matched hash-first then by name, and only
 * among the viewer's OWN characters — a header naming somebody else's RSN resolves to nothing.
 */
async function entriesForCharacter(
  playerId: number | null,
  rsn: string | null,
  accountHash: string | null,
  eventIds: number[],
): Promise<Map<number, 'entered' | 'pending'> | undefined> {
  if (playerId == null || eventIds.length === 0 || (!rsn && !accountHash)) return undefined;
  const mine = await db
    .select({ id: accounts.id, rsnNormalized: accounts.rsnNormalized, accountHash: accounts.accountHash })
    .from(accounts)
    .where(eq(accounts.playerId, playerId));
  const { normalizeRsn } = await import('@/lib/auth');
  const norm = rsn ? normalizeRsn(rsn) : null;
  const account =
    (accountHash ? mine.find((a) => a.accountHash === accountHash) : undefined) ??
    (norm ? mine.find((a) => a.rsnNormalized === norm) : undefined);
  if (!account) return undefined;

  const out = new Map<number, 'entered' | 'pending'>();
  // clan-scope: global -- one character's own sign-ups, on seats in any clan running these events.
  const signups = await db
    .select({ eventId: eventSignups.eventId, status: eventSignups.status })
    .from(eventSignups)
    .innerJoin(clanMemberships, eq(clanMemberships.id, eventSignups.clanMemberId))
    .where(
      and(
        eq(clanMemberships.accountId, account.id),
        inArray(eventSignups.eventId, eventIds),
        ne(eventSignups.status, 'withdrawn'),
        // An event player's seat counts only on its own event.
        or(clanSeat(), eq(clanMemberships.eventId, eventSignups.eventId)),
      ),
    );
  for (const sg of signups) {
    if (sg.status === 'approved') out.set(sg.eventId, 'entered');
    else if (!out.has(sg.eventId)) out.set(sg.eventId, 'pending');
  }
  // On the board without a sign-up row (added by the host or a co-host's roster) is entered too. By the
  // account OR one of its seats: a row written with only `clanMemberId` is still this character, and
  // verifyPluginTokenForEvent already finds it that way — so the board showed the team's plan while
  // this line said "Sign up on the site".
  // clan-scope: global -- this character's own seats, in whichever clan seated it on the board.
  const seatIds = (
    await db.select({ id: clanMemberships.id }).from(clanMemberships).where(eq(clanMemberships.accountId, account.id))
  ).map((r) => r.id);
  // clan-scope: global -- this character's own board entries across clans; the seat join only reads its kind.
  const onBoard = await db
    .select({ eventId: eventParticipants.eventId })
    .from(eventParticipants)
    // The participant's own seat: an event player's seat counts only on its own event.
    .leftJoin(clanMemberships, eq(clanMemberships.id, eventParticipants.clanMemberId))
    .where(
      and(
        inArray(eventParticipants.eventId, eventIds),
        seatIds.length > 0
          ? or(eq(eventParticipants.accountId, account.id), inArray(eventParticipants.clanMemberId, seatIds))
          : eq(eventParticipants.accountId, account.id),
        or(isNull(clanMemberships.id), clanSeat(), eq(clanMemberships.eventId, eventParticipants.eventId)),
      ),
    );
  for (const p of onBoard) out.set(p.eventId, 'entered');
  return out;
}

/**
 * Is this login a MEMBER of the clan for the schedule's purposes, and which person is it?
 *
 * A GUEST SEAT IS NOT MEMBERSHIP. The plugin config handed `member: true` to anyone its token
 * resolved — and a token resolves a guest seat just as happily — so someone who guested in one
 * event was listed every board the clan keeps to itself, each showing "No board to show yet"
 * because the board itself (rightly) had nothing for them. A member-kind seat or a real staff grant
 * is membership; anything less gets public boards plus the ones they have standing on.
 */
export async function pluginScheduleViewer(
  clanId: number,
  userId: number | null | undefined,
): Promise<{ member: boolean; viewerPlayerId: number | null }> {
  if (userId == null) return { member: false, viewerPlayerId: null };
  const [u, staff] = await Promise.all([
    db.query.users.findFirst({ where: eq(users.id, userId), columns: { playerId: true } }),
    db.query.clanStaff.findFirst({
      where: and(eq(clanStaff.clanId, clanId), eq(clanStaff.userId, userId), ne(clanStaff.role, 'member')),
      columns: { id: true },
    }),
  ]);
  const playerId = u?.playerId ?? null;
  if (staff) return { member: true, viewerPlayerId: playerId };
  if (playerId == null) return { member: false, viewerPlayerId: null };
  const [seat] = await db
    .select({ id: clanMemberships.id })
    .from(clanMemberships)
    .innerJoin(accounts, eq(accounts.id, clanMemberships.accountId))
    .where(
      and(
        eq(clanMemberships.clanId, clanId),
        eq(accounts.playerId, playerId),
        eq(clanMemberships.kind, 'member'),
        isNull(clanMemberships.leftAt),
      ),
    )
    .limit(1);
  return { member: !!seat, viewerPlayerId: playerId };
}

/** Of these boards, the ones this person entered, is invited to, or plays through a co-host clan. */
async function boardsWithStanding(playerId: number, eventIds: number[]): Promise<Set<number>> {
  if (eventIds.length === 0) return new Set();
  // clan-scope: global -- the person's own entries, on whichever of their seats they used; the
  // boards asked about are already this clan's.
  const entered = await db
    .select({ eventId: eventSignups.eventId })
    .from(eventSignups)
    .innerJoin(clanMemberships, eq(clanMemberships.id, eventSignups.clanMemberId))
    .innerJoin(accounts, eq(accounts.id, clanMemberships.accountId))
    .where(
      and(
        eq(accounts.playerId, playerId),
        inArray(eventSignups.eventId, eventIds),
        ne(eventSignups.status, 'withdrawn'),
        ne(eventSignups.status, 'rejected'),
        // An event player's seat gives standing only on its own event.
        or(clanSeat(), eq(clanMemberships.eventId, eventSignups.eventId)),
      ),
    );
  const out = new Set(entered.map((r) => r.eventId));
  for (const id of eventIds) {
    if (out.has(id)) continue;
    if ((await inAcceptedCohostClan(id, playerId)) || (await invitedToEvent(id, playerId))) out.add(id);
  }
  return out;
}

export interface ActiveWeekly {
  id: number;
  title: string;
  type: string;
  metric: string;
  metricLabel: string;
  startDate: string;
  endDate: string;
}

// The single live weekly competition in THIS clan (status = 'active'), or null. Mirrors the
// original /api/plugin/active-weekly behavior.
//
// The clan filter matters more here than in the schedule, because this one is not just read: the
// plugin uses it to decide auto-enroll on login. Unfiltered, `findFirst` returned whichever active
// competition the planner happened to reach first ACROSS THE PLATFORM — so a member of a clan with
// no weekly running would be handed another clan's, and pointed at enrolling in it.
export async function getActiveWeekly(clanId: number): Promise<ActiveWeekly | null> {
  // Feeds plugin enrolment and tracking, so the SAFE intersection: recorded 'active' (the cron has
  // activated it and taken baselines) AND still inside its dates. Never promotes an un-activated week.
  const rows = await db.query.weeklyCompetitions.findMany({
    where: and(eq(weeklyCompetitions.clanId, clanId), eq(weeklyCompetitions.status, 'active')),
  });
  const nowMs = Date.now();
  const active = rows.find((w) => weeklyStatus(w, nowMs) === 'active');
  if (!active) return null;
  return {
    id: active.id,
    title: active.title,
    type: active.type,
    metric: active.metric,
    metricLabel: weeklyMetricLabel(active.type, active.metric),
    startDate: active.startDate,
    endDate: active.endDate,
  };
}

export interface ActiveWeeklyMetric {
  id: number;
  type: 'skill' | 'boss' | 'efficiency';
  metric: string;
  startDate: string; // comp start — the elapsed-time anchor for the implausible-gain check
  endDate?: string;
  /** Set on an item hunt: its targets in words. `type` and `metric` are then the stat it shows beside its drops. */
  hunt?: string;
  /** Which game counts, when it isn't the main game alone (lib/competitionGame). */
  countsOn?: string;
}

// EVERY live weekly competition's tracked metric IN THIS CLAN — a SOTW and a BOTW can run at once,
// so this returns all `status='active'` comps (unlike getActiveWeekly's single). Used to (a) tell
// the plugin which skill/boss to push live via trackedKcNames/trackedSkillNames, and (b) credit live
// weekly gains in the plugin-stats ingest.
//
// The ingest was never actually mis-crediting: it looks the participant up by
// (competitionId, clanMemberId), and a seat in one clan is not enrolled in another's competition, so
// a foreign comp fell out at that check. What the missing filter did do is tell every plugin to push
// metrics for whatever every other clan was competing on — which is both a leak of what those clans
// are running and a pile of work nobody asked for.
export async function getActiveWeeklyMetrics(clanId: number): Promise<ActiveWeeklyMetric[]> {
  const all = await db.query.weeklyCompetitions.findMany({
    where: and(eq(weeklyCompetitions.clanId, clanId), eq(weeklyCompetitions.status, 'active')),
  });
  const nowMs = Date.now();
  const rows = all.filter((w) => weeklyStatus(w, nowMs) === 'active');
  // An item hunt reads as the stat it shows beside its drops (kills at the source, or XP), so the
  // plugin pushes that live too; a hunt with no stat has nothing to push and is left out.
  return rows.flatMap((c) => {
    const stat = competitionStat(c);
    return stat ? [{ id: c.id, type: stat.type, metric: stat.metric, startDate: c.startDate, endDate: c.endDate, ...(c.type === 'hunt' ? { hunt: c.metric } : {}), ...(c.countsOn !== 'main' ? { countsOn: c.countsOn } : {}) }] : [];
  });
}

export interface PluginWebhooks {
  // Discord webhook URLs the plugin posts to directly. Null when unset on the site.
  rareDrops: string | null;
  pets: string | null;
  deaths: string | null;
  combatAchievements: string | null;
  levels: string | null;
  quests: string | null;
  diaries: string | null;
  collectionLog: string | null;
  pvpKills: string | null;
  /** Slayer, clues, speedruns, kill counts, BA gambles, the clan's chat patterns (lib/notifyKinds). */
  milestones: string | null;
  clips: string | null;
  /** Seasonal (Leagues) worlds: every notification from one routes here instead of the above. */
  leagues: string | null;
}

/** The plugin channels a clan can point somewhere. Excludes `leagues`, which only ever diverts. */
export const NOTIFY_CHANNELS = [
  'rareDrops',
  'pets',
  'deaths',
  'combatAchievements',
  'levels',
  'quests',
  'diaries',
  'collectionLog',
  'pvpKills',
  'milestones',
  'clips',
] as const;
export type NotifyChannel = (typeof NOTIFY_CHANNELS)[number];

/** One channel becomes one webhook setting: rareDrops → webhook_rare_drops. */
const SETTING_KEY: Record<NotifyChannel | 'leagues', string> = {
  rareDrops: 'webhook_rare_drops',
  pets: 'webhook_pets',
  deaths: 'webhook_deaths',
  combatAchievements: 'webhook_combat_achievements',
  levels: 'webhook_levels',
  quests: 'webhook_quests',
  diaries: 'webhook_diaries',
  collectionLog: 'webhook_collection_log',
  pvpKills: 'webhook_pvp_kills',
  milestones: 'webhook_milestones',
  clips: 'webhook_clips',
  leagues: 'webhook_leagues',
};

/** The base every channel falls back to. Set only this and the whole plugin talks to one channel. */
export const PLUGIN_WEBHOOK_BASE_KEY = 'webhook_plugin_default';

// Where a channel went BEFORE it had a setting of its own.
//
// Levels, quests, diaries and collection-log slots all posted to the combat-achievements channel,
// and pets to rare drops — one hook, five kinds of post. Splitting them without this map would
// silently switch every existing clan's 99s and quest completions off the day they upgraded: their
// combat-achievements hook is set, their `webhook_levels` is not.
//
// So an unset channel asks its old home before giving up. A clan that never touches the new fields
// keeps exactly the behaviour it has; one that fills them in gets the split. Nothing to migrate.
const INHERITS_FROM: Partial<Record<NotifyChannel, NotifyChannel>> = {
  pets: 'rareDrops',
  levels: 'combatAchievements',
  quests: 'combatAchievements',
  diaries: 'combatAchievements',
  collectionLog: 'combatAchievements',
  milestones: 'combatAchievements',
};

export const WEBHOOK_SETTING_KEYS = [
  PLUGIN_WEBHOOK_BASE_KEY,
  ...Object.values(SETTING_KEY),
] as const;

/**
 * Plugin-posted notification destinations, read from the settings key/value table.
 *
 * Each channel resolves in three steps: its OWN hook, then the base hook, then the channel it used
 * to share (see INHERITS_FROM). That makes both setups one field away — a clan that wants
 * everything in #anvil sets the base and stops, a clan that wants nine channels fills nine boxes —
 * and neither has to know the other exists.
 *
 * `leagues` is deliberately outside all of it. It means "divert seasonal posts HERE", so inheriting
 * a base would divert every seasonal post away from the channels the clan just configured, which is
 * the opposite of what setting a base asked for.
 */
export async function getNotificationWebhooks(clanId: number): Promise<PluginWebhooks> {
  const map = await getSettingMap(clanId, [...WEBHOOK_SETTING_KEYS, FEEDS_OFF_KEY]);
  const base = map.get(PLUGIN_WEBHOOK_BASE_KEY) || null;
  const own = (channel: NotifyChannel) => map.get(SETTING_KEY[channel]) || null;
  // Feeds the clan switched off on its Discord page post nowhere, whatever hooks are set.
  const off = parseFeedsOff(map.get(FEEDS_OFF_KEY));

  const resolved = {} as Record<NotifyChannel, string | null>;
  for (const channel of NOTIFY_CHANNELS) {
    const inherited = INHERITS_FROM[channel];
    resolved[channel] = off.has(channel) ? null : own(channel) || base || (inherited ? own(inherited) : null);
  }
  return { ...resolved, leagues: off.has('leagues') ? null : map.get(SETTING_KEY.leagues) || null };
}

// Newline-separated list settings the plugin reads. Edited on Admin → Integrations.
export const FUN_DEATHS_SETTING_KEY = 'fun_death_messages';
export const DEATH_TAUNTS_SETTING_KEY = 'death_taunts';
export const SPOON_TAUNTS_SETTING_KEY = 'spoon_taunts';
export const ALWAYS_NOTIFY_SETTING_KEY = 'always_notify_items';

// Reads a settings value stored as one entry per line, trimmed and blank-filtered.
async function getLineSetting(clanId: number, key: string): Promise<string[]> {
  const value = await getSetting(clanId, key);
  if (!value) return [];
  return value
    .split('\n')
    .map((s) => s.trim())
    .filter((s) => s.length > 0);
}

// Server-managed 1/100 fun-death pool. Admin-editable; falls back to the curated constant when
// the clan hasn't set its own.
export async function getFunDeathMessages(clanId: number): Promise<string[]> {
  const custom = await getLineSetting(clanId, FUN_DEATHS_SETTING_KEY);
  return custom.length ? custom : FUN_DEATH_MESSAGES;
}

// Admin-set reaction lines appended to death / lucky-drop posts. Empty = use the plugin's baked-in
// defaults (the plugin substitutes its own list when these are empty).
export async function getDeathTaunts(clanId: number): Promise<string[]> {
  return getLineSetting(clanId, DEATH_TAUNTS_SETTING_KEY);
}

export async function getSpoonTaunts(clanId: number): Promise<string[]> {
  return getLineSetting(clanId, SPOON_TAUNTS_SETTING_KEY);
}

// The clan's full always-post list (lib/alwaysNotify): its own once an admin edits it, else the
// defaults plus its old extras. Sent whole, so a plugin that has it uses it instead of its baked copy.
export async function getAlwaysNotifyItems(clanId: number): Promise<string[]> {
  const [list, legacy] = await Promise.all([getSetting(clanId, ALWAYS_NOTIFY_LIST_KEY), getSetting(clanId, ALWAYS_NOTIFY_SETTING_KEY)]);
  return effectiveAlwaysNotify(list, legacy);
}

// The always-post list resolved to item ids, so the plugin matches by ID (reliable for untradeables like
// a ToA Cursed phalanx that have no GE value to gate on and only ever matched by a fragile name compare).
let notableIdCache: { ids: number[]; at: number; key: string } | null = null;
const NOTABLE_ID_TTL_MS = 5 * 60_000;

// Substring-resolve the notable name patterns (baked-in + admin) to the set of matching item ids — the same
// `.contains()` semantics the plugin used on names. Cached briefly (the list is essentially static); on an
// item-data outage it degrades to the last good set (or empty), and the plugin's name allowlist still covers.
export async function getAlwaysNotifyItemIds(clanId: number, racedBoss?: string | null): Promise<number[]> {
  // THE BOSS BEING RACED THIS WEEK, whatever its drops are worth.
  //
  // The plugin discards a drop under 100k gp unless something has asked for it by id, which is a
  // sensible floor for a Tuesday and the wrong one during a Boss of the Week: a Kq head is 1-in-128
  // and worth about two thousand, so a KQ week reported the chainbody and silently dropped the head.
  // The site already knows which boss is being raced and which items the collection log calls its
  // own, so it can say so — and because the plugin honours this list by id, no client update is
  // needed for it to start arriving.
  //
  // Added FIRST and unconditionally: these are ids, not name patterns, so they bypass the substring
  // matching below entirely.
  const raced = racedBoss ? metricKeys(racedBoss).flatMap((k) => [...bossNotableIds(k)]) : [];
  const patterns = (await getAlwaysNotifyItems(clanId)).map((s) => s.toLowerCase());
  const key = patterns.join('\u0001');
  if (notableIdCache && notableIdCache.key === key && Date.now() - notableIdCache.at < NOTABLE_ID_TTL_MS) {
    return notableIdCache.ids;
  }
  let items;
  try {
    items = await getItemMapping();
  } catch {
    // Item data is out; the raced boss's ids come from a shipped file and still stand on their own.
    return [...new Set([...raced, ...(notableIdCache?.ids ?? [])])];
  }
  // Untradeable uniques (Araxxor's Noxious pieces, Hydra's heart/fang/eye…): no GE price to clear the
  // value floor, and too common for the rarity floor, so without this they never posted. "Has a GE
  // price" is the tradeable test; with no price data we add none rather than call everything untradeable.
  let untradeable: Set<number> = new Set();
  try {
    const prices = await getItemPrices();
    if (prices.size > 1000) untradeable = untradeableUniqueIds(new Set(prices.keys()));
  } catch {
    // Prices are out: the notable patterns and the raced boss still stand.
  }
  const ids = new Set<number>([...raced, ...untradeable]);
  for (const it of items) {
    const n = it.name.toLowerCase();
    for (const p of patterns) {
      if (p && n.includes(p)) {
        ids.add(it.id);
        break;
      }
    }
  }
  const out = [...ids];
  notableIdCache = { ids: out, at: Date.now(), key };
  return out;
}

// Whether rare-drop posts include the boss/raid kill count the drop landed on. Default on; the
// admin can switch it off from Admin → Integrations. Stored as the string 'off' when disabled.
export const SHOW_KILL_COUNT_SETTING_KEY = 'show_kill_count';

export async function getShowKillCount(clanId: number): Promise<boolean> {
  return (await getSetting(clanId, SHOW_KILL_COUNT_SETTING_KEY)) !== 'off';
}

// What a clan says about drop posts (lib/notifyPrefs ClanDropSettings). Two kinds of control:
//  - DEFAULT for its members: a minimum value (gp) and a rarity (1-in-N) that every member who has not
//    set their own number follows. Unset = Anvil's default (1m, 1/1,000). A member can override.
//  - HARD FLOOR (the older `drop_rarity_floor`): a rarity the clan's channels never go looser than,
//    whatever a member chose. Unset = none.
export const DROP_RARITY_FLOOR_SETTING_KEY = 'drop_rarity_floor';
export const DROP_DEFAULT_VALUE_SETTING_KEY = 'drop_default_value';
export const DROP_DEFAULT_RARITY_SETTING_KEY = 'drop_default_rarity';
/** 'and' = members' drops need the value AND the rarity; anything else = either (the default). */
export const DROP_DEFAULT_MODE_SETTING_KEY = 'drop_default_mode';
/** Rule 2: drops worth at least this post whatever their rarity. Blank = off. */
export const DROP_BIG_VALUE_SETTING_KEY = 'drop_big_value';

/** A stored number as a clamped integer, or null when unset / not positive. */
export const settingNumber = (raw: string | null | undefined, min: number): number | null => {
  const n = Number(raw);
  return Number.isFinite(n) && n > 0 ? Math.max(min, Math.round(n)) : null;
};

/** The clan's hard rarity floor, 0 when it has none. */
export async function getDropRarityFloor(clanId: number): Promise<number> {
  // Never below the platform minimum — a "floor" that loosens the gate would be a trap.
  return settingNumber(await getSetting(clanId, DROP_RARITY_FLOOR_SETTING_KEY), DROP_MINIMUMS.rarity) ?? 0;
}

/** The clan's default thresholds for its members, plus its hard floor. */
/** A clan's defaults for the newer kinds, screenshots and its chat patterns (lib/notifyKinds), as JSON. */
export const NOTIFY_KIND_DEFAULTS_SETTING_KEY = 'notify_kind_defaults';

export async function getClanKindDefaults(clanId: number): Promise<ClanKinds> {
  return parseClanKinds(await getSetting(clanId, NOTIFY_KIND_DEFAULTS_SETTING_KEY));
}

export async function getClanDropDefaults(clanId: number): Promise<ClanDropSettings> {
  const [value, rarity, floor, mode, ca, quests, diaryTier, big] = await Promise.all([
    getSetting(clanId, DROP_DEFAULT_VALUE_SETTING_KEY),
    getSetting(clanId, DROP_DEFAULT_RARITY_SETTING_KEY),
    getSetting(clanId, DROP_RARITY_FLOOR_SETTING_KEY),
    getSetting(clanId, DROP_DEFAULT_MODE_SETTING_KEY),
    getSetting(clanId, 'ca_default_tier'),
    getSetting(clanId, 'quest_default_tier'),
    getSetting(clanId, 'diary_default_tier'),
    getSetting(clanId, DROP_BIG_VALUE_SETTING_KEY),
  ]);
  // The defaults are the clan's own call (1 gp, 1 in 1 if it likes); only the hard floor keeps a minimum.
  return { value: settingNumber(value, 1), rarity: settingNumber(rarity, 1), mode: mode === 'and' ? 'and' : null, big: settingNumber(big, 1), hardFloor: settingNumber(floor, DROP_MINIMUMS.rarity), ca: storedCaTier(ca), quests: storedQuestTier(quests), diaryTier: storedDiaryTier(diaryTier) };
}

// --- Clan naming ----------------------------------------------------------------------------
// Two independent names, because the two jobs are different:
//   clan_name        — the DISPLAY name. What the site, the plugin sidebar, Discord posts and the
//                      other clans call this clan. Free-form; rename at will.
//   clan_ingame_name — the EXACT in-game clan name, used only to gate the plugin's roster sync
//                      (/api/plugin/clan-sync). Blank = UNGATED, so any roster the caller's token
//                      can reach is accepted; creation requires the name so only legacy rows are.
// A clan whose OSRS clan is "Anvl CC" can therefore present itself as "The Anvil" everywhere.
export const CLAN_NAME_SETTING_KEY = 'clan_name';
export const CLAN_INGAME_NAME_SETTING_KEY = 'clan_ingame_name';

// The clan's display name — plugin sidebar (clan filter label + logged-out home card), the web
// home hero, guides, Discord posts.
//
// READS THE COLUMN FIRST, for the same reason getInGameClanName below does, and it was the same
// bug: `createClan` writes clans.name and no setting at all, so every clan made through /clans/new
// resolved to the `fallback` — its own home page said "Anvil" nine times, in its title, its hero and
// its nav. Nothing errored, because a fallback firing looks exactly like a fallback not firing.
//
// The setting is a MIRROR the admin UI keeps in step (see /api/admin/settings), not a second source
// of truth. It stays readable so a clan whose column somehow lags is still named, and migration 0072
// backfilled the column from it wherever the two had already drifted.
export async function getClanDisplayName(clanId: number, fallback = 'Anvil'): Promise<string> {
  const row = await db.query.clans.findFirst({ where: eq(clans.id, clanId), columns: { name: true } });
  if (row?.name?.trim()) return row.name.trim();
  const value = await getSettingText(clanId, CLAN_NAME_SETTING_KEY);
  // No env fallback: CLAN_NAME names the box's own clan, so on a multi-clan instance it would put
  // the operator's clan name on somebody else's site.
  return value || fallback;
}

// The exact in-game clan name the plugin's roster-sync payload must report.
//
// READS THE COLUMN, not the setting. It lived in both, and this read only the setting — so a clan
// created through the newer flow, which writes clans.in_game_name, had no gate at all and would
// accept any roster pushed at it. Migration 0018 folded the setting into the column and this
// follows; the setting is still written by the admin UI and is now a mirror, not the source.
//
// Deliberately does NOT fall back to the display name: once the two are free to drift, gating on
// the display name would reject every sync after a rename.
export async function getInGameClanName(clanId: number): Promise<string | null> {
  const row = await db.query.clans.findFirst({ where: eq(clans.id, clanId), columns: { inGameName: true } });
  if (row?.inGameName?.trim()) return row.inGameName.trim();
  // The settings row remains readable for a clan whose column has not been filled — belt and
  // braces while both exist.
  const value = await getSettingText(clanId, CLAN_INGAME_NAME_SETTING_KEY);
  // Same reason as getClanDisplayName — and worse here, since this value is a GATE: inheriting the
  // operator's in-game name would make this clan accept the operator's roster and reject its own.
  return value || null;
}

// The clan's Discord invite, shown in the nav, on the home page and in the setup guides. Same
// resolution shape as the two names above: settings row, then the provisioner-injected env, then
// nothing (the links hide themselves when unset).
//
// Lives here because three separate call sites had this exact `trim() || env || null` chain inlined.
export const DISCORD_INVITE_SETTING_KEY = 'discord_invite_url';

export async function getDiscordInviteUrl(clanId: number): Promise<string | null> {
  const value = await getSettingText(clanId, DISCORD_INVITE_SETTING_KEY);
  // No env fallback: this is rendered as "Join our Discord" to a clan's own members, so inheriting
  // one would invite them into the operator's server.
  return value || null;
}

// Difficulty-tier bands (points → tier), stored as a JSON array under this key. Admin-editable so
// the bands can be retuned/renamed/added without a web *or* plugin release; served to the plugin
// in /api/plugin/config + /api/plugin/board and used by the web filters. Falls back to the curated
// default when unset or malformed.
export const TIER_BANDS_SETTING_KEY = 'tier_bands';

export async function getTierBands(clanId: number): Promise<TierBand[]> {
  const value = await getSetting(clanId, TIER_BANDS_SETTING_KEY);
  if (!value) return DEFAULT_TIER_BANDS;
  try {
    const bands = normalizeTierBands(JSON.parse(value));
    return bands.length ? bands : DEFAULT_TIER_BANDS;
  } catch {
    return DEFAULT_TIER_BANDS;
  }
}

// Drop facts (lib/dropFacts): which monster a pet really comes from, and which items a source hands
// over on every kill. Assembled here because it is a /config payload like every other setting on
// this page, and because projecting the guaranteed map needs the same item names the always-notify
// list is resolved through. The dataset half is pure and lives in lib/dropFacts.
export const GUARANTEED_DROPS_SETTING_KEY = 'guaranteed_drops';

// Cached per clan: the dataset half is identical everywhere, but the override row is the clan's own,
// so one shared entry would serve one clan's guaranteed-drop edits to every other.
const dropFactsCache = new Map<number, { value: DropFacts; at: number; overrides: string }>();
const DROP_FACTS_TTL_MS = 5 * 60_000;

export async function getDropFacts(clanId: number): Promise<DropFacts> {
  const overrides = (await getSetting(clanId, GUARANTEED_DROPS_SETTING_KEY)) ?? '';
  const hit = dropFactsCache.get(clanId);
  if (hit && hit.overrides === overrides && Date.now() - hit.at < DROP_FACTS_TTL_MS) {
    return hit.value;
  }

  // Names for the items a drop post could be about. The collection log covers most of them; the
  // notable list covers the untradeable oddities it doesn't carry — the DT2 ornament kits and Yama's
  // sigil pieces are exactly that, and exactly what this is for. A mapping outage narrows the map to
  // log items instead of failing the whole config response.
  const names = new Map<number, string>(clogItemNames());
  try {
    const notable = new Set(await getAlwaysNotifyItemIds(clanId));
    if (notable.size > 0) {
      for (const item of await getItemMapping()) {
        if (notable.has(item.id) && !names.has(item.id)) names.set(item.id, item.name);
      }
    }
  } catch {
    // keep going with the catalogue alone
  }

  const value: DropFacts = {
    pets: petFacts(),
    guaranteed: { ...guaranteedDropsFor((id) => names.get(id)), ...parseGuaranteedOverrides(overrides) },
  };
  dropFactsCache.set(clanId, { value, at: Date.now(), overrides });
  return value;
}
// --- Public showcase listing ------------------------------------------------------------------
// Opt-OUT flag for the "Clans on Anvil" page on the Anvil site (anvilosrs.com/clans): when on, the
// unauthenticated GET /api/public/showcase serves this clan's name + a handful of aggregate counts
// so the operator's page can show who actually runs Anvil. Never any member, RSN or Discord data —
// see the route for the exact payload.
//
// Default ON (absent row ⇒ listed), because the page only ever reaches instances the operator hosts.
// Stored as the explicit strings 'on'/'off': the settings PUT folds '' to NULL, which would read back
// as the default.
// Defined in lib/clanListing, beside the predicate that reads it; re-exported here because this
// is where callers already look for it. Imported as well as re-exported — `export ... from` does
// not bind the name locally, and getPublicShowcase below uses it.
import { PUBLIC_SHOWCASE_KEY } from '@/lib/clanListing';
import { showcaseOn } from '@/lib/creatorSpaces';
export { PUBLIC_SHOWCASE_KEY };

export async function getPublicShowcase(clanId: number): Promise<boolean> {
  // Hidden by the platform (/staff/clans) outranks the clan's own switch.
  const row = await db.query.clans.findFirst({ where: eq(clans.id, clanId), columns: { platformHidden: true, kind: true } });
  if (row?.platformHidden) return false;
  // A clan: default (no row) = listed, explicit 'off' opts out. A creator space: only an explicit
  // 'on' ("Advertise on Anvil") lists it — see lib/creatorSpaces.
  return showcaseOn(row?.kind, await getSetting(clanId, PUBLIC_SHOWCASE_KEY));
}

/**
 * Activity names to probe when importing a member's existing personal bests.
 *
 * RuneLite's chat-commands plugin stores each best under `personalbest.<rsprofile>.<activity>`, in
 * the RS-profile config scope. A plugin can read that scope by key but cannot enumerate it — the
 * only listing API reads the main profile — so the import has to know what to ask for. These are
 * the names the game itself uses (lowercased), which is what chat-commands keys on.
 *
 * Raid and party activities also exist as "<name> N players" variants; the plugin appends those
 * rather than us shipping every combination.
 */
export function personalBestActivities(): string[] {
  const names = new Set<string>();
  for (const boss of BOSSES) {
    const label = boss.label.toLowerCase();
    names.add(label);
    // RuneLite files the PB under the name the game prints, which drops the article:
    // "The Whisperer" on the hiscores is stored as "whisperer".
    if (label.startsWith('the ')) names.add(label.slice(4));
    for (const alias of boss.aliases ?? []) names.add(alias.toLowerCase());
  }
  // Awakened DT2 variants keep their own PB, but they aren't on the hiscores so BOSSES has no entry.
  for (const target of COUNTER_TARGETS) {
    if (target.name.toLowerCase().endsWith('(awakened)')) names.add(target.name.toLowerCase());
  }
  // Timed content that isn't a hiscores boss, so it has no BOSSES entry to come from.
  for (const extra of [
    'gauntlet', 'corrupted gauntlet', 'the gauntlet', 'the corrupted gauntlet',
    'fight caves', 'inferno', 'fortis colosseum', 'colosseum',
    'barbarian assault', 'fragment of seren', 'zalcano',
    'agility pyramid', 'ape atoll agility', 'hallowed sepulchre',
    'hallowed sepulchre floor 1', 'hallowed sepulchre floor 2', 'hallowed sepulchre floor 3',
    'hallowed sepulchre floor 4', 'hallowed sepulchre floor 5',
    'guardians of the rift', 'tempoross', 'wintertodt',
  ]) {
    names.add(extra);
  }
  return [...names].sort();
}
