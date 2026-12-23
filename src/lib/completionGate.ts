import { db } from '@/db';
import { completions, eliminationCuts, eventParticipants, events, tiles } from '@/db/schema';
import { and, eq, isNull } from 'drizzle-orm';
import { raceGraph, canCreditRaceTile, raceTileNeedsBaseline } from '@/lib/raceRoutes';
import { parseRevealStats } from '@/lib/revealStats';
import { eventRaceOpts, loadRacePicks } from '@/lib/raceRoutePicks';
import {
  completionAward,
  hasRevealPolicy,
  isMissionTile,
  missionClaimCap,
  missionPlaceGp,
  parseEventRules,
  parseTileMissionRules,
  type EventRules,
  type MissionRules,
} from '@/lib/eventRules';
import { getCofferBalance } from '@/lib/coffer';
import { parseStamp } from '@/lib/dbTime';
import { firstToFinishRefusal } from '@/lib/firstToFinish';
import { scoresPieces } from '@/lib/combo';

// The one rules check every completion-insert path runs (submission auto-credit, plugin stat
// push, hiscores sweep, manual admin/captain toggle). Decides whether a completion may land
// under the event's rules and, when it may, the frozen points it earns (completions.awardedPoints).
//
// Callers: run the gate BEFORE inserting; skip the insert when `allowed` is false; put
// `awardedPoints` on the inserted row; and when `bounty` is true fire handleBountyClaim
// (lib/revealEngine) after a successful insert so the rotation advances immediately.

export interface CompletionGateResult {
  allowed: boolean;
  /** Human-readable reason when blocked (surfaced by the manual route; loggable elsewhere). */
  reason?: string;
  /** Frozen award for completions.awardedPoints. Null = no rule modifiers → live tile weight. */
  awardedPoints: number | null;
  /** True on bounty events: the caller should invoke handleBountyClaim after inserting. */
  bounty: boolean;
  /**
   * Blocked because the event has not started. Unlike the rules blocks (reveal / lockout), this is
   * temporal and NON-overridable — the manual route honours it even for admins, because there is no
   * board-surgery reason to mark a tile done before the event exists in time.
   */
  beforeStart?: boolean;
  /** Blocked only because the tile isn't open on the team's race route (lib/raceRoutes). */
  raceLocked?: boolean;
  /** Blocked only because the tile's region isn't open for the team (lib/regionUnlocks). */
  regionLocked?: boolean;
  rules: EventRules;
  /**
   * Set when the completion is landing on a mission that pays a placement ladder: where in the
   * order this claim came, the gp its place is owed, and whether the coffer could cover it at the
   * moment the points were frozen. The caller passes it to lib/missionAwards after the insert so
   * the reservation is made against the same decision the points were computed from.
   */
  missionAward?: { place: number; gp: number; funded: boolean };
}

type EventRow = typeof events.$inferSelect;
type TileRow = typeof tiles.$inferSelect;

/**
 * Has the event started? The one temporal truth every completion path keys off. `startDate <= now`
 * (parseStamp reads either stored time format). A null startDate is NOT started — a running event
 * always carries a start (the start action, scheduled or "start now", sets it), so null means draft /
 * never-begun, and a tile must not complete there.
 */
export function eventHasStarted(event: Pick<EventRow, 'startDate'>, now: number = Date.now()): boolean {
  const startMs = parseStamp(event.startDate);
  return startMs != null && startMs <= now;
}

/**
 * Whether an event-owned row genuinely happened during the event.
 *
 * This is deliberately stricter than merely checking that the event is live now. Old versions of
 * the ingest paths could attach activity while a board was only revealed, before its start. Those
 * rows must stay quarantined after the whistle too; otherwise an invalid pre-start completion that
 * is hidden today would suddenly score when the scheduled start arrives.
 */
export function eventActivityIsValid(
  event: Pick<EventRow, 'startDate'>,
  occurredAt: string | null | undefined,
  now: number = Date.now(),
): boolean {
  const startMs = parseStamp(event.startDate);
  const occurredMs = parseStamp(occurredAt);
  return startMs != null && startMs <= now && occurredMs != null && occurredMs >= startMs;
}

// The scoring fields a mission overrides on the event rules (lockout / first-clear bonus / decay).
// expiryHours is engine-only (auto-close), not a gate concern.
function pickMissionScoring(tileRules: string | null): Pick<EventRules, 'lockout' | 'firstBonus' | 'decay'> {
  const m = parseTileMissionRules(tileRules);
  return { lockout: m.lockout, firstBonus: m.firstBonus, decay: m.decay };
}

export async function evaluateCompletionGate(args: {
  event: EventRow;
  tile: TileRow;
  teamId: number;
  /** Internal: the gate is running for a combo part's parent (see below). */
  forPart?: boolean;
}): Promise<CompletionGateResult> {
  const { event, tile, teamId, forPart = false } = args;
  // A COMBO PART (lib/combo) runs on its combo's gate — a part of a hidden, claimed or locked-out combo
  // must not progress — but its own row is only progress: no award to freeze, no bounty to claim, no
  // mission place to take. The combo's completion (lib/comboCompletion) goes through the gate for real.
  if (tile.parentTileId != null) {
    const parent = await db.query.tiles.findFirst({ where: eq(tiles.id, tile.parentTileId) });
    if (!parent) return { allowed: false, reason: 'This part has no combo.', awardedPoints: null, bounty: false, rules: parseEventRules(event.rules) };
    // An EASIER OPTION on a race tile (lib/raceEase): it credits only while it is live for the team
    // (timed easing, or a lifeline the team spent) and its board tile is one the team may finish, so
    // it runs that tile's gate in full, the route check included.
    if (tile.easeLevel != null) {
      const { easeOptionLiveForTeam } = await import('@/lib/raceEaseDb');
      if (!(await easeOptionLiveForTeam(event, tile.id, teamId))) {
        return { allowed: false, reason: 'This easier option isn’t open for your team yet.', awardedPoints: null, bounty: false, rules: parseEventRules(event.rules) };
      }
      const g = await evaluateCompletionGate({ event, tile: parent, teamId });
      return { allowed: g.allowed, reason: g.reason, beforeStart: g.beforeStart, rules: g.rules, awardedPoints: null, bounty: false };
    }
    const g = await evaluateCompletionGate({ event, tile: parent, teamId, forPart: true });
    // "Score each piece" (lib/combo ComboRule.pieces): the part scores its own points, so a decay /
    // growth ramp prices it like any tile, frozen here, from its combo's reveal. The first-clear bonus
    // stays the combo's (paid once, on the set), so a piece is never "first".
    const pieceAward = g.allowed && scoresPieces(parent)
      ? completionAward({ scoringMode: event.scoringMode, rules: g.rules, tilePoints: tile.points, tileRevealedAt: parent.revealedAt, isFirst: false })
      : null;
    return { allowed: g.allowed, reason: g.reason, beforeStart: g.beforeStart, rules: g.rules, awardedPoints: pieceAward, bounty: false };
  }
  const eventRules = parseEventRules(event.rules);
  const isMission = isMissionTile(tile);
  // A mission carries its OWN scoring (lockout/firstBonus/decay), merged over the event rules; a normal
  // tile just uses the event rules. Everything below keys off this one merged object.
  const rules: EventRules = isMission
    ? { ...eventRules, ...pickMissionScoring(tile.rules) }
    : eventRules;
  // A mission is reveal-gated even on a classic board (hidden until announced); the base board follows
  // its own policy. Bounty stays BOARD-only so a mission claim never triggers board rotation.
  const tileRevealGated = hasRevealPolicy(eventRules) || isMission;
  const bounty = eventRules.revealPolicy === 'bounty';

  // Nothing completes before the whistle — checked first, ahead of every rules block, and applied to
  // EVERY path (sweep, plugin push, submission auto-credit, manual toggle). A gain accruing pre-start
  // is already held to zero by the baseline anchoring (lib/statTracking), but a manual toggle, a
  // submission, or any non-stat tile kind has no baseline to lean on — so the completion itself is
  // gated here. `beforeStart` marks it non-overridable for the manual route's admin bypass.
  if (!eventHasStarted(event)) {
    return { allowed: false, reason: "The event hasn't started yet.", awardedPoints: null, bounty, beforeStart: true, rules };
  }

  // ELIMINATION (lib/gameModes): a team knocked out of the rounds scores nothing more. Its players
  // have moved on (or sit out); a straggler's late finish must not land on the board for a team that's out.
  if (eventRules.elimination) {
    const out = await db
      .select({ id: eliminationCuts.id })
      .from(eliminationCuts)
      .where(and(eq(eliminationCuts.teamId, teamId), isNull(eliminationCuts.undoneAt)))
      .limit(1);
    if (out.length) return { allowed: false, reason: 'Your team is out of the elimination.', awardedPoints: null, bounty, rules };
  }

  // SHORTCUTS AND SKULLS (lib/gameModes/snakes): only the tile on the team's step counts. A team at the
  // start, over the line, or standing elsewhere can't finish it, from any path (sweep, push, proof).
  if (eventRules.snakes && !isMission) {
    const { snakesOpenTile } = await import('@/lib/gameModes/snakesDb');
    const open = await snakesOpenTile(event, eventRules.snakes, teamId);
    if (open.tileId !== tile.id) {
      const reason = open.finished ? 'Your team is already over the line.' : 'Only the tile on your team’s step counts. Roll to move on.';
      return { allowed: false, reason, awardedPoints: null, bounty, rules };
    }
    // A stat tile counts from when the team reached the step (lib/revealStatsCapture, as on a race).
    if (tile.trackedStat && tile.statType) {
      const stats = parseRevealStats(tile.revealStats);
      const mine = await db.select({ id: eventParticipants.id }).from(eventParticipants).where(and(eq(eventParticipants.eventId, event.id), eq(eventParticipants.teamId, teamId)));
      if (mine.length && !mine.some((p) => stats?.[p.id] != null)) {
        const { captureRaceOpenStats } = await import('@/lib/revealStatsCapture');
        await captureRaceOpenStats(event.id, teamId, [tile.id]);
        return { allowed: false, reason: 'This tile counts from when your team reached it — counting starts now.', awardedPoints: null, bounty, rules };
      }
    }
  }

  if (tileRevealGated && tile.revealedAt == null) {
    const reason = isMission ? 'This mission has not been announced yet.' : 'This tile has not been revealed yet.';
    return { allowed: false, reason, awardedPoints: null, bounty, rules };
  }
  if (tileRevealGated && tile.closedAt != null) {
    // Rotating tasks / expired missions close on time; bounties + lockout missions close on first claim.
    const reason = isMission
      ? 'This mission is over.'
      : rules.revealPolicy === 'rotating'
        ? 'This task has expired.'
        : 'This tile has already been claimed.';
    return { allowed: false, reason, awardedPoints: null, bounty, rules };
  }

  // POINT HUNT REGION UNLOCKS (lib/regionUnlocks): a tile in a region the team hasn't opened can't be
  // completed, from any path. Anywhere tiles and missions always can. The refusal says which region
  // to open; evidence for it stays pending and counts once the region is picked.
  if (eventRules.regionUnlocks && event.scoringMode === 'points' && !isMission) {
    const { tileRegion, regionOpen, lockedReason } = await import('@/lib/regionUnlocks');
    const region = tileRegion(tile);
    if (region !== 'anywhere') {
      const { teamHeldRegions } = await import('@/lib/regionUnlocksDb');
      if (!regionOpen(region, await teamHeldRegions(event.id, teamId, eventRules.regionUnlocks))) {
        return { allowed: false, reason: lockedReason(region), awardedPoints: null, bounty, rules, regionLocked: true };
      }
    }
  }

  // Tile race: only a tile OPEN on the team's route credits (lib/raceRoutes) — the next tile on a
  // straight line, a link from the committed tile on a branching board. Every insert path runs this
  // gate, so the hiscores sweep and live stat pushes can't credit a locked or closed-off race tile
  // either. A combo part's own progress isn't held (forPart); its combo is, when it completes.
  if (event.format === 'tilerace' && !forPart && !isMission && tile.parentTileId == null) {
    const board = await db.select().from(tiles).where(and(eq(tiles.eventId, event.id), isNull(tiles.parentTileId)));
    const done = (await db.select({ tileId: completions.tileId }).from(completions).where(eq(completions.teamId, teamId))).map((r) => r.tileId);
    const picks = await loadRacePicks(event, teamId);
    const graph = raceGraph(board);
    if (!done.includes(tile.id) && !canCreditRaceTile(graph, done, tile.id, picks, eventRaceOpts(event))) {
      return { allowed: false, reason: 'That tile isn’t open on your team’s route yet.', awardedPoints: null, bounty, rules, raceLocked: true };
    }
    // A stat (XP / KC) race tile counts only what the team gains AFTER it opened for them: its
    // baseline is captured at the open (lib/raceRoutesDb). Missing one — a capture that hasn't landed
    // yet, or a race already running when this shipped — take it now and count from here.
    if (!done.includes(tile.id) && tile.trackedStat && tile.statType && raceTileNeedsBaseline(graph, tile.id, eventRules.raceRoad)) {
      const stats = parseRevealStats(tile.revealStats);
      const mine = await db.select({ id: eventParticipants.id }).from(eventParticipants).where(and(eq(eventParticipants.eventId, event.id), eq(eventParticipants.teamId, teamId)));
      if (mine.length && !mine.some((p) => stats?.[p.id] != null)) {
        const { captureRaceOpenStats } = await import('@/lib/revealStatsCapture');
        await captureRaceOpenStats(event.id, teamId, [tile.id]);
        return { allowed: false, reason: 'This tile counts from when it opened for your team — counting starts now.', awardedPoints: null, bounty, rules };
      }
    }
  }

  // A mission's placement ladder needs to know the finishing ORDER, so it joins lockout and the
  // first-clear bonus in the set of rules that care who got here first.
  const mission: MissionRules | null = isMission ? parseTileMissionRules(tile.rules) : null;
  const reward = mission?.reward ?? null;
  // On Shortcuts and skulls every team that lands on a step has to finish its tile to roll again, so
  // nothing there may be closed by another team getting to it first.
  const shared = !!eventRules.snakes && !isMission;
  const lockout = rules.lockout && !shared;
  const claimCap = mission ? missionClaimCap(mission) : lockout ? 1 : null;

  // Only hit the DB when a rule actually cares who completed the tile before.
  const firstOnly = !isMission && !shared && !!tile.firstOnly;
  const needExisting = lockout || firstOnly || rules.firstBonus > 0 || reward != null || claimCap != null;
  let existing: { teamId: number }[] = [];
  if (needExisting) {
    existing = await db
      .select({ teamId: completions.teamId })
      .from(completions)
      .where(eq(completions.tileId, tile.id));
  }
  // First to finish (lib/firstToFinish): this one tile goes to the first team that finishes it.
  const taken = shared ? null : firstToFinishRefusal(tile, existing.map((c) => c.teamId), teamId);
  if (taken) return { allowed: false, reason: taken, awardedPoints: null, bounty, rules };
  if (lockout && existing.some((c) => c.teamId !== teamId)) {
    return {
      allowed: false,
      reason: 'Another team completed this tile first — it is locked.',
      awardedPoints: null,
      bounty,
      rules,
    };
  }
  // A claim cap is lockout for more than one winner: the places fill up, and once they are gone the
  // mission is over for anyone who hasn't already scored it.
  if (claimCap != null && !existing.some((c) => c.teamId === teamId) && existing.length >= claimCap) {
    return {
      allowed: false,
      reason:
        claimCap === 1
          ? 'Another team completed this tile first — it is locked.'
          : `All ${claimCap} places on this mission have been taken.`,
      awardedPoints: null,
      bounty,
      rules,
    };
  }

  // Where this claim lands in the order, and — for a place that pays gp — whether the coffer can
  // cover it RIGHT NOW. Both decisions are frozen here: the points below are computed from them,
  // and lib/missionAwards reserves against the same answer after the row is inserted.
  const place = existing.length + 1;
  // The mission's own rules, so a weekend's stamped prize multiplier is part of what is owed.
  const placeGp = mission ? missionPlaceGp(mission, place) : 0;
  let funded = true;
  if (placeGp > 0) {
    const balance = await getCofferBalance(event.clanId);
    funded = balance.available >= placeGp;
  }

  const awardedPoints = completionAward({
    scoringMode: event.scoringMode,
    rules,
    tilePoints: tile.points,
    tileRevealedAt: tile.revealedAt,
    isFirst: existing.length === 0,
    reward,
    place,
    funded,
    multiplier: mission?.multiplier,
  });
  return {
    allowed: true,
    awardedPoints,
    bounty,
    rules,
    ...(placeGp > 0 ? { missionAward: { place, gp: placeGp, funded } } : {}),
  };
}
