import { parseStamp } from '@/lib/dbTime';
import { eventTypeRefusal } from '@/lib/eventTypeRollout';
import { formatKeyForBoard } from '@/lib/eventTypeRolloutRules';
import { isGoalsHost } from '@/lib/goalBoardRules';
import { getTeamStandings } from '@/lib/statStandings';
import { eventHasStarted } from '@/lib/completionGate';
import { settleCompeteTiles, unsettleCompeteTiles } from '@/lib/competeSettle';
import { notifyBoardPeople } from '@/lib/pushNotify';
import { MAX_ACCOUNTS_CAP, validAccountLimit } from '@/lib/accountCap';
import { NextResponse } from 'next/server';
import { DEFAULT_NEW_EVENT_PLACEMENT, isTeamPlacement, normaliseTeamCap, normaliseTeamCount, placementOf } from '@/lib/teamPlacement';
import { eventForRequest, readableEventForRequest } from '@/lib/eventScope';
import { requireClan } from '@/lib/clanContext';
import { db } from '@/db';
import { releaseEventTilePools, tileCofferMoney } from '@/lib/coffer';
import { tileDeleteNeedsTreasurer } from '@/lib/challengePrizes';
import { postEventRules } from '@/lib/eventRulesPost';
import { clanAuditLog, hosts, eventSignups, events, tiles, teams, completions } from '@/db/schema';
import { eventBoardTiles } from '@/lib/comboSql';
import { nestParts, withoutParts } from '@/lib/combo';
import { eq, inArray, and, count, not, sql, ne, isNotNull } from 'drizzle-orm';
import { log } from '@/lib/logger';
import { startLinesWaiting, takePreStartReads } from '@/lib/startLine';
import { START_HOLD_STEP_MS } from '@/lib/startHoldRules';
import { writtenTile } from '@/lib/writtenTiles';
import { deleteOwnedFiles, eventMediaUrls } from '@/lib/eventMediaRetention';
import { cleanEventImageUrl } from '@/lib/eventImage';
import { verifyAdmin, verifyEventSettings, verifyUser, verifyTileEditorForEvent } from '@/lib/auth';
import { settingsChangeFor } from '@/lib/eventSettingsAccess';
import { clientEvent } from '@/lib/clientRows';
import { mayChangeStaffHide } from '@/lib/raceHideAheadDb';
import { tilesForViewer } from '@/lib/tilesForViewer';
import { notifyBoardRevealed, notifyEventForceEnd, notifyEventStart } from '@/lib/discord';
import { emptyTeamCount, getEventStartReadiness, eventBoardSummary, drawStartProof } from '@/lib/eventLifecycle';
import { describeStartBlockers, type StartBlockerCode } from '@/lib/eventReadiness';
import { autoGeneratePayoutsOnEnd } from '@/lib/payouts';
import { writePlayerEventFacts } from '@/lib/playerEventFacts';
import { buildDraftBalance, bestBalancingSwap, projectedSpreadPct } from '@/lib/draftBalance';
import { boardActivityKeys, coverageGaps, describeGap } from '@/lib/draftCoverage';
import { parseEventRules, hasRevealPolicy, visibleTiles, validateEventRules, mergeEventRulesPatch } from '@/lib/eventRules';
import { announceNextMission } from '@/lib/revealEngine';
import { clearPreStartEventActivity } from '@/lib/preStartActivity';
import { track } from '@/lib/analytics';
import { standingsScopeForRequest } from '@/lib/standingsAccess';
import { filterToVisibleTeams, standingsHidden } from '@/lib/standingsVisibility';
import { forgetLinkCards } from '@/lib/ogKit';
import { repriceStandardFees } from '@/lib/entryFee';
import { isLiveEvent, meteredPlan } from '@/lib/creatorPlans';
import { PlanLimitError, roomPlanOfEvent } from '@/lib/creatorPlansDb';
import { withHostEventSlot } from '@/lib/friendEvents';
import { refusePractice } from '@/lib/practiceGuard';
import { MAX_BOARD_TILES, gridDims, reshapeGridPositions, storedBoardCols, validateGrid } from '@/lib/gridDims';
import { planResize, type ResizeShape } from '@/lib/boardResize';
import { isPlaceholderTile } from '@/lib/placeholderTile';

export async function GET(
  request: Request,
  { params }: { params: Promise<{ eventId: string }> }
) {
  const { eventId } = await params;
  const id = parseInt(eventId, 10);

  // Whose event is this, and may this caller see it? Ids are global and this one came from the URL.
  if (!(await readableEventForRequest(request, id))) {
    return NextResponse.json({ error: 'Not found' }, { status: 404 });
  }
  const event = await db.query.events.findFirst({
    where: eq(events.id, id),
  });

  if (!event) {
    return NextResponse.json({ error: 'Event not found' }, { status: 404 });
  }

  const allEventTiles = await db.query.tiles.findMany({
    where: eq(tiles.eventId, id),
    orderBy: (tiles, { asc }) => [asc(tiles.position)],
  });

  // Members see only what's revealed: nothing on a board not yet revealed, the policy's subset after
  // (lib/tilesForViewer). Staff keep the full board so admin tooling and previews work.
  const eventTiles = await tilesForViewer(event, allEventTiles);

  const eventTeams = await db.query.teams.findMany({
    where: eq(teams.eventId, id),
  });

  // Get all completions for tiles in this event
  const tileIds = eventTiles.map((t) => t.id);
  let eventCompletions: { id: number; teamId: number; tileId: number; completedAt: string }[] = [];
  if (tileIds.length > 0) {
    eventCompletions = await db.select().from(completions)
      .where(inArray(completions.tileId, tileIds));
  }

  // Strip captain passwords from team data
  const safeTeams = eventTeams.map(({ captainPassword: _, ...rest }) => rest);

  // HIDDEN STANDINGS: teams stay (names and colours aren't progress); completions are cut to the
  // caller's own team(s) unless they're staff or the curtain is up.
  const standingsScope = await standingsScopeForRequest(request, event);

  // A friends event's invite link (lib/friendEvents) stays out of the board read; the host reads it
  // on /host/friends and the event's own admin pages.
  const { inviteToken: _invite, ...eventFields } = event;
  return NextResponse.json({
    ...eventFields,
    // Board cells, each combo carrying its parts (lib/combo); `completions` keeps the parts' too.
    tiles: nestParts(eventTiles),
    // Reveal-policy events: how many tiles the caller can't see yet (0 for staff/classic) —
    // lets boards render "N tiles still hidden" without knowing what they are.
    hiddenTileCount: withoutParts(allEventTiles).length - withoutParts(eventTiles).length,
    teams: safeTeams,
    completions: filterToVisibleTeams(standingsScope, eventCompletions, (c) => c.teamId),
  });
}

/** The race board rules a tile editor may change before the start (see PATCH). */
const EDITOR_RACE_RULES = new Set(['raceBank', 'raceRoad', 'raceHideAhead', 'raceEase', 'raceLifelines']);

export async function PATCH(
  request: Request,
  { params }: { params: Promise<{ eventId: string }> }
) {
  // A practice board (lib/practice) has none of this (lib/practiceGuard).
  const practiceRefused = await refusePractice(params);
  if (practiceRefused) return practiceRefused;
  const clan = await requireClan();
  const isAdmin = await verifyAdmin();
  const { eventId } = await params;
  const id = parseInt(eventId, 10);
  let body = await request.json();
  // A GOALS board (lib/goalBoards) keeps its shape: one player, its character, no sign-ups. Its name,
  // deadline and rules (game modes) change here; who may enter, its type and its teams never do.
  if (isGoalsHost(clan) && body && typeof body === 'object') {
    // Ending it, resuming it and the editing lock are fine; only changing its type is not.
    if (body.action === 'change-mode' || body.action === 'resize') return NextResponse.json({ error: 'A goals board keeps its type.' }, { status: 400 });
    const fixed = ['format', 'scoringMode', 'boardSize', 'boardCols', 'entry', 'entryGates', 'visibility', 'teamPlacement', 'teamFormation', 'teamCount', 'teamCap', 'openToViewers', 'advertised', 'inviteToken', 'signupOpensAt', 'signupDeadline', 'maxAccountsPerPerson'];
    if (fixed.some((k) => k in body)) return NextResponse.json({ error: 'A goals board keeps its one player and no sign-ups.' }, { status: 400 });
  }
  const holdsSettings = !isAdmin && !!(await verifyEventSettings(id));
  if (holdsSettings) {
    // "Can change event settings": a part of this route (lib/eventSettingsAccess).
    const target = await eventForRequest(request, id);
    if (!target) return NextResponse.json({ error: 'Not found' }, { status: 404 });
    const change = settingsChangeFor(body, target, Date.now());
    if (!change.ok) return NextResponse.json({ error: change.error }, { status: 403 });
    body = change.body;
  } else if (!isAdmin) {
    // THE RACE'S OWN BOARD RULES are part of building the board (what happens at a fork, hidden
    // tiles, easier options and lifelines), and the people who build it are its tile editors: the
    // map offered them these switches and this route then refused every one. So an editor of THIS
    // event may change those rules, and nothing else here, until the race starts. From the start on
    // they change what teams are playing under, which stays an admin's call.
    const ruleKeys = body && typeof body === 'object' && body.rules && typeof body.rules === 'object' ? Object.keys(body.rules) : [];
    const raceRulesOnly = Object.keys(body ?? {}).length === 1 && ruleKeys.length > 0 && ruleKeys.every((k) => EDITOR_RACE_RULES.has(k));
    const editor = raceRulesOnly ? await verifyTileEditorForEvent(id, 'edit') : null;
    const target = editor ? await db.query.events.findFirst({ where: eq(events.id, id) }) : null;
    const started = !!target?.startDate && new Date(target.startDate) <= new Date();
    if (!editor || !target || target.format !== 'tilerace' || started) {
      return NextResponse.json({ error: editor && started ? 'Only an admin can change the race rules once it has started.' : 'Unauthorized' }, { status: editor && started ? 403 : 401 });
    }
  }
  // Whose event is this? Ids are global and this one came from the URL.
  if (!(await eventForRequest(request, id))) {
    return NextResponse.json({ error: 'Not found' }, { status: 404 });
  }

  // Handle force-end action
  if (body.action === 'force-end') {
    const event = await db.query.events.findFirst({ where: eq(events.id, id) });
    if (!event) {
      return NextResponse.json({ error: 'Event not found' }, { status: 404 });
    }

    const now = new Date().toISOString();

    // Validate event is active (started, not ended, not already force-ended)
    if (event.forceEndedAt) {
      return NextResponse.json({ error: 'Event is already force-ended' }, { status: 400 });
    }
    if (event.startDate && event.startDate > now) {
      return NextResponse.json({ error: 'Event has not started yet' }, { status: 400 });
    }
    if (event.endDate && event.endDate < now) {
      return NextResponse.json({ error: 'Event has already ended' }, { status: 400 });
    }

    // Save original end date and force-end
    const [updated] = await db
      .update(events)
      .set({
        originalEndDate: event.endDate,
        endDate: now,
        forceEndedAt: now,
        endNotified: 1,
      })
      .where(eq(events.id, id))
      .returning();
    // Competitive tiles (lib/competeRules) go to their leaders before the standings below are read.
    await settleCompeteTiles(id).catch((err) => console.warn('[events] compete settle failed', err));

    // Compute standings for Discord notification
    // Final standings exactly as the payouts below read them (lib/statStandings): bonus points, a
    // game mode's placings and a race's order included.
    const finalStandings = await getTeamStandings(event.id, event.scoringMode ?? 'tiles');

    notifyEventForceEnd({
      clanId: clan.id,
      eventId: event.id,
      eventName: event.name,
      standings: finalStandings.map((t) => ({ teamName: t.name, tilesCompleted: t.score })),
      totalTiles: finalStandings[0]?.total ?? 0,
      unit: finalStandings[0]?.unit === 'pts' ? 'pts' : 'tiles',
    }).catch(() => {});

    // Auto-build payouts from the configured prize structure + final standings (no-op if no
    // structure or payouts already exist). Fire-and-forget — a payout hiccup mustn't fail the end.
    autoGeneratePayoutsOnEnd(event.id).catch((err) => log.warn('events.payouts-failed', { eventId: event.id }, err));

    // Record the result (player_event_facts) before answering, so the page that opens next shows the
    // recorded standings. A failure never undoes the end: "Rebuild results" can write them later.
    await writePlayerEventFacts(event.id).catch((err) => log.warn('events.facts-failed', { eventId: event.id }, err));

    return NextResponse.json(updated);
  }

  // Manually announce the next hidden mission (drops one from the mission pool, by the configured
  // order, and stamps it live + posts to Discord). The interval/scheduled modes do this on the cron.
  if (body.action === 'announce-mission') {
    const event = await db.query.events.findFirst({ where: eq(events.id, id) });
    if (!event) {
      return NextResponse.json({ error: 'Event not found' }, { status: 404 });
    }
    if (!event.tilesRevealed) {
      return NextResponse.json({ error: 'Arm the board (reveal tiles) before announcing missions.' }, { status: 400 });
    }
    const { announced } = await announceNextMission(id);
    if (announced === 0) {
      return NextResponse.json({ error: 'No written missions left to announce. A mission needs a name or a task first.' }, { status: 400 });
    }
    return NextResponse.json({ announced });
  }

  // Post-finish edit lock: 'unlock-editing' re-opens a finished event's content for corrections
  // (teams/players/tiles/completions/submissions mutations start passing lib/eventLock's guard
  // again); 'lock-editing' clears the override so the finished event is read-only once more.
  if (body.action === 'unlock-editing' || body.action === 'lock-editing') {
    const event = await db.query.events.findFirst({ where: eq(events.id, id) });
    if (!event) {
      return NextResponse.json({ error: 'Event not found' }, { status: 404 });
    }
    const [updated] = await db
      .update(events)
      .set({ editUnlockedAt: body.action === 'unlock-editing' ? new Date().toISOString() : null })
      .where(eq(events.id, id))
      .returning();
    return NextResponse.json(updated);
  }

  // Handle resume action
  if (body.action === 'resume') {
    const event = await db.query.events.findFirst({ where: eq(events.id, id) });
    if (!event) {
      return NextResponse.json({ error: 'Event not found' }, { status: 404 });
    }

    if (!event.forceEndedAt) {
      return NextResponse.json({ error: 'Event is not force-ended' }, { status: 400 });
    }

    // Resuming makes it live again (unless its original end has passed meanwhile): on a creator
    // space that runs one event at a time, only when no OTHER event is live — counted and written
    // under the space's lock (lib/creatorPlansDb). A no-op until FREEMIUM_ENFORCED is on.
    //
    // It also takes its players back onto the calendar: refused when that would put more players on
    // at once than the plan allows across events running at the same time (lib/creatorPlans).
    const reopens = isLiveEvent({ startDate: event.startDate, endDate: event.originalEndDate, forceEndedAt: null });
    try {
      const [updated] = await withHostEventSlot(
        clan,
        {
          clanId: clan.id,
          clanPlan: reopens ? meteredPlan(clan) : null,
          exceptEventId: id,
          dates: { eventId: id, roomPlan: await roomPlanOfEvent(id), after: { startDate: event.startDate, endDate: event.originalEndDate, forceEndedAt: null } },
        },
        (tx) =>
          tx
            .update(events)
            .set({
              endDate: event.originalEndDate,
              forceEndedAt: null,
              originalEndDate: null,
              endNotified: 0,
            })
            .where(eq(events.id, id))
            .returning(),
      );
      // Back in play: its competitive tiles are held, not won.
      await unsettleCompeteTiles(id).catch((err) => console.warn('[events] compete unsettle failed', err));
      return NextResponse.json(updated);
    } catch (e) {
      if (e instanceof PlanLimitError) return NextResponse.json({ error: e.message, reason: 'plan' }, { status: 403 });
      throw e;
    }
  }

  // Handle start-now action — kick the bingo off immediately from the admin UI instead of
  // waiting for the scheduled start to be reached by the cron. Sets the start to now, reveals
  // the tiles to members, and announces the start on Discord (exactly once). The end date is
  // left untouched, so the event still ends when it was configured to.
  if (body.action === 'start-now') {
    const event = await db.query.events.findFirst({ where: eq(events.id, id) });
    if (!event) {
      return NextResponse.json({ error: 'Event not found' }, { status: 404 });
    }

    const now = new Date().toISOString();

    if (event.forceEndedAt) {
      return NextResponse.json({ error: 'Event is force-ended. Resume it before starting.' }, { status: 400 });
    }
    // A past end date is still a hard no — the event would start already over.
    if (event.endDate && event.endDate <= now) {
      return NextResponse.json({ error: 'The end date has already passed. Update it before starting.' }, { status: 400 });
    }

    // START SAFEGUARD (lib/eventReadiness): refuse to go live mid-draft / with no teams assigned,
    // and warn about an open-ended run. 409 + the blocker list so the UI can explain; `force: true`
    // is the explicit admin override (the UI re-confirms before sending it). A missing end date is
    // deliberately in this soft lane rather than the hard 400 it used to be — a ladder that cycles
    // monthly is meant to run until it's ended.
    if (body.force !== true) {
      const blockers = await startBlockersOf(event);
      if (blockers.length > 0) {
        return NextResponse.json(
          {
            error: `Check this before starting: ${describeStartBlockers(blockers)}.`,
            blockers,
          },
          { status: 409 },
        );
      }
    }

    // Starting an undated draft makes it live: on a creator space that runs one event at a time,
    // only when no OTHER event is live — counted and written under the space's lock
    // (lib/creatorPlansDb). An event that already had a start date was counted when it got it.
    // Starting early also stretches its window back to now: refused when that newly overlaps other
    // events past the plan's players at once (lib/creatorPlans datesRoomVerdict).
    // A no-op until FREEMIUM_ENFORCED is on.
    let updated: typeof events.$inferSelect;
    try {
      [updated] = await withHostEventSlot(
        clan,
        {
          clanId: clan.id,
          clanPlan: isLiveEvent(event) ? null : meteredPlan(clan),
          exceptEventId: id,
          dates: { eventId: id, roomPlan: await roomPlanOfEvent(id), after: { startDate: now, endDate: event.endDate, forceEndedAt: null } },
        },
        (tx) => tx.update(events).set({ startDate: now, tilesRevealed: 1 }).where(eq(events.id, id)).returning(),
      );
    } catch (e) {
      if (e instanceof PlanLimitError) return NextResponse.json({ error: e.message, reason: 'plan' }, { status: 403 });
      throw e;
    }

    // Starting stats first (lib/startHoldRules): players whose hiscores haven't been read yet hold the
    // start, and the lifecycle tick starts it the minute they are in (five minutes at most). Read
    // them now rather than at the next tick.
    const waiting = await startLinesWaiting(updated, Date.now()).catch(() => 0);
    if (waiting > 0 && !updated.startNotified) {
      const heldNow = Date.now();
      [updated] = await db
        .update(events)
        .set({ startDate: new Date(heldNow + START_HOLD_STEP_MS).toISOString(), startLinesHeldFrom: new Date(heldNow).toISOString() })
        .where(and(eq(events.id, id), eq(events.startNotified, 0)))
        .returning();
      void takePreStartReads().catch(() => {});
      log.info('events.start-now-held', { eventId: id, waiting });
      return NextResponse.json({ ...updated, startHeldFor: waiting });
    }

    // Flip startNotified atomically — only the request that wins the flip sends the Discord embed,
    // so a retried start-now (or the cron reaching the start time) can't double-post it.
    const flipped = await db
      .update(events)
      .set({ startNotified: 1 })
      .where(and(eq(events.id, id), eq(events.startNotified, 0)))
      .returning({ id: events.id });

    if (flipped.length > 0) {
      notifyBoardPeople(id);
      track('event.started', { clanId: updated.clanId, props: { via: 'start-now', format: updated.format } });
      // Starting shot (lib/startProof): draw the location now, before the announcement that carries it.
      const startProof = await drawStartProof(updated).catch(() => null);
      notifyEventStart({
        clanId: clan.id,
        eventId: updated.id,
        eventName: updated.name,
        startDate: updated.startDate!,
        endDate: updated.endDate,
        format: updated.format,
        startProofLocation: startProof?.location ?? null,
        startProofSessionMinutes: startProof?.maxSessionMinutes ?? null,
        boardImageVersion: event.tilesRevealed ? null : now,
        ...(await eventBoardSummary(updated)),
      })
        // The rules land right under the start post, in every clan on the board (lib/eventRulesPost).
        .then(() => (parseEventRules(updated.rules).rulesAtStart ? postEventRules(updated.id, updated.clanId, { auto: true }) : null))
        .catch(() => {});
    }

    // Balance advisory (never a blocker — lopsided teams can be a deliberate social choice): if
    // the projected strength spread is wide, say so and hand back the single swap that would
    // shrink it most. Best-effort; a profile hiccup never delays the start we just performed.
    let balanceWarning: { spreadPct: number; message: string; suggestedSwap: unknown; coverage: string[] } | null = null;
    try {
      const eventTeams = await db.select({ id: teams.id, name: teams.name }).from(teams).where(eq(teams.eventId, id));
      if (eventTeams.length >= 2) {
        const balance = await buildDraftBalance(clan.id, id);
        const teamIds = eventTeams.map((t) => t.id);
        const spreadPct = projectedSpreadPct(balance, teamIds);
        // Hard content on THIS board that a team has nobody for — level bars can hide it.
        const boardTiles = await db
          .select({ trackedStat: tiles.trackedStat, timedActivity: tiles.timedActivity, sourceNpcs: tiles.sourceNpcs })
          .from(tiles)
          .where(eq(tiles.eventId, id));
        const nameOf = new Map(eventTeams.map((t) => [t.id, t.name]));
        const coverage = coverageGaps(balance.profiles, teamIds, boardActivityKeys(boardTiles)).map((g) =>
          describeGap(g, (tid) => nameOf.get(tid) ?? 'A team'),
        );
        if (spreadPct >= 25 || coverage.length) {
          const swap = spreadPct >= 25 ? bestBalancingSwap(balance, teamIds) : null;
          balanceWarning = {
            spreadPct,
            message:
              (spreadPct >= 25 ? `Projected team strength is ${spreadPct}% apart top-to-bottom.` : '') +
              (swap
                ? ` Swapping ${swap.give} and ${swap.take} would bring it to ~${swap.spreadAfterPct}%.`
                : '') +
              (coverage.length ? ` ${coverage.slice(0, 3).join(' ')}` : ''),
            suggestedSwap: swap,
            coverage,
          };
        }
      }
    } catch {
      /* advisory only */
    }

    return NextResponse.json({ ...updated, balanceWarning });
  }

  // Resize the board before it starts, keeping its type and every tile's config (lib/boardResize).
  // change-mode rebuilds the tiles blank; this only moves cells. A classic grid keeps each tile at
  // its row and column; a list board (points, race, ladder) grows or shrinks at the end. Written tiles
  // never fall off: the resize is refused and names them. Body: { boardSize, boardCols? }.
  if (body.action === 'resize') {
    const event = await db.query.events.findFirst({ where: eq(events.id, id) });
    if (!event) {
      return NextResponse.json({ error: 'Event not found' }, { status: 404 });
    }
    const now = new Date().toISOString();
    const started = !!event.startDate && event.startDate <= now;
    if (started || event.forceEndedAt) {
      return NextResponse.json({ error: 'Cannot resize the board of an event that has already started.' }, { status: 400 });
    }
    const { boardSize } = body;
    const isClassicGrid = (event.format ?? 'bingo') === 'bingo' && (event.scoringMode ?? 'tiles') === 'tiles';
    let shape: ResizeShape;
    let storedCols: number | null = null;
    if (isClassicGrid) {
      const grid = validateGrid(boardSize, body.boardCols);
      if (!grid.ok) return NextResponse.json({ error: grid.error }, { status: 400 });
      storedCols = storedBoardCols(grid.dims.cols, grid.dims.rows);
      shape = { kind: 'grid', from: gridDims(event), to: grid.dims };
    } else {
      if (body.boardCols != null) {
        return NextResponse.json({ error: 'Only a classic grid has columns.' }, { status: 400 });
      }
      if (!Number.isInteger(boardSize) || boardSize < 1) {
        return NextResponse.json({ error: 'boardSize must be a positive integer' }, { status: 400 });
      }
      if (boardSize > MAX_BOARD_TILES) {
        return NextResponse.json({ error: `Events are capped at ${MAX_BOARD_TILES} tiles.` }, { status: 400 });
      }
      shape = { kind: 'list', from: event.boardSize, to: boardSize };
    }

    const result = await db.transaction(async (tx) => {
      const boardRows = await tx
        .select({ id: tiles.id, position: tiles.position, label: tiles.label, tileType: tiles.tileType, trackedStat: tiles.trackedStat, mission: tiles.mission })
        .from(tiles)
        .where(eventBoardTiles(id));
      const plan = planResize(
        shape,
        boardRows.map((t) => ({ id: t.id, position: t.position, label: t.label, mission: !!t.mission, placeholder: isPlaceholderTile(t) })),
      );
      // A blank tile with coffer money on it (a prize hold, an award) counts as written: money only
      // moves by a treasurer's hand, so the resize leaves it alone and says so.
      const byId = new Map(boardRows.map((t) => [t.id, t]));
      const blocked = [...plan.blocked];
      for (const tileId of plan.deletes) {
        if (tileDeleteNeedsTreasurer(await tileCofferMoney(tileId))) {
          const t = byId.get(tileId)!;
          blocked.push({ id: t.id, label: t.label, position: t.position });
        }
      }
      if (blocked.length > 0) return { blocked: blocked.sort((a, b) => a.position - b.position), row: null };
      if (plan.deletes.length > 0) {
        // Blank tiles only; their child rows go by the parent's cascade.
        await tx.delete(tiles).where(and(eq(tiles.eventId, id), inArray(tiles.id, plan.deletes)));
        // A race route's links to them go too (lib/raceRoutes), as when a tile is removed by hand.
        for (const gone of plan.deletes) {
          await tx
            .update(tiles)
            .set({ raceNext: sql`(SELECT COALESCE(jsonb_agg(x), '[]'::jsonb) FROM jsonb_array_elements(${tiles.raceNext}) x WHERE x <> to_jsonb(${gone}::int))` })
            .where(and(eq(tiles.eventId, id), sql`${tiles.raceNext} @> to_jsonb(${gone}::int)`));
        }
      }
      for (const m of plan.moves) {
        await tx.update(tiles).set({ position: m.position }).where(and(eq(tiles.eventId, id), eq(tiles.id, m.id)));
        // A combo's parts and a race tile's easier options share their parent's position.
        await tx.update(tiles).set({ position: m.position }).where(and(eq(tiles.eventId, id), eq(tiles.parentTileId, m.id)));
      }
      if (plan.creates.length > 0) {
        await tx.insert(tiles).values(plan.creates.map((p) => ({ eventId: id, position: p, label: `Tile ${p + 1}` })));
      }
      const [row] = await tx
        .update(events)
        .set({ boardSize, boardCols: isClassicGrid ? storedCols : null })
        .where(eq(events.id, id))
        .returning();
      return { blocked: null, row };
    });
    if (result.blocked) {
      const names = result.blocked.slice(0, 8).map((t) => t.label);
      const more = result.blocked.length > names.length ? ` and ${result.blocked.length - names.length} more` : '';
      return NextResponse.json(
        {
          error: `That size would remove tiles you have already written: ${names.join(', ')}${more}. Clear or move them first.`,
          blocked: result.blocked,
        },
        { status: 400 },
      );
    }
    return NextResponse.json(result.row);
  }

  // Handle change-mode action — switch the event's base type (classic / leagues / race)
  // before it starts. Each type redefines the board shape and tile count, so we wipe the
  // existing tiles and regenerate a fresh placeholder set (label + icon carried over by
  // position where they overlap; per-tile config like points/type resets). Gated to
  // not-yet-started events so we never reshape a board out from under live participants.
  if (body.action === 'change-mode') {
    const event = await db.query.events.findFirst({ where: eq(events.id, id) });
    if (!event) {
      return NextResponse.json({ error: 'Event not found' }, { status: 404 });
    }

    const now = new Date().toISOString();
    const started = !!event.startDate && event.startDate <= now;
    if (started || event.forceEndedAt) {
      return NextResponse.json(
        { error: 'Cannot change the type of an event that has already started.' },
        { status: 400 },
      );
    }

    const { format, scoringMode, boardSize } = body;
    if (format !== 'bingo' && format !== 'tilerace' && format !== 'ladder') {
      return NextResponse.json({ error: "format must be 'bingo', 'tilerace' or 'ladder'" }, { status: 400 });
    }
    if (scoringMode !== 'tiles' && scoringMode !== 'points') {
      return NextResponse.json({ error: "scoringMode must be 'tiles' or 'points'" }, { status: 400 });
    }
    // A tile race is always scored by furthest tile reached; a ladder is always points-scored.
    const resolvedScoringMode = format === 'tilerace' ? 'tiles' : format === 'ladder' ? 'points' : scoringMode;

    // Rules preset travels with the type change (reveal policies carry over; classic types clear it).
    // Same validation + shape constraint as create — reveal policies ride points-bingo or ladder.
    const rulesResult = validateEventRules(body.rules);
    if ('error' in rulesResult) {
      return NextResponse.json({ error: rulesResult.error }, { status: 400 });
    }
    const resolvedRules = rulesResult.rules;
    // Switching into an event type staff are still trying on a few clans (lib/eventTypeRollout).
    {
      const target = formatKeyForBoard({ format, scoringMode: resolvedScoringMode, rules: resolvedRules, teamPlacement: event.teamPlacement });
      const current = formatKeyForBoard({ format: event.format, scoringMode: event.scoringMode, rules: event.rules, teamPlacement: event.teamPlacement });
      const refused = target !== current ? await eventTypeRefusal(target, event.clanId) : null;
      if (refused) return NextResponse.json({ error: refused }, { status: 403 });
    }
    {
      const before = parseEventRules(event.rules).raceHideAhead;
      const after = parseEventRules(resolvedRules).raceHideAhead;
      if (before !== after && (before === 'staff' || after === 'staff') && !(await mayChangeStaffHide(await verifyUser()))) {
        return NextResponse.json({ error: 'Only the clan owner can change whether event staff see hidden tiles.' }, { status: 403 });
      }
    }
    const allowsReveal = (format === 'bingo' && resolvedScoringMode === 'points') || format === 'ladder';
    if (resolvedRules && hasRevealPolicy(parseEventRules(resolvedRules)) && !allowsReveal) {
      return NextResponse.json(
        { error: 'Reveal policies require the points-scored bingo or ladder format.' },
        { status: 400 },
      );
    }
    if (!Number.isInteger(boardSize) || boardSize < 1) {
      return NextResponse.json({ error: 'boardSize must be a positive integer' }, { status: 400 });
    }
    // A classic grid is cols × rows (lib/gridDims): boardSize is the rows, optional boardCols the
    // columns (absent = square). Every shape is capped at MAX_BOARD_TILES tiles.
    const isClassicGrid = format === 'bingo' && resolvedScoringMode === 'tiles';
    let storedCols: number | null = null;
    let expectedTiles: number;
    if (isClassicGrid) {
      const grid = validateGrid(boardSize, body.boardCols);
      if (!grid.ok) return NextResponse.json({ error: grid.error }, { status: 400 });
      storedCols = storedBoardCols(grid.dims.cols, grid.dims.rows);
      expectedTiles = grid.dims.cols * grid.dims.rows;
    } else {
      if (boardSize > MAX_BOARD_TILES) {
        return NextResponse.json({ error: `Events are capped at ${MAX_BOARD_TILES} tiles.` }, { status: 400 });
      }
      expectedTiles = boardSize;
    }
    // Grid to grid keeps each label at its row and column; otherwise by position, as before.
    const wasClassicGrid = (event.format ?? 'bingo') === 'bingo' && (event.scoringMode ?? 'tiles') === 'tiles';
    const fromCell =
      isClassicGrid && wasClassicGrid
        ? reshapeGridPositions(gridDims(event), gridDims({ boardSize, boardCols: storedCols }))
        : null;

    const updated = await db.transaction(async (tx) => {
      // The tiles are rebuilt blank: their prize holds go back to the coffer, with the rebuild or not at all.
      await releaseEventTilePools(id, null, tx);
      const oldTiles = await tx
        .select({ position: tiles.position, label: tiles.label, icon: tiles.icon })
        .from(tiles)
        // Board cells only: a combo's parts share its position (and go with it below).
        .where(eventBoardTiles(id));
      const byPosition = new Map(oldTiles.map((t) => [t.position, t]));
      await tx.delete(tiles).where(eq(tiles.eventId, id));
      const tileValues = Array.from({ length: expectedTiles }, (_, i) => {
        const from = fromCell ? fromCell.get(i) : i;
        const old = from === undefined ? undefined : byPosition.get(from);
        return {
          eventId: id,
          position: i,
          label: old?.label ?? `Tile ${i + 1}`,
          icon: old?.icon ?? null,
        };
      });
      await tx.insert(tiles).values(tileValues);
      const [row] = await tx
        .update(events)
        .set({
          format,
          scoringMode: resolvedScoringMode,
          boardSize,
          boardCols: storedCols,
          rules: resolvedRules,
          // A ladder ranks each player on their own spot, so sign-ups get one; leaving it goes back to
          // teams. A clan against clan event keeps its team per clan.
          ...(event.teamFormation !== 'per_clan' && (format === 'ladder') !== (event.format === 'ladder')
            ? { teamPlacement: format === 'ladder' ? 'solo' : DEFAULT_NEW_EVENT_PLACEMENT }
            : {}),
        })
        .where(eq(events.id, id))
        .returning();
      return row;
    });

    return NextResponse.json(updated);
  }

  // Default: update dates and/or sign-up config
  const updates: Record<string, unknown> = {};
  // Rename the event in place. Trim and require a non-empty name (mirrors create); cap length so an
  // overlong title can't break Discord embeds / board headers. Editable at any point in the lifecycle.
  if ('name' in body) {
    const name = typeof body.name === 'string' ? body.name.trim() : '';
    if (!name) {
      return NextResponse.json({ error: 'name must be a non-empty string' }, { status: 400 });
    }
    if (name.length > 100) {
      return NextResponse.json({ error: 'name must be 100 characters or fewer' }, { status: 400 });
    }
    updates.name = name;
  }
  // The event's icon and banner (lib/eventImage). Only our own uploads; null/'' clears.
  for (const field of ['iconUrl', 'bannerUrl'] as const) {
    if (!(field in body)) continue;
    const cleaned = cleanEventImageUrl(body[field]);
    if (!cleaned.ok) return NextResponse.json({ error: cleaned.error }, { status: 400 });
    updates[field] = cleaned.value;
  }
  // Banner focus, 0 (top) – 100 (bottom); null re-centres it.
  if ('bannerPosition' in body) {
    const pos = body.bannerPosition;
    if (pos !== null && (typeof pos !== 'number' || !Number.isFinite(pos) || pos < 0 || pos > 100)) {
      return NextResponse.json({ error: 'bannerPosition must be a number from 0 to 100, or null' }, { status: 400 });
    }
    updates.bannerPosition = pos == null ? null : Math.round(pos);
  }
  // Admin-controlled member-facing tile reveal. Coerce to 0/1 so a bare boolean works.
  if ('tilesRevealed' in body) updates.tilesRevealed = body.tilesRevealed ? 1 : 0;
  // Optional whole-board reveal before start. Null preserves the normal reveal-at-start fallback.
  if ('tilesRevealAt' in body) updates.tilesRevealAt = body.tilesRevealAt;
  // Per-event game rules (lib/eventRules) — lets admins tune interval/bonus settings in place.
  // The reveal POLICY itself shouldn't hop between kinds mid-event; the change-type action (which
  // is pre-start-gated and rebuilds tiles) is the way to switch modes.
  if ('rules' in body) {
    // Merged over what's stored, key by key (lib/eventRules#mergeEventRulesPatch): a panel saving
    // its own keys must never wipe another panel's. Read fresh, not from a client copy.
    const stored = await db.query.events.findFirst({
      where: eq(events.id, id),
      columns: { rules: true, endDate: true, forceEndedAt: true, startDate: true },
    });
    const rulesResult = validateEventRules(mergeEventRulesPatch(stored?.rules, body.rules));
    if ('error' in rulesResult) {
      return NextResponse.json({ error: rulesResult.error }, { status: 400 });
    }
    // "Also hide from event staff" (lib/raceHideAhead) hides the board from the very staff who can
    // edit this event: only the clan owner (or the platform owner) may put it on or take it off.
    const hideBefore = parseEventRules(stored?.rules ?? null).raceHideAhead;
    const hideAfter = parseEventRules(rulesResult.rules).raceHideAhead;
    if (hideBefore !== hideAfter && (hideBefore === 'staff' || hideAfter === 'staff') && !(await mayChangeStaffHide(await verifyUser()))) {
      return NextResponse.json({ error: 'Only the clan owner can change whether event staff see hidden tiles.' }, { status: 403 });
    }
    // Shortcuts and skulls (lib/gameModes/snakes): the road is fixed once the event starts. Moving a
    // jump under teams already on it would change what their rolls did.
    const roadBefore = parseEventRules(stored?.rules ?? null).snakes;
    const roadAfter = parseEventRules(rulesResult.rules).snakes;
    if (roadBefore && roadAfter && eventHasStarted({ startDate: stored?.startDate ?? null }) &&
      (JSON.stringify(roadBefore.jumps) !== JSON.stringify(roadAfter.jumps) || JSON.stringify(roadBefore.ringSteps) !== JSON.stringify(roadAfter.ringSteps))) {
      return NextResponse.json({ error: 'The road is fixed once the event starts.' }, { status: 409 });
    }
    updates.rules = rulesResult.rules;
    // Hidden standings switched on: drop cached link cards now, or one drawn a minute ago keeps
    // showing the leaderboard for its cache window (lib/ogKit). Switching it OFF needs nothing — a
    // card going stale towards MORE secrecy for two minutes hides nothing.
    if (standingsHidden({ rules: rulesResult.rules, endDate: stored?.endDate ?? null, forceEndedAt: stored?.forceEndedAt ?? null })) {
      forgetLinkCards();
    }
  }
  if ('startDate' in body) {
    updates.startDate = body.startDate;
    // Re-arm the start-hold warning: a rescheduled start that again arrives unready warns anew.
    updates.startHoldNotified = 0;
    // ...and a hold for starting stats begins again from the new time (lib/eventLifecycle).
    updates.startLinesHeldFrom = null;
  }
  if ('endDate' in body) updates.endDate = body.endDate;
  // Team placement (lib/teamPlacement). Changing it never moves anybody already placed: it decides
  // where the NEXT sign-up lands.
  if ('teamPlacement' in body) {
    if (!isTeamPlacement(body.teamPlacement)) {
      return NextResponse.json({ error: "teamPlacement must be 'auto', 'pick', 'draft' or 'solo'" }, { status: 400 });
    }
    updates.teamPlacement = body.teamPlacement;
  }
  if ('teamCount' in body) {
    const n = normaliseTeamCount(body.teamCount);
    if (n === 'invalid') return NextResponse.json({ error: 'Number of teams must be a whole number from 2 to 50' }, { status: 400 });
    updates.teamCount = n;
  }
  if ('teamCap' in body) {
    const n = normaliseTeamCap(body.teamCap);
    if (n === 'invalid') return NextResponse.json({ error: 'Players per team must be a whole number from 1 to 1000, or blank' }, { status: 400 });
    updates.teamCap = n;
  }
  if ('signupsEnabled' in body) {
    if (typeof body.signupsEnabled !== 'boolean') return NextResponse.json({ error: 'signupsEnabled must be true or false' }, { status: 400 });
    updates.signupsEnabled = body.signupsEnabled;
  }
  if ('signupsAutoApprove' in body) {
    if (typeof body.signupsAutoApprove !== 'boolean') return NextResponse.json({ error: 'signupsAutoApprove must be true or false' }, { status: 400 });
    updates.signupsAutoApprove = body.signupsAutoApprove;
  }
  if ('signupOpensAt' in body) updates.signupOpensAt = body.signupOpensAt;
  if ('signupDeadline' in body) updates.signupDeadline = body.signupDeadline;
  if ('paymentDeadline' in body) updates.paymentDeadline = body.paymentDeadline;
  if ('captainSelectionDeadline' in body) updates.captainSelectionDeadline = body.captainSelectionDeadline;
  if ('signupFee' in body) {
    if (body.signupFee !== null && (typeof body.signupFee !== 'number' || !Number.isFinite(body.signupFee) || body.signupFee < 0)) {
      return NextResponse.json({ error: 'signupFee must be a non-negative number or null' }, { status: 400 });
    }
    updates.signupFee = body.signupFee;
  }
  // What guests pay instead (lib/entryFee). Null = the same as members.
  if ('guestSignupFee' in body) {
    if (body.guestSignupFee !== null && (typeof body.guestSignupFee !== 'number' || !Number.isFinite(body.guestSignupFee) || body.guestSignupFee < 0)) {
      return NextResponse.json({ error: 'guestSignupFee must be a non-negative number or null' }, { status: 400 });
    }
    updates.guestSignupFee = body.guestSignupFee;
  }
  if ('addedPrizePool' in body) {
    if (body.addedPrizePool !== null && (typeof body.addedPrizePool !== 'number' || !Number.isFinite(body.addedPrizePool) || body.addedPrizePool < 0)) {
      return NextResponse.json({ error: 'addedPrizePool must be a non-negative number or null' }, { status: 400 });
    }
    updates.addedPrizePool = body.addedPrizePool;
  }
  // Multi-account config — same validation as event create (api/events/route.ts). Editable in place so
  // the "One team each" setup can tune it; the pre-start gate below refuses changes once live so a
  // slot-mode flip can't retroactively scramble MVP / recap aggregation.
  if ('maxAccountsPerPerson' in body) {
    if (!validAccountLimit(body.maxAccountsPerPerson)) {
      return NextResponse.json({ error: `maxAccountsPerPerson must be an integer from 1 to ${MAX_ACCOUNTS_CAP}, or 0 for no limit` }, { status: 400 });
    }
    updates.maxAccountsPerPerson = body.maxAccountsPerPerson;
  }
  if ('accountSlotMode' in body) {
    if (body.accountSlotMode !== 'per-person' && body.accountSlotMode !== 'per-account') {
      return NextResponse.json({ error: "accountSlotMode must be 'per-person' or 'per-account'" }, { status: 400 });
    }
    updates.accountSlotMode = body.accountSlotMode;
  }
  // A fee per person, or one per character entered (lib/eventSignupSubmit). Was set only by the
  // create form, so a host who picked wrong had no way back.
  if ('feeMode' in body) {
    if (body.feeMode !== 'per-person' && body.feeMode !== 'per-account') {
      return NextResponse.json({ error: "feeMode must be 'per-person' or 'per-account'" }, { status: 400 });
    }
    updates.feeMode = body.feeMode;
  }

  if (Object.keys(updates).length === 0) {
    return NextResponse.json({ error: 'No fields to update' }, { status: 400 });
  }

  // Validate ISO strings and enforce end > start (using the final values: new or existing).
  const isIsoString = (v: unknown): v is string =>
    typeof v === 'string' && !Number.isNaN(Date.parse(v));

  for (const field of ['startDate', 'endDate', 'tilesRevealAt', 'signupOpensAt', 'signupDeadline', 'paymentDeadline', 'captainSelectionDeadline'] as const) {
    if (field in body && body[field] !== null && !isIsoString(body[field])) {
      return NextResponse.json({ error: `${field} must be an ISO date string or null` }, { status: 400 });
    }
  }

  const existing = await db.query.events.findFirst({ where: eq(events.id, id) });
  if (!existing) {
    return NextResponse.json({ error: 'Event not found' }, { status: 404 });
  }
  // Multi-account config is a pre-start decision — it drives team formation and scoring rollups, so
  // block edits once the event has started or force-ended (mirrors change-mode's pre-start gate).
  if ('accountSlotMode' in body || 'maxAccountsPerPerson' in body || 'feeMode' in body) {
    const now = new Date().toISOString();
    const started = !!existing.startDate && existing.startDate <= now;
    if (started || existing.forceEndedAt) {
      return NextResponse.json(
        { error: 'Account settings can only change before the event starts.' },
        { status: 409 },
      );
    }
  }
  // Fees are owed per sign-up row: once someone has entered two characters, switching would leave
  // their fees wrong (one owed where two are, or the reverse). Until then nobody's fee changes.
  if ('feeMode' in body && body.feeMode !== (existing.feeMode ?? 'per-person')) {
    const multi = await db
      .select({ userId: eventSignups.userId })
      .from(eventSignups)
      .where(and(eq(eventSignups.eventId, id), ne(eventSignups.status, 'withdrawn'), isNotNull(eventSignups.userId)))
      .groupBy(eventSignups.userId)
      .having(sql`count(*) > 1`)
      .limit(1);
    if (multi.length > 0) {
      return NextResponse.json(
        { error: 'Someone has already entered more than one character, so their fees would no longer match. Change this before anyone does.' },
        { status: 409 },
      );
    }
  }
  // Event type rollout (lib/eventTypeRollout): a rules change (a game mode's key) or team placement
  // ('solo') can turn this board into another picker card. Judged on what will be stored.
  if ('rules' in updates || 'teamPlacement' in updates) {
    const final = {
      format: existing.format,
      scoringMode: existing.scoringMode,
      rules: 'rules' in updates ? (updates.rules as string | null) : existing.rules,
      teamPlacement: 'teamPlacement' in updates ? updates.teamPlacement : existing.teamPlacement,
    };
    const target = formatKeyForBoard(final);
    const current = formatKeyForBoard({ format: existing.format, scoringMode: existing.scoringMode, rules: existing.rules, teamPlacement: existing.teamPlacement });
    const refused = target !== current ? await eventTypeRefusal(target, existing.clanId) : null;
    if (refused) return NextResponse.json({ error: refused }, { status: 403 });
  }
  const finalStart = 'startDate' in body ? (body.startDate as string | null) : existing.startDate;
  const finalEnd = 'endDate' in body ? (body.endDate as string | null) : existing.endDate;
  // A start that is already here starts the event the moment it is saved, so it answers to the same
  // check as Start now. Without it, a half-made draft or a board with no teams went live from Settings.
  const nowMs = Date.now();
  const startedAt = (iso: string | null | undefined) => (parseStamp(iso) ?? Infinity) <= nowMs;
  if ('startDate' in body && startedAt(finalStart) && !startedAt(existing.startDate) && !existing.forceEndedAt && body.force !== true) {
    const blockers = await startBlockersOf({ ...existing, startDate: finalStart, endDate: finalEnd });
    if (blockers.length > 0) {
      return NextResponse.json(
        { error: `Check this before starting: ${describeStartBlockers(blockers)}.`, blockers },
        { status: 409 },
      );
    }
  }
  const finalTilesRevealAt = 'tilesRevealAt' in body
    ? (body.tilesRevealAt as string | null)
    : existing.tilesRevealAt;
  if (finalStart && finalEnd && (parseStamp(finalEnd) ?? 0) <= (parseStamp(finalStart) ?? 0)) {
    return NextResponse.json(
      { error: 'The end has to come after the start.' },
      { status: 400 },
    );
  }
  if (finalTilesRevealAt && !finalStart) {
    return NextResponse.json(
      { error: 'Set the event start before scheduling an early board reveal.' },
      { status: 400 },
    );
  }
  if (finalTilesRevealAt && finalStart && Date.parse(finalTilesRevealAt) >= Date.parse(finalStart)) {
    return NextResponse.json(
      { error: 'The board reveal must be before the event start.' },
      { status: 400 },
    );
  }

  // Sign-up sequencing: opens ≤ deadline ≤ captain-selection ≤ start. Each pair is checked
  // individually so partial updates against existing values still validate.
  const finalSignupOpens = 'signupOpensAt' in body ? (body.signupOpensAt as string | null) : existing.signupOpensAt;
  const finalSignupDeadline = 'signupDeadline' in body ? (body.signupDeadline as string | null) : existing.signupDeadline;
  const finalCaptainDeadline = 'captainSelectionDeadline' in body ? (body.captainSelectionDeadline as string | null) : existing.captainSelectionDeadline;

  if (finalSignupOpens && finalSignupDeadline && finalSignupDeadline <= finalSignupOpens) {
    return NextResponse.json({ error: 'signupDeadline must be after signupOpensAt' }, { status: 400 });
  }
  if (finalSignupDeadline && finalCaptainDeadline && finalCaptainDeadline < finalSignupDeadline) {
    return NextResponse.json({ error: 'captainSelectionDeadline must be on or after signupDeadline' }, { status: 400 });
  }
  if (finalCaptainDeadline && finalStart && finalCaptainDeadline > finalStart) {
    return NextResponse.json({ error: 'captainSelectionDeadline must be on or before startDate' }, { status: 400 });
  }
  if (finalSignupDeadline && finalStart && finalSignupDeadline > finalStart) {
    return NextResponse.json({ error: 'signupDeadline must be on or before startDate' }, { status: 400 });
  }

  // Moving an ended event's end into the future (or clearing it) makes it live again: on a creator
  // space that runs one event at a time, only when no OTHER event is live — counted and written under
  // the space's lock (lib/creatorPlansDb). Edits to an event that is already live are never checked.
  const reopens =
    !isLiveEvent(existing) &&
    isLiveEvent({ startDate: finalStart, endDate: finalEnd, forceEndedAt: existing.forceEndedAt });
  // New dates may also overlap the host's other events: refused when the time this event newly covers
  // would put more players on at once than the plan allows (lib/creatorPlans datesRoomVerdict).
  // Shortening it, or moving it away from the others, is always allowed.
  const datesChange = 'startDate' in body || 'endDate' in body;
  let updated: typeof events.$inferSelect;
  try {
    [updated] = await withHostEventSlot(clan, {
      clanId: clan.id,
      clanPlan: reopens ? meteredPlan(clan) : null,
      exceptEventId: id,
      dates: datesChange
        ? { eventId: id, roomPlan: await roomPlanOfEvent(id), after: { startDate: finalStart, endDate: finalEnd, forceEndedAt: existing.forceEndedAt } }
        : undefined,
    }, (tx) =>
      tx.update(events).set(updates).where(eq(events.id, id)).returning(),
    );
  } catch (e) {
    if (e instanceof PlanLimitError) return NextResponse.json({ error: e.message, reason: 'plan' }, { status: 403 });
    throw e;
  }

  // A race's easing switches changed (lib/raceEase): open panels refetch what is live now.
  if ((updated.rules ?? '') !== (existing.rules ?? '')) {
    const was = parseEventRules(existing.rules), now = parseEventRules(updated.rules);
    if (JSON.stringify([was.raceEase, was.raceLifelines]) !== JSON.stringify([now.raceEase, now.raceLifelines])) {
      const { easeChanged } = await import('@/lib/raceEaseDb');
      await easeChanged(id);
    }
    // "Staff can read every team's chat" is the host's privacy promise to its teams: audit-logged.
    if (was.teamChatsPrivate !== now.teamChatsPrivate) {
      const actor = await verifyUser();
      const { auditTeamChatsPrivate } = await import('@/lib/eventChat');
      await auditTeamChatsPrivate({ clanId: updated.clanId, byUserId: actor?.userId ?? null }, { id, name: updated.name }, was.teamChatsPrivate, now.teamChatsPrivate);
    }
    // Tier bonuses move every team's score at once, so a change is in the clan's audit log.
    if (JSON.stringify(was.tierBonus ?? {}) !== JSON.stringify(now.tierBonus ?? {})) {
      const actor = await verifyUser();
      await db.insert(clanAuditLog).values({
        clanId: updated.clanId,
        eventType: 'event_tier_bonus_changed',
        oldValue: JSON.stringify({ eventId: id, tierBonus: was.tierBonus ?? {} }),
        newValue: JSON.stringify({ eventId: id, tierBonus: now.tierBonus ?? {} }),
        actorUserId: actor?.userId ?? null,
        notes: `Tier bonuses on ${updated.name}`,
      });
    }
  }

  // A changed fee moves the entries nobody has paid or priced by hand onto it — a guest who entered
  // at the member fee before the guest fee existed owes the guest fee now, not forever the old one.
  if (
    (updated.signupFee ?? null) !== (existing.signupFee ?? null) ||
    (updated.guestSignupFee ?? null) !== (existing.guestSignupFee ?? null)
  ) {
    await repriceStandardFees(updated);
  }

  // A manual 0→1 reveal is the same audience event as a scheduled reveal. Announce only after the
  // row is committed so Discord's image proxy can immediately fetch the newly-visible board. Hiding
  // and re-revealing deliberately posts again: the second reveal is a new announcement, not a retry.
  if (!existing.tilesRevealed && !!updated.tilesRevealed) {
    // Reveal means "members may see the board", never "play has started". Clean any activity an
    // older ingest path attached to this never-started event before announcing the preview.
    if (!updated.startNotified) await clearPreStartEventActivity(updated.id);
    const allTiles = await db.select().from(tiles).where(eventBoardTiles(updated.id));
    const tileCount = visibleTiles(parseEventRules(updated.rules), allTiles).length;
    notifyBoardRevealed({
      clanId: updated.clanId,
      eventId: updated.id,
      eventName: updated.name,
      startDate: updated.startDate,
      revealedAt: new Date().toISOString(),
      tileCount,
    }).catch(() => {});
  }

  // The row carries the event's invite secret; only an admin gets it whole.
  return NextResponse.json(isAdmin ? updated : clientEvent(updated));
}

/** What to look at before this event goes live: what stops it, and what is only worth a second look. */
async function startBlockersOf(event: typeof events.$inferSelect): Promise<StartBlockerCode[]> {
  const [readiness, emptyTeams, [blank]] = await Promise.all([
    getEventStartReadiness(event.id, event.draftStatus, placementOf(event)),
    emptyTeamCount(event.id),
    db
      .select({ n: count() })
      .from(tiles)
      .where(and(eventBoardTiles(event.id), not(writtenTile))),
  ]);
  return [
    ...readiness.blockers,
    ...(event.endDate ? [] : ['no-end-date' as const]),
    // A team nobody is on cannot score, and on a clan-v-clan it is usually the visiting clan's
    // side left unfilled. Soft, like the missing end date: prompted once, overridable, and never
    // allowed to hold a start that the clock reached on its own.
    ...(emptyTeams > 0 ? ['empty-teams' as const] : []),
    // Untouched "Tile N" placeholders (lib/writtenTiles). Soft for the same reasons.
    ...(blank.n > 0 ? ['blank-tiles' as const] : []),
  ];
}

// DELETE /api/events/[eventId] — permanently removes an event and everything it owns
// (tiles, teams, completions, players, submissions, signups all cascade in the schema).
// Admin-only and gated on the event already being over so we can't delete a live one
// out from under participants — force-end first if you need to delete a running event.
export async function DELETE(
  request: Request,
  { params }: { params: Promise<{ eventId: string }> }
) {
  // A practice board (lib/practice) has none of this (lib/practiceGuard).
  const practiceRefused = await refusePractice(params);
  if (practiceRefused) return practiceRefused;
  const isAdmin = await verifyAdmin();
  if (!isAdmin) {
    return NextResponse.json({ error: 'Unauthorized' }, { status: 401 });
  }

  const { eventId } = await params;
  const id = parseInt(eventId, 10);
  // Whose event is this? Ids are global and this one came from the URL.
  if (!(await eventForRequest(request, id))) {
    return NextResponse.json({ error: 'Not found' }, { status: 404 });
  }
  if (!Number.isInteger(id)) {
    return NextResponse.json({ error: 'Bad event id' }, { status: 400 });
  }

  const event = await db.query.events.findFirst({ where: eq(events.id, id) });
  if (!event) {
    return NextResponse.json({ error: 'Event not found' }, { status: 404 });
  }

  const now = new Date().toISOString();
  const isOver = !!event.forceEndedAt || (!!event.endDate && event.endDate < now);
  // "Not started" covers both unscheduled drafts and upcoming events whose start is
  // still in the future — neither has live participants, so both are safe to delete.
  const notStarted = !event.forceEndedAt && (!event.startDate || event.startDate > now);
  if (!isOver && !notStarted) {
    return NextResponse.json(
      { error: 'Event is still active. Force-end it first or wait for it to end.' },
      { status: 400 },
    );
  }

  // Free the event's stored files before the rows cascade away — otherwise they're orphaned and bill
  // forever. Only files this event owns and no other event still shows (lib/eventMediaRetention):
  // a proof URL is client-sent, and a screenshot may be shared with another clan's bingo. The URLs are
  // gathered before the delete; the files go after it, so this event's own rows no longer count.
  const media = await eventMediaUrls(id);
  const clanRow = (await db.query.hosts.findFirst({ where: eq(hosts.id, event.clanId), columns: { slug: true, kind: true } })) ?? null;
  // A challenge tile's prize hold isn't left holding gp for a board that no longer exists.
  await releaseEventTilePools(id);
  await db.delete(events).where(eq(events.id, id));
  await deleteOwnedFiles(id, clanRow, {
    proofRows: [...media.submissions, ...media.cleanFrames, ...media.startProofs, ...media.attachments],
    moneyRows: [...media.fees, ...media.payouts],
  }, { anyRowKeeps: true }).catch(() => 0);
  return NextResponse.json({ success: true });
}
