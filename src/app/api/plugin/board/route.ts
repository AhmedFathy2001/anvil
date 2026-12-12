import { gridDims } from '@/lib/gridDims';
import { maskRaceTilesForTeams } from '@/lib/raceHideAheadDb';
import { competeStandings } from '@/lib/competeSettle';
import { isCompeteMeasure } from '@/lib/competeRules';
import { isRaceHidden } from '@/lib/raceHideAhead';
import { easeLiveForTeam, loadEaseContext } from '@/lib/raceEaseDb';
import { missionTileState } from '@/lib/tileState';
import { withHowItsWon } from '@/lib/tileWinWords';
import { parseTileMissionRules } from '@/lib/eventRules';
import { raceGraph, teamRoute, rankRaceTeams, roadOf } from '@/lib/raceRoutes';
import { eventRaceOpts, loadRacePicks } from '@/lib/raceRoutePicks';
import { NextResponse } from 'next/server';
import { primaryCredit } from '@/lib/comboSql';
import { partAmountPrefix } from '@/lib/comboPartGoal';
import { clogTileLooseSpec, clogTileRule } from '@/lib/clogTileWords';
import { eventForPluginRequest } from '@/lib/eventScope';
import { db } from '@/db';
import { events, tiles, teams, completions, submissions, eventParticipants } from '@/db/schema';
import { comboRuleLead, comboSentence, comboWeightOf, isComboTile, parseComboRule, partsByParent, scoresPieces, withoutParts } from '@/lib/combo';
import { tierBonusStatus, tierBonusText, tierPointsOf, tileFullPoints } from '@/lib/boardScoring';

/** "Each piece scores its own points: A 10, B 20. Set bonus +50 when the set is done." */
function piecesSentence(pieces: { label: string; points: number | null }[], bonus: number): string {
  const list = pieces.map((p) => `${p.label} ${p.points ?? 0}`).join(', ');
  return `Each piece scores its own points: ${list}.${bonus > 0 ? ` Set bonus +${bonus} when the set is done.` : ''}`;
}
import { partUnit } from '@/lib/comboPartView';
import { isIndividualMode } from '@/lib/statTracking';
import { eq, inArray, and, sql } from 'drizzle-orm';
import { verifyPluginToken, verifyPluginTokenForEvent, verifyPluginTokenUser, resolvePluginClan, pluginRsnHintOnly } from '@/lib/auth';
import { getTierBands } from '@/lib/pluginConfig';
import { tileTierKey } from '@/lib/tileFilter';
import { jsonWithEtag } from '@/lib/httpEtag';
import { notableItemFor, bossItemForStatKey } from '@/lib/tileIcons';
import { lapUnitNoun } from '@/lib/constants';
import { parseEventRules, hasRevealPolicy, visibleTiles, nextRevealAt, isMissionTile } from '@/lib/eventRules';
import { listTeamClaims } from '@/lib/tileClaims';
import { getItemMapping } from '@/lib/osrsItems';
import { isManualOnlyDropTile } from '@/lib/clogManual';
import { isMilestoneBasis, parseContributionSnapshot } from '@/lib/statTracking';
import { getStatStandings } from '@/lib/statStandings';
import { ttlMemo } from '@/lib/ttlMemo';
import { statLabel, statUnit } from '@/lib/tileKinds';
import { parseTrialRankTile } from '@/lib/barracudaTrials';
import { howItCounts, parseCountMode, parseSetsRequired, type CollectionRequirement } from '@/lib/collectionSets';
import { homeBoardForUser } from '@/lib/pluginHomeBoard';
import { standingsScopeForPlugin } from '@/lib/standingsAccess';
import { canSeeTeamProgress } from '@/lib/standingsVisibility';
import { conditionsSentence, parseConditions, toaBarWords } from '@/lib/tileConditions';
import { gearRulesSentence, hasGearRules, normalizeGearRules } from '@/lib/gearRules';
import { gearItemName } from '@/lib/bannedGear';
import { formatGp } from '@/lib/adminEventsFormat';
import { isRunConditions, runTileSentence } from '@/lib/runKinds';

// GET /api/plugin/board — the board for an event: every tile with its grid slot, a representative
// OSRS item icon, and which tiles each team has completed. Backs the Anvil clog tab's classic
// grid and tile-race track.
//
// Two modes:
//   • no params  → player-token authed; the caller's own *active* event, interactive (per-cell
//                  `complete` = your team, per-item progress = your team). readOnly=false.
//   • ?eventId=N → public callers get the old read-only preview. An authenticated character enrolled
//                  on that exact event gets their team-scoped interactive board even before it starts,
//                  so planning claims work where they are most useful.

// First OSRS item id usable as an in-game icon: a per-item requirement wins, else the first raw
// tracked item id. Returns -1 ("no item icon") for manual/stat tiles — the plugin substitutes a
// sprite. Mirrors ClogTaskModel.representativeItemId / OsrsBingoPlugin.dropIconId on the Java side.
function representativeItemId(trackedItemIds: string | null, itemRequirements: string | null): number {
  try {
    if (itemRequirements) {
      const reqs = JSON.parse(itemRequirements) as { itemId?: number }[];
      if (Array.isArray(reqs) && reqs[0]?.itemId != null) return reqs[0].itemId;
    }
  } catch { /* ignore malformed JSON */ }
  try {
    if (trackedItemIds) {
      const ids = JSON.parse(trackedItemIds) as number[];
      if (Array.isArray(ids) && typeof ids[0] === 'number') return ids[0];
    }
  } catch { /* ignore malformed JSON */ }
  return -1;
}

// All OSRS item ids on a tile (compound tiles like a "full moon set" track several distinct items),
// in a stable order: per-item requirement ids first, then any extra raw tracked ids. Empty for
// manual/stat tiles.
function allItemIds(trackedItemIds: string | null, itemRequirements: string | null): number[] {
  const ids: number[] = [];
  const push = (n: unknown) => {
    if (typeof n === 'number' && !ids.includes(n)) ids.push(n);
  };
  try {
    if (itemRequirements) {
      const reqs = JSON.parse(itemRequirements) as { itemId?: number }[];
      if (Array.isArray(reqs)) reqs.forEach((r) => push(r?.itemId));
    }
  } catch { /* ignore malformed JSON */ }
  try {
    if (trackedItemIds) {
      const raw = JSON.parse(trackedItemIds) as number[];
      if (Array.isArray(raw)) raw.forEach(push);
    }
  } catch { /* ignore malformed JSON */ }
  return ids;
}

// Human-readable "what actually counts toward this tile", shown on the plugin's tile-detail page
// so members see the requirement the way the website spells it out — not just the icon. Kept
// concise (one line; the plugin wraps it). Returns null only when the tile carries nothing to say.
function fmtClock(total: number): string {
  const m = Math.floor(total / 60);
  const s = total % 60;
  return `${m}:${String(s).padStart(2, '0')}`;
}
// Parse a JSON string-array column (sourceNpcs / targetNpcs) into a clean string list.
function jsonNames(json: string | null): string[] {
  if (!json) return [];
  try {
    const a = JSON.parse(json);
    return Array.isArray(a) ? a.filter((x: unknown): x is string => typeof x === 'string' && x.length > 0) : [];
  } catch {
    return [];
  }
}
/** The one-line rule for an item tile (lib/collectionSets howItCounts) — the site board says the same. */
function tileHowItCounts(t: typeof tiles.$inferSelect): string | null {
  let reqs: CollectionRequirement[] | null = null;
  try {
    reqs = t.itemRequirements ? (JSON.parse(t.itemRequirements) as CollectionRequirement[]) : null;
  } catch { /* malformed — fall through to the pool reading */ }
  return howItCounts({
    tileType: t.tileType,
    requiredAmount: t.requiredAmount,
    poolSize: allItemIds(t.trackedItemIds, null).length,
    countMode: t.countMode,
    itemRequirements: reqs,
    groupMode: t.groupMode,
    setsRequired: t.setsRequired,
  });
}

/**
 * A tile's conditions said after its requirement ("… Only a first counts."). A raid tile says its picks
 * itself; every tile then says its fight limits ("No food, no Stamina potion."), which the panel's
 * "What counts" showed nowhere before.
 */
function withConditions(t: typeof tiles.$inferSelect, req: string | null, itemName?: (id: number) => string | undefined): string | null {
  const all = parseConditions(t.conditions);
  const limits = all?.gear ? normalizeGearRules(all.gear) : null;
  const rules = limits && hasGearRules(limits) ? gearRulesSentence(limits, formatGp, itemName) : '';
  const tail = rules ? `${rules.charAt(0).toUpperCase()}${rules.slice(1)}.` : '';
  const c = t.tileType === 'raid' ? null : all;
  if (!c) return [req, tail].filter(Boolean).join(' ') || null;
  const extra: string[] = [];
  if (c.toaLevel) extra.push(`From a ToA raid at level ${toaBarWords(c.toaLevel)}${c.toaLevel.entry ? ' or Entry' : ''}.`);
  if (c.startCount) {
    const { op, n } = c.startCount;
    extra.push(op === 'lt' ? (n === 1 ? 'Only a first counts.' : `Only players under ${n} at the start.`) : `Only players over ${n} at the start.`);
  }
  return [req, ...extra, tail].filter(Boolean).join(' ') || null;
}

function tileRequirement(t: typeof tiles.$inferSelect): string | null {
  const amt = t.requiredAmount && t.requiredAmount > 0 ? t.requiredAmount.toLocaleString() : '';
  const names = (json: string | null): string[] => {
    if (!json) return [];
    try {
      const a = JSON.parse(json);
      return Array.isArray(a) ? a.filter((x: unknown): x is string => typeof x === 'string' && x.length > 0) : [];
    } catch {
      return [];
    }
  };
  const join = (arr: string[]) => arr.join(', ');
  switch (t.tileType) {
    case 'kill': {
      const npcs = names(t.targetNpcs);
      const who = npcs.length ? join(npcs) : 'the target NPC';
      return amt ? `Kill ${amt}× ${who}` : `Kill ${who}`;
    }
    case 'lap': {
      const courses = names(t.targetNpcs);
      // Sepulchre targets count floors/runs, not laps, so both the verb and the noun change.
      const noun = lapUnitNoun(courses);
      if (noun !== 'lap') {
        const where = courses.length ? join(courses) : 'the Hallowed Sepulchre';
        return amt ? `Complete ${amt} ${noun}s — ${where}` : `Complete ${where}`;
      }
      const where = courses.length ? join(courses) : 'the agility course';
      return amt ? `Run ${amt} laps of ${where}` : `Run a lap of ${where}`;
    }
    case 'pvp': {
      const sel = names(t.targetNpcs);
      const rsns = sel.filter((s) => s.startsWith('rsn:')).map((s) => s.slice(4));
      const who = rsns.length ? join(rsns) : 'rival-team players';
      return amt ? `Defeat ${amt}× ${who} in PvP` : `Defeat ${who} in PvP`;
    }
    case 'gain':
      return amt ? `Gather ${amt}` : null;
    case 'timed': {
      if (!t.timedActivity) return null;
      // Barracuda Trials rank tile: N runs at that exact rank, no cap.
      if (parseTrialRankTile(t.timedActivity)) {
        return t.requiredAmount && t.requiredAmount > 1 ? `${amt}× ${t.timedActivity}` : `Achieve ${t.timedActivity}`;
      }
      const cap = t.timeThresholdSeconds ? ` under ${fmtClock(t.timeThresholdSeconds)}` : '';
      const party = t.partySize ? ` (${t.partySize}-player)` : '';
      const level = t.minRaidLevel ? ` at raid level ${t.minRaidLevel}+` : '';
      return `Clear ${t.timedActivity}${cap}${party}${level}`;
    }
    case 'raid': {
      // A raid tile's whole rule is its conditions (lib/tileConditions).
      const c = parseConditions(t.conditions);
      // A run tile (lib/runKinds) never reads as a raid.
      if (c && isRunConditions(c)) return runTileSentence(c, t.requiredAmount ?? 1);
      return c ? `Clear ${amt || '1'}: ${conditionsSentence(c)}` : null;
    }
    case 'deathless': {
      if (!t.timedActivity) return null;
      const level = t.minRaidLevel ? ` at raid level ${t.minRaidLevel}+` : '';
      const party = t.timeThresholdSeconds ? ` (${t.timeThresholdSeconds}-player${t.partyTeamOnly ? ', all teammates' : ''})` : t.partyTeamOnly ? ' (all teammates)' : '';
      return (amt ? `${amt}× deathless ${t.timedActivity}` : `Deathless ${t.timedActivity}`) + level + party;
    }
    case 'diary': {
      const d = names(t.targetNpcs);
      const which = d.length ? join(d) : 'achievement diaries';
      return amt ? `Complete ${amt}× ${which}` : `Complete ${which}`;
    }
    case 'ca': {
      const c = names(t.targetNpcs);
      const which = c.length ? join(c) : 'combat tasks';
      return amt ? `Complete ${amt}× ${which}` : `Complete ${which}`;
    }
    case 'lms': {
      const cap = t.timeThresholdSeconds ?? 1;
      const place = cap === 1 ? 'Win' : `Place top-${cap} in`;
      return amt && amt !== '1' ? `${place} LMS ${amt}×` : `${place} LMS`;
    }
    case 'value':
    case 'valuetotal': {
      const gp = t.requiredAmount ? t.requiredAmount.toLocaleString() : '';
      const src = names(t.sourceNpcs);
      const from = src.length ? ` from ${join(src)}` : '';
      return t.tileType === 'valuetotal'
        ? `Collect ${gp} gp of loot${from}`
        : `A single haul worth ${gp} gp${from}`;
    }
    case 'clog': {
      // Collection-log tiles (lib/clogTileWords): the tile's own sentence.
      return clogTileRule(clogTileLooseSpec(t), t.trackingMode);
    }
    case 'drop':
    case 'collection': {
      // The how-it-counts sentence is its own field now (tileHowItCounts); this only adds where.
      const src = names(t.sourceNpcs);
      return src.length ? `Only counts from ${join(src)}` : null;
    }
    default:
      break;
  }
  // Stat tiles (skill XP / boss KC) — the label alone (often a custom name) doesn't convey the task.
  if (t.trackedStat) {
    // The stat's name as a person writes it (Kree'Arra, not kreeArra), and the verb for what the tile
    // counts: KC/XP gained during the event, or a lifetime total to reach for a milestone.
    const stat = statLabel(t.trackedStat, t.statType === 'kc' ? 'boss' : t.statType);
    const goal = t.statGoal && t.statGoal > 0 ? t.statGoal.toLocaleString() : '';
    const unit = statUnit(t.trackedStat, t.statType);
    const verb = isMilestoneBasis(t.statBasis) ? 'Reach' : 'Gain';
    const tail = unit ? ` ${unit}` : '';
    return goal ? `${verb} ${goal} ${stat}${tail}` : `${stat}${tail}`;
  }
  return null;
}

type EventRow = typeof events.$inferSelect;

// Shared board builder. `callerTeamId` null = read-only preview (no per-team view); a number =
// interactive for that team (per-cell + per-item progress).
// Exported so other board surfaces reuse the exact same shape.
export async function buildBoard(
  event: EventRow,
  callerTeamId: number | null,
  viewerUserId: number | null = null,
  // Who to judge the standings curtain by when that isn't the seat's own user — an alt reading its
  // main's home board has no seat here, but its person may still be on a team (lib/standingsAccess).
  curtainUserId: number | null = viewerUserId,
) {
  // Tiles stay hidden in-game until the host reveals them. Return the event shell with
  // an empty tile list (and no per-team completions, since those reference tiles) plus a
  // `tilesRevealed: false` flag the plugin can branch on. Mirrors the web board gate.
  if (!event.tilesRevealed) {
    const eventTeams = await db.query.teams.findMany({ where: eq(teams.eventId, event.id) });
    return {
      eventId: event.id,
      name: event.name,
      format: event.format,
      scoringMode: event.scoringMode,
      boardSize: event.boardSize,
      // A classic grid's columns when it isn't square (lib/gridDims). Absent = square, so square boards'
      // payloads and ETags are unchanged and older plugins (which assume square) read them as before.
      ...(event.boardCols != null ? { boardCols: event.boardCols } : {}),
      yourTeamId: callerTeamId ?? -1,
      readOnly: callerTeamId == null,
      tilesRevealed: false,
      tiles: [] as never[],
      teams: eventTeams.map((tm) => ({
        teamId: tm.id,
        name: tm.name,
        color: tm.color,
        completedTileIds: [] as number[],
      })),
    };
  }

  const [allEventTiles, eventTeams, tierBands] = await Promise.all([
    db.query.tiles.findMany({ where: eq(tiles.eventId, event.id) }),
    db.query.teams.findMany({ where: eq(teams.eventId, event.id) }),
    getTierBands(event.clanId),
  ]);
  const tierLabels = new Map(tierBands.map((band) => [band.key, band.label]));

  // Reveal-policy events (see lib/eventRules): members only ever receive the revealed subset —
  // hidden tile content must never reach a client. Completions/teams stay full-board (they only
  // reference revealed tiles anyway: hidden tiles can't be completed). Classic events pass through.
  const rules = parseEventRules(event.rules);
  const revealMode = hasRevealPolicy(rules);
  // Board cells only: a combo's parts (lib/combo) ride inside their combo's entry below.
  const boardRows = withoutParts(allEventTiles);
  const partsOf = partsByParent(allEventTiles);
  // A race tile's easier options the caller's team has open (lib/raceEase): only those, so one still
  // locked never reaches a client. They ride on their tile below, with what each takes.
  const easeCtx = callerTeamId != null ? await loadEaseContext(event).catch(() => null) : null;
  const easeLive = easeCtx && callerTeamId != null ? easeLiveForTeam(easeCtx, callerTeamId) : null;
  const easierOf = new Map<number, typeof allEventTiles>();
  if (easeLive) {
    for (const o of allEventTiles) {
      if (o.parentTileId != null && o.easeLevel != null && easeLive.has(o.id)) easierOf.set(o.parentTileId, [...(easierOf.get(o.parentTileId) ?? []), o]);
    }
  }
  // A race hiding the tiles past each team's next step (lib/raceHideAhead): the caller's team sees
  // those as locked "?" cells (a spectator sees what every team can). The panel is a player's view,
  // so it never sees through, staff included.
  const eventTiles = await maskRaceTilesForTeams(event, callerTeamId != null ? [callerTeamId] : [], visibleTiles(rules, boardRows));
  // Board tiles only: a mission hidden until its drop isn't even a number here.
  const hiddenTileCount = boardRows.filter((t) => !isMissionTile(t)).length - eventTiles.filter((t) => !isMissionTile(t)).length;

  // Raw tracked_item_ids predate per-item requirements, so they carry ids but no display names.
  // Resolve them once per server cache window and ship the names with the board: the in-game detail
  // view should say what counts, not make a player decode "6571, 28919, …" by hand. A mapping outage
  // degrades to the id without taking the board down.
  const trackedItemNames = new Map<number, string>();
  // Banned items' names for the fight-limit sentence: gear from its own list, anything else (a potion,
  // a tab) from the item mapping, fetched only when such a ban exists.
  const bannedIds = eventTiles.flatMap((t) => parseConditions(t.conditions)?.gear?.banned ?? []);
  const otherNames = new Map<number, string>();
  if (bannedIds.some((id) => !gearItemName(id))) {
    for (const it of await getItemMapping().catch(() => [])) if (bannedIds.includes(it.id)) otherNames.set(it.id, it.name);
  }
  const banName = (id: number) => gearItemName(id) ?? otherNames.get(id);
  // A child row (a combo's part, an easier option) as the tile page lists it: its name, and what it
  // takes when the name doesn't already say (the items, else its requirement).
  const childLine = (p: (typeof allEventTiles)[number]) => {
    const items = allItemIds(p.trackedItemIds, p.itemRequirements).map((id) => trackedItemNames.get(id) ?? `Item ${id}`);
    // Item parts say how many in front of the items ("1,024× Raw jumbo squid, …"); the rest say it in their requirement.
    const what = items.length ? `${partAmountPrefix(p)}${items.slice(0, 8).join(', ')}${items.length > 8 ? ` +${items.length - 8} more` : ''}` : tileRequirement(p);
    return { tileId: p.id, label: p.label, ...(what && what.trim().toLowerCase() !== p.label.trim().toLowerCase() ? { what } : {}) };
  };
  // A combo's parts name their items too (the tile page lists what each part takes).
  const named = [...eventTiles, ...eventTiles.flatMap((t) => [...(isComboTile(t) ? partsOf.get(t.id) ?? [] : []), ...(isRaceHidden(t) ? [] : easierOf.get(t.id) ?? [])])];
  const rawTrackedIds = new Set(named.flatMap((t) => allItemIds(t.trackedItemIds, t.itemRequirements)));
  for (const tile of named) {
    if (!tile.itemRequirements) continue;
    try {
      const requirements = JSON.parse(tile.itemRequirements) as { itemId?: number; name?: string }[];
      for (const requirement of requirements) {
        if (typeof requirement.itemId === 'number' && typeof requirement.name === 'string' && requirement.name.trim()) {
          trackedItemNames.set(requirement.itemId, requirement.name.trim());
        }
      }
    } catch { /* malformed requirements are handled by the ordinary id fallback below */ }
  }
  const unnamedTrackedIds = new Set([...rawTrackedIds].filter((id) => !trackedItemNames.has(id)));
  if (unnamedTrackedIds.size > 0) {
    try {
      for (const item of await getItemMapping()) {
        if (unnamedTrackedIds.has(item.id)) trackedItemNames.set(item.id, item.name);
      }
    } catch { /* the ids remain usable when both upstream item catalogues are unavailable */ }
  }

  // All completions across the event's tiles, grouped per team (drives the race pips + read-only).
  const tileIds = eventTiles.map((t) => t.id);
  const completionsByTeam = new Map<number, number[]>();
  const anyCompleted = new Set<number>();
  if (tileIds.length > 0) {
    const rows = await db
      .select({ teamId: completions.teamId, tileId: completions.tileId })
      .from(completions)
      .where(inArray(completions.tileId, tileIds));
    for (const r of rows) {
      if (!completionsByTeam.has(r.teamId)) completionsByTeam.set(r.teamId, []);
      completionsByTeam.get(r.teamId)!.push(r.tileId);
      anyCompleted.add(r.tileId);
    }
  }

  // HIDDEN STANDINGS (lib/standingsVisibility): other teams' completions are their progress. Cut to
  // the caller's own team(s) before anything below reads them — the race pips, "Teams done", and the
  // read-only board's "complete" (which was the union across every team). Staff see all of it.
  // Before the curtain cuts it: was a closed tile TAKEN, or did it run out? Only that bit leaves here.
  const takenAny = new Set(anyCompleted);
  const standingsScope = await standingsScopeForPlugin(event, { userId: curtainUserId, teamId: callerTeamId });
  if (standingsScope.hidden) {
    for (const teamId of [...completionsByTeam.keys()]) {
      if (!canSeeTeamProgress(standingsScope, teamId)) completionsByTeam.delete(teamId);
    }
    anyCompleted.clear();
    for (const ids of completionsByTeam.values()) for (const id of ids) anyCompleted.add(id);
  }

  // Interactive only: your team's completed set + per-item submission totals (for compound tiles).
  const yourCompleted = callerTeamId != null ? new Set(completionsByTeam.get(callerTeamId) ?? []) : null;
  const perItemMap = new Map<number, Map<number, number>>();
  if (callerTeamId != null && tileIds.length > 0) {
    const perItem = await db
      .select({
        tileId: submissions.tileId,
        itemId: submissions.itemId,
        total: sql<number>`COALESCE(SUM(${submissions.amount}), 0)`,
      })
      .from(submissions)
      .where(and(eq(submissions.teamId, callerTeamId), inArray(submissions.tileId, tileIds), primaryCredit()))
      .groupBy(submissions.tileId, submissions.itemId);
    for (const r of perItem) {
      if (r.itemId == null) continue;
      if (!perItemMap.has(r.tileId)) perItemMap.set(r.tileId, new Map());
      perItemMap.get(r.tileId)!.set(r.itemId, Number(r.total));
    }
  }

  // Who is on each tile, team-private like the claims below — a tile can take several people, so it's
  // the people and their amounts, biggest first, capped (a team KC tile can have everyone on it).
  //  • done tiles (`finishedBy`): the stat split frozen at completion (capped at the goal), else the
  //    submitted amounts, else the one member the completion credits;
  //  • open tiles (`contributors`): the submitted amounts so far, or each member's live KC/XP gain.
  type Who = { name: string; amount: number };
  const SHOWN = 5;
  const finishersByTile = new Map<number, { finishedBy: Who[]; finishedByMore: number; completedAt: string }>();
  const contributorsByTile = new Map<number, { contributors: Who[]; contributorsMore: number }>();
  if (callerTeamId != null && tileIds.length > 0) {
    const doneIds = [...(yourCompleted ?? [])];
    const hasOpenStat = eventTiles.some((t) => t.trackedStat && t.statType && t.statGoal && !yourCompleted?.has(t.id));
    const [teamCompletions, teamSubs, names, standings] = await Promise.all([
      doneIds.length
        ? db
            .select({
              tileId: completions.tileId,
              completedAt: completions.completedAt,
              creditPlayerId: completions.creditPlayerId,
              statContributions: completions.statContributions,
            })
            .from(completions)
            .where(and(eq(completions.teamId, callerTeamId), inArray(completions.tileId, doneIds)))
        : Promise.resolve([]),
      db
        .select({
          tileId: submissions.tileId,
          playerId: submissions.creditPlayerId,
          total: sql<number>`COALESCE(SUM(${submissions.amount}), 0)`,
        })
        .from(submissions)
        // The tile's own credits (a capped tile's cap counters are not progress — lib/tileCaps).
        .where(and(eq(submissions.teamId, callerTeamId), inArray(submissions.tileId, tileIds), primaryCredit()))
        .groupBy(submissions.tileId, submissions.creditPlayerId),
      db
        .select({ id: eventParticipants.id, name: eventParticipants.name })
        .from(eventParticipants)
        .where(eq(eventParticipants.teamId, callerTeamId)),
      // Every member's live gain per stat tile — one read per event, shared by every team's poll.
      hasOpenStat ? ttlMemo(`board-standings:${event.id}`, () => getStatStandings(event.id), 15_000) : Promise.resolve([]),
    ]);
    const nameOf = new Map(names.map((n) => [n.id, n.name]));
    const named = (rows: { playerId: number; amount: number }[]): Who[] =>
      rows
        .filter((r) => nameOf.has(r.playerId))
        .sort((a, b) => b.amount - a.amount || nameOf.get(a.playerId)!.localeCompare(nameOf.get(b.playerId)!))
        .map((r) => ({ name: nameOf.get(r.playerId)!, amount: r.amount }));
    const subsByTile = new Map<number, { playerId: number; amount: number }[]>();
    for (const r of teamSubs) {
      if (r.playerId == null) continue;
      const list = subsByTile.get(r.tileId) ?? [];
      list.push({ playerId: r.playerId, amount: Number(r.total) });
      subsByTile.set(r.tileId, list);
    }
    for (const c of teamCompletions) {
      const snap = parseContributionSnapshot(c.statContributions);
      const who = named(
        snap
          ? snap.split.map((r) => ({ playerId: r.playerId, amount: r.gained }))
          : subsByTile.get(c.tileId) ?? (c.creditPlayerId != null ? [{ playerId: c.creditPlayerId, amount: 0 }] : []),
      );
      finishersByTile.set(c.tileId, {
        finishedBy: who.slice(0, SHOWN),
        finishedByMore: Math.max(0, who.length - SHOWN),
        completedAt: c.completedAt,
      });
    }
    const statByTile = new Map(standings.map((st) => [st.tileId, st]));
    for (const t of eventTiles) {
      if (yourCompleted?.has(t.id)) continue;
      const st = statByTile.get(t.id);
      const who = named(
        st
          ? st.players.filter((p) => p.teamId === callerTeamId && p.gained > 0).map((p) => ({ playerId: p.playerId, amount: p.gained }))
          : (subsByTile.get(t.id) ?? []).filter((r) => r.amount > 0),
      );
      if (who.length > 0) {
        contributorsByTile.set(t.id, { contributors: who.slice(0, SHOWN), contributorsMore: Math.max(0, who.length - SHOWN) });
      }
    }
  }

  // TEAM-PRIVATE planning (lib/tileClaims): who on the caller's own team is going for which tile.
  // Interactive path only — the anonymous preview (callerTeamId null) must never carry a team's plan.
  // listTeamClaims already drops hidden and completed tiles. Absent when nobody has claimed a tile,
  // so a board without claims is byte-identical (and keeps its ETag) for every client.
  const claimsByTile = new Map<number, { name: string; note: string | null; mine: boolean }[]>();
  if (callerTeamId != null) {
    // Oldest claim first (then by name), so the order — and the ETag — is stable between fetches.
    const claims = (await listTeamClaims(event.id, callerTeamId, viewerUserId ?? -1)).sort(
      (a, b) => a.createdAt.localeCompare(b.createdAt) || a.name.localeCompare(b.name),
    );
    for (const c of claims) {
      claimsByTile.set(c.tileId, [...(claimsByTile.get(c.tileId) ?? []), { name: c.name, note: c.note, mine: c.mine }]);
    }
  }

  // Sort by board position so `index` (0..N-1) is the tile-race order and the grid's row/col math
  // lines up with the web BingoBoard.
  const sortedTiles = [...eventTiles].sort((a, b) => a.position - b.position);
  // Competitive tiles (lib/competeRules): each team's best result, cut like every other standing.
  const competeOf = new Map(
    (eventTiles.some((t) => isCompeteMeasure(t.compete)) ? await competeStandings(event.id).catch(() => []) : []).map((c) => [
      c.tileId,
      { measure: c.measure, rule: c.rule, standings: c.standings.filter((x) => canSeeTeamProgress(standingsScope, x.teamId)) },
    ]),
  );
  const teamName = new Map(eventTeams.map((tm) => [tm.id, tm.name]));
  // Row/column per tile: a classic grid's real column count (lib/gridDims); a list board's is its length.
  const cols = Math.max(1, gridDims(event).cols);

  // A BRANCHING tile race (lib/raceRoutes): each tile's step and links, and — for the caller's team —
  // whether it is open next, done, still ahead or closed. The panel draws the route from these.
  // Absent on every other board, so their payloads and ETags are unchanged.
  const routeGraph = event.format === 'tilerace' ? raceGraph(eventTiles) : null;
  // Every tile race (a straight line too): the panel reads it as an ordered step list (lib/pluginUi).
  const raceOn = !!routeGraph && routeGraph.nodes.length > 0;
  const callerPicks = raceOn && callerTeamId != null ? await loadRacePicks(event, callerTeamId) : null;
  // Completion times on the visible route, for the race order's tie-break (who got there first).
  const raceTimes = raceOn && tileIds.length
    ? await db.select({ teamId: completions.teamId, tileId: completions.tileId, completedAt: completions.completedAt }).from(completions).where(inArray(completions.tileId, routeGraph!.nodes.map((n) => n.id)))
    : [];
  const callerRoute = raceOn && yourCompleted ? teamRoute(routeGraph!, yourCompleted, callerPicks, eventRaceOpts(event)) : null;
  // Tier bonuses (rules.tierBonus, lib/boardScoring): the caller's team's way to each, or, read-only,
  // what each tier asks. Absent unless the board sets any, so other payloads and ETags are unchanged.
  const tierBonusLines = event.scoringMode === 'points' && rules.tierBonus
    ? tierBonusStatus({
        scoringMode: event.scoringMode,
        rules,
        tiles: allEventTiles,
        completions: callerTeamId != null ? [...(yourCompleted ?? [])].map((tileId) => ({ teamId: callerTeamId, tileId })) : [],
        teamId: callerTeamId ?? -1,
        tierBands,
      }).map((l) => ({ ...l, text: callerTeamId != null ? tierBonusText(l) : `Finish all ${l.total} ${l.label} tiles for +${l.bonus}` }))
    : [];

  return {
    eventId: event.id,
    name: event.name,
    format: event.format,
    scoringMode: event.scoringMode,
    boardSize: event.boardSize,
    // A classic grid's columns when it isn't square (lib/gridDims). Absent = square, so square boards'
    // payloads and ETags are unchanged and older plugins (which assume square) read them as before.
    ...(event.boardCols != null ? { boardCols: event.boardCols } : {}),
    yourTeamId: callerTeamId ?? -1,
    readOnly: callerTeamId == null,
    tilesRevealed: true,
    ...(tierBonusLines.length ? { tierBonuses: tierBonusLines } : {}),
    // Reveal-policy extras (absent on classic events, so their payloads/ETags are unchanged):
    // how tiles appear, how many are still hidden, and when the next one lands (null = no clock —
    // bounty draws on completion). Old plugins ignore unknown fields.
    ...(revealMode
      ? {
          revealPolicy: rules.revealPolicy,
          hiddenTileCount,
          nextRevealAt: nextRevealAt(event, rules, allEventTiles),
        }
      : {}),
    ...(raceOn
      ? {
          race: (() => {
            // The field, from what the caller may see (hidden standings already cut it to their team):
            // teams per steps-done, the leader's steps and the caller's rank — ranked by the same rule
            // and with the same completion times as the site (raceTimes, below).
            const ranked = rankRaceTeams(routeGraph!, eventTeams, raceTimes.filter((c) => completionsByTeam.has(c.teamId)))
              .filter((r) => completionsByTeam.has(r.teamId) || !standingsScope.hidden);
            const field = Array.from({ length: routeGraph!.lastStep + 2 }, () => 0);
            for (const r of ranked) field[r.stepsDone]++;
            const mine = ranked.find((r) => r.teamId === callerTeamId);
            return {
              steps: routeGraph!.lastStep + 1,
              mode: rules.raceRoad,
              path: callerRoute?.path ?? [],
              open: callerRoute?.open ?? [],
              pickFrom: callerRoute?.pickFrom ?? [],
              finished: callerRoute?.finished ?? false,
              rank: mine?.rank ?? null,
              entrants: ranked.length,
              leaderSteps: ranked[0]?.stepsDone ?? 0,
              field,
              // The race order itself (rank, steps), so the panel never re-sorts by name.
              standings: ranked.map((r) => ({ teamId: r.teamId, rank: r.rank, stepsDone: r.stepsDone, finished: r.finished })),
            };
          })(),
        }
      : {}),
    tiles: sortedTiles.map((t, index) => {
      // A "Score each piece" set (lib/combo) sits in the tier of its whole value, and is worth it.
      const pieces = event.scoringMode === 'points' && scoresPieces(t) ? partsOf.get(t.id) ?? [] : null;
      const tierKey = tileTierKey(tierPointsOf(t, partsOf.get(t.id) ?? []), tierBands);
      // Compound tiles carry several distinct items; surface the per-item breakdown so the plugin's
      // detail page can render the whole set like the website (progress is 0 in read-only preview).
      let itemRequirements:
        | { itemId: number; name: string; requiredAmount: number; currentAmount: number; group: string | null; groupRequire: number }[]
        | undefined;
      if (t.itemRequirements) {
        try {
          const reqs = JSON.parse(t.itemRequirements) as CollectionRequirement[];
          const totals = perItemMap.get(t.id);
          if (Array.isArray(reqs) && reqs.length > 0) {
            itemRequirements = reqs.map((r) => ({
              itemId: r.itemId,
              name: r.name,
              requiredAmount: r.requiredAmount,
              currentAmount: totals?.get(r.itemId) ?? 0,
              // Sets, so the sidebar can group the list the way the board does instead of a flat 24.
              group: r.group?.trim() || null,
              groupRequire: r.groupRequire ?? 0,
            }));
          }
        } catch { /* ignore malformed JSON */ }
      }
      return {
        tileId: t.id,
        position: t.position,
        index,
        row: Math.floor(t.position / cols),
        col: t.position % cols,
        label: t.label,
        description: t.description ?? null,
        points: pieces ? tileFullPoints(t, pieces) : t.points ?? 0,
        ...(pieces ? { setBonus: t.points ?? 0 } : {}),
        // Named difficulty is data, not something the plugin should reverse-engineer from points:
        // clans can rename and retune their bands. Both key + label make sidebar search useful for
        // a stable slug ("troll") and a customised display name alike.
        tierKey,
        tier: tierKey == null ? null : tierLabels.get(tierKey) ?? tierKey,
        // Tracked item first; timed/deathless tiles fall back to the activity's signature
        // reward (Colosseum → Dizana's quiver) so previews aren't a wall of book sprites.
        itemId: representativeItemId(t.trackedItemIds, t.itemRequirements) !== -1
          ? representativeItemId(t.trackedItemIds, t.itemRequirements)
          : (t.tileType === 'timed' || t.tileType === 'deathless'
            ? notableItemFor(t.timedActivity) ?? -1
            : ((t.statType === 'boss' || t.statType === 'kc') ? bossItemForStatKey(t.trackedStat) ?? -1 : -1)),
        itemIds: allItemIds(t.trackedItemIds, t.itemRequirements),
        trackedItems: allItemIds(t.trackedItemIds, t.itemRequirements).map((itemId) => ({
          itemId,
          name: trackedItemNames.get(itemId) ?? `Item ${itemId}`,
        })),
        requiredAmount: t.requiredAmount ?? 1,
        requirement: withConditions(t, tileRequirement(t), banName),
        // A race tile hidden ahead (lib/raceHideAhead) says nothing of itself, standings included.
        ...(competeOf.has(t.id) && !isRaceHidden(t)
          ? {
              compete: {
                measure: competeOf.get(t.id)!.measure,
                rule: competeOf.get(t.id)!.rule,
                top: competeOf.get(t.id)!.standings.slice(0, 5).map((x) => ({ team: teamName.get(x.teamId) ?? '', value: x.value, mine: x.teamId === callerTeamId })),
                mine: competeOf.get(t.id)!.standings.find((x) => x.teamId === callerTeamId)?.value ?? null,
              },
            }
          : {}),
        // A combo says its rule over its parts ("Done when the team does any one of: …").
        howItCounts: isComboTile(t)
          ? `${comboSentence(parseComboRule(t.comboRule), (partsOf.get(t.id) ?? []).map((p) => p.label), isIndividualMode(t.trackingMode))}${pieces ? ` ${piecesSentence(pieces, t.points ?? 0)}` : ''}`
          : // First to finish (lib/tileWinWords) said after the rule; a contest has its own `compete.rule`.
            withHowItsWon(tileHowItCounts(t), { firstOnly: t.firstOnly, mission: t.mission }),
        ...(isComboTile(t)
          ? { comboRule: parseComboRule(t.comboRule).mode, comboLead: comboRuleLead(parseComboRule(t.comboRule), (partsOf.get(t.id) ?? []).length), parts: (partsOf.get(t.id) ?? []).map((p) => {
                // What the part's count is in ("XP", "kills"), and a mix part's weight: the panel's part rows say both.
                const unit = partUnit(p, true);
                return { ...childLine(p), ...(unit ? { unit } : {}), ...(parseComboRule(t.comboRule).mode === 'mix' ? { weight: comboWeightOf(p) } : {}), ...(pieces ? { points: p.points ?? 0 } : {}) };
              }) }
          : {}),
        ...(!isRaceHidden(t) && easierOf.get(t.id)?.length ? { easier: easierOf.get(t.id)!.map(childLine) } : {}),
        ...(itemRequirements
          ? { groupMode: t.groupMode === 'all' ? 'all' : 'any', setsRequired: parseSetsRequired(t.setsRequired) }
          : {}),
        // "Different items" pools: which items already count, so the sidebar can tick them off.
        ...(!itemRequirements && parseCountMode(t.countMode) === 'distinct'
          ? { countMode: 'distinct', countedItemIds: [...(perItemMap.get(t.id) ?? new Map<number, number>())].filter(([, n]) => n > 0).map(([id]) => id) }
          : {}),
        // Source restriction ("Only from …") shown structured on the plugin detail page, matching
        // the website's "Only from" chips. Empty for tiles with no source filter.
        sources: jsonNames(t.sourceNpcs),
        optional: t.optional ? 1 : 0,
        // 1 = auto-tracking off; the plugin shows a "completed manually" note on the detail page.
        autoTrackDisabled: t.autoTrackDisabled ? 1 : 0,
        // Items that never arrive as a drop (bought / made / handed over) — the board's "Manual"
        // badge. The plugin treats these as manual too, instead of claiming it tracks them.
        ...(isManualOnlyDropTile(t) ? { manualOnly: true } : {}),
        category: t.category ?? null,
        // tileType + statType + statName let the plugin's preview classify the tile's kind and
        // show the skill icon, the same way the enrolled config view does.
        tileType: t.tileType ?? null,
        statType: t.statType ?? null,
        statName: t.trackedStat ?? null,
        // statName's readable form ("Kree'Arra", "Chambers of Xeric + CoX: CM") for the detail view.
        statLabel: t.trackedStat ? statLabel(t.trackedStat, t.statType === 'kc' ? 'boss' : t.statType) : null,
        complete: yourCompleted ? yourCompleted.has(t.id) : anyCompleted.has(t.id),
        // Reveal-policy state: when this tile went live, and when it was claimed / expired and
        // stopped accepting completions. Sent on reveal-mode events, and for missions on any board —
        // without it an expired or locked-out mission sat in the plugin's "Not done" list as Open.
        ...(revealMode || isMissionTile(t) ? { revealedAt: t.revealedAt ?? null, closedAt: t.closedAt ?? null } : {}),
        // A closed one: claimed by a team, or expired unclaimed (the panel's ⌛ Expired).
        // A closed one: taken ('claimed') or a timed one that ran out ('expired') — the shared tile-state
        // rule (lib/tileState). Never who took it, so hidden standings stay hidden.
        ...(t.closedAt && (revealMode || isMissionTile(t))
          ? {
              closedReason: missionTileState(
                { revealedAt: t.revealedAt, closedAt: t.closedAt, expiryHours: isMissionTile(t) ? parseTileMissionRules(t.rules).expiryHours : null },
                { claimed: takenAny.has(t.id), timed: rules.revealPolicy === 'rotating' },
              ).kind === 'expired' ? ('expired' as const) : ('claimed' as const),
            }
          : {}),
        ...(itemRequirements ? { itemRequirements } : {}),
        ...(raceOn && routeGraph!.byId.has(t.id)
          ? {
              raceStep: routeGraph!.byId.get(t.id)!.step,
              raceNext: routeGraph!.byId.get(t.id)!.next,
              raceFrom: routeGraph!.prev.get(t.id) ?? [],
              raceRoad: roadOf(routeGraph!, t.id),
              // How many tiles share its step (lane letters only mean something past one).
              raceLanes: routeGraph!.steps[routeGraph!.byId.get(t.id)!.step].length,
              ...(callerRoute ? { raceState: callerRoute.state.get(t.id) ?? null } : {}),
            }
          : {}),
        ...(claimsByTile.has(t.id) ? { claims: claimsByTile.get(t.id) } : {}),
        // A locked "?" past the team's next step (lib/raceHideAhead): nothing but where it sits.
        ...(isRaceHidden(t) ? { raceHidden: true as const } : {}),
        ...(finishersByTile.get(t.id) ?? {}),
        ...(contributorsByTile.get(t.id) ?? {}),
      };
    }),
    teams: eventTeams.map((tm) => ({
      teamId: tm.id,
      name: tm.name,
      color: tm.color,
      completedTileIds: completionsByTeam.get(tm.id) ?? [],
    })),
  };
}

/**
 * Which board a plugin request is about, and as whom. With an `eventId`, that event: an authenticated
 * participant is scoped to their team on it (before the start too), anyone else reads it read-only.
 * Without, the caller's own active event; an alt whose main is on a team gets that home board,
 * read-only — claims stay with the enrolled character. Null when there is no board to show.
 */
export async function pluginBoardScope(
  request: Request,
  eventId: number | null,
): Promise<{
  event: EventRow;
  teamId: number | null;
  userId: number | null;
  playerId: number | null;
  /** The person to judge hidden standings by (see buildBoard), when it differs from `userId`. */
  curtainUserId?: number | null;
} | null> {
  // A read: at the login screen the Jagex Launcher's character (X-RSN-Hint) may stand in for the
  // played name, so the team's plan is on the panel before Play. Claims, the write, never take it.
  const hint = { hintOnly: pluginRsnHintOnly(request) };
  if (eventId != null) {
    // Whose event is this? The id came from the query string, so it names any clan's board until
    // something asks — and this endpoint is deliberately anonymous, so nothing else will. A co-host's
    // address answers too: its members' plugins ask there (lib/eventScope eventForPluginRequest).
    const event = (await eventForPluginRequest(request, eventId))?.event;
    if (!event) return null;
    const auth = await verifyPluginTokenForEvent(request, eventId, hint);
    return { event, teamId: auth?.teamId ?? null, userId: auth?.userId ?? null, playerId: auth?.playerId ?? null };
  }
  const auth = await verifyPluginToken(request, hint);
  if (!auth) {
    const user = await verifyPluginTokenUser(request);
    const clan = user ? await resolvePluginClan(request, user.userId) : null;
    const home = user && clan ? await homeBoardForUser(clan.id, user.userId) : null;
    const event = home ? (await eventForPluginRequest(request, home.eventId))?.event : null;
    return event ? { event, teamId: null, userId: null, playerId: null, curtainUserId: user?.userId ?? null } : null;
  }
  const event = await db.query.events.findFirst({ where: eq(events.id, auth.eventId) });
  return event ? { event, teamId: auth.teamId, userId: auth.userId, playerId: auth.playerId } : null;
}

export async function GET(request: Request) {
  const eventIdParam = new URL(request.url).searchParams.get('eventId');
  if (eventIdParam) {
    const eventId = Number(eventIdParam);
    if (!Number.isFinite(eventId) || eventId <= 0) {
      return NextResponse.json({ error: 'Invalid eventId' }, { status: 400 });
    }
    const scope = await pluginBoardScope(request, eventId);
    if (!scope) return NextResponse.json({ error: 'Event not found' }, { status: 404 });
    // ETag/304: the clog re-fetches on tab-open but the board rarely changes — an unchanged fetch
    // returns 304 with no body (a 1000-tile board can be tens of KB gzipped). See lib/httpEtag.
    return jsonWithEtag(request, await buildBoard(scope.event, scope.teamId, scope.userId, scope.curtainUserId ?? scope.userId));
  }
  // Interactive path — the caller's own active event, scoped to their team; an alt gets the home
  // board read-only rather than a 401 the panel would show as "Couldn't load the board".
  const scope = await pluginBoardScope(request, null);
  if (!scope) {
    return NextResponse.json({ error: 'Unauthorized. Provide Authorization: Bearer <accountToken>' }, { status: 401 });
  }
  return jsonWithEtag(request, await buildBoard(scope.event, scope.teamId, scope.userId, scope.curtainUserId ?? scope.userId));
}
