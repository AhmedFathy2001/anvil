// How a team's score is calculated — the ONE place that answers it.
//
// Before this module, eleven surfaces each hand-rolled the same reduce: the event scoreboard, the
// captain board, My Team, the player dashboard, two team boards, the admin overview, payouts, the
// event cards, the lifecycle sweep and the Discord commands. They agreed on ordinary tiles and
// disagreed about MISSIONS, which is how the site ended up showing members one set of standings
// while paying prize money against another:
//
//   - the event scoreboard scored missions at ZERO (it built its weight map from boardTiles, so a
//     mission completion matched nothing and was skipped), while
//   - getTeamStandings scored them at FULL value on a classic board and counted the unannounced
//     ones in the denominator too — and that is the function lib/payouts reads.
//
// A mission is a bonus. It drops mid-event from its own pool, scores under its own lockout /
// first-bonus / decay rules, and can expire unclaimed. So it must never move the board's total —
// announcing one mid-event would otherwise shift the denominator under every team at once — but it
// must still be worth the points it advertises. That means a team's score has two parts, and the
// percentage is measured against the board alone. A team CAN finish above 100%; that is what a
// bonus is.
//
// Pure by design (no `@/db`), so server code and client components share one implementation rather
// than two that drift — the same reason lib/eventRules is importable from both.

import { DEFAULT_EVENT_RULES, boardTiles, isMissionTile, visibleTiles, type EventRules } from '@/lib/eventRules';
import { tileWeight } from '@/lib/utils';
import { isBranchingRoute, raceGraph, teamRoute } from '@/lib/raceRoutes';
import { scoresPieces } from '@/lib/combo';
import { DEFAULT_TIER_BANDS, tierOr, type TierBand } from '@/lib/tileFilter';

/** The tile fields scoring reads. A superset of this (the full row) is always fine to pass. */
export interface ScoringTile {
  id: number;
  points?: number | null;
  /** The tile's own tier (a band key); null reads it from the points. */
  tier?: string | null;
  optional?: number | boolean | null;
  mission?: number | boolean | null;
  /**
   * Combo parts (lib/combo) never score on their own — their parent does. The one exception is a
   * combo set to "Score each piece" on a points board (ComboRule.pieces): then each part scores its
   * own points when the team finishes it, and the combo's own points are the set bonus.
   */
  parentTileId?: number | null;
  /** Combo detection for "Score each piece" (lib/combo scoresPieces). */
  tileType?: string | null;
  comboRule?: string | null;
  /** A race tile's easier option (lib/raceEase) hangs off a parent too, but is never a piece. */
  easeLevel?: number | null;
  /**
   * A combo's parts when the caller hands over NESTED tiles (lib/combo nestParts). Flat rows with
   * `parentTileId` work just as well; both are read.
   */
  parts?: readonly ScoringTile[];
  revealAt?: string | null;
  revealedAt?: string | null;
  closedAt?: string | null;
  /** Tile race route (lib/raceRoutes). A board with steps laid out scores in steps, not tiles. */
  position?: number;
  raceStep?: number | null;
  raceNext?: unknown;
}

/** The completion fields scoring reads. */
export interface ScoringCompletion {
  teamId: number;
  tileId: number;
  /** Points frozen at completion by lib/completionGate (first-team bonus, reveal/mission decay). */
  awardedPoints?: number | null;
}

export interface TeamScore {
  teamId: number;
  /** Points from base board tiles — the currency the total is denominated in. */
  boardScore: number;
  /** Points from missions. On top; never counted in `total`. */
  bonusScore: number;
  /** What the team has earned altogether: boardScore + bonusScore. */
  score: number;
  /** The board's own total. Missions never move this, announced or not. */
  total: number;
  unit: 'pts' | 'tiles';
  /** Board progress only, clamped to 100 — so a bonus can't read as ">100% of the board". */
  pct: number;
  /** The tier bonuses this team has earned (rules.tierBonus), already inside `bonusScore`. */
  tierBonuses?: { key: string; label: string; bonus: number }[];
  /** A game mode's points (lib/gameModes: hits and sinks, regions held), already inside `bonusScore`. */
  modeBonus?: { label: string; points: number };
}

/**
 * A game mode's points per team, from lib/gameModes modeBonusFor: on top of the board like a mission,
 * so board progress never reads past 100%. `label` names them where the bonus is broken down.
 */
export interface ModeBonus {
  label: string;
  byTeam: Record<number, number>;
}

/**
 * Teams in the order a game mode placed them (lib/gameModes/scores gameModeEndOrder); a team the mode
 * doesn't know goes last. No order = the rows as they came.
 */
export function inModeOrder<T extends { teamId: number }>(rows: readonly T[], order: readonly number[] | null | undefined): T[] {
  if (!order?.length) return [...rows];
  const at = new Map(order.map((id, i) => [id, i]));
  return [...rows].sort((a, b) => (at.get(a.teamId) ?? Infinity) - (at.get(b.teamId) ?? Infinity) || 0);
}

/** One tier's bonus as a team stands on it: "3 of 5 Elite done, +100 when finished". */
export interface TierBonusLine {
  key: string;
  label: string;
  bonus: number;
  /** Board tiles in this tier the team has finished. */
  done: number;
  /** Board tiles in this tier. Never 0: an empty tier has no line and never pays. */
  total: number;
  earned: boolean;
}

/** True for a tile that doesn't count toward the board total (`optional` across its int/bool shapes). */
function isOptional(tile: ScoringTile): boolean {
  return tile.optional === 1 || tile.optional === true;
}

/**
 * Combo id → its parts, read from flat rows (`parentTileId`) and nested `parts` alike, de-duplicated.
 * Easier options on race tiles hang off a parent the same way and are skipped: they are never pieces.
 */
function partsByCombo(tiles: readonly ScoringTile[]): Map<number, ScoringTile[]> {
  const out = new Map<number, Map<number, ScoringTile>>();
  const add = (parentId: number, part: ScoringTile) => {
    if (part.easeLevel != null) return;
    const list = out.get(parentId) ?? new Map<number, ScoringTile>();
    if (!list.has(part.id)) list.set(part.id, part);
    out.set(parentId, list);
  };
  for (const t of tiles) {
    if (t.parentTileId != null) add(t.parentTileId, t);
    for (const p of t.parts ?? []) add(t.id, p);
  }
  return new Map([...out].map(([id, list]) => [id, [...list.values()]]));
}

/**
 * What a board tile is worth in full on a points board. A "Score each piece" combo is its pieces
 * plus its set bonus (its own points); every other tile is its own points. `parts` defaults to the
 * tile's nested `parts`. The number a tier is read from, and what the pool sums.
 */
/** What {@link tileFullPoints} reads: any tile row, nested parts or not. */
export interface PointsTile {
  tier?: string | null;
  points?: number | null;
  tileType?: string | null;
  comboRule?: unknown;
  parts?: readonly PointsPart[] | null;
}
type PointsPart = { points?: number | null; easeLevel?: number | null };

export function tileFullPoints(tile: PointsTile, parts?: readonly PointsPart[]): number {
  const own = tile.points ?? 0;
  if (!scoresPieces(tile)) return own;
  const pieces = (parts ?? tile.parts ?? []).filter((p) => p.easeLevel == null);
  return own + pieces.reduce((sum, p) => sum + (p.points ?? 0), 0);
}

/**
 * The points a tile's TIER is read from when it has none of its own: a "Score each piece" combo's
 * whole value, else the tile's own points (null stays null, the band floor). Every tier filter and
 * the tier bonuses read this, so a set sits in one tier everywhere.
 */
export function tierPointsOf(tile: PointsTile, parts?: readonly PointsPart[]): number | null | undefined {
  return scoresPieces(tile) ? tileFullPoints(tile, parts) : tile.points;
}

/** The tier a tile sits in: its own, else the one its full points fall in. The one way to ask. */
export function tierKeyOf(tile: PointsTile, bands: TierBand[], parts?: readonly PointsPart[]): string | null {
  return tierOr(tile.tier, tierPointsOf(tile, parts), bands);
}

/**
 * The board as scoring sees it: what's on it (missions, parts and optional tiles out; on a
 * reveal-policy board only what's been drawn), and, on a points board, each "Score each piece"
 * combo's pieces with what they're worth.
 */
function boardScope(scoringMode: string | null | undefined, rules: EventRules, tiles: ScoringTile[]) {
  const pointsMode = scoringMode === 'points';
  const board = boardTiles(tiles);
  const scoredBoard = (rules.revealPolicy !== 'all' ? visibleTiles(rules, board) : board).filter(
    (t) => !isOptional(t),
  );
  const parts = partsByCombo(tiles);
  // Piece id → its points. Only a combo that is itself on the scored board lends its pieces.
  const pieceWeight = new Map<number, number>();
  if (pointsMode) {
    for (const t of scoredBoard) {
      if (!scoresPieces(t)) continue;
      for (const p of parts.get(t.id) ?? []) pieceWeight.set(p.id, p.points ?? 0);
    }
  }
  return { pointsMode, board, scoredBoard, parts, pieceWeight };
}

/**
 * Each tier's bonus for one team. Tier = {@link tierKeyOf} (a combo counts once). Missions and combo parts are never board tiles, so never count;
 * on a reveal-policy board only drawn tiles count. A tier with no tiles has no line and never pays.
 */
function tierLines(
  scope: ReturnType<typeof boardScope>,
  rules: EventRules,
  bands: TierBand[],
  doneIds: Set<number>,
): TierBonusLine[] {
  const cfg = rules.tierBonus ?? {};
  if (!scope.pointsMode || bands.length === 0 || !Object.values(cfg).some((v) => v > 0)) return [];
  // An unrevealed tile never counts toward a tier. The scored board is already narrowed on a reveal
  // board; a surface that scores without narrowing (eventRules tierBonusOnlyRules) says the board's
  // real policy in `tierBonusReveal`, so its tiers still match the scoreboard's.
  const policy = rules.tierBonusReveal ?? rules.revealPolicy;
  const tierBoard = policy !== 'all' ? visibleTiles({ ...rules, revealPolicy: policy }, scope.scoredBoard) : scope.scoredBoard;
  const tierOf = new Map(tierBoard.map((t) => [t.id, tierKeyOf(t, bands, scope.parts.get(t.id) ?? [])]));
  const out: TierBonusLine[] = [];
  for (const band of [...bands].sort((a, b) => a.min - b.min)) {
    const bonus = cfg[band.key] ?? 0;
    if (bonus <= 0) continue;
    const inTier = tierBoard.filter((t) => tierOf.get(t.id) === band.key);
    if (inTier.length === 0) continue;
    const done = inTier.filter((t) => doneIds.has(t.id)).length;
    out.push({ key: band.key, label: band.label, bonus, done, total: inTier.length, earned: done === inTier.length });
  }
  return out;
}

/**
 * Where one team stands on each tier bonus the event sets — the board's "3 of 5 Elite done, +100
 * when finished" lines and the plugin's. Same reading as {@link scoreTeams}, so what it says is paid
 * is what the score holds. Empty off a points board or without `rules.tierBonus`.
 */
export function tierBonusStatus(args: {
  scoringMode: string | null | undefined;
  rules?: EventRules;
  tiles: ScoringTile[];
  completions: ScoringCompletion[];
  teamId: number;
  tierBands?: TierBand[];
}): TierBonusLine[] {
  const rules = args.rules ?? DEFAULT_EVENT_RULES;
  const scope = boardScope(args.scoringMode, rules, args.tiles);
  const done = new Set(args.completions.filter((c) => c.teamId === args.teamId).map((c) => c.tileId));
  return tierLines(scope, rules, args.tierBands ?? DEFAULT_TIER_BANDS, done);
}

/** "3 of 5 Elite done, +100 when finished" / "Elite tier bonus earned, +100". */
export function tierBonusText(line: TierBonusLine): string {
  return line.earned
    ? `${line.label} tier bonus earned, +${line.bonus}`
    : `${line.done} of ${line.total} ${line.label} done, +${line.bonus} when finished`;
}

/**
 * What one completion is worth. A frozen `awardedPoints` always wins: it's what the rules decided at
 * the moment the tile was finished (first-team bonus, decay ramp), and re-deriving it later from the
 * tile's live weight would quietly re-price history. Null means no modifier applied, so the tile's
 * own weight stands.
 */
function earned(
  completion: ScoringCompletion,
  weightById: Map<number, number>,
  pointsMode: boolean,
): number {
  const weight = weightById.get(completion.tileId);
  if (weight === undefined) return 0;
  return pointsMode && completion.awardedPoints != null ? completion.awardedPoints : weight;
}

/**
 * Score every team on a board.
 *
 * `boardPointsTotal` is the whole-pool total for a reveal-policy board, for callers that know it: a
 * drip-feed board's denominator is the WHOLE pool, not the slice that happens to be open, or the
 * percentage would leap around as tiles are drawn. Callers without it pass nothing and get the total
 * of the tiles they handed over.
 *
 * `rules` is optional because most single-team surfaces (My Team, the captain board, the player
 * dashboard, the team boards) are handed tiles their page has ALREADY filtered to what the viewer
 * may see. Omitting it means "score exactly what I gave you", which is what those callers want; the
 * whole-board readers pass the real rules so a drip-feed board narrows to what's been drawn.
 */
export function scoreTeams(args: {
  scoringMode: string | null | undefined;
  rules?: EventRules;
  tiles: ScoringTile[];
  completions: ScoringCompletion[];
  teams: { id: number }[];
  boardPointsTotal?: number | null;
  /** The host clan's tier bands (lib/pluginConfig getTierBands), for `rules.tierBonus`. Defaults if absent. */
  tierBands?: TierBand[];
  /** A game mode's points per team (lib/gameModes modeBonusFor). Absent = none. */
  modeBonus?: ModeBonus | null;
}): TeamScore[] {
  const modeBonus = args.modeBonus ?? null;
  const modeOf = (teamId: number) => {
    const points = modeBonus?.byTeam[teamId] ?? 0;
    return points > 0 && modeBonus ? { modeBonus: { label: modeBonus.label, points } } : {};
  };
  const { scoringMode, rules = DEFAULT_EVENT_RULES, tiles, completions, teams, boardPointsTotal = null } = args;
  const tierBands = args.tierBands ?? DEFAULT_TIER_BANDS;

  // The board is everything that ISN'T a mission. On a reveal-policy board it further narrows to
  // what's actually been drawn, matching what a member can see.
  const scope = boardScope(scoringMode, rules, tiles);
  const { pointsMode, board, scoredBoard, pieceWeight } = scope;
  // Missions score whenever they're completed. An unannounced one can't be (the completion gate
  // refuses it), so there's nothing to filter here beyond the mission flag itself.
  const missions = tiles.filter((t) => isMissionTile(t) && t.parentTileId == null);

  const boardWeight = new Map(scoredBoard.map((t) => [t.id, tileWeight(scoringMode, t.points)]));
  const missionWeight = new Map(missions.map((t) => [t.id, tileWeight(scoringMode, t.points)]));

  // A "Score each piece" combo's pieces are board points too: the pool is pieces plus set bonus.
  const piecesTotal = [...pieceWeight.values()].reduce((sum, w) => sum + w, 0);
  const visibleTotal = scoredBoard.reduce((sum, t) => sum + tileWeight(scoringMode, t.points), 0) + piecesTotal;
  const total = pointsMode && boardPointsTotal != null ? Math.max(visibleTotal, boardPointsTotal) : visibleTotal;

  const boardByTeam = new Map<number, number>();
  const bonusByTeam = new Map<number, number>();
  for (const c of completions) {
    if (boardWeight.has(c.tileId)) {
      boardByTeam.set(c.teamId, (boardByTeam.get(c.teamId) ?? 0) + earned(c, boardWeight, pointsMode));
    } else if (pieceWeight.has(c.tileId)) {
      boardByTeam.set(c.teamId, (boardByTeam.get(c.teamId) ?? 0) + earned(c, pieceWeight, pointsMode));
    } else if (missionWeight.has(c.tileId)) {
      bonusByTeam.set(c.teamId, (bonusByTeam.get(c.teamId) ?? 0) + earned(c, missionWeight, pointsMode));
    }
  }

  // A BRANCHING tile race (lib/raceRoutes) is scored in steps: a team walks ONE route, so the board
  // total is the number of steps and a team's score is the steps on its committed path. Counting
  // tiles would put every team under 100% forever (the alternatives it passed up are tiles too).
  const raceTiles = !pointsMode && board.some((t) => t.raceStep != null)
    ? board.map((t) => ({ ...t, position: t.position ?? 0 }))
    : null;
  if (raceTiles && isBranchingRoute(raceTiles)) {
    const graph = raceGraph(raceTiles);
    const steps = graph.lastStep + 1;
    const doneByTeam = new Map<number, number[]>();
    for (const c of completions) doneByTeam.set(c.teamId, [...(doneByTeam.get(c.teamId) ?? []), c.tileId]);
    return teams.map((team) => {
      const boardScore = teamRoute(graph, doneByTeam.get(team.id) ?? []).stepsDone;
      const bonusScore = (bonusByTeam.get(team.id) ?? 0) + (modeBonus?.byTeam[team.id] ?? 0);
      return {
        teamId: team.id,
        ...modeOf(team.id),
        boardScore,
        bonusScore,
        score: boardScore + bonusScore,
        total: steps,
        unit: 'tiles' as const,
        pct: steps > 0 ? Math.min(100, Math.round((boardScore / steps) * 100)) : 0,
      };
    });
  }

  // Tier bonuses (rules.tierBonus): bonus points, like a mission, so they never move the board total.
  const doneByTeam = new Map<number, Set<number>>();
  for (const c of completions) doneByTeam.set(c.teamId, (doneByTeam.get(c.teamId) ?? new Set<number>()).add(c.tileId));

  return teams.map((team) => {
    const boardScore = boardByTeam.get(team.id) ?? 0;
    const tierBonuses = tierLines(scope, rules, tierBands, doneByTeam.get(team.id) ?? new Set())
      .filter((l) => l.earned)
      .map((l) => ({ key: l.key, label: l.label, bonus: l.bonus }));
    const bonusScore = (bonusByTeam.get(team.id) ?? 0) + tierBonuses.reduce((sum, b) => sum + b.bonus, 0) + (modeBonus?.byTeam[team.id] ?? 0);
    return {
      teamId: team.id,
      ...modeOf(team.id),
      ...(tierBonuses.length ? { tierBonuses } : {}),
      boardScore,
      bonusScore,
      score: boardScore + bonusScore,
      total,
      unit: pointsMode ? 'pts' : 'tiles',
      // Board progress, from board points only. A first-finish bonus can push boardScore past the
      // total on its own, hence the clamp — it predates missions and is unrelated to them.
      pct: total > 0 ? Math.min(100, Math.round((boardScore / total) * 100)) : 0,
    };
  });
}

/**
 * The WHOLE pool's points total — what to pass as `boardPointsTotal` above.
 *
 * On a drip-feed board the denominator is the pool, not the slice currently drawn, or the percentage
 * leaps around as tiles are revealed. Null off a points board, where the denominator is a tile count
 * and there is nothing to sum. Missions and optional tiles are out, for the same reasons they are
 * out of `scoreTeams`: announcing a mission mid-event must not move the total under every team.
 */
export function boardPointsPool(scoringMode: string | null | undefined, tiles: ScoringTile[]): number | null {
  if (scoringMode !== 'points') return null;
  // A "Score each piece" combo counts as its pieces plus its set bonus (tileFullPoints).
  const parts = partsByCombo(tiles);
  return boardTiles(tiles)
    .filter((t) => !isOptional(t))
    .reduce((sum, t) => sum + tileFullPoints(t, parts.get(t.id)), 0);
}

/**
 * One team's score, for the surfaces that only ever show their own ("My Team", the captain board,
 * the player dashboard). Same maths, no array ceremony.
 */
export function scoreTeam(args: {
  scoringMode: string | null | undefined;
  rules?: EventRules;
  tiles: ScoringTile[];
  completions: ScoringCompletion[];
  teamId: number;
  boardPointsTotal?: number | null;
  tierBands?: TierBand[];
  modeBonus?: ModeBonus | null;
}): TeamScore {
  const [score] = scoreTeams({ ...args, teams: [{ id: args.teamId }] });
  return score;
}

/**
 * Where a team's bonus came from, named: "Elite tier bonus +100, missions +40". Everything in
 * `bonusScore` that isn't a tier bonus is mission points. Empty when there is no bonus.
 */
export function bonusSources(score: Pick<TeamScore, 'bonusScore' | 'tierBonuses' | 'modeBonus'>): string {
  const tiers = score.tierBonuses ?? [];
  const mode = score.modeBonus?.points ?? 0;
  const missions = score.bonusScore - tiers.reduce((sum, t) => sum + t.bonus, 0) - mode;
  const parts = tiers.map((t) => `${t.label} tier bonus +${t.bonus}`);
  if (mode > 0 && score.modeBonus) parts.push(`${score.modeBonus.label} +${mode}`);
  if (missions > 0) parts.push(`missions +${missions}`);
  return parts.join(', ');
}

/** "185 pts" / "185 pts +50 bonus" — the house phrasing, so every surface says it the same way. */
export function formatScore(score: Pick<TeamScore, 'score' | 'bonusScore' | 'unit'>): string {
  const base = `${score.score} ${score.unit}`;
  return score.bonusScore > 0 ? `${base} (+${score.bonusScore} bonus)` : base;
}
