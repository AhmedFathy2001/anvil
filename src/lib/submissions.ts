import { branchingRaceWin, bankRaceCredit, afterRaceCompletion } from '@/lib/raceRoutesDb';
import { isCompeteMeasure } from '@/lib/competeRules';
import { db } from '@/db';
import { emitCompletionRow } from '@/lib/panelRows';
import { queueTileHighlight } from '@/lib/highlights/store';
import { submissions, tiles, completions, teams, events, eventParticipants } from '@/db/schema';
import { eq, and, inArray, isNotNull, isNull, or, sql } from 'drizzle-orm';
import { notifyTileCompletion, notifyTeamWin } from '@/lib/discord';
import { parseTrialRankTile } from '@/lib/barracudaTrials';
import { evaluateCompletionGate } from '@/lib/completionGate';
import { handleBountyClaim, reopenBountyTileIfUnclaimed } from '@/lib/revealEngine';
import { countProgress } from '@/lib/countProgress';
import { buildRuns, parseCoopCredit } from '@/lib/coopRuns';
import { isIndividualMode } from '@/lib/statTracking';
import { parseJsonArray } from '@/lib/tileKinds';
import { evaluateCollection, type CollectionRequirement } from '@/lib/collectionSets';
import { parseCapBy } from '@/lib/tileCaps';
import { afterPartCompletion, afterPartProgress, announceCombo } from '@/lib/comboCompletion';
import { isComboTile } from '@/lib/combo';
import { clogPageProof, clogTileSpec, CLOG_UNVERIFIED_FLAG } from '@/lib/clogTiles';
import { clogPagesProgress } from '@/lib/clogTileCredit';

/**
 * A team's progress on one submission-backed count tile, under that tile's tracking mode
 * (lib/countProgress owns the rule; this just feeds it the rows). Reads the attribution columns
 * rather than SUM-ing in SQL so the server and the board's client-side bars can't drift apart.
 */
export async function countTileProgress(
  tileId: number,
  teamId: number,
  trackingMode: string | null | undefined,
  // Shared-kill settings, when the tile has any, and a drop pool's count mode. Omitted → plain
  // per-member counting of every drop.
  coop?: { coopCredit?: string | null; coopMinMembers?: number | null; countMode?: string | null; capBy?: string | null },
) {
  // A CAPPED counter tile (lib/tileCaps): each member's count is limited by their own cap-counter
  // totals ('cap:N' rows) before the team's is taken. Shared-kill settings don't apply to counters.
  const caps = parseCapBy(coop?.capBy);
  if (caps.length > 0) {
    const all = await db
      .select({
        playerId: submissions.playerId,
        creditPlayerId: submissions.creditPlayerId,
        amount: submissions.amount,
        itemId: submissions.itemId,
        goal: submissions.goal,
      })
      .from(submissions)
      .where(and(eq(submissions.tileId, tileId), eq(submissions.teamId, teamId)));
    return countProgress(all, trackingMode, coop?.countMode, caps);
  }
  const rows = await db
    .select({
      id: submissions.id,
      playerId: submissions.playerId,
      creditPlayerId: submissions.creditPlayerId,
      amount: submissions.amount,
      itemId: submissions.itemId,
      createdAt: submissions.createdAt,
      coopGroup: submissions.coopGroup,
      coopPartySize: submissions.coopPartySize,
    })
    .from(submissions)
    // The tile's own credits only: a cap counter's rows (lib/tileCaps) are a different counter.
    .where(and(eq(submissions.tileId, tileId), eq(submissions.teamId, teamId), isNull(submissions.goal)));

  const credit = parseCoopCredit(coop?.coopCredit);
  const minMembers = coop?.coopMinMembers ?? 0;
  if (credit === 'per-member' && minMembers <= 0) {
    return countProgress(rows.map((r) => ({ ...r, playerId: r.creditPlayerId ?? r.playerId })), trackingMode, coop?.countMode);
  }

  // The team's roster, so a member NAMED by someone else's client resolves to a player row — that's
  // what lets a three-man count as three when only one of the three runs the plugin.
  const roster = await db
    .select({ id: eventParticipants.id, name: eventParticipants.name })
    .from(eventParticipants)
    .where(eq(eventParticipants.teamId, teamId));
  const idByRsn = new Map(roster.map((p) => [p.name.trim().toLowerCase().replace(/\s+/g, ' '), p.id]));
  const namedMemberIds = (group: string[]) => group.map((n) => idByRsn.get(n)).filter((id): id is number => id != null);

  const coopRows = rows.map((r) => ({
    id: r.id,
    playerId: r.creditPlayerId ?? r.playerId,
    amount: r.amount,
    createdAt: r.createdAt,
    rsn: r.playerId != null ? (roster.find((p) => p.id === (r.creditPlayerId ?? r.playerId))?.name.trim().toLowerCase() ?? null) : null,
    coopGroup: parseJsonArray<string>(r.coopGroup),
    coopPartySize: r.coopPartySize,
  }));
  const teamTotal = rows.reduce((sum, r) => sum + r.amount, 0);
  const runs = buildRuns(coopRows, { credit, minMembers, namedMemberIds });

  if (isIndividualMode(trackingMode)) {
    // Solo tiles still measure ONE member's own count — shared-kill collapsing is a team-total
    // notion. The minimum-teammates gate still bites: only kills that met it are counted at all.
    const surviving = runs.filter((r) => r.credit > 0).flatMap((r) => r.submissions);
    const progress = countProgress(surviving, trackingMode);
    return { ...progress, teamTotal };
  }
  return {
    current: runs.reduce((sum, r) => sum + r.credit, 0),
    finisherPlayerId: null,
    teamTotal,
  };
}

// Recompute a team's completion state for a submission-backed tile (drop / kill / timed)
// and insert or revert the `completions` row accordingly. Named for its original drop-only
// role; it now dispatches on tile_type. Stat (hiscores) tiles don't flow through here.
/** Tile kinds the plugin can feed with image-less pings — so a completion needs one screenshot. */
// Collection-log tiles too: the live unlock push credits slots with no image (lib/clogTileCredit).
const PROOF_ON_COMPLETION_KINDS = new Set(['kill', 'lap', 'pvp', 'gain', 'deathless', 'raid', 'lms', 'value', 'valuetotal', 'clog']);

export async function syncDropTileCompletion(
  tileId: number,
  teamId: number,
  // notifyCompletion=false: the caller folds the "tile completed" post into its own submission message
  // (one webhook, not two); the team-win post still fires. silent=true: suppress BOTH posts — for a bulk
  // maintenance recompute that heals already-full tiles, which shouldn't re-announce old completions.
  // held=true: a credit still waiting for its screenshot (lib/proofAfter). The completion row is stored
  // (so the plugin hears "complete" at once) but nothing announces it — no feed row, no clip, no blackout
  // post, no combo announcement. `heldTileId` names the board tile whose announcements are owed:
  // lib/proofFinish announceHeldCompletion fires them when the picture lands, or nothing ever does.
  { notifyCompletion = true, silent = false, held = false }: { notifyCompletion?: boolean; silent?: boolean; held?: boolean } = {},
) {
  // Get the tile to check its completion criteria
  const tile = await db.query.tiles.findFirst({
    where: eq(tiles.id, tileId),
  });

  if (!tile) return null;

  // Admin kill-switch: this tile is flagged manual, so the site must not auto-credit it. The
  // submission row itself was already stored by the caller (evidence is preserved) — we just
  // don't insert/revert a completion here. A captain/admin completes it via the completions
  // route instead. Bail before the delete branch so an existing manual completion is left intact.
  if (tile.autoTrackDisabled) return null;
  // A competitive tile (lib/competeRules) never completes from a credit: the best result holds it, and
  // the event's end settles it (lib/competeSettle).
  if (isCompeteMeasure(tile.compete)) return null;

  let totalAmount = 0;
  let isComplete = false;
  // Solo ("any one member") count tiles: who reached the goal, and whether the ONLY thing keeping
  // the tile incomplete is that no single member got there alone. Both stay false/null for every
  // team-mode tile, which is every tile kind that doesn't expose the Team/Solo toggle.
  let finisherPlayerId: number | null = null;
  let soloShortfall = false;
  // Whole collection-log pages: their own proof rule (lib/clogTiles clogPageProof) — null elsewhere.
  let clogPageProofOk: boolean | null = null;

  // Collection tiles (a SET of items via itemRequirements) complete when their sets are satisfied. Keyed on
  // the PRESENCE of itemRequirements — independent of tile.tileType and tile.requiredAmount — because older
  // / bulk-imported collections can carry a non-'drop' tileType or a stale requiredAmount, which made the
  // `tile.tileType === 'drop' && tile.requiredAmount` guard below skip them so a full set never completed
  // server-side (the clog masked it with a client-side full-set check).
  const itemRequirements = tile.itemRequirements
    ? (JSON.parse(tile.itemRequirements) as CollectionRequirement[])
    : null;

  if (itemRequirements && itemRequirements.length > 0) {
    const perItemTotals = await db
      .select({ itemId: submissions.itemId, total: sql<number>`COALESCE(SUM(${submissions.amount}), 0)` })
      .from(submissions)
      .where(and(eq(submissions.tileId, tileId), eq(submissions.teamId, teamId), isNull(submissions.goal)))
      .groupBy(submissions.itemId);
    const itemTotalMap = new Map(perItemTotals.map((r) => [r.itemId, Number(r.total)]));
    totalAmount = perItemTotals.reduce((sum, r) => sum + Number(r.total), 0);
    // Sets: how the tile's `group` tags combine is lib/collectionSets' call — OR-ed alternative sets
    // ('any', the default and what every legacy collection does) or AND-ed one-from-each-source
    // sets ('all'), with each group's own require count. Ungrouped items are always required.
    isComplete = evaluateCollection(
      itemRequirements.map((r) => ({ ...r, currentAmount: itemTotalMap.get(r.itemId) ?? 0 })),
      tile.groupMode,
      tile.setsRequired,
    ).isComplete;
  } else if (tile.tileType === 'timed' && parseTrialRankTile(tile.timedActivity) != null) {
    // Barracuda Trials rank tiles ("Gwenith Glide — Marlin"): the plugin only submits an EXACT rank
    // match, so the rank is the gate — no time cap (each rank is its own challenge, so a cap is
    // meaningless). Each submission is one qualifying run; the tile completes at requiredAmount runs
    // (default 1), counted like the other count kinds so Team/Solo tracking applies.
    const goal = Math.max(1, tile.requiredAmount ?? 1);
    const progress = await countTileProgress(tileId, teamId, tile.trackingMode);
    totalAmount = progress.current;
    finisherPlayerId = progress.finisherPlayerId;
    isComplete = totalAmount >= goal;
    soloShortfall = !isComplete && progress.teamTotal >= goal;
  } else if (tile.tileType === 'timed') {
    // Normal timed tiles: pass/fail on duration ≤ cap; no threshold configured → never auto-completes.
    if (tile.timeThresholdSeconds == null) return null;
    const fastest = await db
      .select({ best: sql<number | null>`MIN(${submissions.durationSeconds})` })
      .from(submissions)
      .where(and(eq(submissions.tileId, tileId), eq(submissions.teamId, teamId), isNull(submissions.goal)));
    const best = fastest[0]?.best ?? null;
    totalAmount = best ?? 0;
    isComplete = best != null && best <= tile.timeThresholdSeconds;
  } else if (tile.tileType === 'value') {
    // Loot-value tiles: pass/fail on a single haul. A submission's `amount` carries the haul's
    // gp value; the tile completes when any one haul meets the threshold in requiredAmount.
    if (!tile.requiredAmount) return null;
    const richest = await db
      .select({ best: sql<number | null>`MAX(${submissions.amount})` })
      .from(submissions)
      .where(and(eq(submissions.tileId, tileId), eq(submissions.teamId, teamId), isNull(submissions.goal)));
    const best = richest[0]?.best ?? null;
    totalAmount = best ?? 0;
    isComplete = best != null && best >= tile.requiredAmount;
  } else if (tile.tileType === 'kill' || tile.tileType === 'lap' || tile.tileType === 'pvp' || tile.tileType === 'gain' || tile.tileType === 'deathless' || tile.tileType === 'raid' || tile.tileType === 'diary' || tile.tileType === 'ca' || tile.tileType === 'lms' || tile.tileType === 'valuetotal') {
    // Kill count / agility laps / PvP kills / item gains / deathless runs / diary or CA completions
    // / LMS qualifying games / aggregate loot value: accumulate the submitted amount toward the
    // required amount,
    // exactly like a simple drop tile (no per-item breakdown). For 'valuetotal', amount is
    // each haul's gp and requiredAmount the total gp to collect. (LMS placement / deathless
    // gating happens plugin-side, like kill targeting.)
    if (!tile.requiredAmount) return null;
    const progress = await countTileProgress(tileId, teamId, tile.trackingMode, tile);
    totalAmount = progress.current;
    finisherPlayerId = progress.finisherPlayerId;
    isComplete = totalAmount >= tile.requiredAmount;
    soloShortfall = !isComplete && progress.teamTotal >= tile.requiredAmount;
  } else if (tile.tileType === 'clog') {
    // Collection-log tiles (lib/clogTiles). New slots: distinct (member, item) credits, summed for a
    // Team tile, best member on a Solo one. Whole pages: each member's own log, read now.
    const spec = clogTileSpec(tile);
    if (spec.mode === 'complete') {
      const pages = await clogPagesProgress(tile, teamId);
      totalAmount = pages.current;
      finisherPlayerId = pages.finisherPlayerId;
      isComplete = pages.complete;
      if (isComplete) {
        // Ready, needs proof: the page is read off a synced log, so the completion waits for a
        // screenshot from a member who finished a counted page.
        const shots = await db
          .select({ id: submissions.id, who: sql<number | null>`COALESCE(${submissions.creditPlayerId}, ${submissions.playerId})`, flaggedReason: submissions.flaggedReason })
          .from(submissions)
          .where(and(eq(submissions.tileId, tileId), eq(submissions.teamId, teamId), isNotNull(submissions.imageUrl), isNull(submissions.goal)));
        const proof = clogPageProof(pages, new Set(shots.map((r) => r.who).filter((w): w is number => w != null)));
        clogPageProofOk = proof.ok;
        // A finish that leans on slots only a sync vouches for still counts, but staff get a look.
        const flagIds = shots.filter((r) => r.who != null && proof.flag.includes(r.who) && !r.flaggedReason).map((r) => r.id);
        if (flagIds.length > 0) {
          await db.update(submissions).set({ flaggedReason: CLOG_UNVERIFIED_FLAG }).where(inArray(submissions.id, flagIds));
        }
      }
    } else {
      const progress = await countTileProgress(tileId, teamId, tile.trackingMode, { countMode: 'slots' });
      totalAmount = progress.current;
      finisherPlayerId = progress.finisherPlayerId;
      isComplete = totalAmount >= spec.required;
      soloShortfall = !isComplete && progress.teamTotal >= spec.required;
    }
  } else if (tile.tileType === 'drop' && tile.requiredAmount) {
    // Simple drop pool (no per-item requirements — collections are handled by the branch above).
    // Drop tiles have no Team/Solo toggle in the editor, so this is always the team sum; it goes
    // through the same helper so there is one definition of progress rather than two.
    const progress = await countTileProgress(tileId, teamId, tile.trackingMode, tile);
    totalAmount = progress.current;
    finisherPlayerId = progress.finisherPlayerId;
    isComplete = totalAmount >= tile.requiredAmount;
    soloShortfall = !isComplete && progress.teamTotal >= tile.requiredAmount;
  } else {
    return null;
  }
  // A combo PART (lib/combo) is not a board cell: no race position of its own and no announcement —
  // its combo is both. Its own row is progress; lib/comboCompletion recomputes the combo after it.
  const isPart = tile.parentTileId != null;

  // Tile race: a tile can't auto-complete until it is open on the team's route (lib/raceRoutes) —
  // the gate below refuses it (gate.raceLocked) and the evidence stays pending, as before. With
  // "Bank early finishes" on, a finish that is otherwise valid is banked and lands when the route
  // reaches the tile (lib/raceRoutesDb).
  // A credit awaiting its screenshot (held) completes but announces nothing yet (lib/proofAfter).
  let heldTileId: number | null = null;
  let tileEvent: typeof events.$inferSelect | undefined;
  if (isComplete) {
    // clan-scope: global -- takes an entity id whose caller has already settled the clan — the 'one hop, never a copy' rule in lib/eventScope. Every route and page that reaches this is verified scoped.
    tileEvent = await db.query.events.findFirst({ where: eq(events.id, tile.eventId) });
  }

  // Event-rules gate (lib/completionGate): unrevealed/claimed tiles and lockout losses stay
  // pending exactly like a race block — the evidence keeps accruing, the credit doesn't land.
  // Also freezes the rule-adjusted award (first bonus / decay) for the row we're about to insert.
  let ruleBlocked = false;
  let awardedPoints: number | null = null;
  let bountyEvent = false;
  let raceLocked = false;
  if (isComplete && tileEvent) {
    const gate = await evaluateCompletionGate({ event: tileEvent, tile, teamId });
    ruleBlocked = !gate.allowed;
    raceLocked = !!gate.raceLocked;
    awardedPoints = gate.awardedPoints;
    bountyEvent = gate.bounty;
  }

  // PROOF ON COMPLETION. Count-only plugin pings carry no screenshot, so a tile could fill up — and
  // be won — on nothing but a client's say-so, and a forged client can say anything. The plugin
  // already screenshots every milestone and the finishing kill, so an honest team always has one.
  // Held like a race block: the count stands and the credit lands the moment a screenshot does.
  let proofBlocked = false;
  // The screenshot must be one of the tile's OWN rows (lib/tileCaps countsAsCompletionProof): a cap
  // counter's proof (energy) shows no searches. A combo part proves itself from its own rows — the
  // combo needs nothing more, each part it completed on already had to. Whole collection-log pages
  // have their own rule (lib/clogTiles clogPageProof): a screenshot from a member who finished a page.
  if (isComplete && (!ruleBlocked || raceLocked) && clogPageProofOk != null) {
    proofBlocked = !clogPageProofOk;
  } else if (isComplete && (!ruleBlocked || raceLocked) && PROOF_ON_COMPLETION_KINDS.has(tile.tileType)) {
    const [withImage] = await db
      .select({ id: submissions.id })
      .from(submissions)
      .where(and(
        eq(submissions.tileId, tileId),
        eq(submissions.teamId, teamId),
        // A credit whose screenshot is on its way (lib/proofAfter: proofDueAt set) counts as having one:
        // it completes now, held from announcing, and a missing picture reverses it within the minute.
        // Without this the tile never completed — the attach doesn't re-run the check.
        // A clan admin's own correction (source 'staff') vouches for itself: no picture to wait for.
        or(isNotNull(submissions.imageUrl), isNotNull(submissions.proofDueAt), eq(submissions.source, 'staff')),
        isNull(submissions.goal),
      ))
      .limit(1);
    proofBlocked = !withImage;
  }

  // Valid in every way but the route: keep it for when the team gets there (rule on only).
  if (isComplete && raceLocked && !proofBlocked && tileEvent && !isPart) {
    await bankRaceCredit(tileEvent, tile.id, teamId, finisherPlayerId).catch(() => false);
  }

  if (isComplete && !ruleBlocked && !proofBlocked) {
    // Auto-complete — use onConflictDoNothing to avoid race condition. A Solo tile names its
    // finisher (the one member who reached the count alone) the way stat tiles do, so the activity
    // feed reads "Kayle completed 10 CoX raids" instead of attributing it to the team.
    const [inserted] = await db.insert(completions).values({ teamId, tileId, awardedPoints, creditPlayerId: finisherPlayerId })
      .onConflictDoNothing()
      .returning();

    // A finished board tile shows in its board's Feed at once (lib/panelRows); a part's combo does instead.
    if (inserted && !isPart && held) {
      heldTileId = tileId;
    } else if (inserted && !isPart) {
      emitCompletionRow(tileId, teamId);
      // A race step taken may reach tiles the team banked earlier (lib/raceRoutesDb).
      if (tileEvent) afterRaceCompletion(tileEvent, teamId);
      // A streamed board clips it on the finisher's (or the host's) live channel (lib/highlights).
      if (!silent) queueTileHighlight(tileId, teamId);
    }

    // Only notify if we actually inserted (not a duplicate)
    if (inserted && isPart) {
      // notifyCompletion=false: the caller's submission post already says this part is done.
      const combo = await afterPartCompletion(tile, teamId, { change: 'added', silent, held, progressPost: notifyCompletion });
      if (held && combo?.inserted) heldTileId = tile.parentTileId;
    } else if (inserted) {
      // Bounty rotation: close the claimed tile and draw the next one right away (the cron
      // tick is the backstop). Fire-and-forget — a draw hiccup must never fail the credit.
      if (bountyEvent) handleBountyClaim(tile.eventId, tileId).catch(() => {});

      const team = await db.query.teams.findFirst({
        where: eq(teams.id, teamId),
      });
      // clan-scope: global -- takes an entity id whose caller has already settled the clan — the 'one hop, never a copy' rule in lib/eventScope. Every route and page that reaches this is verified scoped.
      const event = team ? await db.query.events.findFirst({
        where: eq(events.id, team.eventId),
      }) : null;

      if (team && event) {
        if (notifyCompletion && !silent && !held) {
          notifyTileCompletion({
            clanId: event.clanId,
            eventName: event.name,
            tileLabel: tile.label,
            teamName: team.name,
            teamId: team.id,
            teamColor: team.color,
            tileType: tile.tileType,
            trackedStat: tile.trackedStat,
            statType: tile.statType,
            eventId: event.id,
            tile,
          }).catch(() => {});
        }

        // Check for blackout win — board tiles only (combo parts aren't cells).
        if (!silent && !held) await postBlackoutIfWon(team, event);
      }
    }
  } else if (!isComplete && !soloShortfall) {
    // Revert completion if it exists (idempotent DELETE). A race-blocked tile is
    // left untouched — its earlier-tile gate, not its own progress, is what's missing.
    //
    // `soloShortfall` is the grandfather clause for enforcing Solo mode on submission tiles: the
    // team has the count but no single member does, which is exactly the state a board sat in
    // while the Solo setting was inert. Those tiles were already credited under the old (team-sum)
    // reading, so we leave the existing completion alone rather than yanking a finished tile out
    // from under a live board. Nothing here can CREATE a completion, so going forward the stricter
    // rule is what decides; only the historical credit is protected.
    const removed = await db.delete(completions).where(
      and(eq(completions.teamId, teamId), eq(completions.tileId, tileId))
    ).returning({ id: completions.id });
    // Bounty events: if that was the claiming completion (e.g. its submissions were deleted),
    // reopen the tile so the bounty isn't silently lost. Fire-and-forget, like the claim hook.
    if (removed.length > 0 && isPart) {
      await afterPartCompletion(tile, teamId, { change: 'removed', silent });
    } else if (removed.length > 0) {
      reopenBountyTileIfUnclaimed(tile.eventId, tileId).catch(() => {});
    }
  }

  // A 'mix' combo (lib/combo) counts its parts' partial progress, so any move on a part re-checks it.
  if (isPart) await afterPartProgress(tile, teamId, { silent });

  return { totalAmount, requiredAmount: tile.requiredAmount, isComplete: isComplete && !ruleBlocked && !proofBlocked, heldTileId };
}

/**
 * The team-win post, when this team now holds every board tile (combo parts aren't cells) — or, on a
 * BRANCHING tile race, when it is the first to finish an end tile (lib/raceRoutesDb).
 */
async function postBlackoutIfWon(team: typeof teams.$inferSelect, event: typeof events.$inferSelect): Promise<void> {
  const race = await branchingRaceWin(event, team.id);
  const eventTiles = await db.query.tiles.findMany({
    where: and(eq(tiles.eventId, event.id), isNull(tiles.parentTileId)),
  });
  const teamCompletions = await db.query.completions.findMany({
    where: eq(completions.teamId, team.id),
  });
  const eventTileIds = new Set(eventTiles.map(t => t.id));
  const completedTileIds = new Set(teamCompletions.map(c => c.tileId).filter(id => eventTileIds.has(id)));
  if (race ? race.won : completedTileIds.size === eventTiles.length && eventTiles.length > 0) {
    notifyTeamWin({
      clanId: event.clanId,
      eventName: event.name,
      teamName: team.name,
      teamId: team.id,
      teamColor: team.color,
      totalTiles: race ? race.steps : eventTiles.length,
      eventId: event.id,
    }).catch(() => {});
  }
}

/**
 * The announcements a credit awaiting its screenshot held back (syncDropTileCompletion held:true), now
 * that the picture is in: the board Feed row, the stream clip, a combo's own post, the team-win post.
 * Only while the completion still stands — a reversed credit took it with it, and nothing was said.
 * The tile's own "complete" line rides on the submission's Discord post (lib/proofFinish), as ever.
 */
export async function announceHeldCompletion(tileId: number, teamId: number): Promise<void> {
  // clan-scope: global -- ids from a submission row the caller already checked is the uploader's own.
  const done = await db.query.completions.findFirst({ where: and(eq(completions.tileId, tileId), eq(completions.teamId, teamId)) });
  if (!done) return;
  const tile = await db.query.tiles.findFirst({ where: eq(tiles.id, tileId) });
  const team = await db.query.teams.findFirst({ where: eq(teams.id, teamId) });
  // clan-scope: global -- the event of a tile id the caller already scoped.
  const event = tile ? await db.query.events.findFirst({ where: eq(events.id, tile.eventId) }) : null;
  if (!tile || !team || !event || tile.parentTileId != null) return;
  emitCompletionRow(tileId, teamId);
  queueTileHighlight(tileId, teamId);
  // The race step stands now: release finishes the team banked beyond it (lib/raceRoutesDb). Held
  // until here so a credit that loses its screenshot never lets banked tiles past it land.
  afterRaceCompletion(event, teamId);
  if (isComboTile(tile)) await announceCombo(tile, teamId, event, undefined, done.creditPlayerId ?? null).catch(() => {});
  else await postBlackoutIfWon(team, event);
}
