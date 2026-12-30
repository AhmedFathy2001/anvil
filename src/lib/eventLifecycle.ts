import { eventReadsDone, liveAtEnd } from '@/lib/finalReadGate';
import { awardMark, type AwardMark } from '@/lib/recapAward';
import { processGameModes } from '@/lib/gameModes/engine';
import { gameModeEndOrder, modeBonusFor } from '@/lib/gameModes/scores';
import { settleCompeteTiles } from '@/lib/competeSettle';
import { parseStatKeyTimes } from '@/lib/liveStats';
import { parsePluginStats } from '@/lib/pluginStats';
import { isBranchingRoute, roadBlockers, routeEntries } from '@/lib/raceRoutes';
import { placementOf } from '@/lib/teamPlacement';
import { notifyBoardPeople } from '@/lib/pushNotify';
import { db } from '@/db';
import { clanRoster, events, teams, tiles, completions, eventParticipants } from '@/db/schema';
import { eventBoardTiles, eventScoringTiles } from '@/lib/comboSql';
import { notPractice } from '@/lib/practiceScope';
import { eq, and, inArray, isNotNull, isNull, count } from 'drizzle-orm';
import { notifyBoardRevealed, notifyEventStart, notifyEventEnd, notifyEventStartHeld } from '@/lib/discord';
import { autoConfirmEventFees, shouldAutoConfirmOnEventEnd } from '@/lib/feeConfirmations';
import { computeStartReadiness, type StartReadiness } from '@/lib/eventReadiness';
import { autoGeneratePayoutsOnEnd } from '@/lib/payouts';
import { getEventRecap } from '@/lib/eventRecap';
import { writePlayerEventFacts } from '@/lib/playerEventFacts';
import { giveWinnerRolesNow } from '@/lib/earnedRolesDb';
import { processTileReveals } from '@/lib/revealEngine';
import { rebaseEfficiencyCompetitions } from '@/lib/efficiencyRebase';
import { rebuildOldDailyHours } from '@/lib/dailyHoursRebuildDb';
import { processRaceEasing } from '@/lib/raceEaseTick';
import { boardRevealIsDue } from '@/lib/eventBoardReveal';
import { settleLadderMonths } from '@/lib/monthlyChampion';
import { parseEventRules, isTileRevealed, visibleTiles } from '@/lib/eventRules';
import { inModeOrder, scoreTeams, tileFullPoints } from '@/lib/boardScoring';
import { tierBandsForScoring } from '@/lib/scoringBands';
import { raceGraph, rankRaceTeams } from '@/lib/raceRoutes';
import { drawStartLocation } from '@/lib/startProof';
import { runStandingsReveals } from '@/lib/standingsReveal';
import { log } from '@/lib/logger';
import { freezeStartLines, startLinesWaiting } from '@/lib/startLine';
import { startStep } from '@/lib/startHoldRules';
import { postEventRules } from '@/lib/eventRulesPost';
import { runDiscordCleanups } from '@/lib/eventDiscordCleanup';
import { sweepEndedLabSessions } from '@/lib/lab';
import { sweepEndedPracticeBoards } from '@/lib/practice';
import { sweepLabTestDrops } from '@/lib/labSupporter';
import { sweepChatFeed } from '@/lib/chatFeed';
import { sweepClanAchievements } from '@/lib/momentsStore';
import { sweepEventChat, sweepExpiredChatTimeouts } from '@/lib/eventChat';
import { sweepOverdueProofs } from '@/lib/proofFinish';
import { publishShippedReleases } from '@/lib/releases';
import { grantDueReferrals } from '@/lib/referrals';
import { sweepAnvilSupporterRoles } from '@/lib/anvilDiscord';
import { reconcileClanBoostLevels } from '@/lib/clanBoosts';
import { clearPreStartEventActivity } from '@/lib/preStartActivity';
import { track } from '@/lib/analytics';
import { endOfEventFacts, runDailyDigests, runHalfwayReports } from '@/lib/eventDigest';
import { runHourlySnapshots } from '@/lib/eventHourly';
import { runFootprintChecks } from '@/lib/footprintCheck';
import { settleOwnershipClaims } from '@/lib/ownershipClaims';
import { settleOwnershipTransfers } from '@/lib/ownershipTransfers';
import { runSharedWebhookScan } from '@/lib/sharedWebhooks';
import { runClipSweep } from '@/lib/clipFeed';
import { runClipArchiveRetry } from '@/lib/clipArchive';
import { runWeeklyDayRanks } from '@/lib/rankMoves';
import { closeFinishedEventSeats } from '@/lib/eventPlayers';
import { queueWinnerHighlight } from '@/lib/highlights/store';
import { postTerritoryMap } from '@/lib/gameModes/territoryMapPostDb';

// The awards worth celebrating in the Discord end post, most-fun-first — we take the first few of
// these that actually have a winner so the embed stays punchy.
const RECAP_HIGHLIGHT_ORDER = ['mvp', 'over-the-line', 'skull-magnet', 'shortcut-finder', 'last-ship-standing', 'sharpshooter', 'shipwright', 'clutch-survivor', 'biggest-round', 'travelled-furthest', 'longest-hold', 'most-captures', 'last-minute-steal', 'big-baller', 'lottery-winner', 'warmonger', 'speed-demon', 'boss-slayer', 'first-blood', 'photo-finish', 'clue-hunter', 'loot-goblin', 'pker', 'untouchable', 'iron-will'];
const RECAP_HIGHLIGHT_COUNT = 7;

// While an event's scheduled start is HELD (start time reached but the event isn't startable —
// lib/eventReadiness), each cron tick nudges startDate this far ahead of now. Every start-gated
// surface (submissions, plugin event pick, tile-edit locks, countdowns) keys off
// startDate, so pushing the date is the one mutation that consistently holds them ALL closed. Must
// exceed the 1-minute flush-notifications cadence so the date can't lapse between ticks; once the
// blockers clear, the event starts within one tick.
const START_HOLD_MS = 2 * 60 * 1000;

/**
 * STARTING SHOT draw (lib/startProof). Picks the location everyone must be standing at and stamps
 * the moment — which is also the salt every per-player keyword is derived from, so until this row
 * is written there is no keyword in existence for anyone to stage a screenshot against.
 *
 * Guarded by `start_proof_drawn_at IS NULL` in the WHERE, so both start doors (the lifecycle cron
 * and the admin's start-now) can call it unconditionally and only the first one draws. Returns the
 * drawn values either way — a caller that lost the race still gets what to announce. Null when the
 * event doesn't require a starting shot.
 */
export async function drawStartProof(
  event: { id: number; rules: string | null },
): Promise<{ location: string; drawnAt: string; maxSessionMinutes: number } | null> {
  const rules = parseEventRules(event.rules);
  if (!rules.startProof) return null;

  // Coordinates are copied onto the event, not looked up from the pool later: editing the pool
  // mid-event must never move a spot people have already been sent to.
  const spot = drawStartLocation(rules.startProof);
  const drawn = await db
    .update(events)
    .set({
      startProofLocation: spot.label,
      startProofX: spot.x,
      startProofY: spot.y,
      startProofRadius: spot.radius,
      startProofDrawnAt: new Date().toISOString(),
    })
    .where(and(eq(events.id, event.id), isNull(events.startProofDrawnAt)))
    .returning({ location: events.startProofLocation, drawnAt: events.startProofDrawnAt });

  if (drawn.length > 0) {
    log.info('event-lifecycle.start-proof-drawn', { eventId: event.id, location: drawn[0].location });
    return {
      location: drawn[0].location!,
      drawnAt: drawn[0].drawnAt!,
      maxSessionMinutes: rules.startProof.maxSessionMinutes,
    };
  }

  // Already drawn (a retried start, or the other door won) — read back what's on file.
  // clan-scope: global -- takes an entity id whose caller has already settled the clan — the 'one hop, never a copy' rule in lib/eventScope. Every route and page that reaches this is verified scoped.
  const existing = await db
    .select({ location: events.startProofLocation, drawnAt: events.startProofDrawnAt })
    .from(events)
    .where(eq(events.id, event.id));
  const row = existing[0];
  return row?.location && row.drawnAt
    ? { location: row.location, drawnAt: row.drawnAt, maxSessionMinutes: rules.startProof.maxSessionMinutes }
    : null;
}

// Fetch the start-readiness counts for one event and classify them (lib/eventReadiness). Shared by
// the lifecycle cron, the admin start-now action, and the admin Overview banner.
/**
 * Board shape for the start announcement: how many tiles exist, how many are OPEN at that moment
 * (a reveal-policy board starts with most of them hidden), and the points on offer. Shared by both
 * start doors — the scheduled cron start and the admin's start-now — so they post the same thing.
 */
export async function eventBoardSummary(event: {
  id: number;
  scoringMode: string | null;
  rules: string | null;
}): Promise<{ tileCount: number; openTileCount: number; totalPoints: number }> {
  const rules = parseEventRules(event.rules);
  const allRows = await db
    .select({ id: tiles.id, parentTileId: tiles.parentTileId, easeLevel: tiles.easeLevel, tileType: tiles.tileType, comboRule: tiles.comboRule, points: tiles.points, tier: tiles.tier, optional: tiles.optional, revealedAt: tiles.revealedAt, revealAt: tiles.revealAt, closedAt: tiles.closedAt, mission: tiles.mission })
    .from(tiles)
    .where(eventScoringTiles(event.id));
  // Board cells only — a combo's parts (lib/combo) aren't tiles on the board. They are read for the
  // points total: a "Score each piece" combo is worth its pieces plus its set bonus.
  const eventTiles = allRows.filter((t) => t.parentTileId == null);
  const scored = eventTiles.filter((t) => !t.optional);
  return {
    tileCount: scored.length,
    openTileCount: scored.filter((t) => isTileRevealed(rules, t)).length,
    totalPoints: event.scoringMode === 'points'
      ? scored.reduce((sum, t) => sum + tileFullPoints(t, allRows.filter((p) => p.parentTileId === t.id)), 0)
      : 0,
  };
}

/**
 * How many of an event's teams have nobody on them.
 *
 * Its own call rather than part of `getEventStartReadiness`, because it belongs to the soft lane:
 * the readiness result is what HOLDS a scheduled start, and an empty team must never do that.
 */
export async function emptyTeamCount(eventId: number): Promise<number> {
  const rows = await db
    .select({ teamId: teams.id, players: count(eventParticipants.id) })
    .from(teams)
    .leftJoin(eventParticipants, eq(eventParticipants.teamId, teams.id))
    .where(eq(teams.eventId, eventId))
    .groupBy(teams.id);
  return rows.filter((r) => Number(r.players) === 0).length;
}

export async function getEventStartReadiness(eventId: number, draftStatus: string, placement?: string | null): Promise<StartReadiness> {
  const [[teamCount], [assignedCount], [totalCount]] = await Promise.all([
    db.select({ n: count() }).from(teams).where(eq(teams.eventId, eventId)),
    db.select({ n: count() }).from(eventParticipants).where(and(eq(eventParticipants.eventId, eventId), isNotNull(eventParticipants.teamId))),
    db.select({ n: count() }).from(eventParticipants).where(eq(eventParticipants.eventId, eventId)),
  ]);
  return computeStartReadiness({
    draftStatus,
    teamCount: teamCount.n,
    assignedPlayerCount: assignedCount.n,
    totalPlayerCount: totalCount.n,
    placement,
    raceRoadProblems: await raceRoadProblemCount(eventId),
  });
}

/**
 * What is wrong with a branching race's road, counting only the tiles that are ON it: a tile nobody
 * placed is simply not in the race (as it always was), so it never holds a start by itself.
 */
async function raceRoadProblemCount(eventId: number): Promise<number> {
  const rows = await db
    .select({ id: tiles.id, position: tiles.position, raceStep: tiles.raceStep, raceNext: tiles.raceNext, parentTileId: tiles.parentTileId, mission: tiles.mission })
    .from(tiles)
    .where(eq(tiles.eventId, eventId));
  const board = rows.filter((t) => t.parentTileId == null && !t.mission);
  if (!isBranchingRoute(board)) return 0;
  return roadBlockers(routeEntries(board)).length;
}

// Fires the one-time "event started" / "event ended" Discord posts for any event whose
// scheduled start/end time has passed. Both posts are guarded by an atomic flag flip
// (startNotified / endNotified) — only the caller that wins the 0→1 flip sends — so this is
// safe to run from multiple crons and can never double-post.
//
// Run every minute from the flush-notifications cron so scheduled starts/ends are timely.
// (They used to be checked only inside the hourly stats cron, so a start scheduled at, say,
// 3:05 wasn't announced until 4:00 — up to ~an hour late.) The hourly stats cron calls this
// too, purely as a backstop.
export async function processEventLifecycleNotifications(): Promise<void> {
  // clan-scope: global -- the lifecycle tick is cron-driven and spans clans by design.
  // Never a practice board (lib/practice): no start, hold, rules, end, facts, payouts or recap for it.
  // Its posts are latched off at creation too; this keeps it out even if a latch were cleared.
  const allEvents = await db.select().from(events).where(notPractice());
  const now = new Date().toISOString();
  const nowMs = Date.parse(now);

  // Event players' seats close once their event is over (lib/eventPlayers); the rows stay as the
  // record. Best effort: a failure here must not hold up the announcements below.
  await closeFinishedEventSeats(nowMs).catch((error) => log.warn('event-lifecycle.close-event-seats-fail', {}, error));

  // A public board reveal is visibility only. Older ingest paths confused it with the start and may
  // already have left activity behind. While the event has never emitted its start notification,
  // none of that data can be legitimate: clear it before either an early reveal or the real start.
  // Once startNotified flips this never runs again, so rescheduling an event that genuinely ran
  // cannot erase history.
  for (const event of allEvents) {
    if (event.startNotified || event.forceEndedAt) continue;
    try {
      const cleared = await clearPreStartEventActivity(event.id);
      const removed = cleared.completions + cleared.submissions + cleared.moments;
      if (removed > 0) {
        log.warn('event-lifecycle.pre-start-activity-cleared', { eventId: event.id, ...cleared });
      }
    } catch (error) {
      log.warn('event-lifecycle.pre-start-activity-clear-fail', { eventId: event.id }, error);
    }
  }

  // OPTIONAL PRE-START BOARD REVEAL. New boards stay private while they are authored, but a host
  // may choose a public reveal moment before play begins. This flips only the event-level master
  // gate: staged reveal policies and mission tiles keep their own hidden/live state. Conditional on
  // tilesRevealed=0 so overlapping cron ticks cannot do the work twice. With no timestamp there is
  // nothing to do here — both start doors below remain the automatic fallback.
  for (const event of allEvents) {
    if (!boardRevealIsDue(event, nowMs)) continue;
    const revealed = await db
      .update(events)
      .set({ tilesRevealed: 1 })
      .where(and(eq(events.id, event.id), eq(events.tilesRevealed, 0)))
      .returning({ id: events.id });
    if (revealed.length > 0) {
      log.info('event-lifecycle.board-reveal', { eventId: event.id, revealAt: event.tilesRevealAt });
      // `allEvents` was read before this loop. Keep its in-memory row in step so, when reveal and
      // start share the same minute, the start post does not attach the same board image again.
      event.tilesRevealed = 1;
      const revealedTiles = await db.select().from(tiles).where(eventBoardTiles(event.id));
      await notifyBoardRevealed({
        clanId: event.clanId,
        eventId: event.id,
        eventName: event.name,
        startDate: event.startDate,
        revealedAt: now,
        tileCount: visibleTiles(parseEventRules(event.rules), revealedTiles).length,
      }).catch((error) => log.warn('event-lifecycle.board-reveal-post-fail', { eventId: event.id }, error));
    }
  }

  // Events whose start time has passed (or is imminent) but haven't been announced yet.
  for (const event of allEvents) {
    if (!event.startDate || event.startNotified || event.forceEndedAt) continue;
    const dueAt = Date.parse(event.startDate);
    // Only IMMINENT starts are examined — within the hold horizon. Checking (and holding) slightly
    // BEFORE the start moment matters: it means a blocked event's startDate is pushed ahead while
    // it is still in the future, so the date never actually lapses and no startDate-gated surface
    // (submissions, plugin event pick, tile-edit locks, countdowns) ever briefly sees "started".
    if (Number.isNaN(dueAt) || dueAt - Date.now() > START_HOLD_MS) continue;

    // START SAFEGUARD: the clock alone doesn't start an event. If it isn't startable (draft still
    // in progress / no teams assigned — lib/eventReadiness), HOLD the start: keep nudging startDate
    // ahead of now each tick, and warn the Discord bingo channel exactly once (startHoldNotified
    // latch). The event then starts automatically within one tick of the blockers clearing — no
    // admin re-scheduling needed.
    const readiness = await getEventStartReadiness(event.id, event.draftStatus, placementOf(event)).catch(
      (): StartReadiness => ({ ready: true, blockers: [], unassignedPlayerCount: 0 }),
    );
    if (!readiness.ready) {
      const heldUntil = new Date(Date.now() + START_HOLD_MS).toISOString();
      // startNotified re-checked in the WHERE so a concurrent tick that just announced (and a
      // start-now that just fired) can never have its real start date clobbered by a stale hold.
      await db
        .update(events)
        .set({ startDate: heldUntil })
        .where(and(eq(events.id, event.id), eq(events.startNotified, 0)));
      const flipped = await db
        .update(events)
        .set({ startHoldNotified: 1 })
        .where(and(eq(events.id, event.id), eq(events.startHoldNotified, 0)))
        .returning({ id: events.id });
      if (flipped.length > 0) {
        log.warn('event-lifecycle.start-held', { eventId: event.id, blockers: readiness.blockers });
        await notifyEventStartHeld({
          clanId: event.clanId,
          eventId: event.id,
          eventName: event.name,
          scheduledStart: event.startDate,
          blockers: readiness.blockers,
        }).catch(() => {});
      } else {
        log.info('event-lifecycle.start-still-held', { eventId: event.id, blockers: readiness.blockers });
      }
      continue;
    }

    // STARTING STATS: teams are ready, but a start with players whose pre-start reads haven't come
    // back waits for them (lib/startHoldRules): pushed a little ahead each minute, for up to five
    // minutes from when it was first due, so nobody's gains start counting before their line is in.
    // Ready (or done waiting), it starts: at its own time, or now when it was held.
    const stepMs = Date.now();
    const heldFromMs = event.startLinesHeldFrom ? Date.parse(event.startLinesHeldFrom) : null;
    const waiting = await startLinesWaiting(event, stepMs).catch(() => 0);
    const step = startStep({ startMs: dueAt, heldFromMs: Number.isNaN(heldFromMs) ? null : heldFromMs, nowMs: stepMs, waiting });
    if (step.kind === 'early') continue;
    if (step.kind === 'hold') {
      await db
        .update(events)
        .set({ startDate: new Date(step.until).toISOString(), startLinesHeldFrom: new Date(step.heldFrom).toISOString() })
        .where(and(eq(events.id, event.id), eq(events.startNotified, 0)));
      if (heldFromMs == null) log.info('event-lifecycle.start-lines-held', { eventId: event.id, waiting });
      continue;
    }
    if (heldFromMs != null) {
      // Held: it starts now, and the lines are taken at this moment (the freeze below, then every minute).
      const startIso = new Date(step.at).toISOString();
      await db
        .update(events)
        .set({ startDate: startIso, startLinesHeldFrom: null })
        .where(and(eq(events.id, event.id), eq(events.startNotified, 0)));
      event.startDate = startIso;
      event.startLinesHeldFrom = null;
      log.info('event-lifecycle.start-lines-released', { eventId: event.id, heldMs: step.at - heldFromMs, waiting });
    }

    // REVEAL THE BOARD, which start-now has always done and this door never did. A new event is
    // created hidden on purpose, so an event that reached its own start time went live with its
    // tiles still invisible to everyone but staff — the players saw an empty board and the host had
    // to notice and flip it by hand. Both start doors now do the same thing.
    const flipped = await db
      .update(events)
      .set({ startNotified: 1, tilesRevealed: 1 })
      .where(and(eq(events.id, event.id), eq(events.startNotified, 0)))
      .returning({ id: events.id });
    if (flipped.length > 0) {
      log.info('event-lifecycle.start', { eventId: event.id });
      // Start lines at the start, before the post: the minute's freeze ran before this start existed.
      await freezeStartLines().catch(() => null);
      notifyBoardPeople(event.id);
      // No session here — the cron starts it — so the user is recorded as nobody, on purpose.
      track('event.started', { clanId: event.clanId, userId: null, props: { via: 'schedule', format: event.format } });
      // Draw BEFORE announcing so the embed can carry the location players have to be at.
      const startProof = await drawStartProof(event).catch(() => null);
      await notifyEventStart({
          clanId: event.clanId,
        eventId: event.id,
        eventName: event.name,
        startDate: event.startDate,
        endDate: event.endDate,
        format: event.format,
        startProofLocation: startProof?.location ?? null,
        startProofSessionMinutes: startProof?.maxSessionMinutes ?? null,
        boardImageVersion: event.tilesRevealed ? null : now,
        ...(await eventBoardSummary(event)),
      });
      // The rules land right under the start post, in every clan on the board. Behind the same
      // startNotified flip, so they post once.
      if (parseEventRules(event.rules).rulesAtStart) {
        await postEventRules(event.id, event.clanId, { auto: true }).catch((error) =>
          log.warn('event-lifecycle.rules-post-fail', { eventId: event.id }, error),
        );
      }
    }
  }

  // Events whose end time has passed but haven't been announced yet.
  for (const event of allEvents) {
    // Within a minute of the end (this runs every minute): each player's plugin readings as they stood
    // then, for a late final read to give way to (lib/statsSweep settling, lib/finalReadGate).
    if (event.endDate && event.endDate < now && !event.endNotified && !event.endLiveAt) {
      await captureEndLive(event.id, Date.parse(event.endDate)).catch((err) => log.warn('event-lifecycle.end-live-failed', { eventId: event.id }, err));
    }
    if (event.endDate && event.endDate < now && !event.endNotified) {
      // Results wait for every player's hiscores read after the end, credited (lib/statsSweep stamps
      // finalReadsAt), so a last-minute XP or KC tile is on the board before it is announced; plugin
      // or not, the same read. Up to FINAL_READ_WAIT_MS past the end, then it goes out as it stands.
      if (!event.finalReadsAt && !eventReadsDone(await hasAutoStatTiles(event.id), Date.parse(event.endDate), Date.now())) continue;
      const flipped = await db
        .update(events)
        .set({ endNotified: 1 })
        .where(and(eq(events.id, event.id), eq(events.endNotified, 0)))
        .returning({ id: events.id });
      if (flipped.length === 0) continue;
      notifyBoardPeople(event.id);
      // Competitive tiles (lib/competeRules) go to their leaders now, before the final standings are read.
      await settleCompeteTiles(event.id).catch((err) => log.warn('event-lifecycle.compete-settle-failed', { eventId: event.id }, err));

      const eventTeams = await db.select().from(teams).where(eq(teams.eventId, event.id));
      // Every row: a "Score each piece" combo's parts score (lib/boardScoring); the race reads cells.
      const scoringTiles = await db.select().from(tiles).where(eventScoringTiles(event.id));
      const eventTiles = scoringTiles.filter((t) => t.parentTileId == null);
      const eventTileIds = scoringTiles.map((t) => t.id);
      const eventCompletions = eventTileIds.length > 0
        ? await db.select().from(completions).where(inArray(completions.tileId, eventTileIds))
        : [];

      // Points-scoring events tally summed point weights of non-optional tiles;
      // classic events tally raw completed-tile counts. Rule-modified completions (first
      // bonus / decay) score their frozen awardedPoints; reveal-policy events count only
      // tiles that actually went live in the total (never-revealed tiles were never in play).
      const rules = parseEventRules(event.rules);
      let scored = scoreTeams({
        scoringMode: event.scoringMode,
        rules,
        tiles: scoringTiles,
        completions: eventCompletions,
        teams: eventTeams,
        tierBands: await tierBandsForScoring(event.clanId, rules),
        // A game mode's own points: battleship hits and sinks, territory regions held.
        modeBonus: await modeBonusFor(event.id, rules, Date.parse(event.endDate)),
      });
      // An elimination ranks by when each team went out, survivors first (lib/gameModes).
      const modeOrder = await gameModeEndOrder(event.id, rules);
      scored = modeOrder ? inModeOrder(scored, modeOrder) : [...scored].sort((a, b) => b.score - a.score);
      // A tile race ranks by the race's own order (lib/raceRoutes): first to finish an end tile, then
      // steps done, then who got there first — so the end post and the winner clip lead with it.
      if (event.format === 'tilerace') {
        const cellIds = new Set(eventTiles.map((t) => t.id));
        const order = rankRaceTeams(raceGraph(eventTiles), eventTeams, eventCompletions.filter((c) => cellIds.has(c.tileId))).map((s) => s.teamId);
        scored = [...scored].sort((a, b) => order.indexOf(a.teamId) - order.indexOf(b.teamId));
      }
      const totalScore = scored[0]?.total ?? 0;
      const standings = scored.map((s) => ({
        teamName: eventTeams.find((t) => t.id === s.teamId)?.name ?? '',
        // The final post ranks on everything earned, mission bonus included.
        tilesCompleted: s.score,
      }));

      // Fun superlatives for the end post (MVP, biggest drop, most kills, …). Best-effort — a recap
      // hiccup must never block the actual "event ended" announcement.
      let superlatives: (AwardMark & { title: string; winner: string; valueLabel: string })[] | undefined;
      try {
        const recap = await getEventRecap(event.id);
        if (recap && recap.awards.length > 0) {
          const byKey = new Map(recap.awards.map((a) => [a.key, a]));
          superlatives = RECAP_HIGHLIGHT_ORDER.map((k) => byKey.get(k))
            .filter((a): a is NonNullable<typeof a> => !!a)
            .slice(0, RECAP_HIGHLIGHT_COUNT)
            .map((a) => ({ ...awardMark(a), title: a.title, winner: a.winner.name, valueLabel: a.winner.valueLabel }));
        }
      } catch (err) {
        log.warn('event-lifecycle.recap-failed', { eventId: event.id, err: String(err) });
      }

      const facts = await endOfEventFacts(event).catch(() => [] as string[]);

      log.info('event-lifecycle.end', { eventId: event.id });
      // A streamed event's winner is clipped on the host's live channel (lib/highlights). Queued.
      const winner = scored[0] ? eventTeams.find((t) => t.id === scored[0].teamId) : null;
      // A game mode or a race that places its own teams has a winner even when the points are level.
      const placed = !!modeOrder || event.format === 'tilerace';
      const tied = !placed && scored.length > 1 && scored[1].score === scored[0]?.score;
      if (winner && !tied && (scored[0]?.score ?? 0) > 0) queueWinnerHighlight(event.id, winner.id, winner.name, event.name);
      await notifyEventEnd({
          clanId: event.clanId,
        eventId: event.id,
        eventName: event.name,
        standings,
        // In classic mode a tile weighs 1, so the scored total IS the tile count — one number
        // covers both modes, and `unit` says which it is.
        totalTiles: totalScore,
        unit: scored[0]?.unit ?? (event.scoringMode === 'points' ? 'pts' : 'tiles'),
        superlatives,
        facts,
      });
      // Territory war: the final map picture, after the result (lib/gameModes/territoryMapPost). Once,
      // as this whole block runs once per event (the endNotified flip above).
      if (rules.territory) {
        await postTerritoryMap(event, rules.territory, null).catch((err) =>
          log.warn('event-lifecycle.territory-map-failed', { eventId: event.id }, err),
        );
      }

      // Close out fees the treasurer already collected, when the clan opted into that. Off by
      // default — it skips the second-pair-of-eyes confirmation, which is a real trade-off — and it
      // only ever touches fees a mod already marked collected, never unpaid ones. Best-effort: a
      // fee hiccup must not block the end announcement or the payouts below.
      try {
        if (await shouldAutoConfirmOnEventEnd(event.clanId)) {
          const closed = await autoConfirmEventFees(event.id);
          if (closed > 0) log.info('event-lifecycle.fees-auto-confirmed', { eventId: event.id, closed });
        }
      } catch (err) {
        log.warn('event-lifecycle.fee-autoconfirm-failed', { eventId: event.id, err: String(err) });
      }

      // Auto-build the payout rows from the configured prize-per-placement structure and final
      // standings. No-op when no structure is set or payouts already exist. Non-critical.
      await autoGeneratePayoutsOnEnd(event.id).catch(() => {});

      // Materialize the per-person player_event_facts rows (longitudinal profile evidence).
      // Best-effort like the recap — a facts hiccup never blocks the end announcement, and the
      // backfill script can always re-materialize later.
      await writePlayerEventFacts(event.id).catch((err) =>
        log.warn('event-lifecycle.facts-failed', { eventId: event.id, err: String(err) }),
      );
      // Winner roles (lib/earnedRoles) go out now rather than on the next daily role sync.
      await giveWinnerRolesNow(event.clanId, event.id).catch((err) =>
        log.warn('event-lifecycle.winner-roles-failed', { eventId: event.id, err: String(err) }),
      );
    }
  }

  // Mid-event stats posts — the daily digest (every 24h from the start) and the one-off halfway
  // report. After the end loop, so an event that just ended never also gets a digest this tick.
  await runHourlySnapshots().catch((err) => log.warn('event-lifecycle.hourly-failed', { err: String(err) }));
  // Hiscores footprint checks + integrity signals (lib/footprint) — flag-only, off reads already made.
  await runFootprintChecks().catch((err) => log.warn('event-lifecycle.footprint-failed', { err: String(err) }));
  // "This is my account" claims: an objection window that ran out moves the character (lib/ownershipClaims).
  await settleOwnershipClaims(nowMs).catch((err) => log.warn('event-lifecycle.ownership-claims-failed', { err: String(err) }));
  // Clan ownership transfers whose 3-day hold ran out move (or lapse) here (lib/ownershipTransfers).
  await settleOwnershipTransfers(nowMs).catch((err) => log.warn('event-lifecycle.ownership-transfers-failed', { err: String(err) }));
  // The same Discord webhook set up by two clans, raised to staff (lib/sharedWebhooks). Hourly, bounded.
  await runSharedWebhookScan(nowMs).catch((err) => log.warn('event-lifecycle.shared-webhooks-failed', { err: String(err) }));
  // Clips whose Discord message is gone leave every list (lib/clipFeed). Hourly, bounded, and not
  // awaited: it spaces its Discord reads out and must never hold the tick up.
  void runClipSweep(nowMs).catch((err) => log.warn('event-lifecycle.clip-sweep-failed', { err: String(err) }));
  // Clips with no archive copy yet (lib/clipArchive): a few re-sent every ten minutes, never awaited.
  void runClipArchiveRetry(nowMs).catch((err) => log.warn('event-lifecycle.clip-archive-failed', { err: String(err) }));
  await runHalfwayReports().catch((err) => log.warn('event-lifecycle.halfway-failed', { err: String(err) }));
  await runDailyDigests().catch((err) => log.warn('event-lifecycle.digest-failed', { err: String(err) }));
  // Each running weekly's ranks as the UTC day began (lib/rankMoves): once a day, for "▲3 today".
  await runWeeklyDayRanks(nowMs);
  // Hidden standings (lib/standingsReveal): mark curtains that are down, and post the leaderboard
  // once when one comes up mid-event. Before the end loop's next tick can matter, after the digests.
  await runStandingsReveals(nowMs).catch((err) => log.warn('event-lifecycle.standings-reveal-failed', { err: String(err) }));

  // Reveal-policy events: flip due tiles live (scheduled/interval draws) and reconcile the bounty
  // rotation. After the start loop above, so on the tick an event begins the "event started" post
  // lands before its first tile reveal. Never throws past its own catch.
  // Game modes (lib/gameModes): fleets, homes and round schedules at the start, then shots, captures
  // and cuts. Before the reveal engine, so an elimination's round schedule is set the tick it starts.
  await processGameModes(nowMs).catch((err) => log.warn('event-lifecycle.game-modes-failed', { err: String(err) }));
  await processTileReveals().catch(() => {});
  // Running efficiency competitions keep their baselines on today's hours model (lib/efficiencyRebase). Once per process.
  await rebaseEfficiencyCompetitions().catch((err) => log.warn('event-lifecycle.efficiency-rebase-failed', { err: String(err) }));
  // The past days' stored hours, redone under the same model (lib/dailyHoursRebuild). Once a day.
  await rebuildOldDailyHours().catch((err) => log.warn('event-lifecycle.daily-hours-rebuild-failed', { err: String(err) }));
  // Tile races with timed easing (lib/raceEase): open the next step's easier option on the interval.
  await processRaceEasing().catch((err) => log.warn('event-lifecycle.race-ease-failed', { err: String(err) }));

  // A ladder's month ending — crown last month's winner, move the champion role. Rides the ordinary
  // tick rather than its own schedule because it is idempotent on a settled-month key: asking every
  // minute costs one settings read per ladder, and a box that was down at midnight still crowns the
  // month when it comes back.
  await settleLadderMonths().catch((err) => log.warn('event-lifecycle.month-failed', { err: String(err) }));

  // Team channels, team roles and the player role the event's settings say to tidy up once it ends.
  await runDiscordCleanups(nowMs).catch((err) => log.warn('event-lifecycle.discord-cleanup-failed', { err: String(err) }));
  // Lab sessions are scratch boards: deleted a week after they end (lib/lab).
  await sweepEndedLabSessions(new Date(nowMs)).catch((err) => log.warn('event-lifecycle.lab-sweep-failed', { err: String(err) }));
  // Practice boards likewise, a week after they end (lib/practice).
  await sweepEndedPracticeBoards(new Date(nowMs)).catch((err) => log.warn('event-lifecycle.practice-sweep-failed', { err: String(err) }));
  // And the Supporter lab's test drops, on the same week (lib/labSupporter).
  await sweepLabTestDrops(new Date(nowMs)).catch((err) => log.warn('event-lifecycle.lab-drops-sweep-failed', { err: String(err) }));
  // Clan-wide achievements (log slots, diaries, quests, levels, tasks) after 30 days, a batch a tick.
  await sweepClanAchievements(new Date(nowMs)).catch((err) => log.warn('event-lifecycle.achievements-sweep-failed', { err: String(err) }));
  // The chat feed's old dedup keys and lapsed guest presence (lib/chatFeed).
  await sweepChatFeed().catch((err) => log.warn('event-lifecycle.chat-feed-sweep-failed', { err: String(err) }));
  await sweepEventChat();
  // Event chat timeouts that ran out: unlock those players' plugin message boxes (lib/eventChat).
  await sweepExpiredChatTimeouts(nowMs);
  // Credits whose screenshot never came within the minute (lib/proofAfter): reversed, a batch a tick.
  await sweepOverdueProofs(nowMs, 100).catch((err) => log.warn('event-lifecycle.proof-sweep-failed', { err: String(err) }));
  // A release this production build carries that hasn't been announced yet (lib/releases).
  await publishShippedReleases().catch((err) => log.warn('event-lifecycle.release-publish-failed', { err: String(err) }));
  // Invite rewards whose two-week hold is over (lib/referrals).
  await grantDueReferrals().catch((err) => log.warn('event-lifecycle.referral-grant-failed', { err: String(err) }));
  // Anvil Discord supporter roles: hourly, in batches, for terms that ran out and late joiners (lib/anvilDiscord).
  await sweepAnvilSupporterRoles(nowMs).catch((err) => log.warn('event-lifecycle.anvil-roles-sweep-failed', { err: String(err) }));
  // Clan boost levels: hourly, so a drop below a level starts its grace week on time (lib/clanBoosts).
  await reconcileClanBoostLevels(nowMs).catch((err) => log.warn('event-lifecycle.boost-reconcile-failed', { err: String(err) }));
}

/** Does this board have stat tiles the sweep credits (so its end waits on a final read)? */
async function hasAutoStatTiles(eventId: number): Promise<boolean> {
  // clan-scope: global -- one event's own tiles, by its id.
  const rows = await db.select({ id: tiles.id, trackedStat: tiles.trackedStat, statType: tiles.statType, statGoal: tiles.statGoal, off: tiles.autoTrackDisabled }).from(tiles).where(eq(tiles.eventId, eventId));
  return rows.some((t) => t.trackedStat && t.statType && t.statGoal && !t.off);
}

/** Store each player's plugin readings as at the end (event_participants.end_live), once per event. */
async function captureEndLive(eventId: number, endMs: number): Promise<void> {
  // clan-scope: global -- one event's own players, by its id.
  const players = await db
    .select({ id: eventParticipants.id, clanMemberId: eventParticipants.clanMemberId })
    .from(eventParticipants)
    .where(eq(eventParticipants.eventId, eventId));
  const ids = players.map((p) => p.clanMemberId).filter((id): id is number => id != null);
  if (ids.length) {
    // clan-scope: global -- the seats of this event's own players, by id.
    const seats = await db.select({ id: clanRoster.id, live: clanRoster.liveStats, times: clanRoster.liveStatKeyTimes }).from(clanRoster).where(inArray(clanRoster.id, ids));
    const bySeat = new Map(seats.map((s) => [s.id, s]));
    for (const p of players) {
      const seat = p.clanMemberId != null ? bySeat.get(p.clanMemberId) : undefined;
      if (!seat?.live) continue;
      const { atEnd } = liveAtEnd(parsePluginStats(seat.live), parseStatKeyTimes(seat.times), endMs);
      if (Object.keys(atEnd).length) await db.update(eventParticipants).set({ endLive: JSON.stringify(atEnd) }).where(eq(eventParticipants.id, p.id));
    }
  }
  await db.update(events).set({ endLiveAt: new Date().toISOString() }).where(and(eq(events.id, eventId), isNull(events.endLiveAt)));
}
