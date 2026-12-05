import { db } from '@/db';
import { clanRoster, clans, completions, eventParticipants, events, tiles, weeklyCompetitions } from '@/db/schema';
import { and, eq, inArray, isNull, ne } from 'drizzle-orm';
import { weeklyStatus } from '@/lib/weeklyStage';
import { boardPointsPool, scoreTeam } from '@/lib/boardScoring';
import { parseEventRules } from '@/lib/eventRules';
import { clansRunningEvents } from '@/lib/coHost';
import { seatsOwnedByAnywhere } from '@/lib/roster';
import { rosterClanSeat } from '@/lib/seatScope';
import { normalizeRsn } from '@/lib/auth';

// THE CLAN SWITCHER, server side.
//
// One token names one person, and a person now holds seats in as many clans as they like — a member
// here, a guest there for one cross-clan board. Every plugin request that names no clan resolves
// through `resolvePluginClan`, which picks ONE of those seats by a documented heuristic (live event,
// then latest start, then newest seat). That guess is almost always right and completely invisible,
// which is the problem: a member playing two boards has no way to see which one they are filing
// drops into, let alone change it.
//
// So the plugin gets the list and does the choosing. `/api/plugin/config` carries both halves:
//
//   activeClan — the clan THIS request actually resolved to, whatever named it (path, host, token).
//                The plugin echoes this slug back as a `/c/<slug>` prefix on everything it does
//                afterwards, so a write is addressed to a clan rather than re-guessed per request.
//   clans[]    — every clan the person could switch to, with enough to render a dropdown row.
//
// Deliberately part of /config rather than an endpoint of its own: the plugin already polls /config
// on a timer, the answer changes about as often as the rest of it, and a second poll would buy
// nothing but a second thing to keep consistent.

/** How many clans a switcher will show. Far past any real membership; bounds the per-clan work below. */
const MAX_SWITCHABLE_CLANS = 20;

export interface PluginClanLive {
  /**
   * Which kind of thing is running — and half of the identity of it.
   *
   * A bingo id and a weekly id come from different tables and collide freely, so a client deduping
   * across clans has to key on the PAIR. Without this, board 5 and Skill of the Week 5 read as the
   * same thing and one of them silently disappears from a merged list.
   */
  kind: 'bingo' | 'weekly';
  /**
   * The id, so a client can tell two clans showing the SAME thing from two things.
   *
   * Co-hosted events belong to every host, so a person seated in two co-hosting clans sees one
   * event twice — under each clan. Deduping on the name would be a guess ("Summer Bingo" is not a
   * rare name); the id is the answer.
   */
  eventId: number;
  eventName: string;
  /** Zero on a weekly: a competition has a leaderboard, not a board to fill. */
  tilesComplete: number;
  tilesTotal: number;
  /** Point Hunt points scoring — the tallies above are points, not tile counts. */
  pointsScored: boolean;
}

export interface PluginClanRow {
  slug: string;
  name: string;
  /** 'member' | 'guest' — the seat's standing, so a dropdown can say which is your home. */
  kind: string;
  /** The most relevant thing running here, or null. Drives the dropdown's second line. */
  live: PluginClanLive | null;
  /**
   * How many things are running here in total — boards this person is on, plus the competition.
   *
   * `live` is one line in a dropdown, so it names ONE of them. Without this a clan running five
   * boards looks exactly like a clan running one, and the one named is an arbitrary pick presented
   * as the whole answer. A client can say "and four more" instead of quietly lying by omission.
   */
  liveCount: number;
  /**
   * A creator space (or a friends host), not a clan. Someone can sit in several clans AND several
   * spaces at once, so the dropdown marks each row; the panel's tab label alone can only describe
   * the one that's open.
   */
  space: boolean;
}

/**
 * Every clan this person can address, newest seat first, with whatever is live in each.
 *
 * Batched rather than looped: the seats come back in one query, the live enrollments across ALL of
 * them in a second, and the board tallies for the handful of clans that have one in a third. A
 * per-clan loop would have been three queries times however many clans somebody has collected, on
 * an endpoint every client polls on a timer.
 */
export async function pluginClansFor(
  userId: number | null | undefined,
  /**
   * The RSN currently logged in, when the caller knows it.
   *
   * Ranking without it sorted by newest seat, which answers a question nobody asked: the clan you
   * joined most recently is rarely the clan the character you are playing belongs to. Somebody whose
   * main is a member of one clan and who guested somewhere last week opened the panel on the guest
   * clan and had to switch every session before they could sync anything.
   */
  currentRsn?: string | null,
): Promise<PluginClanRow[]> {
  if (userId == null) return [];
  const currentNormalized = currentRsn ? normalizeRsn(currentRsn) : null;

  const ownedAnywhere = await seatsOwnedByAnywhere(userId);

  const seats = await db
    .select({
      seatId: clanRoster.id,
      clanId: clanRoster.clanId,
      kind: clanRoster.kind,
      rsnNormalized: clanRoster.rsnNormalized,
      joinedAt: clanRoster.joinedAt,
      slug: clans.slug,
      name: clans.name,
      status: clans.status,
      clanKind: clans.kind,
    })
    .from(clanRoster)
    .innerJoin(clans, eq(clans.id, clanRoster.clanId))
    // Member and guest seats: an event player's seat is no clan to switch to (its one board still
    // reaches the plugin through clanOfPerson and the multi-board fold, lib/pluginBoards).
    .where(and(ownedAnywhere, isNull(clanRoster.leftAt), rosterClanSeat()));

  // A suspended or deleted clan is not somewhere to switch TO — its pages do not answer either, so
  // offering it in a dropdown would hand the member a row that fails when they pick it.
  const usable = seats.filter((s) => s.status === 'active');
  if (usable.length === 0) return [];

  // One row per clan. Somebody can hold several seats in one clan (a main and an alt); the clan is
  // the switchable thing, not the seat, so collapse to the earliest-joined and keep every seat id
  // for the enrollment lookup below.
  const byClan = new Map<number, { row: (typeof usable)[number]; seatIds: number[]; rsns: Set<string> }>();
  for (const s of usable) {
    const found = byClan.get(s.clanId);
    if (found) {
      found.seatIds.push(s.seatId);
      found.rsns.add(s.rsnNormalized);
      // 'member' outranks 'guest' — if either seat is a real membership, this is a home clan.
      if (s.kind === 'member') found.row = { ...found.row, kind: 'member' };
    } else {
      byClan.set(s.clanId, { row: s, seatIds: [s.seatId], rsns: new Set([s.rsnNormalized]) });
    }
  }

  // WHERE THE CHARACTER IN FRONT OF THEM PLAYS, first. Three tiers, because they answer the
  // question in descending order of confidence: this RSN is a MEMBER here, this RSN is seated here
  // at all, and then everything else by recency — which is all the old ordering had.
  const rank = (c: { row: (typeof usable)[number]; seatIds: number[]; rsns: Set<string> }) => {
    if (currentNormalized == null || !c.rsns.has(currentNormalized)) return 2;
    return c.row.kind === 'member' ? 0 : 1;
  };
  const ordered = [...byClan.values()]
    .sort((a, b) => rank(a) - rank(b) || (b.row.joinedAt ?? '').localeCompare(a.row.joinedAt ?? ''))
    .slice(0, MAX_SWITCHABLE_CLANS);

  const allSeatIds = ordered.flatMap((c) => c.seatIds);
  const [live, weeklies] = await Promise.all([
    allSeatIds.length > 0 ? liveBoardsBySeat(allSeatIds) : Promise.resolve(new Map<number, LiveEnrollment[]>()),
    activeWeeklyByClan(ordered.map((c) => c.row.clanId)),
  ]);

  // WHICH CLANS A BOARD IS RUNNING IN — not just the one whose roster the seat sits on.
  //
  // A cross-clan event seats its visitors in the HOST clan, so a co-host's own member holds their
  // enrollment on a guest seat over there. Attributed by seat alone, the board then belonged to the
  // host and the co-host looked idle: the panel addressed the co-host (their clan is theirs, and
  // clanOfPerson prefers it), rendered the co-hosted board as its card, and then listed the SAME
  // board again under "Also live" as the host clan's — one event, twice, contradicting itself on
  // the tally. A co-hosted board belongs to every host; saying so is what lets a client dedupe it.
  const clansOfBoard = await clansRunningEvents([
    ...new Set([...live.values()].flat().map((e) => e.eventId)),
  ]);
  const clanOfSeat = new Map<number, number>(usable.map((s) => [s.seatId, s.clanId]));

  return ordered.map(({ row }) => {
    // Every live board in this clan, deduped: a person with a main and an alt both drafted onto the
    // same board holds it twice, and that is one board, not two.
    const seen = new Set<number>();
    const here = [...live.entries()]
      .flatMap(([seatId, boards]) => boards.map((e) => ({ seatId, e })))
      // Seated here, or hosted here — either makes it this clan's board. Both, because the seat is
      // the only claim on a board whose host clan this person has no seat in at all.
      .filter(
        ({ seatId, e }) =>
          clanOfSeat.get(seatId) === row.clanId || clansOfBoard.get(e.eventId)?.has(row.clanId) === true,
      )
      .map(({ e }) => e)
      .filter((e) => (seen.has(e.eventId) ? false : (seen.add(e.eventId), true)))
      // Same "latest start wins" tie-break the clan resolver uses, so the one named here is the one a
      // request to that clan would actually resolve to.
      .sort((a, b) => (b.startDate ?? '').localeCompare(a.startDate ?? ''));
    const best = here[0];
    // A board first, because that is what "playing" most strongly means and it is the richer thing
    // to show — but a clan running only a SOTW/BOTW is not idle, and reporting it as "nothing live"
    // was simply wrong. Competitions live in their own table, so they are their own kind.
    const weekly = weeklies.get(row.clanId) ?? null;
    return {
      slug: row.slug,
      name: row.name,
      kind: row.kind,
      space: row.clanKind === 'creator' || row.clanKind === 'friends',
      liveCount: here.length + (weekly ? 1 : 0),
      live: best
        ? {
            kind: 'bingo' as const,
            eventId: best.eventId,
            eventName: best.eventName,
            tilesComplete: best.tilesComplete,
            tilesTotal: best.tilesTotal,
            pointsScored: best.pointsScored,
          }
        : weekly
          ? {
              kind: 'weekly' as const,
              eventId: weekly.id,
              eventName: weekly.title,
              // A competition is a leaderboard, not a board to fill. Zeroes here rather than a
              // fabricated fraction, so a client renders standing instead of a progress bar.
              tilesComplete: 0,
              tilesTotal: 0,
              pointsScored: false,
            }
          : null,
    };
  });
}

interface LiveEnrollment extends PluginClanLive {
  startDate: string | null;
}


/**
 * The running SOTW/BOTW in each of these clans, keyed by clan.
 *
 * Clan-wide rather than per-seat, matching what `/config` already reports for the clan the plugin is
 * addressing: a weekly sweeps the roster in, so "is one running here" is the question, not "is this
 * person enrolled". One query for every clan rather than one per clan — this runs on an endpoint
 * every client polls on a timer.
 */
async function activeWeeklyByClan(clanIds: number[]): Promise<Map<number, { id: number; title: string }>> {
  const out = new Map<number, { id: number; title: string }>();
  if (clanIds.length === 0) return out;
  const rows = await db
    .select({ id: weeklyCompetitions.id, clanId: weeklyCompetitions.clanId, title: weeklyCompetitions.title, startDate: weeklyCompetitions.startDate, endDate: weeklyCompetitions.endDate, status: weeklyCompetitions.status })
    .from(weeklyCompetitions)
    .where(and(inArray(weeklyCompetitions.clanId, clanIds), ne(weeklyCompetitions.status, 'completed')));
  const nowMs = Date.now();
  for (const r of rows) {
    if (weeklyStatus(r, nowMs) !== 'active') continue;
    // A clan should have one active competition at a time; if it somehow has two, the first is as
    // good an answer as any and the dropdown row only has space for one.
    if (!out.has(r.clanId)) out.set(r.clanId, { id: r.id, title: r.title });
  }
  return out;
}

/**
 * For each of these seats, the live board it is playing — team progress included.
 *
 * "Live" is the same three conditions the rest of the app uses: drafted onto a team, not force-ended,
 * and inside its start/end window. An event with no start date has not started, so it does not count;
 * that is the same rule `evaluateCompletionGate` applies, and a board that scores nothing should not
 * be reported as the one you are playing.
 */
async function liveBoardsBySeat(seatIds: number[]): Promise<Map<number, LiveEnrollment[]>> {
  // clan-scope: global -- keyed by a SEAT, and a seat belongs to exactly one clan, so the clan rides along with the id.
  const rows = await db
    .select({
      seatId: eventParticipants.clanMemberId,
      teamId: eventParticipants.teamId,
      eventId: events.id,
      eventName: events.name,
      scoringMode: events.scoringMode,
      rules: events.rules,
      startDate: events.startDate,
      endDate: events.endDate,
      forceEndedAt: events.forceEndedAt,
    })
    .from(eventParticipants)
    .innerJoin(events, eq(events.id, eventParticipants.eventId))
    .where(inArray(eventParticipants.clanMemberId, seatIds));

  const now = Date.now();
  const playing = rows.filter(
    (r) =>
      r.seatId != null &&
      r.teamId != null &&
      !r.forceEndedAt &&
      r.startDate != null &&
      Date.parse(r.startDate) <= now &&
      // An open-ended event (no end date) is live until it's ended by hand.
      (r.endDate == null || now <= Date.parse(r.endDate)),
  );
  if (playing.length === 0) return new Map();

  const eventIds = [...new Set(playing.map((r) => r.eventId))];
  const teamIds = [...new Set(playing.map((r) => r.teamId as number))];

  const [tileRows, doneRows] = await Promise.all([
    // Whole rows: lib/boardScoring reads the mission and reveal fields, not only the weight.
    // Every row, combo parts included: lib/boardScoring scores a "Score each piece" combo's parts
    // and drops every other part.
    db.query.tiles.findMany({ where: inArray(tiles.eventId, eventIds) }),
    db
      .select({ teamId: completions.teamId, tileId: completions.tileId, awardedPoints: completions.awardedPoints })
      .from(completions)
      .where(inArray(completions.teamId, teamIds)),
  ]);

  const tilesByEvent = new Map<number, (typeof tileRows)[number][]>();
  for (const t of tileRows) {
    const list = tilesByEvent.get(t.eventId) ?? [];
    list.push(t);
    tilesByEvent.set(t.eventId, list);
  }
  const doneByTeam = new Map<number, (typeof doneRows)[number][]>();
  for (const c of doneRows) {
    const list = doneByTeam.get(c.teamId) ?? [];
    list.push(c);
    doneByTeam.set(c.teamId, list);
  }

  const out = new Map<number, LiveEnrollment[]>();
  for (const r of playing) {
    // Scored through lib/boardScoring, so a dropdown row, the board's own card and the website all
    // quote one fraction: optional tiles out, missions a bonus, a drip board against its whole pool.
    const boardOwn = tilesByEvent.get(r.eventId) ?? [];
    const score = scoreTeam({
      scoringMode: r.scoringMode,
      rules: parseEventRules(r.rules),
      tiles: boardOwn,
      completions: doneByTeam.get(r.teamId as number) ?? [],
      teamId: r.teamId as number,
      boardPointsTotal: boardPointsPool(r.scoringMode, boardOwn),
    });
    const entry: LiveEnrollment = {
      kind: 'bingo',
      eventId: r.eventId,
      eventName: r.eventName,
      startDate: r.startDate,
      tilesComplete: score.boardScore,
      tilesTotal: score.total,
      pointsScored: score.unit === 'pts',
    };
    // EVERY live board this seat is on, not just the freshest. Which one to NAME is a choice the
    // caller makes; how many there are is a fact it cannot recover once we have thrown the rest away.
    const seatId = r.seatId as number;
    const list = out.get(seatId) ?? [];
    list.push(entry);
    out.set(seatId, list);
  }
  return out;
}
