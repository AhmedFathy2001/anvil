import { tileWeight } from './utils';
import { withOtherCharacters } from './personLabel';
import type { StatContributionSnapshot } from './statTracking';
import { turnInsOnTile } from './turnIns';
import { parseJsonArray } from './tileKinds';
import { scoresPieces } from './combo';

// One tile a member contributed to, with their amount on it (kills / drops / items / gp, or — for
// skill/boss tiles — their XP or KC gain).
export interface MemberTileContribution {
  tileId: number;
  label: string;
  tileType: string | null;
  // 'skill' | 'boss' for hiscores-tracked tiles (amount is an XP / KC gain); null for submission tiles.
  statType: string | null;
  amount: number; // summed amount: kill/drop count, gp, or XP/KC gained
  count: number; // number of the member's submissions on this tile (0 for stat-tracked tiles)
  completed: boolean; // did the team complete this tile
  // Open tiles only (points mode): what this work would be worth if the tile finished at this
  // pace — the tile's points × the member's share of the GOAL (not of the team's progress, so
  // 10 XP on a 10M tile is worth ~nothing even when nobody else has started). 0 when completed
  // or when the kind has no measurable goal.
  estPoints: number;
  // The tile's point weight — what estPoints is capped against when a team's estimates are summed.
  weight: number;
}

// Per-member contribution rollup for a single team.
export interface MemberContribution {
  playerId: number;
  name: string;
  // Split-by-contribution share of the team's earned tile weight (points mode). A completed tile's
  // weight is divided among the members who contributed to it — proportional to the amount each
  // submitted, or (for skill/boss tiles) the XP/KC each gained. Rounded for display, so the members'
  // points may not sum to the exact team total.
  points: number;
  // Distinct completed, non-optional tiles the member contributed to (a submission, or a stat gain).
  tasks: number;
  // Distinct not-yet-completed tiles they've put work into — effort that hasn't scored yet.
  inProgress: number;
  // Sum of their open tiles' estPoints, rounded — so a big grind that hasn't landed yet still shows.
  estPoints: number;
  // Credited turn-ins (lib/turnIns): an auto-ping tile (one row per kill) counts once, discrete
  // turn-ins count one each. Kept for sort tiebreaks and the per-person facts.
  submissions: number;
  // Per-tile detail, so a member row can drill down into exactly what they did.
  contributions: MemberTileContribution[];
  // Non-null = the member was subbed out (players.frozenAt). Their contribution stays in the totals
  // (frozen gains still count) but the UI marks them so it's clear they're no longer active.
  frozenAt?: string | null;
}

// Event-wide MVP: the single highest-scoring contributor across every team (not the best player on
// the top team). Carries their team so the UI can colour/label it.
export interface EventMvp {
  playerId: number;
  name: string;
  points: number;
  tasks: number;
  teamId: number;
  teamName: string;
  teamColor: string;
}

// The top contributor on a single team — the team-card MVP and the in-team MVP cards.
export interface TeamMvp {
  playerId: number;
  name: string;
  points: number;
  tasks: number;
}

// Pull the leader out of a computeMemberBreakdown() result (already sorted best-first). Returns null
// until someone has actually scored or completed a task, so an untouched team shows no MVP.
export function topMember(members: MemberContribution[]): TeamMvp | null {
  const top = members[0];
  if (!top || (top.points <= 0 && top.tasks <= 0)) return null;
  return { playerId: top.playerId, name: top.name, points: top.points, tasks: top.tasks };
}

/**
 * Multi-account 'per-person' rollup: merge each person's several account-rows into ONE contributor so
 * MVP + the breakdown list count the PERSON, not each alt. Rows sharing an owner (userId) are merged —
 * points sum, tile contributions union by tileId (tasks/inProgress re-derived from the union), and the
 * display name becomes "<lead RSN> +N". Guests (no owner) and single-account people pass through
 * untouched, so this is a no-op for 'per-account' events and every existing (maxAccounts=1) event.
 */
export function rollupByOwner(
  members: MemberContribution[],
  ownerByPlayerId: Map<number, number | null>,
): MemberContribution[] {
  const groups = new Map<string, MemberContribution[]>();
  for (const m of members) {
    const owner = ownerByPlayerId.get(m.playerId);
    const key = owner != null ? `u${owner}` : `p${m.playerId}`;
    const arr = groups.get(key);
    if (arr) arr.push(m);
    else groups.set(key, [m]);
  }
  const out: MemberContribution[] = [];
  for (const grp of groups.values()) {
    if (grp.length === 1) {
      out.push(grp[0]);
      continue;
    }
    const byTile = new Map<number, MemberTileContribution>();
    let submissions = 0;
    for (const m of grp) {
      submissions += m.submissions;
      for (const c of m.contributions) {
        const ex = byTile.get(c.tileId);
        if (ex) {
          ex.amount += c.amount;
          ex.count += c.count;
          ex.estPoints += c.estPoints;
          ex.completed = ex.completed || c.completed;
        } else {
          byTile.set(c.tileId, { ...c });
        }
      }
    }
    const contributions = [...byTile.values()];
    const lead = grp.reduce((a, b) => (b.points > a.points ? b : a));
    out.push({
      playerId: lead.playerId,
      name: withOtherCharacters(lead.name, grp.length - 1),
      points: grp.reduce((s, m) => s + m.points, 0),
      tasks: contributions.filter((c) => c.completed).length,
      inProgress: contributions.filter((c) => !c.completed).length,
      estPoints: grp.reduce((s, m) => s + m.estPoints, 0),
      submissions,
      contributions,
      frozenAt: grp.every((m) => m.frozenAt) ? lead.frozenAt : null,
    });
  }
  return out.sort(
    (a, b) => b.points - a.points || b.tasks - a.tasks || b.inProgress - a.inProgress || b.submissions - a.submissions,
  );
}

interface BreakdownPlayer {
  id: number;
  name: string;
  teamId: number | null;
  frozenAt?: string | null;
}
interface BreakdownTile {
  id: number;
  /** A combo PART (lib/combo): its work is credited to its combo — see foldCombosForBreakdown. */
  parentTileId?: number | null;
  label?: string | null;
  tileType?: string | null;
  /** A combo's rule (lib/combo): "Score each piece" keeps its parts as scoring tiles of their own. */
  comboRule?: string | null;
  trackedStat?: string | null; // set on skill/boss tiles — completed via hiscores, not submissions
  statType?: string | null; // 'skill' | 'boss'
  points?: number | null;
  optional?: number | null;
  // What "done" means, for the open-tile estimate (see estimateGoal).
  requiredAmount?: number | null;
  statGoal?: number | null;
  statBasis?: string | null;
  itemRequirements?: string | null;
  groupMode?: string | null;
}

/**
 * The amount that finishes a tile, in the same unit as a member's contribution to it — or null
 * when there isn't one to measure against: a milestone stat tile (a lifetime total, not a gain), a
 * single-haul value tile (no haul short of the bar counts for anything), and "any N sets"
 * collections (no single total).
 */
export function estimateGoal(tile: BreakdownTile): number | null {
  if (tile.trackedStat) {
    if (tile.statBasis === 'milestone') return null;
    return tile.statGoal && tile.statGoal > 0 ? tile.statGoal : null;
  }
  if (tile.tileType === 'value') return null;
  const reqs = parseJsonArray<{ requiredAmount?: number | null }>(tile.itemRequirements);
  if (reqs.length > 0) {
    if (tile.groupMode === 'any') return null;
    const total = reqs.reduce((sum, r) => sum + Math.max(1, r?.requiredAmount ?? 1), 0);
    return total > 0 ? total : null;
  }
  return Math.max(1, tile.requiredAmount ?? 1);
}

interface BreakdownCompletion {
  teamId: number;
  tileId: number;
  // The member the ENGINE credited: a stat tile finished by the hiscores sweep, or a solo count tile
  // where one person reaching the count IS the completion. Its absence is not "nobody" — it's "no
  // single obvious person", which is why the fallback below also accepts a one-member team.
  creditPlayerId?: number | null;
  // Frozen per-member KC/XP split captured when a STAT tile completed. When present, it (not the live
  // `statGains`) is the source of each member's share of this tile — the whole point is that a finished
  // tile's attribution stops drifting as the underlying stat keeps climbing. NULL/absent for submission
  // tiles and for legacy stat completions predating the freeze (those fall back to live statGains).
  statContributions?: StatContributionSnapshot | null;
  // Frozen rule-modified award (first-team bonus / reveal decay). When set, it replaces the tile's
  // live point weight in the member split so MVP math matches the team's actual score.
  awardedPoints?: number | null;
}
interface BreakdownSubmission {
  teamId: number;
  tileId: number;
  creditPlayerId: number | null;
  amount: number;
  /** lib/tileCaps: null/absent = the tile's own credit; 'cap:N' = a cap counter's (never work). */
  goal?: string | null;
}

/** The rows that say who did a tile's work: never a cap counter's (energy is not a turn-in). */
export function contributionRows<T extends { goal?: string | null }>(rows: T[]): T[] {
  return rows.some((r) => r.goal != null) ? rows.filter((r) => r.goal == null) : rows;
}

/** Each part of a combo weighs this much in its combo's split, shared by the part's own contributors. */
const PART_WEIGHT = 1000;

/**
 * COMBO tiles (lib/combo): a combo has no work of its own — its parts do. Fold every part's work onto
 * its combo, each part weighing the same (a part's own contributors share {@link PART_WEIGHT} in
 * proportion to what they did on it — kills, items or XP alike), and drop the parts themselves, which
 * are never board tiles and never score. Part completions go too: the combo's own completion is what
 * scores. A no-op on a board without combos.
 */
export function foldCombosForBreakdown<
  T extends BreakdownTile,
  C extends BreakdownCompletion,
  S extends BreakdownSubmission,
>(params: { players: BreakdownPlayer[]; tiles: T[]; completions: C[]; submissions: S[]; statGains?: StatGainMap; scoringMode?: string | null }): {
  tiles: T[];
  completions: C[];
  submissions: BreakdownSubmission[];
  statGains?: StatGainMap;
} {
  // Parts as rows of their own (parentTileId) or nested under their combo (lib/combo nestParts).
  const parentOf = new Map<number, number>();
  for (const t of params.tiles) {
    if (t.parentTileId != null) parentOf.set(t.id, t.parentTileId);
    for (const p of (t as { parts?: { id: number }[] }).parts ?? []) parentOf.set(p.id, t.id);
  }
  if (parentOf.size === 0) return params;
  // "Score each piece" (lib/combo ComboRule.pieces) on a points board: each part scores its own
  // points, so it stays a tile of its own here (its work, completions and points), while its work
  // still folds onto the combo too, whose own points are the set bonus.
  const pieceRows = new Map<number, T>();
  if (params.scoringMode === 'points') {
    const byId = new Map(params.tiles.map((t) => [t.id, t]));
    for (const t of params.tiles) {
      if (t.parentTileId != null) {
        const parent = byId.get(t.parentTileId);
        if (parent && scoresPieces(parent)) pieceRows.set(t.id, t);
      }
      if (!scoresPieces(t)) continue;
      for (const p of (t as { parts?: T[] }).parts ?? []) pieceRows.set(p.id, p);
    }
  }
  const teamOf = new Map(params.players.map((p) => [p.id, p.teamId]));
  // part → team → player → raw amount (submission amounts, or the stat gained).
  const work = new Map<number, Map<number, Map<number, number>>>();
  const add = (partId: number, teamId: number | null | undefined, playerId: number, amount: number) => {
    if (teamId == null || amount <= 0) return;
    const byTeam = work.get(partId) ?? new Map<number, Map<number, number>>();
    const byPlayer = byTeam.get(teamId) ?? new Map<number, number>();
    byPlayer.set(playerId, (byPlayer.get(playerId) ?? 0) + amount);
    byTeam.set(teamId, byPlayer);
    work.set(partId, byTeam);
  };
  const submissions: BreakdownSubmission[] = [];
  for (const s of params.submissions) {
    if (!parentOf.has(s.tileId)) {
      submissions.push(s);
      continue;
    }
    if (pieceRows.has(s.tileId)) submissions.push(s);
    if (s.goal == null && s.creditPlayerId != null) {
      add(s.tileId, s.teamId, s.creditPlayerId, s.amount);
    }
  }
  // A finished stat part's split was frozen at completion — that is its work for that team; the live
  // gain only stands in for a part a team hasn't finished (or a legacy completion with no split).
  const frozen = new Set<string>();
  for (const c of params.completions) {
    if (!parentOf.has(c.tileId) || !c.statContributions) continue;
    frozen.add(`${c.tileId}:${c.teamId}`);
    for (const r of c.statContributions.split) add(c.tileId, c.teamId, r.playerId, r.gained);
  }
  const statGains: StatGainMap = {};
  for (const [key, rows] of Object.entries(params.statGains ?? {})) {
    const tileId = Number(key);
    if (!parentOf.has(tileId) || pieceRows.has(tileId)) statGains[tileId] = rows;
    if (!parentOf.has(tileId)) continue;
    for (const r of rows) {
      const teamId = teamOf.get(r.playerId);
      if (!frozen.has(`${tileId}:${teamId}`)) add(tileId, teamId, r.playerId, r.gained);
    }
  }
  for (const [partId, byTeam] of work) {
    for (const [teamId, byPlayer] of byTeam) {
      const total = [...byPlayer.values()].reduce((a, b) => a + b, 0);
      if (total <= 0) continue;
      for (const [playerId, amount] of byPlayer) {
        submissions.push({ teamId, tileId: parentOf.get(partId)!, creditPlayerId: playerId, amount: Math.round((amount / total) * PART_WEIGHT) });
      }
    }
  }
  return {
    tiles: [...params.tiles.filter((t) => t.parentTileId == null), ...pieceRows.values()],
    completions: params.completions.filter((c) => !parentOf.has(c.tileId) || pieceRows.has(c.tileId)),
    submissions,
    statGains,
  };
}
// Per stat tile, each player's gain on the tracked stat (XP / KC). tileId → rows.
export type StatGainMap = Record<number, { playerId: number; gained: number }[]>;

/**
 * Break a team's contribution down per member. Completions are team-level (there's no
 * "member X completed this tile" record), so credit is derived from each member's actual work:
 *  • submission tiles (drop/kill/gp/…) split by the amount each member submitted;
 *  • skill/boss tiles split by the XP / KC each member gained (from `statGains`).
 * A completed, non-optional tile's point weight is divided among its contributors in proportion to
 * that work (a 500-kill tile worth 25 pts → 300/200 kills = 15/10 pts; a 1M-XP tile → by XP gained).
 *
 * Each member also carries a per-tile `contributions` list for a drill-down. Every roster member is
 * returned, sorted by points, then tasks.
 */
export function computeMemberBreakdown(params: {
  teamId: number;
  scoringMode: string | null | undefined;
  players: BreakdownPlayer[];
  tiles: BreakdownTile[];
  completions: BreakdownCompletion[];
  submissions: BreakdownSubmission[];
  statGains?: StatGainMap;
}): MemberContribution[] {
  const { teamId, scoringMode, players } = params;
  // Combo parts' work counts toward their combo (no-op on a board without combos).
  const { tiles, completions, submissions, statGains } = foldCombosForBreakdown({ ...params, scoringMode });
  const tileById = new Map(tiles.map((t) => [t.id, t]));
  const completedTileIds = new Set(
    completions.filter((c) => c.teamId === teamId).map((c) => c.tileId),
  );
  const teamPlayerIds = new Set(players.filter((p) => p.teamId === teamId).map((p) => p.id));
  const teamSubs = contributionRows(submissions.filter((s) => s.teamId === teamId && s.creditPlayerId != null));

  // playerId -> tileId -> { amount, count, stat }. `amount` is the split weight (submission amount,
  // or XP/KC gained); `count` is submissions (0 for stat tiles); `stat` marks a hiscores tile.
  const perPlayerTile = new Map<number, Map<number, { amount: number; count: number; stat: boolean }>>();
  const record = (pid: number, tileId: number, amount: number, count: number, stat: boolean) => {
    let byTile = perPlayerTile.get(pid);
    if (!byTile) {
      byTile = new Map();
      perPlayerTile.set(pid, byTile);
    }
    const entry = byTile.get(tileId) ?? { amount: 0, count: 0, stat };
    entry.amount += amount;
    entry.count += count;
    entry.stat = stat;
    byTile.set(tileId, entry);
  };

  for (const s of teamSubs) {
    record(s.creditPlayerId as number, s.tileId, Math.max(0, s.amount), 1, false);
  }

  // Completions with no per-submission signal still belong to someone when the answer is
  // unambiguous: the engine stamped `creditPlayerId` (a stat tile finished by the hiscores sweep, a
  // solo count tile), or the team has exactly one member, so the person IS the team. Without this a
  // ladder — where every "team" is one person — silently scored those tiles as nobody's, and the
  // individual board didn't add up to what the board said the team had.
  const soloPlayerId = teamPlayerIds.size === 1 ? [...teamPlayerIds][0] : null;
  const creditByTile = new Map<number, number>();
  for (const c of completions) {
    if (c.teamId !== teamId) continue;
    const pid = c.creditPlayerId ?? soloPlayerId;
    if (pid == null || !teamPlayerIds.has(pid)) continue;
    creditByTile.set(c.tileId, pid);
    // Zero-weight: it must not affect a split that real submissions already decide, but the member
    // needs an entry for the tile to count toward their task total and drill-down.
    record(pid, c.tileId, 0, 0, false);
  }
  // Completed stat tiles: use the split frozen at completion so each member's share can't drift as the
  // underlying KC/XP keeps climbing afterwards. Tracked here so the live pass below skips these tiles.
  const frozenStatTiles = new Set<number>();
  for (const c of completions) {
    if (c.teamId !== teamId || !c.statContributions) continue;
    const tile = tileById.get(c.tileId);
    if (!tile || !tile.trackedStat) continue;
    for (const r of c.statContributions.split) {
      if (!teamPlayerIds.has(r.playerId) || r.gained <= 0) continue;
      record(r.playerId, c.tileId, r.gained, 0, true);
    }
    frozenStatTiles.add(c.tileId);
  }
  // Skill/boss tiles without a frozen split (in-progress, or legacy completions): each team member's
  // live gain is their contribution.
  if (statGains) {
    for (const [key, rows] of Object.entries(statGains)) {
      const tileId = Number(key);
      if (frozenStatTiles.has(tileId)) continue; // already applied from the frozen split
      const tile = tileById.get(tileId);
      if (!tile || !tile.trackedStat) continue;
      for (const r of rows) {
        if (!teamPlayerIds.has(r.playerId) || r.gained <= 0) continue;
        record(r.playerId, tileId, r.gained, 0, true);
      }
    }
  }

  // Points: split each completed non-optional tile's weight among its contributors by amount.
  // A frozen awardedPoints (first-team bonus / reveal decay) replaces the live weight so the
  // member split sums to what the team actually scored.
  const awardByTile = new Map<number, number>();
  for (const c of completions) {
    if (c.teamId === teamId && c.awardedPoints != null) awardByTile.set(c.tileId, c.awardedPoints);
  }
  const pointsByPlayer = new Map<number, number>();
  for (const tileId of completedTileIds) {
    const tile = tileById.get(tileId);
    if (!tile || tile.optional) continue; // optional tiles don't score
    const weight = scoringMode === 'points' && awardByTile.has(tileId)
      ? awardByTile.get(tileId)!
      : tileWeight(scoringMode, tile.points);
    if (weight <= 0) continue;
    let total = 0;
    const contribs: [number, number][] = [];
    for (const [pid, byTile] of perPlayerTile) {
      const e = byTile.get(tileId);
      if (e && e.amount > 0) {
        total += e.amount;
        contribs.push([pid, e.amount]);
      }
    }
    if (total <= 0) {
      // No split to make — award the whole tile to whoever the completion credits (see above).
      const pid = creditByTile.get(tileId);
      if (pid != null) pointsByPlayer.set(pid, (pointsByPlayer.get(pid) ?? 0) + weight);
      continue; // otherwise it's a genuine team effort with no per-member signal yet
    }
    for (const [pid, amt] of contribs) {
      pointsByPlayer.set(pid, (pointsByPlayer.get(pid) ?? 0) + weight * (amt / total));
    }
  }

  return players
    .filter((p) => p.teamId === teamId)
    .map((p) => {
      const byTile = perPlayerTile.get(p.id);
      const contributions: MemberTileContribution[] = [];
      let subCount = 0;
      let tasks = 0;
      let estTotal = 0;
      if (byTile) {
        for (const [tileId, e] of byTile) {
          const tile = tileById.get(tileId);
          const completed = completedTileIds.has(tileId);
          // Turn-ins, not rows: a kill tile's 500 per-kill rows are one submission (lib/turnIns).
          if (!e.stat) subCount += turnInsOnTile(tile?.tileType, e.count);
          if (completed && tile && !tile.optional) tasks += 1;
          let estPoints = 0;
          if (!completed && tile && !tile.optional && scoringMode === 'points' && e.amount > 0) {
            const goal = estimateGoal(tile);
            if (goal) estPoints = tileWeight(scoringMode, tile.points) * Math.min(1, e.amount / goal);
          }
          estTotal += estPoints;
          contributions.push({
            tileId,
            label: tile?.label ?? `Tile #${tileId}`,
            tileType: tile?.tileType ?? null,
            statType: e.stat ? (tile?.statType ?? null) : null,
            amount: e.amount,
            count: e.count,
            completed,
            estPoints,
            weight: tile ? tileWeight(scoringMode, tile.points) : 0,
          });
        }
      }
      // Completed tiles first, then by how much they did.
      contributions.sort(
        (a, b) => Number(b.completed) - Number(a.completed) || b.amount - a.amount,
      );
      const inProgress = contributions.filter((c) => !c.completed).length;
      return {
        playerId: p.id,
        name: p.name,
        points: Math.round(pointsByPlayer.get(p.id) ?? 0),
        tasks,
        inProgress,
        estPoints: Math.round(estTotal),
        submissions: subCount,
        contributions,
        frozenAt: p.frozenAt ?? null,
      };
    })
    // Points first, then completed tasks, then anyone with in-progress effort, then raw submissions.
    .sort(
      (a, b) =>
        b.points - a.points ||
        b.tasks - a.tasks ||
        b.inProgress - a.inProgress ||
        b.submissions - a.submissions,
    );
}

/**
 * The team's estimated points still to come from open tiles: every member's estimate summed per
 * tile, each tile capped at its own points (several people on an "each member" tile could
 * otherwise add up past it). Add it to the team's real score for an estimated total.
 */
export function teamEstimate(members: MemberContribution[]): number {
  const perTile = new Map<number, { est: number; weight: number }>();
  for (const m of members) {
    for (const c of m.contributions) {
      if (c.completed || c.estPoints <= 0) continue;
      const t = perTile.get(c.tileId) ?? { est: 0, weight: c.weight };
      t.est += c.estPoints;
      perTile.set(c.tileId, t);
    }
  }
  let total = 0;
  for (const t of perTile.values()) total += Math.min(t.est, t.weight);
  return Math.round(total);
}

// One row of the individual ladder — a player (or a rolled-up person) ranked event-wide by points.
export interface IndividualStanding {
  playerId: number; // the lead account's id (per-person rollup uses the top-scoring account)
  name: string;
  points: number;
  tasks: number;
  teamId: number;
  teamName: string;
  teamColor: string;
  frozenAt?: string | null;
}

// The full event-wide INDIVIDUAL leaderboard: every team's member breakdown, concatenated and
// re-sorted best-first. For 'per-person' events a person's alts are rolled into one row first (they
// share a solo team in the ladder's default one-team-each enrollment). Drives the ladder render;
// same inputs as computeEventMvp (which is just this list's head).
export function computeIndividualStandings(params: {
  scoringMode: string | null | undefined;
  teams: { id: number; name: string; color: string }[];
  players: BreakdownPlayer[];
  tiles: BreakdownTile[];
  completions: BreakdownCompletion[];
  submissions: BreakdownSubmission[];
  statGains?: StatGainMap;
  ownerByPlayerId?: Map<number, number | null>;
  accountSlotMode?: string | null;
}): IndividualStanding[] {
  const { scoringMode, teams, players, tiles, completions, submissions, statGains, ownerByPlayerId, accountSlotMode } = params;
  const perPerson = accountSlotMode === 'per-person' && !!ownerByPlayerId;
  const out: IndividualStanding[] = [];
  for (const team of teams) {
    const raw = computeMemberBreakdown({ teamId: team.id, scoringMode, players, tiles, completions, submissions, statGains });
    const members = perPerson ? rollupByOwner(raw, ownerByPlayerId!) : raw;
    for (const m of members) {
      out.push({
        playerId: m.playerId,
        name: m.name,
        points: m.points,
        tasks: m.tasks,
        teamId: team.id,
        teamName: team.name,
        teamColor: team.color,
        frozenAt: m.frozenAt ?? null,
      });
    }
  }
  return out.sort((a, b) => b.points - a.points || b.tasks - a.tasks || a.name.localeCompare(b.name));
}

// The event MVP — highest points (then tasks) across ALL teams' members. Returns null until someone
// has actually scored or completed a task.
export function computeEventMvp(params: {
  scoringMode: string | null | undefined;
  teams: { id: number; name: string; color: string }[];
  players: BreakdownPlayer[];
  tiles: BreakdownTile[];
  completions: BreakdownCompletion[];
  submissions: BreakdownSubmission[];
  statGains?: StatGainMap;
  // Multi-account 'per-person': roll a person's accounts into one contributor before ranking the MVP.
  ownerByPlayerId?: Map<number, number | null>;
  accountSlotMode?: string | null;
}): EventMvp | null {
  const { scoringMode, teams, players, tiles, completions, submissions, statGains, ownerByPlayerId, accountSlotMode } = params;
  const perPerson = accountSlotMode === 'per-person' && !!ownerByPlayerId;
  let best: EventMvp | null = null;
  for (const team of teams) {
    const raw = computeMemberBreakdown({
      teamId: team.id,
      scoringMode,
      players,
      tiles,
      completions,
      submissions,
      statGains,
    });
    const members = perPerson ? rollupByOwner(raw, ownerByPlayerId!) : raw;
    for (const m of members) {
      if (
        !best ||
        m.points > best.points ||
        (m.points === best.points && m.tasks > best.tasks)
      ) {
        best = {
          playerId: m.playerId,
          name: m.name,
          points: m.points,
          tasks: m.tasks,
          teamId: team.id,
          teamName: team.name,
          teamColor: team.color,
        };
      }
    }
  }
  return best && (best.points > 0 || best.tasks > 0) ? best : null;
}
