import { withItemVariants } from '@/lib/itemVariants';
import { dropHiddenEase, easeVisibleFor, loadEaseContext } from '@/lib/raceEaseDb';
import { prefixPracticeLabels } from '@/lib/pluginBoardTiles';
import { raceHideOn } from '@/lib/raceHideAheadDb';
import { raceGraph, teamRoute, rankRaceTeams, roadOf } from '@/lib/raceRoutes';
import { eventRaceOpts, loadRacePicks } from '@/lib/raceRoutePicks';
import { pluginGameCounters } from '@/lib/gameCounters';
import { pluginLevelRules } from '@/lib/levelRulesStore';
import { snakesPanel, type SnakesPanel } from '@/lib/gameModes/snakesDb';
import { gameModeOf } from '@/lib/gameModes/rules';
import { holdingsOf, loadHolds, tsMs } from '@/lib/gameModes/territoryDb';
import { territoryWatchTiles } from '@/lib/gameModes/territory';
import { standingsHidden } from '@/lib/standingsVisibility';
import { resolvePluginClan } from '@/lib/auth';
import { howItCounts, parseCountMode, parseSetsRequired } from '@/lib/collectionSets';
import { withHowItsWon } from '@/lib/tileWinWords';
import { countedLuckCandidates } from '@/lib/clogLuckBoard';
import { db } from '@/db';
import { events, tiles, teams, submissions, eventParticipants, completions, clanRoster, eventStartProofs } from '@/db/schema';
import { eq, and, sql, inArray, isNull } from 'drizzle-orm';
import { pluginViewerRsn } from '@/lib/auth';
import { requireSecret } from '@/lib/env';
import {
  buildSchedule,
  pluginScheduleViewer,
  getActiveWeekly,
  getActiveWeeklyMetrics,
  getNotificationWebhooks,
  getFunDeathMessages,
  getDeathTaunts,
  getSpoonTaunts,
  getAlwaysNotifyItems,
  getAlwaysNotifyItemIds,
  getShowKillCount,
  getDropRarityFloor,
  getDropFacts,
  getClanDisplayName,
  getTierBands,
  personalBestActivities,
  NOTIFY_CHANNELS,
  type NotifyChannel,
  type PluginWebhooks,
} from '@/lib/pluginConfig';
import { notableItemFor, bossItemForStatKey } from '@/lib/tileIcons';
import { statKeys } from '@/lib/tileKinds';
import { clogTileSpec, pluginClogEntry } from '@/lib/clogTiles';
import { caTaskKey, countProgress, memberProgress, submissionCreditKey } from '@/lib/countProgress';
import { parseTrialRankTile } from '@/lib/barracudaTrials';
import { lapUnitNoun, metricKeys } from '@/lib/constants';
import { ROLL_TABLES, rollItemIds } from '@/lib/rollTables';
import { computeGain, isIndividualMode, isMilestoneBasis, parseContributionSnapshot } from '@/lib/statTracking';
import { eligibleSinceReveal, gainSinceReveal, parseRevealStats } from '@/lib/revealStats';
import type { HiscoresSnapshot } from '@/lib/hiscores';
import { ttlMemo } from '@/lib/ttlMemo';

// How stale a team's stat-tile progress may be in the side panel. Plugin polls are ~30s apart anyway.
const TEAM_STATS_TTL_MS = 10_000;
import { kcNamesForKey } from '@/lib/pluginStats';
import { isActivityKey } from '@/lib/hiscoresActivities';
import { liveStatsForMembers, parseStatKeyTimes } from '@/lib/liveStats';
import { serverInfo } from '@/lib/serverInfo';
import { pluginClansFor } from '@/lib/pluginClans';
import { boardPointsPool, scoreTeam } from '@/lib/boardScoring';
import { countedModes, statGainWithModes } from '@/lib/modeStats';
import { lockedMissionPreviews, visibleTiles, parseEventRules, hasRevealPolicy, nextRevealAt, nextMissionAt, isMissionTile, parseTileMissionRules, missionPrizeSummary } from '@/lib/eventRules';
import { startProofState } from '@/lib/startProof';
import { combatTaskVarps } from '@/lib/combatTasks';
import { pluginGameValues } from '@/lib/gameValues';
import { isLadderFormat } from '@/lib/utils';
import { getLadderBoards, toPluginStandings, type PluginStandings } from '@/lib/ladderStandings';
import { getCofferBalance } from '@/lib/coffer';
import crypto from 'crypto';
import { playedCharacter } from '@/lib/pluginAccount';
import { activeNow, panelSchedule, panelTiles, ACTIVE_WINDOW_MS, type WorkSighting } from '@/lib/pluginPanel';
import { needsRaidFacts, parseConditions } from '@/lib/tileConditions';
import { hasInvocationRule } from '@/lib/toaInvocations';
import { COMING_SOON_PANEL_LINE, NEXT_PLUGIN, nextPluginPending, tileComingSoonFeatures } from '@/lib/pluginFeatureGate';
import { compareVersions } from '@/lib/tileRequirementChecks';
import { NEEDS_PLUGIN_LINE, RAID_TILE_TYPE, raidFactsSupportedBy, raidKeys, startCountOfSnapshot, takeLine, tileStartKeys, tileStartWhat } from '@/lib/tileConditionsCheck';
import { pluginVersionHeader } from '@/lib/pluginSeen';
import { parseStamp } from '@/lib/dbTime';
import { tilePingMax } from '@/lib/pingMax';
import { clanBoostLevel } from '@/lib/clanBoosts';
import { capEligible, capEntryLabel, cappedProgress, capVirtualTileId, CAP_REQUIRED, counterNoun, parseCapBy, type CapRow } from '@/lib/tileCaps';
import { comboNeeded, comboWeightOf, evaluateCombo, isComboTile, parseComboRule, partsByParent } from '@/lib/combo';

const CODEWORD_SECRET = requireSecret('CODEWORD_SECRET', 'dev-codeword-secret');

// The roll tables as the plugin needs them: ids to match loot against, the vestige to watch for, and
// the cadence. Item NAMES stay server-side — they exist for the tile editor's fill button, and the
// plugin already knows how to name an item id.
// Sent EMPTY for now: the plugin's "Roll N of 3" line counted every unique (Virtus pieces, ingots,
// the boss's item) toward the vestige, but only vestige rolls count (each miss drops a gold ring), so
// the line was wrong and its "the count was off, re-anchoring" fallback showed up in drop posts.
// With no tables the plugin says nothing; ROLL_TABLES still serves the tile editor.
export const pluginRollTables: { boss: string; rollItemIds: number[]; vestigeItemId: number; vestigeName: string; rollsPerVestige: number }[] = [];
export const pluginRollTablesWhenFixed = ROLL_TABLES.map((t) => ({
  boss: t.boss,
  rollItemIds: rollItemIds(t),
  vestigeItemId: t.vestigeItemId,
  vestigeName: t.vestigeName,
  rollsPerVestige: t.rollsPerVestige,
}));

// The plugin only needs to know WHICH notification channels are live, never the webhook URLs
// themselves — it posts to /api/plugin/notify and the server forwards to Discord. Sending the raw
// URLs would let a plugin call them directly, which the RuneLite plugin hub forbids. Clips are
// excluded: those post to a user-pasted webhook configured in the plugin, not via the site.
//
// One flag per channel, derived rather than listed: a channel added to NOTIFY_CHANNELS shows up here
// without a second edit, and the two can't drift into disagreeing about what exists.
export function notifyFlags(webhooks: PluginWebhooks) {
  return Object.fromEntries(NOTIFY_CHANNELS.map((c) => [c, !!webhooks[c]])) as Record<
    NotifyChannel,
    boolean
  >;
}

function generateCodeword(playerId: number, eventId: number): string {
  const date = new Date().toISOString().slice(0, 10);
  const hmac = crypto.createHmac('sha256', CODEWORD_SECRET);
  hmac.update(`${playerId}:${eventId}:${date}`);
  return hmac.digest('hex').slice(0, 6).toUpperCase();
}



// The active weekly comps' metrics as plugin-pushable names: boss metrics expand to their KC-line
// names, skill metrics are the lowercase skill name (each one, when several are added together). Merged into trackedKcNames/trackedSkillNames so
// the plugin pushes SOTW/BOTW live (debounced 15 s, same machinery as bingo tiles) even for a member
// with no active bingo event.
async function weeklyTrackedNames(clanId: number): Promise<{ kc: string[]; skills: string[] }> {
  const metrics = await getActiveWeeklyMetrics(clanId);
  return {
    kc: metrics.filter((m) => m.type === 'boss').flatMap((m) => metricKeys(m.metric).flatMap(kcNamesForKey)),
    skills: metrics.filter((m) => m.type === 'skill').flatMap((m) => metricKeys(m.metric)),
  };
}

// Everything in the plugin's read-bootstrap that is the SAME for every member of a clan — the active
// weekly, notification webhooks, death/spoon pools, notify floors, tier bands, drop facts, luck
// candidates, the clan's name. Every client re-read all of it on every 30s poll (~20 queries), so it
// is computed once per clan per CLAN_SETTINGS_TTL_MS. An admin's settings edit reaches plugins within
// that window, which is well inside what a poll interval already implies.
const CLAN_SETTINGS_TTL_MS = 30_000;

export function clanPluginSettings(clanId: number) {
  return ttlMemo(`plugin-clan-settings:${clanId}`, async () => {
    const [activeWeekly, weeklyNames, webhooks, funDeathMessages, deathTaunts, spoonTaunts, alwaysNotifyItems, showKillCount, dropRarityFloor, tiers, facts, luckItems, clanName] =
      await Promise.all([
        getActiveWeekly(clanId),
        weeklyTrackedNames(clanId),
        getNotificationWebhooks(clanId),
        getFunDeathMessages(clanId),
        getDeathTaunts(clanId),
        getSpoonTaunts(clanId),
        getAlwaysNotifyItems(clanId),
        getShowKillCount(clanId),
        getDropRarityFloor(clanId),
        getTierBands(clanId),
        getDropFacts(clanId),
        countedLuckCandidates(clanId),
        getClanDisplayName(clanId),
      ]);
    // A boss week makes that boss's collection-log items always-reportable, price aside.
    const alwaysNotifyItemIds = await getAlwaysNotifyItemIds(
      clanId,
      activeWeekly?.type === 'boss' ? activeWeekly.metric : null,
    );
    return { activeWeekly, weeklyNames, webhooks, funDeathMessages, deathTaunts, spoonTaunts, alwaysNotifyItems, showKillCount, dropRarityFloor, tiers, facts, luckItems, clanName, alwaysNotifyItemIds };
  }, CLAN_SETTINGS_TTL_MS);
}

/** The plugin caller a config is built for. Null builds the TEAM view (lib/push/views) instead. */
export interface ConfigViewer {
  playerId: number;
  userId: number | null;
  rsn: string | null;
  request: Request;
}

/** One member's own numbers in the team view: c = their progress on a per-member tile, y = their stat gain. */
export interface MemberOwn {
  c: Record<number, number>;
  y: Record<number, number>;
}

type PluginClan = NonNullable<Awaited<ReturnType<typeof resolvePluginClan>>>;

/**
 * The enrolled /api/plugin/config body for one seat — or, with no viewer, for the whole TEAM: the
 * same reading with nothing caller-specific in it (no codeword, schedule, start proof, "You"), and
 * every member's own numbers in `members` so each teammate's plugin can pick out its own. The push
 * server sends that one answer to every teammate (lib/push/views), which is why it has to come from
 * the very code the route answers with.
 */
export async function buildEnrolledConfig(args: {
  eventId: number;
  teamId: number;
  clan: PluginClan;
  viewer: ConfigViewer | null;
  /**
   * Only the tracked lists matter: another board the same character is on, folded into the active
   * board's config (lib/pluginBoards). Skips the viewer's schedule, clan switcher and level rules,
   * which the active board's answer already carries.
   */
  trackedOnly?: boolean;
}) {
  const { eventId, teamId, clan, viewer, trackedOnly = false } = args;
  const playerId = viewer?.playerId ?? null;
  const members: Record<number, MemberOwn> = {};
  const memberOwn = (id: number) => (members[id] ??= { c: {}, y: {} });

  // clan-scope: global -- the id came from a row this request already established, so the clan is settled upstream.
  const event = await db.query.events.findFirst({
    where: eq(events.id, eventId),
  });
  if (!event) {
    return { ok: false as const, error: 'Event not found', status: 404 };
  }

  const team = await db.query.teams.findFirst({
    where: eq(teams.id, teamId),
  });
  if (!team) {
    return { ok: false as const, error: 'Team not found', status: 404 };
  }

  // Tiles stay hidden in-game until the host reveals them: with `tilesRevealed` off we
  // feed the tracked-tile builders empty inputs, so trackedStats/Drops/Kills/Timed all
  // come back empty while the rest of the config (schedule, weekly, notify flags) still
  // flows. Mirrors the web board + plugin board gates.
  const tilesRevealed = !!event.tilesRevealed;

  // Reveal-policy events (lib/eventRules) narrow that further per-tile: the plugin only ever
  // learns about REVEALED tiles (hidden tile content must never reach a client), and only
  // still-open ones are worth detecting for — a claimed bounty tile is done rotating. The
  // full-board rows stay server-side; completed-tile labels resolve off the revealed subset
  // (a completed tile is revealed by definition).
  const everyEventTile = tilesRevealed
    ? await db.query.tiles.findMany({ where: eq(tiles.eventId, eventId) })
    : [];
  // A race's EASIER OPTIONS (lib/raceEase) reach the plugin only while they are live for this team:
  // one the clock or a lifeline hasn't opened is dropped here, so nothing below can name or watch it.
  const easeCtx = await loadEaseContext(event);
  const fullEventTiles = easeCtx ? dropHiddenEase(easeCtx, easeVisibleFor(easeCtx, { teamIds: [teamId] }), everyEventTile) : everyEventTile;
  const rules = parseEventRules(event.rules);
  const worldModes = countedModes(rules);
  const revealMode = hasRevealPolicy(rules);

  // STARTING SHOT (lib/startProof): what this player still owes, plus the keyword only they get.
  // Null on every event that doesn't ask for one, so an older plugin sees nothing new and a newer
  // one hides its button. The keyword is stable for the whole event, so it never churns the ETag.
  const startProofRow = rules.startProof && playerId != null
    ? await db.query.eventStartProofs.findFirst({
        where: and(eq(eventStartProofs.eventId, event.id), eq(eventStartProofs.playerId, playerId)),
      })
    : null;
  const startProof = rules.startProof && playerId != null
    ? startProofState({ cfg: rules.startProof, event, playerId, proof: startProofRow ?? null })
    : null;
  // The tiles the plugin may track: board tiles are policy-gated (revealed + open on a reveal board,
  // all on classic); MISSION tiles are always hidden until announced, so a hidden mission never leaks
  // into the tracked lists even on a classic board.
  // A BRANCHING tile race (lib/raceRoutes) narrows the board to the team's route: the tiles open
  // for it now, plus the ones it finished. Locked tiles ahead and the alternatives it passed up
  // would only be refused by the site, so the rule table never watches them. Combo parts follow
  // their combo. (A straight-line race keeps today's config: every tile, the site holds the order.)
  // Visible tiles only: a tile the board hasn't revealed never reaches the panel, not even as a label.
  const raceGraphRows = event.format === 'tilerace' ? raceGraph(visibleTiles(rules, fullEventTiles)) : null;
  let raceVisible: Set<number> | null = null;
  // The panel's "Your race" card (lib/pluginUi homeUi): position, rank, the leader and the tiles up next.
  let raceSummary: {
    steps: number; stepsDone: number; finished: boolean; mode: 'achieve' | 'choose' | 'open';
    open: { tileId: number; label: string; road: string }[]; pickFrom: { tileId: number; label: string; road: string }[];
    rank: number | null; entrants: number; leaderSteps: number; atYourStep: number; ahead: number;
  } | null = null;
  if (raceGraphRows?.branching) {
    const doneRows = await db.select({ tileId: completions.tileId }).from(completions).where(eq(completions.teamId, teamId));
    const route = teamRoute(raceGraphRows, doneRows.map((r) => r.tileId), await loadRacePicks(event, teamId), eventRaceOpts(event));
    raceVisible = new Set([...route.open, ...[...route.state].filter(([, st]) => st === 'done').map(([id]) => id)]);
    const ids = raceGraphRows.nodes.map((n) => n.id);
    const everyone = ids.length
      ? await db.select({ teamId: completions.teamId, tileId: completions.tileId, completedAt: completions.completedAt }).from(completions).where(inArray(completions.tileId, ids))
      : [];
    const eventTeamRows = await db.select({ id: teams.id, name: teams.name }).from(teams).where(eq(teams.eventId, event.id));
    // Hidden standings (lib/standingsVisibility): the card shows the team's own line only.
    const curtained = standingsHidden(event);
    const ranked = rankRaceTeams(raceGraphRows, curtained ? eventTeamRows.filter((t) => t.id === teamId) : eventTeamRows, everyone);
    const mine = ranked.find((r) => r.teamId === teamId);
    const labelOf = (id: number) => fullEventTiles.find((t) => t.id === id)?.label ?? `Tile ${id}`;
    const chip = (id: number) => ({ tileId: id, label: labelOf(id), road: roadOf(raceGraphRows, id) });
    raceSummary = {
      steps: raceGraphRows.lastStep + 1,
      stepsDone: route.stepsDone,
      finished: route.finished,
      mode: parseEventRules(event.rules).raceRoad,
      open: route.open.map(chip),
      pickFrom: route.pickFrom.map(chip),
      rank: curtained ? null : mine?.rank ?? null,
      entrants: ranked.length,
      leaderSteps: ranked[0]?.stepsDone ?? 0,
      atYourStep: ranked.filter((r) => r.teamId !== teamId && r.stepsDone === route.stepsDone).length,
      ahead: ranked.filter((r) => r.stepsDone > route.stepsDone).length,
    };
  }
  // "Hide tiles past the next step" (lib/raceHideAhead) on a straight race too: the rule table only
  // watches the tiles open for the team now (and the ones it finished). A hidden tile can't be
  // credited from the plugin, so its name never reaches the client, not even as a chat line.
  if (raceVisible == null && raceGraphRows && raceGraphRows.nodes.length && raceHideOn(event)) {
    const doneRows = await db.select({ tileId: completions.tileId }).from(completions).where(eq(completions.teamId, teamId));
    const route = teamRoute(raceGraphRows, doneRows.map((r) => r.tileId), await loadRacePicks(event, teamId), eventRaceOpts(event));
    raceVisible = new Set([...route.open, ...[...route.state].filter(([, st]) => st === 'done').map(([id]) => id)]);
  }
  // Shortcuts and skulls (lib/gameModes/snakes): only the tile on the team's step counts, so that is
  // the only one the rule table watches. Before the start, or once over the line, nothing does.
  let snakesSummary: SnakesPanel | null = null;
  if (raceVisible == null && rules.snakes && gameModeOf(rules) === 'snakes') {
    snakesSummary = await snakesPanel(event, rules.snakes, teamId);
    raceVisible = new Set(snakesSummary.tileId != null ? [snakesSummary.tileId] : []);
  }
  // Territory war (lib/gameModes/territory): only the regions this team holds or may attack under the
  // event's attack rule (a team holding nothing may strike anywhere), plus tiles that decide no region.
  // A result on a region the team can't reach would never count, so the plugin doesn't watch it. The
  // body changes when the map does, so the ETag moves with it; older plugins just get fewer tiles.
  // Before the start (no holds yet) every team may strike anywhere: every region's first tile.
  if (raceVisible == null && rules.territory && gameModeOf(rules) === 'territory') {
    const holdings = holdingsOf(await loadHolds(event.id));
    const cells = everyEventTile.filter((t) => t.parentTileId == null);
    // Rotating regions: only each region's live tile; the rest of its pool waits its turn.
    raceVisible = territoryWatchTiles(rules.territory, cells, holdings, teamId, { startMs: tsMs(event.startDate), nowMs: Date.now() });
  }
  // Point Hunt region unlocks (lib/regionUnlocks): a tile in a region the team hasn't opened can't be
  // completed, so the plugin doesn't watch it. Anywhere tiles and missions stay. Picking a region
  // changes the body, so the ETag moves with it.
  if (raceVisible == null && rules.regionUnlocks && event.scoringMode === 'points') {
    const { regionWatchTiles } = await import('@/lib/regionUnlocksDb');
    raceVisible = await regionWatchTiles(event.id, teamId, rules.regionUnlocks);
  }
  const onRoute = (t: (typeof fullEventTiles)[number]) =>
    raceVisible == null || isMissionTile(t) || raceVisible.has(t.parentTileId ?? t.id);
  const allEventTiles = fullEventTiles.filter((t) => {
    if (isMissionTile(t)) return t.revealedAt != null && t.closedAt == null;
    if (!onRoute(t)) return false;
    return !revealMode || (t.revealedAt != null && t.closedAt == null);
  });
  // What the plugin may WATCH: the same, minus tiles an admin switched to complete-by-hand. The site
  // already refuses to auto-complete those, but the plugin kept submitting to them, so they filled
  // progress and posted tile messages as if tracked.
  const trackedTiles = allEventTiles.filter((t) => !t.autoTrackDisabled);

  // Get drop tiles with tracked item IDs
  const dropTiles = trackedTiles.filter((t) => t.tileType === 'drop');

  // Stat-tracked tiles (skill XP / boss KC). The DB sometimes stores tile_type='standard'
  // for these — match on the presence of a trackedStat field instead.
  const statTilesRaw = trackedTiles.filter((t) => t.trackedStat && t.trackedStat.length > 0);

  // Every read of this team's submission totals, in one round: the team's per tile, the caller's own
  // (or, for the team view, every member's), and per item. Independent reads, so not one after another.
  const sumAmount = sql<number>`COALESCE(SUM(${submissions.amount}), 0)`;
  const teamOwnCredits = and(eq(submissions.teamId, teamId), isNull(submissions.goal));
  const creditedTo = sql<number>`COALESCE(${submissions.creditPlayerId}, ${submissions.playerId})`;
  const [teamSubmissions, ownRows, memberRows, perItemSubmissions] = await Promise.all([
    db
      .select({ tileId: submissions.tileId, total: sumAmount })
      .from(submissions)
      // The tiles' own credits — a capped tile's cap counters (lib/tileCaps) are another counter.
      .where(teamOwnCredits)
      .groupBy(submissions.tileId),
    // The CALLER's own totals per tile (credit follows creditPlayerId when a captain uploaded on
    // their behalf). Solo ("any one member") tiles complete on one member's count, so the progress the
    // plugin shows in-game — and counts up against locally — has to be theirs, not the team's.
    // Mirrors what trackedStats already does for individual-mode hiscores tiles.
    playerId != null
      ? db
        .select({ tileId: submissions.tileId, total: sumAmount })
        .from(submissions)
        .where(and(teamOwnCredits, sql`${creditedTo} = ${playerId}`))
        .groupBy(submissions.tileId)
      : Promise.resolve([] as { tileId: number; total: number }[]),
    // The TEAM view: everyone's own totals, so each teammate's plugin picks out its own — on exactly
    // the tiles currentFor() below answers per member (filled in once the body is built).
    playerId == null
      ? db
        .select({ tileId: submissions.tileId, who: creditedTo, total: sumAmount })
        .from(submissions)
        .where(teamOwnCredits)
        .groupBy(submissions.tileId, creditedTo)
      : Promise.resolve([] as { tileId: number; who: number | null; total: number }[]),
    // Per-item totals for tiles with itemRequirements.
    db
      .select({
        tileId: submissions.tileId,
        itemId: submissions.itemId,
        total: sumAmount,
        lastAt: sql<string>`MAX(${submissions.createdAt})`,
      })
      .from(submissions)
      .where(teamOwnCredits)
      .groupBy(submissions.tileId, submissions.itemId),
  ]);

  const submissionMap = Object.fromEntries(teamSubmissions.map(s => [s.tileId, s.total]));
  const soloSubmissionMap: Record<number, number> = {};
  for (const r of ownRows) soloSubmissionMap[r.tileId] = r.total;
  const soloByMember: { tileId: number; who: number | null; total: number }[] = memberRows;
  // Progress to advertise for a count tile: the caller's own on a Solo tile, the team's otherwise.
  const perMemberTiles = new Set<number>();
  const currentFor = (t: { id: number; trackingMode: string | null }) => {
    if (!isIndividualMode(t.trackingMode)) return submissionMap[t.id] ?? 0;
    perMemberTiles.add(t.id);
    return soloSubmissionMap[t.id] ?? 0;
  };

  // Build a map: tileId -> { itemId -> total }
  const perItemMap = new Map<number, Map<number, number>>();
  // The piece the team added last, per tile: which set a one-of-several-sets row says it went to.
  const lastItem = new Map<number, { itemId: number; at: string }>();
  for (const row of perItemSubmissions) {
    if (row.itemId == null) continue;
    const prev = lastItem.get(row.tileId);
    if (!prev || String(row.lastAt) > prev.at) lastItem.set(row.tileId, { itemId: row.itemId, at: String(row.lastAt) });
    if (!perItemMap.has(row.tileId)) perItemMap.set(row.tileId, new Map());
    perItemMap.get(row.tileId)!.set(row.itemId, Number(row.total));
  }

  // Aggregate stat-tile progress so the side panel can show "Mining XP: 4500/5000"
  // for the team. We pull every team player's baseline + cached stats once, parse
  // them, and sum gained values per tile (or use just the calling player's value
  // when tracking_mode is 'individual').
  // Every client on the team polls this within seconds of each other, and these rows carry every
  // teammate's two multi-KB stats blobs. One read serves the whole team for a few seconds.
  const { teamPlayers, memberLive } = await ttlMemo(`config-team-stats:${eventId}:${teamId}`, async () => {
    // clan-scope: global -- takes an entity id whose caller has already settled the clan — the 'one hop, never a copy' rule in lib/eventScope. Every route and page that reaches this is verified scoped.
    const teamPlayers = await db
      .select({
        id: eventParticipants.id,
        name: eventParticipants.name,
        clanMemberId: eventParticipants.clanMemberId,
        statsSnapshot: eventParticipants.statsSnapshot,
        cachedStats: eventParticipants.cachedStats,
        frozenAt: eventParticipants.frozenAt,
        frozenStats: eventParticipants.frozenStats,
        modeStats: eventParticipants.modeStats,
        // Per-KEY last-rose timestamps — the "is this teammate grinding THIS stat tile right now" signal
        // for "Active now". Per-stat (not per-member), so a fishing push only marks their fishing tile.
        liveStatKeyTimes: clanRoster.liveStatKeyTimes,
      })
      .from(eventParticipants)
      .leftJoin(clanRoster, eq(eventParticipants.clanMemberId, clanRoster.id))
      .where(and(eq(eventParticipants.eventId, eventId), eq(eventParticipants.teamId, teamId)));
    // Member-scoped real-time overlay (shared with weekly), folded into current as a per-key max.
    const memberLive = await liveStatsForMembers(teamPlayers.map((p) => p.clanMemberId));
    return { teamPlayers, memberLive };
  }, TEAM_STATS_TTL_MS);

  // Each blob is parsed ONCE per request. This used to JSON.parse both multi-KB blobs per
  // tile × player × key — thousands of parses a poll on a stat-heavy board, on the event loop.
  type StatBlob = HiscoresSnapshot | null;
  const parsedBlobs = new Map<string, StatBlob>();
  function parseBlob(blob: string | null): StatBlob {
    if (!blob) return null;
    if (parsedBlobs.has(blob)) return parsedBlobs.get(blob)!;
    let parsed: StatBlob = null;
    try {
      parsed = JSON.parse(blob) as HiscoresSnapshot;
    } catch {
      parsed = null;
    }
    parsedBlobs.set(blob, parsed);
    return parsed;
  }
  function readStatValue(blob: string | null, statType: string | null, statName: string): number | null {
    const parsed = parseBlob(blob);
    if (!parsed) return null;
    if (statType === 'boss' || statType === 'kc') {
      return parsed.bosses?.[statName]?.score ?? null;
    }
    // default to skill XP
    return parsed.skills?.[statName]?.xp ?? null;
  }

  // "Active now" attribution for stat tiles: a teammate who's contributed to a stat tile AND pushed
  // live stats within this window is shown as actively grinding it (the plugin marks the caller "You"
  // via its own local signal, so the caller is excluded here). Capped to bound the payload.
  const ACTIVE_STAT_WINDOW_MS = 5 * 60_000;
  const ACTIVE_WORKERS_CAP = 5;
  const nowMs = Date.now();
  // Everyone (the caller too) whose stat key on a tile rose within the window — the panel's "Active now".
  const statSightings: WorkSighting[] = [];

  const trackedStats = statTilesRaw.map((t) => {
    const statName = t.trackedStat ?? '';
    const statType = t.statType ?? 'skill';
    const goal = t.statGoal ?? 0;
    const trackingMode = t.trackingMode ?? 'team';

    let gainedTotal = 0;
    const activeWorkers: string[] = [];
    // Each active worker's event gain on this tile, index-matched to activeWorkers, so "Active now"
    // shows who is actually landing the KC/XP rather than just who's online near it.
    const activeWorkerGains: number[] = [];
    let yourGained = 0;
    // A MILESTONE tile measures a lifetime total crossed during the event, and is always settled per
    // member (lib/statTracking.milestoneState) — so its in-game progress is the CALLER's, like an
    // individual tile, never a team sum.
    const milestone = isMilestoneBasis(t.statBasis);
    const perMember = milestone || isIndividualMode(trackingMode);
    const sources = perMember && playerId != null
      ? teamPlayers.filter((p) => p.id === playerId)
      : teamPlayers;
    // A mission counts from its announce, not the event start (lib/revealStats).
    const reveal = parseRevealStats(t.revealStats);

    for (const p of sources) {
      // Real-time plugin push (boss KC AND skill XP) folds into current as a per-key max, so the
      // in-game progress reflects a fresh kill / training burst before the hiscores sweep catches up.
      //
      // A benched (subbed-out) player is pinned to the stats frozen when they left, with no overlay —
      // as lib/statTileCredit scores them and the tracker shows them. Their live XP kept counting here,
      // so a team read a full bar in-game on a tile the site had nowhere near done.
      const benched = !!p.frozenAt;
      const nowStats = benched ? p.frozenStats : p.cachedStats;
      const plug = benched ? {} : (p.clanMemberId != null && memberLive.get(p.clanMemberId)) || {};
      // Composite trackedStat ("chambersOfXeric,chambersOfXericChallengeMode") sums the
      // per-key gains — CoX and CM clears count toward the same tile.
      let playerGained = 0;
      let lifetime = 0;
      let baselineTotal = 0;
      for (const part of statKeys(statName)) {
        if (!milestone && statType === 'skill' && part === 'overall') {
          // Total XP reads live per skill, exactly as the site scores it (lib/statTracking) — the
          // hiscores overall alone only moves on logout.
          playerGained += computeGain(parseBlob(p.statsSnapshot), parseBlob(nowStats), plug, ['overall'], 'skill');
          continue;
        }
        const baseline = readStatValue(p.statsSnapshot, statType, part);
        const hiscoresCurrent = readStatValue(nowStats, statType, part);
        const pushed = plug[part];
        const current = hiscoresCurrent != null || pushed != null
          ? Math.max(hiscoresCurrent ?? 0, pushed ?? 0)
          : null;
        if (baseline == null || current == null) continue;
        baselineTotal += Math.max(0, baseline);
        lifetime += Math.max(0, current);
        const gained = current - baseline;
        if (gained > 0) playerGained += gained;
      }
      // A mode-only board (rules.mainGameOff): nothing of the main game's is this board's progress.
      if (worldModes.mainOff) playerGained = 0;
      // A game mode this board counts (rules.worldModes) raises the gain per key (lib/modeStats).
      if (!benched && !milestone && worldModes.length > 0) {
        playerGained = Math.max(
          playerGained,
          statGainWithModes(p.statsSnapshot, nowStats, plug, statKeys(statName), statType, p.modeStats, worldModes),
        );
      }
      // The team view (no caller) leaves a per-member tile at zero and lists each member's own instead.
      if (!milestone) {
        playerGained = gainSinceReveal(playerGained, reveal, p.id);
        if (playerId == null && perMember) memberOwn(p.id).c[t.id] = playerGained;
        else gainedTotal += playerGained;
      } else {
        // Report the caller's lifetime against the goal — but ZERO once they were already at or above
        // it when the event started. They can never complete this tile, and a full bar that never
        // credits is worse than an empty one: the empty bar at least matches what will happen.
        const mine = baselineTotal < goal && eligibleSinceReveal(reveal, p.id, goal) ? Math.min(lifetime, goal) : 0;
        if (playerId == null) memberOwn(p.id).c[t.id] = mine;
        else gainedTotal = mine;
      }
      if (p.id === playerId) yourGained = playerGained;
      if (playerId == null) memberOwn(p.id).y[t.id] = playerGained;
      // Somebody is "active on THIS tile" only if one of ITS stat keys actually rose within the window
      // (not merely any live push + some cumulative gain) — so a fishing burst no longer lights up their
      // CM/ToA tiles.
      if (playerGained > 0 && !benched) {
        const keyTimes = parseStatKeyTimes(p.liveStatKeyTimes);
        const roseAt = Math.max(-1, ...statKeys(statName).map((k) => Date.parse(keyTimes[k] ?? '')).filter(Number.isFinite));
        if (roseAt >= 0 && nowMs - roseAt <= ACTIVE_STAT_WINDOW_MS) {
          statSightings.push({ tileId: t.id, name: p.name, self: p.id === playerId, atMs: roseAt, gain: playerGained });
          // Older plugins add the caller themselves, from a local signal.
          if (p.id !== playerId && activeWorkers.length < ACTIVE_WORKERS_CAP) {
            activeWorkers.push(p.name);
            activeWorkerGains.push(playerGained);
          }
        }
      }
    }

    return {
      tileId: t.id,
      // Board position so the plugin can mirror the site's tile order (difficulty sort, shuffle).
      position: t.position ?? 0,
      label: t.label,
      description: t.description ?? null,
      points: t.points ?? 0,
      category: t.category ?? null,
      statName,
      statType,
      trackingMode,
      currentAmount: gainedTotal,
      goalAmount: goal,
      // Teammates actively grinding this stat tile right now (RSNs), for the sidebar's "Active now".
      // Empty on older plugins/servers; the caller is never in here (the plugin marks itself "You").
      activeWorkers,
      activeWorkerGains,
      yourGained,
      // Boss KC tiles get the boss's representative clog item as their icon; skill tiles
      // keep -1 (the plugin shows the skill sprite instead). Composite keys use the first
      // boss's icon (a CoX + CM tile shows the CoX item).
      itemId: (statType === 'boss' || statType === 'kc') ? bossItemForStatKey(statKeys(statName)[0] ?? statName) ?? -1 : -1,
    };
  });

  // Active weekly SOTW/BOTW metrics are pushed live too — merged in below so a member in a bingo AND a
  // weekly comp pushes both metrics through the same debounced path.
  const clanSettings = await clanPluginSettings(clan.id);
  const weeklyNames = clanSettings.weeklyNames;

  // In-game KC-line boss names for the event's boss-KC tiles (+ any active BOTW boss). The plugin
  // watches for "Your <boss> ... count is: N" matching one of these and pushes the absolute KC to
  // /api/plugin/stats so the tile updates in real time (see lib/pluginStats + the endpoint).
  const trackedKcNames = Array.from(
    new Set([
      ...statTilesRaw
        .filter((t) => t.statType === 'boss' || t.statType === 'kc')
        .flatMap((t) => statKeys(t.trackedStat).flatMap((k) => kcNamesForKey(k))),
      ...weeklyNames.kc,
    ]),
  );

  // The event's tracked stats that are hiscores ACTIVITIES rather than bosses — clue tiers, clog
  // slots, Colosseum glory and the rest. They're saved as statType 'boss' (they share the KC-style
  // picker), so they'd otherwise be indistinguishable here; kcNamesForKey returns [] for them, which
  // is why they contribute nothing to trackedKcNames. Sent as raw keys: the plugin reads each from a
  // named varbit, so unlike a boss there is no in-game name to match on. It pushes only the subset
  // it can actually read — rank-based entries (LMS, PvP Arena, Bounty Hunter) have no in-game
  // counter — and that filtering is the plugin's call, so everything the board tracks is listed.
  const trackedActivityKeys = Array.from(
    new Set(
      statTilesRaw
        .filter((t) => t.statType === 'boss' || t.statType === 'kc')
        .flatMap((t) => statKeys(t.trackedStat))
        .filter((k) => isActivityKey(k)),
    ),
  );

  // Skill names for the event's skill-XP tiles (+ any active SOTW skill). The plugin pushes real-time
  // absolute XP for these off StatChanged so the tile / weekly moves without waiting on the sweep.
  const trackedSkillNames = Array.from(
    new Set([
      ...statTilesRaw
        .filter((t) => t.statType === 'skill')
        .flatMap((t) => statKeys(t.trackedStat)),
      ...weeklyNames.skills,
    ]),
  );

  // Read-bootstrap extras merged in so the plugin's login flow is a single GET:
  // schedule + active weekly (was two separate endpoints) plus the notification
  // webhooks and fun-death pool the plugin posts with directly.
  // The schedule is the viewer's own; everything else here is the clan's (cached, see above).
  const schedule = viewer && !trackedOnly
    ? await pluginScheduleViewer(clan.id, viewer.userId).then((v) => buildSchedule(clan.id, { ...v, viewerRsn: pluginViewerRsn(viewer.request), viewerAccountHash: viewer.request.headers.get('x-account-hash') }))
    : null;
  const { activeWeekly, webhooks, funDeathMessages, deathTaunts, spoonTaunts, alwaysNotifyItems, showKillCount, dropRarityFloor, tiers, facts, luckItems, alwaysNotifyItemIds } = clanSettings;

  // Team-level tile completions (drops, stats, manual — all tile types). The plugin uses this to
  // fire a banner for the whole team when any tile is completed, regardless of who finished it.
  const teamCompletions = tilesRevealed
    ? await db
        // teamId + awardedPoints because lib/boardScoring reads them: a frozen award is what the
        // rules decided when the tile was finished, and re-deriving it would re-price history.
        .select({
          teamId: completions.teamId,
          tileId: completions.tileId,
          awardedPoints: completions.awardedPoints,
          creditPlayerId: completions.creditPlayerId,
          statContributions: completions.statContributions,
        })
        .from(completions)
        .where(eq(completions.teamId, teamId))
    : [];
  // Label lookups include CLOSED reveal-mode tiles (a completed bounty tile is closed but its
  // completion row still needs its label) — just never the still-hidden ones.
  const visibleEventTiles = revealMode ? fullEventTiles.filter((t) => t.revealedAt != null) : fullEventTiles;
  const tileById = new Map(visibleEventTiles.map((t) => [t.id, t]));
  const completedTileIdSet = new Set(teamCompletions.map((c) => c.tileId));

  // "Completed by <who>" for the plugin's completion chat line: the crediting player of the LATEST
  // submission for each completed tile (usually the one that finished it). A KC/XP completion has no
  // submission, so it names the member the completion credits (a solo tile), else whoever has the
  // biggest share of the split frozen at completion — "Kurrozive & 2 more". Manual ones stay null.
  const completedTileIds = teamCompletions.map((c) => c.tileId);
  const completedByMap = new Map<number, string>();
  if (completedTileIds.length > 0) {
    const creditRows = await db
      .select({ tileId: submissions.tileId, name: eventParticipants.name })
      .from(submissions)
      .leftJoin(eventParticipants, eq(submissions.creditPlayerId, eventParticipants.id))
      // A cap counter (energy) is never what finished a tile.
      .where(and(eq(submissions.teamId, teamId), inArray(submissions.tileId, completedTileIds), isNull(submissions.goal)))
      .orderBy(submissions.createdAt); // ascending → the last write per tile is the latest
    for (const r of creditRows) {
      if (r.name) completedByMap.set(r.tileId, r.name);
    }
    const nameOf = new Map(teamPlayers.map((p) => [p.id, p.name]));
    for (const c of teamCompletions) {
      if (completedByMap.has(c.tileId)) continue;
      const credited = c.creditPlayerId != null ? nameOf.get(c.creditPlayerId) : undefined;
      if (credited) {
        completedByMap.set(c.tileId, credited);
        continue;
      }
      const split = (parseContributionSnapshot(c.statContributions)?.split ?? []).filter((r) => nameOf.has(r.playerId));
      if (split.length > 0) {
        completedByMap.set(c.tileId, nameOf.get(split[0].playerId)! + (split.length > 1 ? ` & ${split.length - 1} more` : ''));
      }
    }
  }

  // THE WHOLE BOARD'S FRACTION, from the server rather than from what the plugin can see.
  //
  // The plugin only ever learns about tiles it can TRACK — a drop, a KC, an XP goal. A manual tile
  // never reaches it, so counting the rows it holds denominated a 25-tile board at 10 and reported
  // "5 / 10 tiles - 50%" beside a website, a Discord post and a clan-switcher row all saying 5 / 25.
  // A board is not a subset of what a client can detect.
  //
  // Scored through lib/boardScoring like every other surface, so it is the same number the website
  // shows rather than a twelfth hand-rolled reduce: missions stay a bonus outside the denominator,
  // a drip-feed board measures against the whole pool, and frozen awardedPoints are honoured.
  // Absent while the board is unrevealed — there is no board to be a fraction of yet.
  const boardTally = tilesRevealed
    ? scoreTeam({
        scoringMode: event.scoringMode,
        rules,
        tiles: fullEventTiles,
        completions: teamCompletions,
        teamId: teamId,
        boardPointsTotal: boardPointsPool(event.scoringMode, fullEventTiles),
      })
    : null;

  // A finished combo is "by" whoever finished one of its parts (its own completion has no submission).
  for (const c of teamCompletions) {
    const parentId = tileById.get(c.tileId)?.parentTileId;
    const by = completedByMap.get(c.tileId);
    if (parentId != null && by && completedTileIdSet.has(parentId)) completedByMap.set(parentId, by);
  }
  const completedTiles = teamCompletions.map((c) => {
    const tile = tileById.get(c.tileId);
    // A combo PART (lib/combo) reads as a piece of its combo and is worth nothing on its own.
    const parent = tile?.parentTileId != null ? tileById.get(tile.parentTileId) : undefined;
    return {
      tileId: c.tileId,
      label: parent ? `${parent.label} — ${tile!.label}` : (tile?.label ?? `Tile #${c.tileId}`),
      points: parent ? 0 : (tile?.points ?? 0),
      completedBy: completedByMap.get(c.tileId) ?? null,
      ...(parent ? { partOf: parent.id } : {}),
    };
  });

  // HIDDEN STANDINGS (lib/standingsVisibility). Everything else in this payload is the caller's own
  // team; the two event-wide parts below — rivals' lockout claims and a ladder's leaderboard — are
  // held while the curtain is down. Judged on the event alone, not the viewer: the push server sends
  // this same answer to every teammate (lib/push/views), staff on the team included. Computed per
  // build, so the body (and its ETag) changes by itself the moment the curtain lifts.
  const curtained = standingsHidden(event);

  // Lock-out claims (bounty / lockout modifier): the most recent missions someone locked in,
  // EVENT-WIDE (not just this team), so the plugin can announce "X claimed <mission>" to the other
  // eventParticipants. Only shipped on lockout events; the plugin diffs it across polls and skips its own.
  let recentClaims:
    | { tileId: number; label: string; points: number; rsn: string | null; at: string }[]
    | undefined;
  // Lockout can come from the event rules OR from an individual mission's own rules.
  const hasLockoutMissions = fullEventTiles.some((t) => isMissionTile(t) && parseTileMissionRules(t.rules).lockout);
  // MISSION tiles only: the plugin announces each one as "Mission claimed", so an ordinary tile in
  // here double-popped every completion (after "Tile complete!") and showed it to the rival team.
  const missionTileIds = fullEventTiles.filter((t) => isMissionTile(t)).map((t) => t.id);
  if ((rules.lockout || hasLockoutMissions) && tilesRevealed && missionTileIds.length > 0) {
    const claimRows = await db
      .select({
        tileId: completions.tileId,
        teamId: completions.teamId,
        creditPlayerId: completions.creditPlayerId,
        awardedPoints: completions.awardedPoints,
        at: completions.completedAt,
      })
      .from(completions)
      .innerJoin(tiles, eq(completions.tileId, tiles.id))
      .where(
        and(
          eq(tiles.eventId, eventId),
          inArray(completions.tileId, missionTileIds),
          curtained ? eq(completions.teamId, teamId) : undefined,
        ),
      )
      .orderBy(sql`${completions.completedAt} desc`)
      .limit(12);
    // Finisher name: the completion's crediting player, else the latest submission credit on the tile.
    const claimCreditIds = Array.from(
      new Set(claimRows.map((c) => c.creditPlayerId).filter((x): x is number => x != null)),
    );
    const claimNameById = new Map<number, string>();
    if (claimCreditIds.length > 0) {
      const rows = await db.select({ id: eventParticipants.id, name: eventParticipants.name }).from(eventParticipants).where(inArray(eventParticipants.id, claimCreditIds));
      for (const r of rows) claimNameById.set(r.id, r.name);
    }
    const subTileIds = Array.from(new Set(claimRows.filter((c) => c.creditPlayerId == null).map((c) => c.tileId)));
    const subNameByTileTeam = new Map<string, string>();
    if (subTileIds.length > 0) {
      const subRows = await db
        .select({ tileId: submissions.tileId, teamId: submissions.teamId, name: eventParticipants.name })
        .from(submissions)
        .leftJoin(eventParticipants, eq(submissions.creditPlayerId, eventParticipants.id))
        .where(and(inArray(submissions.tileId, subTileIds), isNull(submissions.goal)))
        .orderBy(submissions.createdAt); // ascending → last write per (tile,team) wins
      for (const r of subRows) {
        if (r.name) subNameByTileTeam.set(`${r.tileId}:${r.teamId}`, r.name);
      }
    }
    recentClaims = claimRows.map((c) => {
      const tile = tileById.get(c.tileId);
      const rsn =
        c.creditPlayerId != null
          ? claimNameById.get(c.creditPlayerId) ?? null
          : subNameByTileTeam.get(`${c.tileId}:${c.teamId}`) ?? null;
      return {
        tileId: c.tileId,
        label: tile?.label ?? `Tile #${c.tileId}`,
        points: c.awardedPoints ?? tile?.points ?? 0,
        rsn,
        at: c.at,
      };
    });
  }

  // PvP-kill tiles need the event roster so the plugin can tell whether a victim is on a
  // rival team ('team:other' selectors match RSN → teamId). Only shipped while a pvp tile
  // exists — otherwise it's payload (and roster) for nothing.
  const hasPvpTiles = trackedTiles.some((t) => t.tileType === 'pvp');
  // Shared-kill tiles need the same RSN→team map: naming the teammates in your instance is how a
  // kill gets correlated (and how a minimum-teammates tile counts people who aren't running the
  // plugin). Sent for those tiles too, not just PvP ones.
  // A deathless tile that cares who was in the raid needs it too ("all teammates" is judged in-game).
  const hasCoopTiles = trackedTiles.some(
    (t) => (t.tileType === 'kill' || t.tileType === 'deathless')
      && (t.coopCredit === 'per-kill' || (t.coopMinMembers ?? 0) > 0 || !!t.partyTeamOnly),
  ) || trackedTiles.some((t) => {
    // A raid tile that asks who was inside (lib/tileConditions): the plugin reports `mates`/`all` off
    // this roster, and a shared raid counted once is correlated from the teammates it names.
    if (t.tileType !== RAID_TILE_TYPE) return false;
    const c = parseConditions(t.conditions);
    return !!c?.mates || c?.shared === 'together';
  });
  const pvpRoster = hasPvpTiles || hasCoopTiles
    ? (
        await db
          .select({ name: eventParticipants.name, teamId: eventParticipants.teamId })
          .from(eventParticipants)
          .where(eq(eventParticipants.eventId, eventId))
      ).filter((p): p is { name: string; teamId: number } => p.teamId != null)
    : [];

  // Ladder events (in-game "missions board"): the individual leaderboard both all-time and for the
  // current UTC month, plus the caller's live rank — so the plugin renders a DMM-All-Stars-style board
  // straight from /config (no extra endpoint). Gated to format='ladder' so other events pay nothing.
  let ladderStandings: PluginStandings | null = null;
  let ladderMonthly: PluginStandings | null = null;
  if (isLadderFormat(event.format) && !curtained) {
    const boards = await getLadderBoards(event);
    ladderStandings = toPluginStandings(boards.allTime, playerId ?? -1, boards.ownerByPlayerId, boards.perPerson);
    ladderMonthly = toPluginStandings(boards.monthly, playerId ?? -1, boards.ownerByPlayerId, boards.perPerson);
  }

  // The plugin's "missions board": the announced, still-open objectives with their face points, reveal
  // time, and per-mission decay/lockout, so it can show a live grow/decay value + a countdown. On a
  // reveal-policy board every open tile is a mission (ladder/rotating); on a classic board only the
  // announced MISSION-flagged tiles are. Each carries its own decay (mission tiles) or the event's.
  const missionSource = revealMode ? allEventTiles : allEventTiles.filter((t) => isMissionTile(t));
  const missions =
    missionSource.length > 0
      ? missionSource.map((t) => {
          const m = isMissionTile(t) ? parseTileMissionRules(t.rules) : null;
          // The prize ladder, flattened to what a client needs to RENDER it: the gp on each place
          // and how many places there are. What the points work out to is already the tile's own
          // value plus the decay ramp the plugin mirrors, so it isn't duplicated here.
          const prizes = m ? missionPrizeSummary(m) : [];
          return {
            tileId: t.id,
            label: t.label,
            points: t.points ?? 0,
            revealedAt: t.revealedAt ?? null,
            category: t.category ?? null,
            decay: m ? m.decay : rules.decay,
            lockout: m ? m.lockout : rules.lockout,
            // A double-value day, stamped when this one dropped. Absent = ordinary; the client
            // multiplies the value it already computes from `points` and the decay ramp.
            ...(m && m.multiplier !== 1 ? { multiplier: m.multiplier } : {}),
            ...(prizes.length ? { prizes } : {}),
            ...(m?.reward?.maxClaims != null ? { maxClaims: m.reward.maxClaims } : {}),
            // When an unclaimed mission auto-closes (expiryHours after its announce), so the plugin
            // can count it down. Absent = it stays open until claimed or the event ends.
            ...(m?.expiryHours != null && t.revealedAt
              ? { expiresAt: new Date(Date.parse(t.revealedAt) + m.expiryHours * 3_600_000).toISOString() }
              : {}),
          };
        })
      : undefined;

  // What the coffer can actually cover. Sent only when something on this board promises gp, so a
  // board with no prizes pays nothing for the query — and sent at all because "50m to first" reads
  // very differently next to an empty pot, and the plugin should be able to say which it is.
  const anyPrizes = missions?.some((m) => 'prizes' in m && (m.prizes?.length ?? 0) > 0) ?? false;
  const cofferAvailable = anyPrizes ? (await getCofferBalance(clan.id)).available : null;
  // Countdown target: the board's next reveal, else the next mission drop (classic-with-missions).
  const effectiveNextRevealAt = revealMode
    ? nextRevealAt(event, rules, fullEventTiles)
    : nextMissionAt(event, rules, fullEventTiles);

  // Image-less ping ceiling (lib/pingMax): sent only for a tile whose targets step by more than 10 per
  // real action. Absent = 10, so the plugin keeps today's behaviour (a bigger burst goes as a proof).
  // The submissions route derives the same number itself; this is only so the plugin can ping.
  const pingMaxField = (targets: string[]) => {
    const pingMax = tilePingMax(targets);
    return pingMax != null ? { pingMax } : {};
  };

  // CAPPED counter tiles (lib/tileCaps). The tile's own entry advertises its CAPPED count, and each cap
  // counter rides trackedKills as an extra entry on a VIRTUAL negative id (slot 1..n) that never
  // finishes — it only keeps counting. Released plugins credit them like any kill tile and submit to
  // the negative id, which the submissions route decodes back to the tile; `capOf` lets a newer
  // plugin hide them from its rows.
  const cappedTiles = trackedTiles.filter(
    (t) => capEligible(t) && parseCapBy(t.capBy).length > 0 && !completedTileIdSet.has(t.id),
  );
  const capRows: (CapRow & { tileId: number })[] = cappedTiles.length > 0
    ? await db
        .select({
          tileId: submissions.tileId,
          playerId: submissions.playerId,
          creditPlayerId: submissions.creditPlayerId,
          amount: submissions.amount,
          goal: submissions.goal,
        })
        .from(submissions)
        .where(and(eq(submissions.teamId, teamId), inArray(submissions.tileId, cappedTiles.map((t) => t.id))))
    : [];
  /** The capped count to advertise on a capped tile's own entry (the caller's own on a Solo tile). */
  const cappedNow = new Map<number, number>();
  /** Team view of a Solo capped tile: every member's own capped count. */
  const cappedByMember: { tileId: number; who: number; v: number }[] = [];
  const capKills = cappedTiles.flatMap((t) => {
    const caps = parseCapBy(t.capBy);
    const rows = capRows.filter((r) => r.tileId === t.id);
    const progress = cappedProgress(rows, caps, t.trackingMode);
    const solo = isIndividualMode(t.trackingMode);
    cappedNow.set(t.id, !solo ? progress.current : playerId != null ? (progress.byMember.get(playerId) ?? 0) : 0);
    if (solo && playerId == null) {
      for (const [who, v] of progress.byMember) if (who !== 0) cappedByMember.push({ tileId: t.id, who, v });
    }
    return caps.map((cap, i) => {
      const id = capVirtualTileId(t.id, i + 1);
      const byMember = new Map<number, number>();
      let team = 0;
      for (const r of rows) {
        if (r.goal !== `cap:${i}`) continue;
        const who = r.creditPlayerId ?? r.playerId ?? 0;
        byMember.set(who, (byMember.get(who) ?? 0) + r.amount);
        team += r.amount;
      }
      let currentAmount = team;
      if (solo) {
        currentAmount = playerId != null ? (byMember.get(playerId) ?? 0) : 0;
        if (playerId == null) for (const [who, v] of byMember) if (who !== 0) memberOwn(who).c[id] = v;
      }
      return {
        tileId: id,
        position: t.position ?? 0,
        label: capEntryLabel(t.label, cap),
        description: null,
        points: 0,
        category: t.category ?? null,
        targetNpcs: [cap],
        requiredAmount: CAP_REQUIRED,
        currentAmount,
        unit: counterNoun(cap),
        trackingMode: t.trackingMode ?? 'team',
        coopCredit: 'per-member' as const,
        coopMinMembers: 0,
        capOf: t.id,
        ...pingMaxField([cap]),
      };
    });
  });

  // COMBO tiles (lib/combo). The combo itself has no engine — its parts ride the ordinary tracked
  // lists (tagged `partOf` below) and the plugin needs nothing new to credit them. `trackedCombos`
  // tells a newer client (and the site-built panel) which rows fold under which combo, and the rule.
  const partsOfCombo = partsByParent(fullEventTiles);
  const partParent = new Map<number, number>();
  for (const [parentId, parts] of partsOfCombo) for (const p of parts) partParent.set(p.id, parentId);
  // A live easier option (lib/raceEase) rides the lists the same way: tagged with its tile, and
  // dropped once the team has finished that tile.
  for (const t of fullEventTiles) if (t.parentTileId != null && t.easeLevel != null) partParent.set(t.id, t.parentTileId);
  const trackedCombos = allEventTiles
    .filter((t) => isComboTile(t) && t.parentTileId == null)
    .map((c) => {
      const parts = (partsOfCombo.get(c.id) ?? []).filter((p) => tileById.has(p.id));
      const rule = parseComboRule(c.comboRule);
      const ev = evaluateCombo(rule, parts.map((p) => p.id), teamCompletions, c.trackingMode);
      return {
        tileId: c.id,
        position: c.position ?? 0,
        label: c.label,
        description: c.description ?? null,
        points: c.points ?? 0,
        category: c.category ?? null,
        rule: rule.mode,
        needed: comboNeeded(rule, parts.length),
        done: ev.done,
        // A 'mix' combo's parts each add weight × their own fraction (lib/combo); `percent` is filled
        // in from the parts' rows once the panel is built (below).
        parts: parts.map((p) => ({ tileId: p.id, label: p.label, completed: completedTileIdSet.has(p.id), weight: comboWeightOf(p) })),
        completed: completedTileIdSet.has(c.id),
        ...(rule.mode === 'mix' ? { percent: completedTileIdSet.has(c.id) ? 100 : 0 } : {}),
      };
    });

  // Collection-log tiles (lib/clogTiles). A slot is (member, item), so the count is worked out from the
  // rows rather than SUM(amount): a retried screenshot of one slot must not read as two.
  const clogTiles = trackedTiles.filter((t) => t.tileType === 'clog');
  const clogRows = clogTiles.length > 0
    ? await db
        .select({ tileId: submissions.tileId, playerId: submissions.playerId, creditPlayerId: submissions.creditPlayerId, amount: submissions.amount, itemId: submissions.itemId, imageUrl: submissions.imageUrl, proofKey: submissions.proofKey })
        .from(submissions)
        .where(and(eq(submissions.teamId, teamId), isNull(submissions.goal), inArray(submissions.tileId, clogTiles.map((t) => t.id))))
    : [];
  const trackedClog = clogTiles.map((t) => {
    const spec = clogTileSpec(t);
    const done = completedTileIdSet.has(t.id);
    if (spec.mode === 'complete') {
      // The caller's page proof is live (an image, or one waiting for it): the plugin stops capturing
      // this tile's pages. A deleted proof drops the flag, and the next config fetch asks again.
      const proven = playerId != null && clogRows.some((r) => r.tileId === t.id && r.itemId == null && (r.imageUrl || r.proofKey) && submissionCreditKey(r) === playerId);
      return { ...pluginClogEntry(t, done ? spec.required : 0, done), ...(proven ? { proven: true } : {}) };
    }
    const rows = clogRows.filter((r) => r.tileId === t.id);
    if (!isIndividualMode(t.trackingMode)) return pluginClogEntry(t, countProgress(rows, t.trackingMode, 'slots').current, done);
    // Solo: the caller's own new slots; the team view carries each member's in `members`.
    if (playerId == null) {
      for (const who of new Set(rows.map((r) => r.creditPlayerId ?? r.playerId))) {
        if (who != null) memberOwn(who).c[t.id] = memberProgress(rows, who, 'slots');
      }
    }
    return pluginClogEntry(t, playerId != null ? memberProgress(rows, playerId, 'slots') : 0, done);
  });

  // Combat task tiles: which tasks already count (lib/countProgress caTaskAlreadyCounted is the backstop).
  const caTiles = trackedTiles.filter((t) => t.tileType === 'ca');
  const caRows = caTiles.length > 0
    ? await db
        .select({ tileId: submissions.tileId, playerId: submissions.playerId, creditPlayerId: submissions.creditPlayerId, amount: submissions.amount, note: submissions.note })
        .from(submissions)
        .where(and(eq(submissions.teamId, teamId), isNull(submissions.goal), inArray(submissions.tileId, caTiles.map((t) => t.id))))
    : [];
  const caCounted = new Map<number, string[]>();
  for (const t of caTiles) {
    const solo = isIndividualMode(t.trackingMode);
    const keys = caRows
      .filter((r) => r.tileId === t.id && (!solo || (playerId != null && submissionCreditKey(r) === playerId)))
      .map((r) => caTaskKey(r.note))
      .filter((k): k is string => !!k);
    caCounted.set(t.id, [...new Set(keys)].sort());
  }

  const activeBoost = await clanBoostLevel(clan.id).catch(() => null);
  // TILE CONDITIONS (lib/tileConditions). A raid tile, and a drop tile asking for a ToA level, is
  // judged from facts only a plugin from RAID_FACTS_MIN_PLUGIN on sends; an older one is told so on
  // the tile's row instead of watching a tile it can never count. The team view (no caller) goes to
  // every teammate, so it assumes a current plugin. A start-count tile says whether the CALLER can
  // take it, from the count recorded for them when the event started (statsSnapshot).
  const raidFacts = viewer ? raidFactsSupportedBy(pluginVersionHeader(viewer.request)) : true;
  // "Coming soon" (lib/pluginFeatureGate): gear and supply limits, encounter contests, ToA invocations
  // and wave or delve runs are read only by NEXT_PLUGIN on. The caller's plugin decides; the team view
  // goes by whether that plugin is out yet.
  const nextPluginOk = viewer ? (compareVersions(pluginVersionHeader(viewer.request), NEXT_PLUGIN) ?? -1) >= 0 : !nextPluginPending();
  const comingSoonTake = (t: (typeof trackedTiles)[number]) =>
    !nextPluginOk && tileComingSoonFeatures({ tileType: t.tileType, conditions: t.conditions, compete: t.compete, scoring: t.scoring }, '0.0.0').length > 0
      ? { take: COMING_SOON_PANEL_LINE }
      : {};
  const myStartStats = playerId != null ? teamPlayers.find((p) => p.id === playerId)?.statsSnapshot ?? null : null;
  const conditionFields = (t: (typeof trackedTiles)[number]) => {
    const c = parseConditions(t.conditions);
    // A competitive tile (lib/competeRules): never complete mid-event, every run a result.
    const compete = t.compete ? { compete: t.compete } : {};
    if (!c) return { ...compete, ...comingSoonTake(t) };
    const factsNeeded = needsRaidFacts(c) || !!c.toaLevel || hasInvocationRule(c.toaInvos);
    let startCount: number | null = null;
    let take: string | undefined;
    if (c.startCount && playerId != null) {
      startCount = startCountOfSnapshot(myStartStats, tileStartKeys(t));
      take = takeLine(c.startCount, startCount, tileStartWhat(t).noun).line;
    }
    if (factsNeeded && !raidFacts) take = NEEDS_PLUGIN_LINE;
    else take = comingSoonTake(t).take ?? take;
    return { ...compete, conditions: c, ...(c.startCount ? { startCount } : {}), ...(take ? { take } : {}), ...(factsNeeded && !raidFacts ? { needsPlugin: true } : {}) };
  };

  // A tracked tile with ToA invocation rules (lib/toaInvocations): the plugin reads the party's
  // Invocations tab and nudges in the lobby to open it. Absent when no tile asks, so answers are unchanged.
  const toaInvos = trackedTiles.some((t) => hasInvocationRule(parseConditions(t.conditions)?.toaInvos));

  const body = {
    ...(toaInvos ? { toaInvos: true as const } : {}),
    server: serverInfo(),
    // Resolved to an entry, so the logged-in character is this login's own (null on a hint-only read).
    accountStanding: viewer && playedCharacter(viewer.request) ? 'yours' : null,
    clanName: clanSettings.clanName,
    // Same two fields as the not-enrolled shape above: which clan answered, and the rest of this
    // person's clans for the switcher. Present on BOTH shapes so the dropdown does not empty out
    // the moment somebody's event ends (lib/pluginClans).
    activeClan: {
      slug: clan.slug,
      name: clan.name,
      gameName: clan.inGameName || clan.name,
      kind: clan.kind,
      boostLevel: activeBoost?.level ?? 0,
      boostNameStops: activeBoost?.nameStyle?.stops ?? null,
      // The clan's own looks for dark / light backgrounds, worn as-is there (null: adapt boostNameStops).
      boostNameDarkStops: activeBoost?.nameStyle?.dark?.stops ?? null,
      boostNameLightStops: activeBoost?.nameStyle?.light?.stops ?? null,
    },
    clans: viewer && !trackedOnly ? await pluginClansFor(viewer.userId, viewer.rsn) : [],
    event: {
      id: event.id,
      name: event.name,
      startDate: event.startDate,
      endDate: event.endDate,
      forceEndedAt: event.forceEndedAt ?? null,
      // A PRACTICE board (lib/practice): a clan admin's test board that counts for nothing. The plugin
      // prefixes its popups and chat lines with "[Practice]" off this. Absent on every real board.
      ...(event.practice ? { practice: true } : {}),
      // The plugin's Anvil tab opens the matching view (grid / points accordion / tile race / ladder)
      // for the player's own active event straight from these two fields.
      format: event.format,
      scoringMode: event.scoringMode,
      // A branching tile race: the "Your race" card. Absent everywhere else.
      ...(raceSummary ? { race: raceSummary } : {}),
      // Shortcuts and skulls: the "Your road" card (step of steps, the tile on it). Absent everywhere else.
      ...(snakesSummary ? { snakes: snakesSummary } : {}),
      // Reveal-policy board extras (absent on classic events). Old plugins ignore unknown fields.
      ...(revealMode
        ? {
            revealPolicy: rules.revealPolicy,
            hiddenTileCount: fullEventTiles.length - visibleEventTiles.length,
          }
        : {}),
      // The missions board: the announced objectives + the countdown/decay they need. Present for a
      // reveal board (its open tiles) OR a classic board that has announced mission tiles.
      ...(revealMode || missions
        ? { nextRevealAt: effectiveNextRevealAt, decay: rules.decay }
        : {}),
      ...(missions ? { missions } : {}),
      // Missions not yet announced. With no scheduled drop (nextRevealAt null) this is what tells "no
      // more missions" apart from "staff drop the next one by hand".
      // Only missions set to show as Locked before their drop count, and only those are named: one
      // hidden until its drop is not even a number here (lib/eventRules lockedMissionPreviews).
      ...(missions && !revealMode
        ? (() => {
            const locked = lockedMissionPreviews(fullEventTiles);
            return { missionsLeft: locked.length, lockedMissions: locked.map((m) => ({ label: m.label })) };
          })()
        : {}),
      ...(cofferAvailable != null ? { cofferAvailable } : {}),
      // Ladder standings: all-time + this-month individual leaderboards with the caller's rank.
      ...(ladderStandings ? { standings: ladderStandings, monthlyStandings: ladderMonthly } : {}),
      // Lock-out claims (event-wide) so the plugin can announce another player's claim.
      ...(recentClaims ? { recentClaims } : {}),
    },
    team: {
      id: team.id,
      name: team.name,
      color: team.color,
    },
    // The board's own fraction — see boardTally above. Old plugins ignore it and keep counting the
    // tiles they hold; a newer one shows the board the rest of Anvil is showing.
    ...(boardTally
      ? {
          board: {
            tilesComplete: boardTally.boardScore,
            tilesTotal: boardTally.total,
            pointsScored: boardTally.unit === 'pts',
          },
        }
      : {}),
    player: {
      id: playerId,
    },
    codeword: playerId != null ? generateCodeword(playerId, event.id) : null,
    // Activity names for the personal-best import (lib/pluginConfig). RuneLite files its stored PBs
    // under a config scope the plugin can READ but can't LIST, so it has to ask by name — and the
    // names live here rather than in the plugin so a new boss is a dataset change, not a release.
    pbActivities: personalBestActivities(),
    caVarps: combatTaskVarps(),
    // Boss stats the game keeps (lib/gameValues), read on the account-progress sample.
    gameValues: pluginGameValues(),
    // Null unless this event requires a starting shot (lib/startProof). Carries the drawn location,
    // this player's keyword and whether they've filed one — the plugin's button keys off it.
    startProof,
    // Bosses whose vestige is on a fixed rotation (lib/rollTables). Server-side data so a cadence
    // change or a corrected item list is an edit here, not a plugin release.
    rollTables: pluginRollTables,
    schedule,
    activeWeekly,
    // Admin-configurable difficulty bands (points → tier) for the in-clog Tier filter.
    tiers,
    notify: notifyFlags(webhooks),
    funDeathMessages,
    deathTaunts,
    spoonTaunts,
    alwaysNotifyItems,
    alwaysNotifyItemIds,
    showKillCount,
    dropRarityFloor,
    // See the unenrolled branch above (capability 'level-rules'). Only for a signed-in member: an
    // event token with no login behind it gets no field, and the plugin keeps its built-in rules.
    ...(viewer?.userId != null && !trackedOnly ? { levelRules: await pluginLevelRules(clan.id, viewer.userId) } : {}),
    // See the unenrolled branch above — the drop channel posts with or without a live board, so the
    // facts behind those posts ship on both shapes.
    dropFacts: facts,
    // Drops that count toward luck (lib/luckWorth): reported as moments whatever they sell for, so
    // an untradeable vestige reaches event luck (lib/eventLuck) and not only its first-ever unlock.
    // Board-only: event luck is the one reader. Capability 'luck-drops'.
    luckItemIds: [...new Set(luckItems.map((c) => c.itemId))].sort((a, b) => a - b),
    // Counters read off varbits/varps (lib/gameCounters, capability 'game-counters'). Board-only:
    // they credit kill tiles, and the plugin reads only the ones a tile targets.
    gameCounters: pluginGameCounters(),
    completedTiles,
    trackedStats,
    trackedKcNames,
    trackedSkillNames,
    trackedActivityKeys,
    trackedDrops: dropTiles
      // Only tiles with items configured. A collection imported before 0143 can carry its items in
      // itemRequirements alone, so fall back to those rather than silently dropping the tile.
      .filter(t => t.trackedItemIds || t.itemRequirements)
      .map(t => {
        const itemReqs = t.itemRequirements
          ? JSON.parse(t.itemRequirements) as { itemId: number; name: string; requiredAmount: number; group?: string | null; groupRequire?: number | null }[]
          : null;
        const tileItemTotals = perItemMap.get(t.id);
        // "Different items only" pool: what counts is how many DIFFERENT items the team has, and the
        // plugin skips a repeat of one already counted (the site would refuse it anyway).
        const distinct = !itemReqs && parseCountMode(t.countMode) === 'distinct';
        const countedItems = distinct
          ? [...(tileItemTotals ?? new Map<number, number>())].filter(([, n]) => n > 0).map(([id]) => id)
          : null;
        const trackedIds = t.trackedItemIds
          ? (JSON.parse(t.trackedItemIds) as number[])
          : (itemReqs ?? []).map((r) => r.itemId);

        let acceptedSources: string[] | null = null;
        if (t.acceptedSources) {
          try {
            const parsed = JSON.parse(t.acceptedSources);
            if (Array.isArray(parsed)) acceptedSources = parsed.filter((s) => typeof s === 'string');
          } catch { /* ignore malformed JSON, treat as accept-any */ }
        }
        let sourceNpcs: string[] | null = null;
        if (t.sourceNpcs) {
          try {
            const parsed = JSON.parse(t.sourceNpcs);
            if (Array.isArray(parsed)) sourceNpcs = parsed.filter((s) => typeof s === 'string');
          } catch { /* ignore malformed JSON, treat as any-source */ }
        }
        return {
          tileId: t.id,
          // Board position so the plugin can mirror the site's tile order (difficulty sort, shuffle).
          position: t.position ?? 0,
          label: t.label,
          description: t.description ?? null,
          points: t.points ?? 0,
          category: t.category ?? null,
          // Every id the game gives the item under (a charged sceptre counts on an uncharged pick).
          itemIds: withItemVariants(trackedIds),
          requiredAmount: t.requiredAmount ?? 1,
          currentAmount: countedItems ? countedItems.length : submissionMap[t.id] ?? 0,
          // The one-sentence rule (lib/collectionSets howItCounts) — the sidebar shows it verbatim.
          // Then how it's won (lib/tileWinWords): a Most tile isn't "get it once".
          howItCounts: withHowItsWon(
            howItCounts({
              tileType: t.tileType,
              requiredAmount: t.requiredAmount,
              poolSize: trackedIds.length,
              countMode: t.countMode,
              itemRequirements: itemReqs,
              groupMode: t.groupMode,
              setsRequired: t.setsRequired,
            }),
            { tileType: t.tileType, compete: t.compete, firstOnly: t.firstOnly, mission: t.mission },
          ),
          ...(countedItems ? { countMode: 'distinct', countedItemIds: countedItems } : {}),
          acceptedSources,
          sourceNpcs,
          // Exact raid party size required ("solo Cursed phalanx"); rides
          // timeThresholdSeconds on drop tiles. 0 = any size.
          partySize: t.timeThresholdSeconds ?? 0,
          // A ToA level the drop's raid must have ended at (lib/tileConditions), judged on the site.
          ...conditionFields(t),
          // Most this tile can be credited from one kill (0 = uncapped). The plugin enforces it —
          // it's the only side that can see where one kill ends and the next begins.
          perKillCap: t.perKillCap ?? 0,
          ...(itemReqs ? {
            itemRequirements: itemReqs.map(req => ({
              itemId: req.itemId,
              name: req.name,
              requiredAmount: req.requiredAmount,
              group: req.group ?? null,
              // How many of the set satisfy it (absent = all), and how the sets combine. Older
              // plugins ignore both and keep reading the tile as OR-ed full sets; the SERVER owns
              // completion either way, so an 'all' tile still credits correctly in-game — its
              // progress bar just reads the old way until the plugin ships set support.
              groupRequire: req.groupRequire ?? 0,
              currentAmount: tileItemTotals?.get(req.itemId) ?? 0,
            })),
            groupMode: t.groupMode === 'all' ? 'all' : 'any',
            // Sets needed in 'any' mode. A piece then counts up to this many times (Ahrim's twice);
            // older plugins cap each piece at one and simply stop tracking after the first set.
            setsRequired: parseSetsRequired(t.setsRequired),
            lastItemId: lastItem.get(t.id)?.itemId ?? null,
          } : {}),
        };
      }),

    // Kill-count tiles — the plugin counts kills of the named NPC(s) (not hiscores-backed)
    // and submits a baked screenshot toward `requiredAmount`. `currentAmount` is the team's
    // submitted kill total so the side panel can show progress.
    //
    // Agility-lap tiles ride this same array on purpose. The plugin's kill counter is driven by
    // the Jagex "Your <X> ... count is: N" line, whose parser already strips the "lap" counter
    // word — so a lap tile is exactly a kill tile whose target names are course names, and it
    // credits on every client build, including ones released before laps existed. Only the SITE
    // needs to know the difference (it says "laps", not "kills").
    trackedKills: [
      ...trackedTiles
      .filter((t) => t.tileType === 'kill' || t.tileType === 'lap')
      .map((t) => {
        let targetNpcs: string[] = [];
        if (t.targetNpcs) {
          try {
            const parsed = JSON.parse(t.targetNpcs);
            if (Array.isArray(parsed)) targetNpcs = parsed.filter((s) => typeof s === 'string');
          } catch { /* ignore malformed JSON */ }
        }
        return {
          tileId: t.id,
          // Board position so the plugin can mirror the site's tile order (difficulty sort, shuffle).
          position: t.position ?? 0,
          label: t.label,
          description: t.description ?? null,
          points: t.points ?? 0,
          category: t.category ?? null,
          targetNpcs,
          requiredAmount: t.requiredAmount ?? 1,
          currentAmount: cappedNow.get(t.id) ?? currentFor(t),
          // What one credit is, for the plugin's in-game wording only ("Tracked lap: …"). Reads off
          // the targets, since a Sepulchre tile counts floors rather than laps. Clients that predate
          // agility tiles ignore the field and say "kill", which is the old behaviour.
          unit: t.tileType === 'lap' ? lapUnitNoun(targetNpcs) : 'kill',
          trackingMode: t.trackingMode ?? 'team',
          // Shared kills: 'per-kill' collapses one kill several members were in, and
          // coopMinMembers gates it on how many of the team were there. Either one makes the plugin
          // attach what it could see of its company to the submission (lib/coopRuns correlates
          // them server-side). Absent/'per-member' + 0 = nothing to report, as before.
          coopCredit: t.coopCredit === 'per-kill' ? 'per-kill' : 'per-member',
          coopMinMembers: t.coopMinMembers ?? 0,
          ...pingMaxField(targetNpcs),
          // The count when the event started (lib/tileConditions): judged on the site per kill.
          ...conditionFields(t),
        };
      }),
      // Capped tiles' cap-counter entries (see capKills above).
      ...capKills,
    ],

    // PvP-kill tiles — the plugin credits a kill off the "You have defeated <name>!" line
    // (sent only to the player the game awards the kill/loot key to — one credit per death),
    // gated to dangerous PvP (Wilderness / PvP worlds), when the victim matches a selector:
    // 'team:other' = any member of a rival team (resolved against pvpRoster), 'rsn:<name>'
    // = a named bounty.
    // Selectors live in the targetNpcs column (reused per-tileType, like diary/CA).
    trackedPvp: trackedTiles
      .filter((t) => t.tileType === 'pvp')
      .map((t) => {
        let targets: string[] = [];
        if (t.targetNpcs) {
          try {
            const parsed = JSON.parse(t.targetNpcs);
            if (Array.isArray(parsed)) targets = parsed.filter((s) => typeof s === 'string');
          } catch { /* ignore malformed JSON */ }
        }
        return {
          tileId: t.id,
          // Board position so the plugin can mirror the site's tile order (difficulty sort, shuffle).
          position: t.position ?? 0,
          label: t.label,
          description: t.description ?? null,
          points: t.points ?? 0,
          category: t.category ?? null,
          targets,
          requiredAmount: t.requiredAmount ?? 1,
          currentAmount: currentFor(t),
          trackingMode: t.trackingMode ?? 'team',
          // Minimum loot value (gp) a kill must yield to count. 0 = no minimum (every attributed
          // kill counts, incl. loot-key kills). > 0 makes the plugin price the kill's loot and
          // only credit kills worth at least this much.
          minLootValue: t.pvpMinLootValue ?? 0,
        };
      }),
    pvpRoster,

    // Achievement-diary tiles — the plugin credits a completion when the in-game diary
    // completion line matches one of the tile's selectors ("Ardougne Elite", "Any Elite",
    // "Wilderness Any"). Selectors live in the targetNpcs column (reused per-tileType).
    trackedDiaries: trackedTiles
      .filter((t) => t.tileType === 'diary')
      .map((t) => {
        let diaries: string[] = [];
        if (t.targetNpcs) {
          try {
            const parsed = JSON.parse(t.targetNpcs);
            if (Array.isArray(parsed)) diaries = parsed.filter((s) => typeof s === 'string');
          } catch { /* ignore malformed JSON */ }
        }
        return {
          tileId: t.id,
          // Board position so the plugin can mirror the site's tile order (difficulty sort, shuffle).
          position: t.position ?? 0,
          label: t.label,
          description: t.description ?? null,
          points: t.points ?? 0,
          category: t.category ?? null,
          diaries,
          requiredAmount: t.requiredAmount ?? 1,
          currentAmount: currentFor(t),
          trackingMode: t.trackingMode ?? 'team',
        };
      }),

    // Combat Achievement tiles — the plugin credits a completion when the in-game "you've
    // completed a <tier> combat task" line matches one of the tile's selectors (exact task
    // names like "Whack-a-Mole", or "Any <Tier>" wildcards). Selectors live in the targetNpcs
    // column (reused per-tileType, like diary). Players who already own a task re-fire the
    // line via the in-game "Repeat completion" setting. Consumed by a future plugin release —
    // current plugins simply ignore the field.
    trackedCombatTasks: caTiles
      .map((t) => {
        let tasks: string[] = [];
        if (t.targetNpcs) {
          try {
            const parsed = JSON.parse(t.targetNpcs);
            if (Array.isArray(parsed)) tasks = parsed.filter((s) => typeof s === 'string');
          } catch { /* ignore malformed JSON */ }
        }
        return {
          tileId: t.id,
          // Board position so the plugin can mirror the site's tile order (difficulty sort, shuffle).
          position: t.position ?? 0,
          label: t.label,
          description: t.description ?? null,
          points: t.points ?? 0,
          category: t.category ?? null,
          tasks,
          // Tasks with a live credit here (the team's, or the caller's on a Solo tile), keyed like the
          // plugin keys names: its rule skips them, so a "Repeat completion" re-fire sends nothing.
          ...(caCounted.get(t.id)?.length ? { counted: caCounted.get(t.id) } : {}),
          requiredAmount: t.requiredAmount ?? 1,
          currentAmount: currentFor(t),
          trackingMode: t.trackingMode ?? 'team',
          // Limits (lib/gearRules), judged on the fight the task was completed in (pluginFacts/match).
          ...conditionFields(t),
        };
      }),

    // Collection-log tiles (lib/clogTiles): the plugin credits off "New item added to your collection
    // log: X" when X is in `items` (null = any item) and submits a screenshot naming it. Plugins that
    // predate the field ignore it; their live unlock push still credits these (lib/clogTileCredit).
    trackedClog,

    // Timed-clear tiles — the plugin times the named activity and bakes the duration onto a
    // screenshot; the tile completes when a submitted time is at or under `thresholdSeconds`.
    trackedTimed: trackedTiles
      .filter((t) => t.tileType === 'timed')
      .map((t) => ({
        tileId: t.id,
        // Board position so the plugin can mirror the site's tile order (difficulty sort, shuffle).
        position: t.position ?? 0,
        label: t.label,
        description: t.description ?? null,
        points: t.points ?? 0,
        category: t.category ?? null,
        activity: t.timedActivity ?? null,
        thresholdSeconds: t.timeThresholdSeconds ?? null,
        // Exact party size required inside the raid (0 = any) — mirrors deathless partySize.
        partySize: t.partySize ?? 0,
        // ToA: the raid level the run must END at (0 = any) — judged at the completion line.
        minRaidLevel: t.minRaidLevel ?? 0,
        // Signature reward of the timed activity (Colosseum → Dizana's quiver) — the clog
        // accordion's icon; -1 falls back to the book sprite.
        itemId: notableItemFor(t.timedActivity) ?? -1,
        // Barracuda Trials rank tiles count runs: the server completes them at requiredAmount
        // qualifying runs, and `completed` stays false until then so the plugin keeps submitting.
        // Normal timed tiles are one clear under the cap (requiredAmount 1).
        requiredAmount: parseTrialRankTile(t.timedActivity) ? Math.max(1, t.requiredAmount ?? 1) : 1,
        currentAmount: parseTrialRankTile(t.timedActivity) ? currentFor(t) : 0,
        completed: completedTileIdSet.has(t.id),
        // Gear rules and a competitive measure: judged on the site from the clear's encounter.
        ...conditionFields(t),
      })),

    // LMS placement tiles — the plugin watches Last Man Standing games and submits a baked
    // screenshot each time the player places at or under `placementCap` (1 = win). The cap
    // rides in the timeThresholdSeconds column; `requiredAmount` qualifying games complete
    // the tile (summed like kill tiles).
    trackedLms: trackedTiles
      .filter((t) => t.tileType === 'lms')
      .map((t) => ({
        tileId: t.id,
        // Board position so the plugin can mirror the site's tile order (difficulty sort, shuffle).
        position: t.position ?? 0,
        label: t.label,
        description: t.description ?? null,
        points: t.points ?? 0,
        category: t.category ?? null,
        placementCap: t.timeThresholdSeconds ?? 1,
        requiredAmount: t.requiredAmount ?? 1,
        currentAmount: submissionMap[t.id] ?? 0,
        completed: completedTileIdSet.has(t.id),
      })),

    // Loot-value tiles — the plugin prices every loot haul (drop, loot key, PvP kill) and
    // submits a baked screenshot when one meets `thresholdGp` (stored in requiredAmount).
    // `sources` optionally restricts where the haul may come from: NPC/chest names, or the
    // special "PvP" for player kills. Empty = any source.
    trackedValues: trackedTiles
      .filter((t) => t.tileType === 'value' || t.tileType === 'valuetotal')
      .map((t) => {
        let sources: string[] = [];
        if (t.sourceNpcs) {
          try {
            const parsed = JSON.parse(t.sourceNpcs);
            if (Array.isArray(parsed)) sources = parsed.filter((s) => typeof s === 'string');
          } catch { /* ignore malformed JSON */ }
        }
        return {
          tileId: t.id,
          // Board position so the plugin can mirror the site's tile order (difficulty sort, shuffle).
          position: t.position ?? 0,
          label: t.label,
          description: t.description ?? null,
          points: t.points ?? 0,
          category: t.category ?? null,
          thresholdGp: t.requiredAmount ?? 1,
          // 'single' = one haul must meet the threshold; 'total' = hauls sum toward it.
          mode: t.tileType === 'valuetotal' ? 'total' : 'single',
          currentGp: submissionMap[t.id] ?? 0,
          sources,
          completed: completedTileIdSet.has(t.id),
          // A contest (Most loot, lib/competeMore): keeps counting all event, never completes.
          ...(t.compete ? { compete: t.compete } : {}),
        };
      }),

    // Item-gain tiles — the plugin counts tracked items appearing in the inventory
    // (fishing catches, cooked food, jarred implings) and submits a baked running total,
    // exactly like kill tiles. Bank/GE/trade gains are ignored plugin-side.
    trackedGains: trackedTiles
      .filter((t) => t.tileType === 'gain')
      .map((t) => ({
        tileId: t.id,
        // Board position so the plugin can mirror the site's tile order (difficulty sort, shuffle).
        position: t.position ?? 0,
        label: t.label,
        description: t.description ?? null,
        points: t.points ?? 0,
        category: t.category ?? null,
        itemIds: (() => {
          try {
            const ids = JSON.parse(t.trackedItemIds || '[]');
            return Array.isArray(ids) ? withItemVariants(ids.filter((n) => typeof n === 'number')) : [];
          } catch { return []; }
        })(),
        requiredAmount: t.requiredAmount ?? 1,
        currentAmount: currentFor(t),
        trackingMode: t.trackingMode ?? 'team',
        completed: completedTileIdSet.has(t.id),
        // A contest (Most gained, lib/competeMore): keeps counting past the goal.
        ...(t.compete ? { compete: t.compete } : {}),
      })),

    // Deathless-raid tiles — the plugin counts player deaths inside the raid instance and
    // credits a run off the completion message only when that count is zero. The raid name
    // rides timedActivity; requiredAmount = deathless runs needed.
    trackedDeathless: trackedTiles
      .filter((t) => t.tileType === 'deathless')
      .map((t) => ({
        tileId: t.id,
        // Board position so the plugin can mirror the site's tile order (difficulty sort, shuffle).
        position: t.position ?? 0,
        label: t.label,
        description: t.description ?? null,
        points: t.points ?? 0,
        category: t.category ?? null,
        activity: t.timedActivity ?? null,
        requiredAmount: t.requiredAmount ?? 1,
        currentAmount: submissionMap[t.id] ?? 0,
        // Exact party size required (rides timeThresholdSeconds); 0 = any size.
        partySize: t.timeThresholdSeconds ?? 0,
        // ToA raid-level floor (0 = any); "every player is on the team"; and the kill tile's
        // shared-run rules — a run several teammates finished together credits once, and/or needs
        // at least this many of the team in it (lib/coopRuns, fed by the plugin's fingerprint).
        minRaidLevel: t.minRaidLevel ?? 0,
        partyTeamOnly: !!t.partyTeamOnly,
        coopCredit: t.coopCredit === 'per-kill' ? 'per-kill' : 'per-member',
        coopMinMembers: t.coopMinMembers ?? 0,
        itemId: notableItemFor(t.timedActivity) ?? -1,
        completed: completedTileIdSet.has(t.id),
      })),

    // RAID tiles (lib/tileConditions): any of several raids, each with its own bar, plus tile-wide
    // rules. The plugin only reports each clear on one of `keys` (a `raid` fact); the site judges it.
    // requiredAmount = clears needed.
    trackedRaids: trackedTiles
      .filter((t) => t.tileType === RAID_TILE_TYPE)
      .map((t) => {
        const c = parseConditions(t.conditions);
        return {
          tileId: t.id,
          position: t.position ?? 0,
          label: t.label,
          description: t.description ?? null,
          points: t.points ?? 0,
          category: t.category ?? null,
          keys: raidKeys(c),
          requiredAmount: t.requiredAmount ?? 1,
          currentAmount: currentFor(t),
          coopCredit: t.coopCredit === 'per-kill' ? 'per-kill' : 'per-member',
          completed: completedTileIdSet.has(t.id),
          ...conditionFields(t),
        };
      }),

    // Combo tiles and their parts (see trackedCombos above). Absent when the board has none.
    ...(trackedCombos.length > 0 ? { trackedCombos } : {}),
  };

  // Combo parts in every tracked list: tagged with their combo (`partOf`) so a newer client folds them
  // under it, and dropped once the team has finished the combo — "A or B" is done when A is, so B is
  // no longer worth watching.
  if (partParent.size > 0) {
    const bodyLists = body as unknown as Record<string, unknown>;
    for (const [key, list] of Object.entries(bodyLists)) {
      if (!key.startsWith('tracked') || key === 'trackedCombos' || !Array.isArray(list)) continue;
      bodyLists[key] = (list as { tileId?: number }[])
        .filter((e) => e.tileId == null || !completedTileIdSet.has(partParent.get(e.tileId) ?? -1))
        .map((e) => (e.tileId != null && partParent.has(e.tileId) ? { ...e, partOf: partParent.get(e.tileId) } : e));
    }
  }

  // "Active now": credited submissions in the window (named, the caller's own marked) and the stat
  // sightings above. The created_at column holds two formats (lib/dbTime), so the SQL cut is coarse
  // and the exact window is applied after parsing.
  const cutoff = new Date(nowMs - ACTIVE_WINDOW_MS).toISOString().slice(0, 10);
  const recent = await db
    .select({ tileId: submissions.tileId, createdAt: submissions.createdAt, creditPlayerId: submissions.creditPlayerId, playerId: submissions.playerId })
    .from(submissions)
    .where(and(eq(submissions.teamId, team.id), sql`${submissions.createdAt} >= ${cutoff}`));
  const names = new Map(teamPlayers.map((p) => [p.id, p.name]));
  const sightings: WorkSighting[] = [...statSightings];
  for (const r of recent) {
    const who = r.creditPlayerId ?? r.playerId;
    const atMs = parseStamp(r.createdAt);
    if (who == null || atMs == null || !names.has(who)) continue;
    sightings.push({ tileId: r.tileId, name: names.get(who)!, self: who === playerId, atMs });
  }
  for (const r of soloByMember) {
    if (r.who != null && perMemberTiles.has(r.tileId) && !cappedNow.has(r.tileId)) memberOwn(r.who).c[r.tileId] = Number(r.total);
  }
  for (const r of cappedByMember) memberOwn(r.who).c[r.tileId] = r.v;
  const rows = panelTiles(body);
  // A mix combo's share, off the same rows the panel draws (lib/pluginPanel foldCombos).
  for (const c of trackedCombos) {
    if (c.rule !== 'mix' || c.completed) continue;
    const row = rows.find((r) => r.tileId === c.tileId);
    if (row) (c as { percent?: number }).percent = Math.round((row.current / Math.max(1, row.goal)) * 100);
  }
  // A practice board's popups and chat lines say "[Practice]" — also when it is the active board,
  // whose rows go untagged (lib/pluginBoardTiles). After the panel rows: those keep the plain names.
  if (event.practice) prefixPracticeLabels(body as unknown as Record<string, unknown>);
  return {
    ok: true as const,
    body: {
      ...body,
      // The side panel's rows, ready to draw (lib/pluginPanel, capability 'panel-view').
      panel: {
        tiles: rows,
        activeNow: activeNow(rows, sightings, nowMs),
        ...(schedule ? panelSchedule(schedule, { ids: [event.id] }) : { scheduled: [], weeklies: [] }),
      },
    },
    members,
  };
}
