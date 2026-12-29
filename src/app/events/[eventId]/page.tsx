import { packCompletions } from '@/lib/completionWire';
import { maskRaceTilesForSession } from '@/lib/raceHideAheadDb';
import { discordStartHref } from '@/lib/discordStart';
import SignInReceives from '@/components/SignInReceives';
import { clientEvent } from '@/lib/clientRows';
import { isRaceHidden } from '@/lib/raceHideAhead';
import { raceViewData } from '@/lib/raceSummary';
import { raceFieldSize, raceRouteOpts } from '@/lib/raceRoutes';
import { paidEntriesLabel, standardFee } from '@/lib/entryFeeMath';
import CohostTileSuggest from '@/components/CohostTileSuggest';
import { parseBoardAccess } from '@/lib/cohostBoardAccess';
import type { Metadata } from 'next';

import { db } from '@/db';
import { requireClan, resolveClanById } from '@/lib/clanContext';
import { eventPageMetadata } from '@/lib/eventPageMetadata';
import { JsonLd, breadcrumbLd, eventLd } from '@/lib/jsonLd';
import { clanTrail } from '@/lib/seoPages';
import { clanHref } from '@/lib/clanPath';
import { clanPathOf } from '@/lib/clanScopedPaths';
import { requireEventForParticipantPage } from '@/lib/eventScope';
import EventApiHost from '@/components/EventApiHost';
import { eventIconUrl } from '@/lib/eventImage';
import { accounts, events, tiles, teams, completions, eventSignups, clanRoster, players, submissions, surveyQuestions, surveyResponses, eventStartProofs, eventParticipants, eventCohosts, signupFees } from '@/db/schema';
import { joinSentence, myJourney, type JoinFlowEvent, type MyJoin } from '@/lib/joinFlow';
import { formatGp } from '@/lib/adminEventsFormat';
import { eventLootTotals } from '@/lib/eventLoot';
import { nestParts } from '@/lib/combo';
import { tileFullPoints } from '@/lib/boardScoring';
import { and, eq, isNull, inArray, count } from 'drizzle-orm';
import { notFound, redirect } from 'next/navigation';
import ScoreboardClient from './ScoreboardClient';
import ChallengeBoard from '@/components/board/ChallengeBoard';
import RegionUnlocksBoard from '@/components/board/RegionUnlocksBoard';
import { gameModeOf } from '@/lib/gameModes/rules';
import { modeBonusFor } from '@/lib/gameModes/scores';
import { parsePlacePrize, prizeLine, settledPlaces } from '@/lib/challengePrizes';
import { parsePlaces } from '@/lib/competeRules';
import { verifyUser } from '@/lib/auth';
import { clanGrant } from '@/lib/clanGrants';
import { showReportButton } from '@/lib/platformReportRules';
import { siteReactions } from '@/lib/siteReactions';
import { parseStamp } from '@/lib/dbTime';
import { tileKindKey } from '@/lib/tileKinds';
import { isManualTile } from '@/lib/clogManual';
import { signupWindowState, signupEditState } from '@/lib/signup';
import { signedUpNames } from '@/lib/signupPublicList';
import { countPaidEntries, computePrizePool } from '@/lib/prizePool';
import { eventPoolGp } from '@/lib/coffer';
import { placementAmounts } from '@/lib/payouts';
import EventHero from '@/components/EventHero';
import { parseJsonArray } from '@/lib/tileKinds';
import { bossScene, sceneForMetric, type Scene } from '@/lib/scenes';
import StartProofCard from '@/components/StartProofCard';
import { startProofState } from '@/lib/startProof';
import EventLatest from '@/components/events/EventLatest';
import { boardDrops, buildEventLatest } from '@/lib/eventLatest';
import { raceFeed } from '@/lib/raceSummary';
import MomentsFeed from '@/components/MomentsFeed';
import HighlightsStrip from '@/components/HighlightsStrip';
import ReportButton from '@/components/ReportButton';
import { highlightsForEvent, linksByMoment } from '@/lib/highlights/store';
import { eventFeed } from '@/lib/momentsStore';
import { collapseMomentRuns } from '@/lib/feedRuns';
import { isPointsMode, eventShapeBadge } from '@/lib/utils';
import { eventAxes } from '@/lib/eventAxes';
import {
  parseEventRules,
  hasRevealPolicy,
  visibleTiles,
  isMissionTile,
  lockedMissionPreviews,
  isTileRevealed,
  nextRevealAt,
  rotationExpiries,
  boardTiles as scoredBoardTiles,
} from '@/lib/eventRules';
import { deriveTileIcon } from '@/lib/tileIcons';
import { buildLadderView } from '@/lib/ladderView';
import LadderClient from './LadderClient';
import EventRulesCard from '@/components/events/EventRulesCard';
import DraftLink from '@/components/events/DraftLink';
import EventTabs from '@/components/events/EventTabs';
import BoardModeBar from '@/components/events/BoardModeBar';
import { organizerName } from '@/lib/boardOwner';
import { eventStaffTabs } from '@/lib/eventStaffTabs';
import { eventTabsFor } from '@/lib/eventTabs';
import { loadRulesFacts } from '@/lib/eventRulebook';
import { getTierBands } from '@/lib/pluginConfig';
import { computeEventMvp, computeMemberBreakdown, topMember, rollupByOwner, type StatGainMap, type TeamMvp } from '@/lib/memberBreakdown';
import { loadPlayerOwners } from '@/lib/draftProfiles';
import { getStatStandings } from '@/lib/statStandings';
import { parseContributionSnapshot, type StatContributionSnapshot } from '@/lib/statTracking';
import { isEventEnded } from '@/lib/survey';
import { atLeast } from '@/lib/clanRoles';
import { chatAccess } from '@/lib/eventChat';
import ClanLink from '@/components/ClanLink';
import { canEnterEvent } from '@/lib/eventAccess';
import { accentStyle, clanTint } from '@/lib/accentStyle';
import EnterEvent from './EnterEvent';
import { eventActivityIsValid } from '@/lib/completionGate';
import LocalTime from '@/components/LocalTime';
import { isCreatorSpace, seatsEventPlayers, streamedEvent } from '@/lib/creatorSpaces';
import { isFriendsHost } from '@/lib/friendEventRules';
import { goalBoardPath, isGoalsHost } from '@/lib/goalBoardRules';
import { withSearchText } from '@/lib/tileSearchText';
import { labelIcons } from '@/lib/tileLabelIcons';
import { eventSeatsFor } from '@/lib/teamSeats';
import type { BoardSeat } from '@/components/team/useSeatTools';
import { standingsLayout } from '@/lib/standingsWindow';
import { placementOf } from '@/lib/teamPlacement';
import { supporterLooksByName } from '@/lib/supporter';
import { standingsScopeForSession } from '@/lib/standingsAccess';
import LiveStreams from '@/components/live/LiveStreams';
import BroadcastEntry from '@/components/broadcast/BroadcastEntry';
import { eventStreamCount } from '@/lib/broadcast';
import { recordingOn } from '@/lib/recordingSwitch';
import { viewerIsClanInsider } from '@/lib/clanInsider';
import { canSeeTeamProgress, curtainInfo, filterToVisibleTeams, standingsHidden, standingsRevealAt } from '@/lib/standingsVisibility';

export const dynamic = 'force-dynamic';

/**
 * The board's own card and title.
 *
 * The most-pasted link on the platform had no metadata of its own, so every board in every clan
 * unfurled with the clan's name and the clan's card — three boards shared into the same Discord
 * channel were three identical previews. The event card is drawn by /api/og/event/[eventId], which
 * re-checks visibility itself and falls back to the plain Anvil card, so nothing here can leak a
 * private event by pointing at it.
 */
export async function generateMetadata({
  params,
}: {
  params: Promise<{ eventId: string }>;
}): Promise<Metadata> {
  return eventPageMetadata((await params).eventId);
}

export default async function EventScoreboardPage({
  params,
  searchParams,
}: {
  params: Promise<{ eventId: string }>;
  // `team` opens the board on one team; the board reads it itself.
  searchParams: Promise<{ tile?: string | string[]; rules?: string | string[]; team?: string | string[] }>;
}) {
  const { eventId } = await params;
  const query = await searchParams;
  const requestedTile = query.tile;
  const showRules = (Array.isArray(query.rules) ? query.rules[0] : query.rules) === '1';
  const initialTileId = Number(Array.isArray(requestedTile) ? requestedTile[0] : requestedTile);
  const id = parseInt(eventId, 10);
  // Before requireClan: on the apex this redirects to the event's own address instead of 404ing.
  await requireEventForParticipantPage(id);
  const clan = await requireClan();

  // Whose event is this? Ids are global and this one came from the URL. A co-host's address reaches
  // it too (`apiPrefix` set): its members play from their own clan, not the host's.
  const { apiPrefix } = await requireEventForParticipantPage(id);
  const event = await db.query.events.findFirst({
    where: eq(events.id, id),
  });
  if (!event) notFound();

  // HIDDEN STANDINGS (lib/standingsVisibility): while the host keeps the standings back, everything
  // below that carries progress is cut to the viewer's own team(s) BEFORE it is derived from or sent
  // to the client — a member sees their own board in full and nothing about anyone else's. Staff
  // and a lifted curtain see it all; the filters are no-ops then.
  const standingsScope = await standingsScopeForSession(event);
  const curtain = curtainInfo(standingsScope);

  // Every row (combo parts included — their completions and submissions are the combo's progress),
  // and the BOARD: cells only, each combo carrying its `parts` (lib/combo nestParts).
  const allTileRows = await db.select().from(tiles).where(eq(tiles.eventId, id));
  // "Hide tiles past the next step" (lib/raceHideAhead): the tiles past this viewer's team's next
  // step arrive as locked "?" cells — same id and place on the map, no content.
  const eventTiles = await maskRaceTilesForSession(event, nestParts(allTileRows));
  // The board's rules (mechanics + the host's rulebook) — the same words every clan's Discord gets.
  const rulesFacts = await loadRulesFacts(id).catch(() => null);
  const eventTeams = await db.select().from(teams).where(eq(teams.eventId, id));
  // The HOST's bands — the tiles were authored against them, whichever clan's address this is.
  const tierBands = await getTierBands(event.clanId);

  const tileIds = allTileRows.map((t) => t.id);
  let eventCompletions: {
    id: number;
    teamId: number;
    tileId: number;
    completedAt: string;
    statContributions: StatContributionSnapshot | null;
    awardedPoints: number | null;
  }[] = [];
  if (tileIds.length > 0) {
    const tileIdSet = new Set(tileIds);
    const allCompletions = await db.select().from(completions).where(inArray(completions.tileId, tileIds));
    eventCompletions = allCompletions
      .filter((c) => tileIdSet.has(c.tileId) && eventActivityIsValid(event, c.completedAt))
      .filter((c) => canSeeTeamProgress(standingsScope, c.teamId))
      .map((c) => ({
        id: c.id,
        teamId: c.teamId,
        tileId: c.tileId,
        completedAt: c.completedAt,
        // Parse the frozen KC/XP split once here so the breakdown uses it for completed stat tiles.
        statContributions: parseContributionSnapshot(c.statContributions),
        awardedPoints: c.awardedPoints,
      }));
  }

  const safeTeams = eventTeams.map(({ captainPassword: _, ...rest }) => rest);

  // Event MVP — the single highest-scoring member across every team. Pull only the columns the
  // split needs (not full submission rows) so a kill-count-heavy event doesn't drag this public page.
  const eventSubmissions = tileIds.length > 0
    ? await db
        .select({
          tileId: submissions.tileId,
          teamId: submissions.teamId,
          creditPlayerId: submissions.creditPlayerId,
          goal: submissions.goal,
          amount: submissions.amount,
          createdAt: submissions.createdAt,
        })
        .from(submissions)
        .where(inArray(submissions.tileId, tileIds))
        .then((rows) =>
          rows.filter((row) => eventActivityIsValid(event, row.createdAt) && canSeeTeamProgress(standingsScope, row.teamId)),
        )
    : [];
  const eventPlayers = await db.select().from(eventParticipants).where(eq(eventParticipants.eventId, id));
  // Multi-account: owner per player + slot mode, so 'per-person' events rank the MVP by person.
  const ownerByPlayerId = await loadPlayerOwners(eventPlayers);
  const accountSlotMode = event.accountSlotMode;
  // Per skill/boss tile, each player's XP/KC gain — so stat tiles count toward the MVP too.
  const statStandings = await getStatStandings(id);
  const statGains: StatGainMap = {};
  for (const s of statStandings) {
    statGains[s.tileId] = filterToVisibleTeams(standingsScope, s.players, (pl) => pl.teamId).map((pl) => ({
      playerId: pl.playerId,
      gained: pl.gained,
    }));
  }
  // The event MVP ranks everyone against everyone — exactly what the curtain is for.
  const mvpAll = curtain ? null : computeEventMvp({
    scoringMode: event.scoringMode,
    teams: eventTeams,
    players: eventPlayers,
    tiles: eventTiles,
    completions: eventCompletions,
    submissions: eventSubmissions,
    statGains,
    ownerByPlayerId,
    accountSlotMode,
  });
  const mvp = mvpAll;

  // MVP of the day — the same split, but scored only over tiles completed in the last 24h. The
  // completedAt filter is all it needs (computeEventMvp ignores completion timestamps); stat tiles
  // still count via their total gain. Null when nothing was completed in the window.
  const dayAgoIso = new Date(Date.now() - 24 * 60 * 60 * 1000).toISOString();
  const mvpTodayRaw = curtain ? null : computeEventMvp({
    scoringMode: event.scoringMode,
    teams: eventTeams,
    players: eventPlayers,
    tiles: eventTiles,
    completions: eventCompletions.filter((c) => c.completedAt >= dayAgoIso),
    submissions: eventSubmissions,
    statGains,
    ownerByPlayerId,
    accountSlotMode,
  });
  // Early in an event everything was completed recently, so the day MVP == the overall MVP. Drop the
  // duplicate card in that case; keep it once they diverge (even the same player with different totals).
  const mvpToday =
    mvpTodayRaw &&
    mvp &&
    mvpTodayRaw.playerId === mvp.playerId &&
    mvpTodayRaw.points === mvp.points &&
    mvpTodayRaw.tasks === mvp.tasks
      ? null
      : mvpTodayRaw;

  // Ladder events rank PEOPLE and usually never end, so their board is their own (LadderClient)
  // rather than the team scoreboard with the team parts switched off. Everything it renders —
  // seasons, movement, streaks, the hall — is derived here from rows already loaded above.
  const isLadder = eventAxes(event).competitors === 'individuals';
  let ladderHasTeams = false;
  if (isLadder) {
    const playersPerTeam = new Map<number, number>();
    for (const p of eventPlayers) {
      if (p.teamId != null) playersPerTeam.set(p.teamId, (playersPerTeam.get(p.teamId) ?? 0) + 1);
    }
    ladderHasTeams = [...playersPerTeam.values()].some((n) => n > 1);
  }

  // Per-team MVP (overall) for the standings cards — the top contributor on each team.
  const teamMvps: Record<number, TeamMvp | null> = {};
  for (const team of eventTeams) {
    if (!canSeeTeamProgress(standingsScope, team.id)) continue;
    const bd = computeMemberBreakdown({
      teamId: team.id,
      scoringMode: event.scoringMode,
      players: eventPlayers,
      tiles: eventTiles,
      completions: eventCompletions,
      submissions: eventSubmissions,
      statGains,
    });
    teamMvps[team.id] = topMember(accountSlotMode === 'per-person' ? rollupByOwner(bd, ownerByPlayerId) : bd);
  }

  // Sign-up CTA — server-side so the right banner shows on first paint without a client
  // round-trip. We need the viewer's session, their existing signup (if any), and whether
  // they have any verified RSNs at all (controls the banner's primary action).
  const session = await verifyUser();
  // The Report flag (lib/platformReports) is for everyone signed in EXCEPT the host clan's own staff,
  // who run this event and fix it in its settings. clanGrant reads clan_staff for exactly event.clanId.
  const canReport = showReportButton({
    signedIn: !!session?.userId,
    staffOfTarget: session?.userId ? (await clanGrant(event.clanId, session.userId)) != null : false,
  });
  const window = signupWindowState({
    signupOpensAt: event.signupOpensAt,
    signupDeadline: event.signupDeadline,
    startDate: event.startDate,
    signupsEnabled: event.signupsEnabled,
    // A friends host's undated event is open to its invite link's people (lib/signup).
    hostKind: (await resolveClanById(event.clanId))?.kind,
  });

  let mySignup: { status: string } | null = null;
  let myFeeStatus: string | null = null;
  let editOpen = false;
  let hasVerifiedAccount = false;
  let myMemberIds: number[] = [];
  if (session) {
    const sig = await db.query.eventSignups.findFirst({
      where: and(eq(eventSignups.eventId, id), eq(eventSignups.userId, session.userId)),
    });
    mySignup = sig ? { status: sig.status } : null;
    if (sig && sig.status !== 'withdrawn') {
      myFeeStatus = (await db.query.signupFees.findFirst({ where: eq(signupFees.signupId, sig.id) }))?.status ?? null;
    }
    // Whether an already-signed-up viewer can still edit — honors the payment-deadline grace,
    // and stays closed once that (or the sign-up deadline) passes. Without this the banner would
    // keep inviting edits days after sign-ups closed.
    if (mySignup && mySignup.status !== 'withdrawn') {
      editOpen = signupEditState({
        signupOpensAt: event.signupOpensAt,
        signupDeadline: event.signupDeadline,
        startDate: event.startDate,
        signupsEnabled: event.signupsEnabled,
        paymentDeadline: event.paymentDeadline,
      }).open;
    }

    myMemberIds = (
      // clan-scope: global -- the subject is a PERSON, whose seats span clans by design; scoped to the viewer's own.
      await db
        .select({ id: clanRoster.id })
        .from(clanRoster)
        .where(and(eq(clanRoster.playerId, session.playerId), isNull(clanRoster.leftAt)))
    ).map((m) => m.id);
    hasVerifiedAccount = myMemberIds.length > 0;
  }

  // Can this viewer sign up at all, or do they have to be let in first?
  //
  // `event_signups.clan_member_id` names a seat in the HOSTING clan, so somebody without one has
  // nowhere to sit and the ordinary banner would send them to a form that cannot succeed. It did
  // exactly that, because `hasVerifiedAccount` above counts seats in ANY clan — which is right for
  // the ladder strip below and wrong for this question.
  // A creator space's event (lib/creatorSpaces): the join card is the one-button version.
  // A streamed event (a creator space's, or a Streaming clan's open to viewers) gets the viewer's join flow.
  const hostRow = await resolveClanById(event.clanId);
  const creatorEvent = streamedEvent(hostRow, event);
  // A friends event (lib/friendEventRules) joins the same one-button way — the invite link already
  // said yes — without being streamed (no highlights, no gates).
  const oneButtonJoin = seatsEventPlayers(hostRow, event);
  let isOutsider = false;
  if (session?.playerId != null) {
    const verdict = await canEnterEvent({ eventId: id, playerId: session.playerId });
    isOutsider = verdict.outcome === 'outsider';
  }
  // Which player rows in THIS event are the viewer's — the ladder's "you" strip needs it, and it's
  // the same membership lookup the sign-up banner already did.
  const myPlayerIds = myMemberIds.length
    ? eventPlayers.filter((p) => p.clanMemberId != null && myMemberIds.includes(p.clanMemberId)).map((p) => p.id)
    : [];

  // A players board (lib/standingsWindow): solo placement, or a big board of one-person teams. Its
  // standings read as a ranked list with the viewer's own line(s) picked out — every account of theirs
  // entered, matched by roster seat or by the account itself (a guest from another clan has no seat here).
  const membersPerTeam = new Map<number, number>(eventTeams.map((t) => [t.id, 0]));
  for (const p of eventPlayers) if (p.teamId != null && membersPerTeam.has(p.teamId)) membersPerTeam.set(p.teamId, membersPerTeam.get(p.teamId)! + 1);
  // 12+ teams of any size (lib/standingsWindow isManyTeams): the same cut list, worded as teams.
  const layout = isLadder ? 'cards' : standingsLayout(placementOf(event), [...membersPerTeam.values()]);
  const soloBoard = layout === 'players';
  const manyTeamsBoard = layout === 'teams';
  let teamMembers: Record<number, string[]> | undefined;
  if (manyTeamsBoard) {
    teamMembers = Object.fromEntries(eventTeams.map((t) => [t.id, [] as string[]]));
    for (const p of eventPlayers) if (p.teamId != null && teamMembers[p.teamId]) teamMembers[p.teamId].push(p.name);
  }
  // The viewer's own team(s) on any board shape: the tile dialog's "Submit proof" hand-off needs one,
  // and the players board's lens marks them (that one only on a players / many-teams board).
  let viewerTeamIds: number[] = [];
  /** The viewer's own characters by team: "Playing as". */
  const playingAs: Record<number, string[]> = {};
  if (session?.playerId != null) {
    const myAccountIds = new Set(
      (await db.select({ id: accounts.id }).from(accounts).where(eq(accounts.playerId, session.playerId))).map((a) => a.id),
    );
    const mine = eventPlayers.filter((p) => p.teamId != null && (myPlayerIds.includes(p.id) || (p.accountId != null && myAccountIds.has(p.accountId))));
    for (const p of mine) (playingAs[p.teamId!] ??= []).push(p.name);
    viewerTeamIds = [...new Set(mine.map((p) => p.teamId!))];
  }
  // What this viewer can do here for a team of their own: file proof, manage it, pick in the draft
  // (lib/teamSeats). A captain or a team's staff member who doesn't play still has a team to work on.
  const seats: BoardSeat[] = (await eventSeatsFor(event.id, session)).map((s) => ({
    ...s,
    roster: eventPlayers.filter((p) => p.teamId === s.teamId).map((p) => ({ id: p.id, name: p.name })),
  }));
  // Seats first: with several accounts on a players board they come best placed first (lib/teamSeats).
  viewerTeamIds = [...new Set([...seats.map((s) => s.teamId), ...viewerTeamIds])];
  const myTeamIds = soloBoard || manyTeamsBoard ? viewerTeamIds : [];
  // Loot hauled (lib/eventLoot): the plugin's priced loot, the whole event's and the viewer's team's.
  // Behind the standings curtain (lib/standingsVisibility) the event's total is everyone's progress:
  // only the viewer's own team's figure shows, and only for a team the viewer may see.
  const loot = await eventLootTotals(id).catch(() => null);
  const lootTeam = loot ? viewerTeamIds.map((id) => eventTeams.find((t) => t.id === id)).find((t) => t && canSeeTeamProgress(standingsScope, t.id)) : undefined;
  const lootTeamGp = lootTeam ? (loot?.byTeam.get(lootTeam.id) ?? 0) : 0;
  const lootWords = loot && loot.total > 0 && (!curtain || lootTeamGp > 0)
    ? { total: curtain ? null : `${formatGp(loot.total)} gp`, team: lootTeam && lootTeamGp > 0 ? { name: lootTeam.name, gp: `${formatGp(lootTeamGp)} gp` } : null }
    : null;
  // A team's plans ("Going for it: ...") are NOT in this page's data, even for the viewer's own team:
  // the board reads them from the team's own signed-in route (tests/tile-claims.test.ts).

  // Playing, but the plugin hasn't been heard from since the start? Then drop, kill and lap tiles
  // are silently not counting for them, and nothing on the board said so.
  let pluginQuiet = false;
  const startedAt = event.startDate ? Date.parse(event.startDate) : NaN;
  // Only on boards with plugin-counted tiles: a skills-and-bosses board counts off the hiscores.
  const boardNeedsPlugin = allTileRows.some(
    (t) => !isManualTile(t) && !['standard', 'skill', 'boss', 'combo'].includes(tileKindKey(t)),
  );
  // A held start hasn't begun, whatever its start date says.
  const heldStart = event.startHoldNotified === 1 && !event.startNotified;
  if (boardNeedsPlugin && !heldStart && myPlayerIds.length > 0 && startedAt <= Date.now() && !isEventEnded(event)) {
    const pushes = await db
      .select({ at: accounts.liveStatsAt })
      .from(eventParticipants)
      .innerJoin(accounts, eq(eventParticipants.accountId, accounts.id))
      .where(inArray(eventParticipants.id, myPlayerIds));
    // Give a fresh start an hour before nagging — nobody is "missing" ten minutes in.
    pluginQuiet =
      Date.now() - startedAt > 3_600_000 && !pushes.some((r) => (parseStamp(r.at) ?? 0) >= startedAt);
  }

  // Underway and the viewer isn't on the board. Two different people, and both used to get nothing:
  // somebody who signed up but whose seat no longer resolves to a player here (the personal parts of
  // the board just vanished for them), and somebody who never signed up (the banner went blank).
  const underway = startedAt <= Date.now() && !isEventEnded(event);
  const offBoard =
    session && underway && myPlayerIds.length === 0 && seats.length === 0 && !isOutsider
      ? mySignup && mySignup.status === 'approved'
        ? ('signed-up' as const)
        : !mySignup || mySignup.status === 'withdrawn'
          ? ('not-entered' as const)
          : null
      : null;

  // Hide the board when either (a) sign-ups haven't opened yet, or (b) the host hasn't revealed the
  // tiles.
  //
  // No staff exception. This is the PUBLIC page — the one the admin rail links to as "Player view" —
  // and a host who can't see what a member sees can't tell whether the curtain is actually drawn.
  // Staff who want the real board have the admin panel's Tiles tab and its team boards, where
  // looking is a deliberate act.
  const tilesHidden = !event.tilesRevealed;
  const hideBoardFromPlayer = window.reason === 'not_open_yet' || tilesHidden;

  // Reveal-policy events (lib/eventRules): members only receive the revealed subset — hidden
  // tile content must never reach the client. Staff keep the full board. The aggregate counts
  // (hidden count, next reveal time) are safe to share and feed the board's countdown banner.
  const rules = parseEventRules(event.rules);
  // Shown until the board ends; after that the standings say who played.
  const publicNames = rules.signupFields.publicList && !isEventEnded(event) ? await signedUpNames(event.id) : null;
  // The week's colour: pets, clog slots, 1M+ drops and deaths that happened while the board ran
  // (lib/moments isEventFeedWorthy) — never any part of the scoring.
  // Back-to-back repeats (someone's run of deaths) collapse to one line with a count (lib/feedRuns)
  // in what this viewer sees, before the cut to twelve.
  const seenMoments = (await eventFeed(event.id, 600))
    .filter((moment) => eventActivityIsValid(event, moment.occurredAt))
    // Behind the curtain: only the viewer's own team's moments (a teamless moment names no side
    // and can't be placed, so it waits too).
    .filter((moment) => canSeeTeamProgress(standingsScope, moment.teamId));
  const eventMoments = collapseMomentRuns(seenMoments.slice(0, 60)).slice(0, 12);
  // Their Supporter looks: colours and the tenure badge before the name. Decoration: a failed read is plain names.
  const momentLooks = eventMoments.length ? await supporterLooksByName([...new Set(eventMoments.map((m) => m.rsn))]).catch(() => ({})) : {};
  // Stream highlights (lib/highlights): a streamed board's clips and stream timestamps, under the same
  // curtain as the feed above. The page's own gate already decided the event is this viewer's to see.
  const streamHighlights = creatorEvent
    ? await highlightsForEvent(event.id, (teamId) => canSeeTeamProgress(standingsScope, teamId), { limit: 100 }).catch(() => [])
    : [];
  const highlightStrip = streamHighlights.slice(0, 12);
  const momentStreamLinks = linksByMoment(streamHighlights);
  const tileHighlights: Record<number, typeof streamHighlights> = {};
  for (const h of streamHighlights) if (h.tileId != null) (tileHighlights[h.tileId] ??= []).push(h);
  // GZ / Sad / Sit under each (lib/siteReactions): counts for anyone who sees the row, who gave them
  // (and a press) for the board's players and the host's staff, as in the plugin's Feed.
  const momentReactions = eventMoments.length ? await siteReactions(eventMoments, { eventId: event.id, hostClanId: event.clanId }, session?.userId ?? null) : undefined;
  const boardTiles = visibleTiles(rules, eventTiles);
  // A TILE RACE's own data — built from the VISIBLE board only (this viewer's boardTiles) and the
  // completions on it, so a hidden tile's label, a hidden mission or an unopened slot can't leak
  // through the route, the firsts, the feed or the step count. Nothing before the reveal.
  const raceView = event.format === 'tilerace' && event.tilesRevealed
    ? raceViewData({
        visibleBoardTiles: boardTiles,
        teams: safeTeams,
        completions: eventCompletions,
        withFirsts: false,
        // Each team's count on the step it's on ("Step 3 of 5 · 2/5"), read from the unmasked rows so a
        // locked "?" still counts — the number shows, the tile's name never does. The curtain holds.
        progressOf: (teamId, tileId) => {
          if (!canSeeTeamProgress(standingsScope, teamId)) return null;
          const t = allTileRows.find((r) => r.id === tileId);
          if (!t) return null;
          if (t.trackedStat && t.statGoal) {
            const st = statStandings.find((x) => x.tileId === tileId);
            const gained = (st?.players ?? []).filter((pl) => pl.teamId === teamId).reduce((n, pl) => n + pl.gained, 0);
            return { current: gained, goal: t.statGoal };
          }
          if (t.requiredAmount && t.requiredAmount > 1) {
            const cur = eventSubmissions.filter((x) => x.tileId === tileId && x.teamId === teamId && x.goal == null).reduce((n, x) => n + x.amount, 0);
            return { current: cur, goal: t.requiredAmount };
          }
          return null;
        },
        routeOpts: raceRouteOpts(rules.raceRoad),
      })
    : null;
  const raceRouteGraph = raceView?.graph ?? null;
  const raceStandings = raceView?.standings ?? null;
  const raceStepProgress = raceView?.stepProgress ?? {};
  // Board tiles only: a mission hidden until its drop isn't even a number in "N still hidden".
  const hiddenTileCount = hasRevealPolicy(rules)
    ? eventTiles.filter((t) => !isMissionTile(t)).length - visibleTiles(rules, eventTiles).filter((t) => !isMissionTile(t)).length
    : 0;
  // Nothing here is staff-only any more: this page shows one board, the member's. The "which tiles
  // can't they see" overlay lives on the admin team boards, which is where a host checks that.
  const staffOnlyTileIds: number[] = [];
  const upcomingRevealAt = hasRevealPolicy(rules) ? nextRevealAt(event, rules, eventTiles) : null;

  // A SHOWDOWN advertises its schedule: every slot's time and value are public from the start, and
  // only the content is hidden. Members can't be sent the hidden tiles themselves (that would leak
  // exactly what the format is built to withhold), so they get placeholders carrying nothing but
  // when it lands and what it's worth. Staff already receive the real tiles.
  const hiddenSchedule =
    rules.revealPolicy === 'scheduled'
      ? eventTiles
          // A mission is never a schedule slot: one hidden until its drop shows nothing at all.
          .filter((t) => !isTileRevealed(rules, t) && !isMissionTile(t))
          // A "Score each piece" set is worth its pieces plus its set bonus.
          .map((t) => ({ revealAt: t.revealAt, points: tileFullPoints(t) }))
      : [];

  // Post-event survey nudge — show an approved participant a CTA once the event has ended, if a survey
  // exists and they haven't responded yet. Cheap guarded queries (only when they're eligible).
  let showSurveyCta = false;
  if (session && mySignup?.status === 'approved' && isEventEnded(event)) {
    const [{ c: qCount }] = await db
      .select({ c: count() })
      .from(surveyQuestions)
      .where(eq(surveyQuestions.eventId, id));
    if (qCount > 0) {
      const resp = await db.query.surveyResponses.findFirst({
        where: and(eq(surveyResponses.eventId, id), eq(surveyResponses.userId, session.userId)),
      });
      showSurveyCta = !resp;
    }
  }

  // Fun end-of-event recap ("superlatives") CTA — shown to everyone once the event has ended, but only
  // when there's actually something to show. `mvp` is non-null exactly when someone scored/completed a
  // task, which guarantees the recap has at least the MVP award, so we never link to an empty page.
  const showRecapCta = isEventEnded(event);
  // The viewer's chat seat, for the tab bar's Feed & chat / Moderate tabs and unread dot (lib/eventTabs).
  const viewerChat = session ? await chatAccess(event.id, session.userId) : null;

  // The pot counts fees actually in (lib/prizePool countPaidEntries), not every approved sign-up.
  const [paid, cofferFunded] = await Promise.all([countPaidEntries(id), eventPoolGp(id)]);
  const approvedCount = paid.count;
  const prizePool = computePrizePool({
    addedPrizePool: event.addedPrizePool,
    signupFee: event.signupFee,
    approvedCount,
    paidFeesGp: paid.gp,
    cofferFunded,
  });

  // Hero props: shape/points badge and the advertised prize-per-placement structure (public).
  // Tiles staff tick by hand track nothing to draw, so read a picture off the name. Never for one kept hidden.
  const tilePictures = labelIcons(boardTiles.filter((t) => !isRaceHidden(t)));
  const pointsMode = isPointsMode(event.scoringMode);
  // A game mode (lib/gameModes) and its points per team: battleship hits and sinks, territory hours.
  const gameModeKey = gameModeOf(rules);
  // Point Hunt region unlocks (lib/regionUnlocks): its own board carries the tile list, grouped by region.
  const regionsOn = pointsMode && !!rules.regionUnlocks && !gameModeKey;
  // Behind the standings curtain, only the teams this viewer may see progress for.
  const modeBonusAll = gameModeKey ? await modeBonusFor(event.id, rules) : null;
  const modeBonus = modeBonusAll
    ? { ...modeBonusAll, byTeam: Object.fromEntries(Object.entries(modeBonusAll.byTeam).filter(([teamId]) => canSeeTeamProgress(standingsScope, Number(teamId)))) }
    : null;
  // The tab bar and the Latest strip point at the same pages, so the tabs are worked out once.
  const [eventTabs, staffTabs] = await Promise.all([
    eventTabsFor(event, { userId: session?.userId ?? null, apiPrefix, active: 'board', access: viewerChat, curtained: !!curtain, seats }),
    // The staff's tabs after the players' (lib/eventStaffTabs); not on another clan's address.
    apiPrefix ? Promise.resolve(null) : eventStaffTabs(event, session),
  ]);
  const mvpScore = (m: { points: number; tasks: number }) => (pointsMode ? `${m.points.toLocaleString()} pts` : `${m.tasks} ${m.tasks === 1 ? 'task' : 'tasks'}`);
  // Latest: the newest finished tiles and moments in one short list (lib/eventLatest). Both are
  // already this viewer's to see: completions and moments were filtered above, tile labels masked.
  const latestTeam = new Map(safeTeams.map((t) => [t.id, t.name]));
  const latestLabel = new Map(boardTiles.map((t) => [t.id, t.label]));
  const latestLabelOf = (tileId: number) => latestLabel.get(tileId) ?? 'a tile';
  const latestLines = buildEventLatest({
    race: !!raceRouteGraph,
    finishes: raceRouteGraph
      ? raceFeed(raceRouteGraph, safeTeams, eventCompletions, latestLabelOf, 5).map((f, i) => {
          const [label, where] = f.line.split(' — ');
          return { id: `${f.tileId}-${f.team.id}-${i}`, who: f.team.name, label, where: where ?? null, at: f.at };
        })
      : [...eventCompletions]
          .filter((c) => latestLabel.has(c.tileId) && latestTeam.has(c.teamId))
          .sort((a, b) => (b.completedAt ?? '').localeCompare(a.completedAt ?? ''))
          .slice(0, 5)
          .map((c) => ({ id: c.id, who: latestTeam.get(c.teamId)!, label: latestLabelOf(c.tileId), where: null, at: c.completedAt })),
    // The board's own news only: drops its tiles ask for. Deaths, quests and the rest of what players
    // got up to stay on Feed & chat. Read off the tiles THIS viewer sees, so no hidden tile is given away.
    moments: collapseMomentRuns(boardDrops(seenMoments, boardTiles)),
  });
  // Missions are excluded: they're a bonus dropped mid-event from their own pool, so counting them
  // here would move the advertised board total the moment one is announced (see lib/eventRules).
  const requiredTiles = scoredBoardTiles(eventTiles).filter((t) => !t.optional);
  // Null until revealed: how many points the board holds is part of what the host is keeping back.
  const pointsOnBoard = pointsMode && event.tilesRevealed
    ? requiredTiles.reduce((sum, t) => sum + tileFullPoints(t), 0)
    : null;
  // Resolved against the LIVE pool, so a board whose prizes are set as shares advertises what each
  // place is worth right now rather than what it was worth when the host typed it in.
  const placementPrizes = placementAmounts(event, prizePool);

  const prizeBreakdownParts: string[] = [];
  // Members, guests and hand-priced entries pay different amounts — "× fee" only when that's true.
  if (paid.gp > 0) {
    prizeBreakdownParts.push(paidEntriesLabel(approvedCount, paid.gp, event.signupFee));
  }
  if ((event.addedPrizePool ?? 0) > 0) {
    prizeBreakdownParts.push(`${event.addedPrizePool!.toLocaleString()} gp added`);
  }
  // Named rather than folded into "added": a pool out of the clan's own coffer is the clan paying
  // for this, which is worth reading on the page people enter from.
  if (cofferFunded > 0) {
    prizeBreakdownParts.push(`${cofferFunded.toLocaleString()} gp from the clan coffer`);
  }

  // The ladder view model — seasons, movement, streaks, the hall, the feed — all derived from the
  // rows above, so a ladder costs one extra pass over data the page already had in memory.
  const ladderView =
    isLadder && !hideBoardFromPlayer
      ? buildLadderView({
          event,
          tiles: eventTiles,
          teams: eventTeams,
          players: eventPlayers,
          completions: eventCompletions,
          submissions: eventSubmissions,
          statGains,
          ownerByPlayerId,
          myPlayerIds,
        })
      : null;

  // The ladder's part of the page, drawn under the same header, tabs and notices as every board.
  let ladderBoard: React.ReactNode = null;
  if (ladderView) {
    // Members see only what's been revealed; staff see the whole pool so they can still configure it.
    const ladderTiles = scoredBoardTiles(eventTiles).filter((t) => isTileRevealed(rules, t));
    const expiries = rotationExpiries(
      rules,
      ladderTiles.filter((t) => t.revealedAt && !t.closedAt),
      upcomingRevealAt,
    );
    // Supporter flair on the names the standings show: one query for every row in every scope.
    const ladderLooks = await supporterLooksByName([...new Set(ladderView.scopes.flatMap((sc) => sc.rows.map((r) => r.name)))]);
    ladderBoard = (
      <LadderClient
        event={clientEvent(event)}
        tiles={ladderTiles.map((t) => ({ ...t, icon: deriveTileIcon(t) }))}
        seats={seats}
        signedIn={!!session?.userId}
        doneByTeam={Object.fromEntries(seats.map((x) => [x.teamId, eventCompletions.filter((c) => c.teamId === x.teamId).map((c) => c.tileId)]))}
        view={ladderView}
        hiddenTileCount={hiddenTileCount}
        nextRevealAt={upcomingRevealAt}
        hasPrize={prizePool > 0}
        expiryByTile={Object.fromEntries(expiries)}
        showTeam={ladderHasTeams}
        poolSize={scoredBoardTiles(eventTiles).length}
        curtain={curtain}
        supporterLooks={ladderLooks}
      />
    );
  }

  // STARTING SHOT (lib/startProof): a player who owes one is playing without their credits counting
  // for the next few hours, and until now the only place that said so was the My Teams hub — a page
  // you have no reason to open when you came here to look at the board. The ask lapses six hours
  // after the start, and `needsUpload` already carries that, so this goes quiet on its own.
  const startProofCfg = parseEventRules(event.rules).startProof;
  const myStartProofs: {
    playerId: number;
    rsn: string;
    location: string;
    spot: { x: number; y: number; radius: number } | null;
    keyword: string;
    maxSessionMinutes: number;
    status: 'pending' | 'accepted' | 'rejected' | null;
    reviewNote: string | null;
  }[] = [];
  if (startProofCfg && myPlayerIds.length > 0) {
    const proofRows = await db
      .select()
      .from(eventStartProofs)
      .where(and(eq(eventStartProofs.eventId, event.id), inArray(eventStartProofs.playerId, myPlayerIds)));
    const proofByPlayer = new Map(proofRows.map((r) => [r.playerId, r]));
    for (const playerId of myPlayerIds) {
      const proof = proofByPlayer.get(playerId);
      const state = startProofState({ cfg: startProofCfg, event, playerId, proof });
      if (!state.needsUpload || !state.location || !state.keyword) continue;
      myStartProofs.push({
        playerId,
        rsn: eventPlayers.find((p) => p.id === playerId)?.name ?? 'You',
        location: state.location,
        spot: state.spot,
        keyword: state.keyword,
        maxSessionMinutes: state.maxSessionMinutes,
        status: (proof?.status as 'pending' | 'rejected' | undefined) ?? null,
        reviewNote: proof?.reviewNote ?? null,
      });
    }
  }

  // Staff see through the curtain; say so, or a host can't tell that their players don't.
  const staffSeesCurtain = !curtain && standingsHidden(event);
  const staffCurtainAt = staffSeesCurtain ? standingsRevealAt(event) : null;

  // The icon falls back to the HOST's logo, even when this page is reached at a co-host's address.
  const hostClan = event.clanId === clan.id ? clan : await resolveClanById(event.clanId);
  // The board's organizer (lib/boardOwner), credited under its name. Older boards name nobody.
  const organizer = event.ownerUserId != null ? await organizerName(event.ownerUserId) : null;
  // A goals board (lib/goalBoards) has its own page on the apex.
  if (isGoalsHost(hostClan)) redirect(goalBoardPath(event.id)); // clan-prefix: platform -- goals boards live on the apex
  // Suggestions open to every player of this (co-host) clan, before the board starts.
  const cohostSuggest =
    event.clanId !== clan.id &&
    !(event.startDate && new Date(event.startDate) <= new Date()) &&
    (await db
      .select({ staffCanEditBoard: eventCohosts.staffCanEditBoard, boardAccess: eventCohosts.boardAccess })
      .from(eventCohosts)
      .where(and(eq(eventCohosts.eventId, event.id), eq(eventCohosts.clanId, clan.id), eq(eventCohosts.status, 'accepted')))
      .limit(1)
      .then(([seat]) => !!seat && parseBoardAccess(seat.boardAccess, seat.staffCanEditBoard).suggest === 'players'));
  // The broadcast page's way in (lib/broadcast): its players streaming where this viewer may watch, behind the recording switch.
  const broadcastStreams = (await recordingOn(session?.userId ?? null).catch(() => false))
    ? await eventStreamCount(event, { userId: session?.userId ?? null, insider: viewerIsClanInsider }).catch(() => 0)
    : 0;
  // Staff looking at the curtain (View as a member): where the real board is.
  // Behind the header when the host has no banner: the first boss on the board. Not before the tiles
  // are out, when it would give one away.
  let heroScene: Scene | null = null;
  if (!event.bannerUrl && event.tilesRevealed) {
    for (const t of boardTiles) {
      heroScene = t.statType === 'boss' ? sceneForMetric('boss', t.trackedStat) : t.tileType === 'kill' ? bossScene(parseJsonArray<string>(t.targetNpcs)[0]) : null;
      if (heroScene) break;
    }
  }
  // What is waiting on the staff, from their own tabs ("Proofs: 8 to check").
  const staffJobs = (staffTabs?.tabs ?? [])
    .filter((t) => t.attn && t.badge != null && t.badge !== 0 && t.badge !== '')
    .map((t) => ({ label: `${t.label}: ${t.badge}`, href: t.href, waiting: true }));
  const staffBoardHref = staffTabs?.board
    ? staffTabs.board.edit && !staffTabs.board.editLocked
      ? staffTabs.board.edit
      : staffTabs.board.manage
    : null;
  return (
    // An event wears its host's colour (lib/accentStyle). A real box, never `contents`:
    // the router scrolls a new page to its first element, and skips one with no box, which opened every
    // event wherever the page before it had been scrolled to.
    <div {...(creatorEvent ? { style: accentStyle(hostRow?.accentColor) } : clanTint(hostRow?.accentColor))}>
      <EventApiHost eventId={event.id} prefix={apiPrefix} />
      {/* A board is an EVENT — it has a name, a start, an end and an organiser — and saying so is
          what lets it appear in search as an event rather than as a blue link. Emitted only for a
          clan a stranger may read: a `members` clan never renders children at all (the layout swaps
          in ClanPrivate), and an invite-only board is not reachable here without a seat. */}
      {!apiPrefix && <JsonLd
        data={eventLd({
          name: event.name,
          url: clanPathOf(clan, `/events/${event.id}`),
          startDate: event.startDate,
          // A force-ended board really ended then, whatever its planned end said.
          endDate: event.forceEndedAt ?? event.endDate,
          clanName: clan.name,
          clanSlug: clan.slug,
          hostKind: hostClan?.kind,
        })}
      />}
      {!apiPrefix && <JsonLd
        data={breadcrumbLd(
          clanTrail(clan, [
            { name: isCreatorSpace(clan) ? 'Events' : 'Competitions', path: clanPathOf(clan, '/events') },
            { name: event.name, path: clanPathOf(clan, `/events/${event.id}`) },
          ]),
        )}
      />}
      {/* (tabs are worked out once: the Latest strip links to the same pages the bar shows) */}
      <EventHero
        name={event.name}
        iconUrl={eventIconUrl(event, hostClan)}
        bannerUrl={event.bannerUrl}
        bannerPosition={event.bannerPosition}
        hostName={hostClan?.name ?? clan.name}
        // A creator space's event names its host in words, not with a clan crest's say-so.
        // A friends event (lib/friendEventRules) too: "Ahmed’s friends".
        hostedBy={isCreatorSpace(hostClan) || isFriendsHost(hostClan) ? hostClan?.name ?? null : null}
        organizedBy={organizer}
        shapeBadge={raceRouteGraph && event.tilesRevealed ? `Race of ${raceRouteGraph.lastStep + 1} steps` : eventShapeBadge(event.format, event.scoringMode, event.tilesRevealed ? event.boardSize : null, event.rules, event.boardCols)}
        // A ladder's pool opens a few tasks at a time and is scored per person: no board total, and people not teams.
        pointsOnBoard={isLadder ? null : pointsOnBoard}
        teamsCount={isLadder && !ladderHasTeams ? eventPlayers.length : safeTeams.length}
        prizePool={prizePool}
        prizeBreakdown={prizeBreakdownParts.length ? prizeBreakdownParts.join('  +  ') : null}
        startDate={event.startDate}
        endDate={event.endDate}
        forceEndedAt={event.forceEndedAt}
        placementPrizes={placementPrizes}
        startProof={!!parseEventRules(event.rules).startProof}
        startHeld={heldStart}
        solo={soloBoard || (isLadder && !ladderHasTeams)}
        scene={heroScene}
      />
      {/* Players of this board streaming now (lib/liveStream): public streams, and this clan's own to people inside it. */}
      <BroadcastEntry href={`/events/${event.id}/broadcast`} streams={broadcastStreams} className="mb-3" />
      <LiveStreams where={{ eventId: event.id }} place={{ clanId: clan.id, insider: await viewerIsClanInsider(clan.id).catch(() => false) }} className="mb-4" />
      <EventTabs
        eventId={event.id}
        active="board"
        tabs={eventTabs}
        rules={rulesFacts ? <EventRulesCard facts={rulesFacts} /> : null}
        rulesOpen={showRules}
        staff={staffTabs}
      />
      {/* Staff: this is the board's "View as a member" mode; Manage and Edit are one click over. */}
      {staffTabs?.board && <BoardModeBar modes={staffTabs.board} active="view" />}
      {myStartProofs.length > 0 && (
        <section id="starting-shot" className="mb-6 scroll-mt-20">
          <div className="rounded-xl border border-yellow-500/40 bg-yellow-500/10 px-4 py-3 mb-3">
            <p className="font-semibold text-yellow-300">Your starting shot is still missing</p>
            <p className="text-sm text-text-muted">
              Until it&apos;s filed, drops you submit are held for review. It only takes a screenshot —
              and the ask expires a few hours into the event, so it&apos;s now or not at all.
            </p>
          </div>
          <div className="grid gap-3">
            {myStartProofs.map((c) => (
              <StartProofCard
                key={c.playerId}
                eventId={event.id}
                eventName={event.name}
                playerId={c.playerId}
                rsn={c.rsn}
                location={c.location}
                spot={c.spot}
                keyword={c.keyword}
                maxSessionMinutes={c.maxSessionMinutes}
                status={c.status}
                reviewNote={c.reviewNote}
              />
            ))}
          </div>
        </section>
      )}
      {pluginQuiet && (
        // Phones: one compact row (title + button), so the board is not pushed a screen down.
        <div className="mb-6 max-sm:mb-3 rounded-xl border border-amber-400/30 bg-amber-500/10 p-4 max-sm:px-3 max-sm:py-2 flex items-center justify-between gap-4 max-sm:gap-2 sm:flex-wrap">
          <div className="min-w-0">
            <div className="font-semibold max-sm:text-[13px] max-sm:leading-snug">We haven’t heard from your Anvil plugin since the start</div>
            <div className="text-sm text-text-muted max-sm:hidden">
              Drops, kills and laps only count by themselves while the plugin is running in RuneLite.
            </div>
          </div>
          <ClanLink
            href="/guide/plugin#trouble"
            className="shrink-0 text-sm font-medium px-4 py-2 max-sm:px-3 max-sm:min-h-11 max-sm:inline-flex max-sm:items-center rounded-lg border border-gold/30 text-gold bg-gold/10 hover:bg-gold/20 transition-colors"
          >
            Set up the plugin
          </ClanLink>
        </div>
      )}
      {offBoard === 'signed-up' && (
        <div className="mb-6 rounded-xl border border-amber-400/30 bg-amber-500/10 p-4 flex flex-wrap items-center justify-between gap-4">
          <div className="min-w-0">
            <div className="font-semibold">You’re signed up, but we can’t find you on the board</div>
            <div className="text-sm text-text-muted">
              None of the characters linked to your profile is playing in this event, so your own progress won’t show
              here. Check your linked characters, or ask the hosts which one they entered.
            </div>
          </div>
          <ClanLink
            href="/profile"
            className="shrink-0 text-sm font-medium px-4 py-2 rounded-lg border border-gold/30 text-gold bg-gold/10 hover:bg-gold/20 transition-colors"
          >
            Your characters
          </ClanLink>
        </div>
      )}
      {offBoard === 'not-entered' && (
        <div className="mb-6 rounded-xl border border-card-border bg-brown-dark p-4">
          <div className="font-semibold">This one’s already running</div>
          <div className="text-sm text-text-muted">
            Sign-ups closed when it started, so you’re watching this time. Next time, look for the sign-up link before
            the start.
          </div>
        </div>
      )}
      {isEventEnded(event) ? null : creatorEvent && !session && window.open ? (
        // A creator space's event, signed out: one button. Discord sign-in, then straight back here,
        // where the same button joins them (EnterEvent, creator mode).
        <div className="mb-6 flex flex-wrap items-center justify-between gap-4 rounded-2xl border border-[var(--sa)]/40 bg-[var(--sa-soft)] p-5">
          <div className="min-w-0 flex-[1_1_16rem]">
            <div className="text-[11px] font-semibold uppercase tracking-[0.12em] text-[var(--sa-text)]">Step 1 of 2</div>
            <div className="mt-1 text-lg font-semibold">Join this event</div>
            <div className="text-sm text-text-muted">Sign in with Discord — it takes a few seconds. Then one more tap and you’re playing.</div>
          </div>
          <div className="flex w-full flex-col gap-1.5 sm:w-auto sm:max-w-[16rem]">
            <a
              href={/* clan-prefix: platform -- the Discord start is the platform's */ discordStartHref(await clanHref(`/events/${event.id}`))}
              className="inline-flex min-h-12 w-full items-center justify-center rounded-xl bg-[var(--sa)] px-7 text-base font-bold text-[var(--sa-ink)] transition-opacity hover:opacity-90 sm:w-auto"
            >
              Continue with Discord
            </a>
            <SignInReceives />
          </div>
        </div>
      ) : isOutsider ? (
        <EnterEvent
          eventId={event.id}
          signupFee={standardFee(event, true)}
          signupsOpen={window.open}
          creator={oneButtonJoin}
        />
      ) : (
      <SignupBanner
        eventId={event.id}
        signupReturn={await clanHref(`/events/${event.id}/signup`)}
        loggedIn={!!session}
        mySignup={mySignup}
        editOpen={editOpen}
        hasVerifiedAccount={hasVerifiedAccount}
        windowOpen={window.open}
        windowReason={window.reason}
        signupClosesAt={event.signupDeadline ?? event.startDate}
        flow={{
          signupsEnabled: event.signupsEnabled,
          signupsAutoApprove: event.signupsAutoApprove,
          autoEnroll: event.autoEnroll,
          signupFee: event.signupFee,
          guestSignupFee: event.guestSignupFee,
          teamPlacement: placementOf(event),
          teamFormation: event.teamFormation,
          startDate: event.startDate,
        }}
        addedByStaff={myPlayerIds.length > 0 && (!mySignup || mySignup.status === 'withdrawn')}
        me={{
          // On the board without a sign-up of their own: staff added them, which is as good as OK'd.
          status:
            mySignup && ['pending', 'approved', 'rejected'].includes(mySignup.status)
              ? (mySignup.status as MyJoin['status'])
              : myPlayerIds.length > 0
                ? 'approved'
                : null,
          feeStatus: myFeeStatus,
          teamName: eventTeams.find((t) => t.id === viewerTeamIds[0])?.name ?? null,
          drafting: event.draftStatus === 'active' || event.draftStatus === 'paused',
        }}
      />
      )}
      {/* The host shows who's in (Sign-up settings → Show who's signed up): names only, so friends find each other. */}
      {publicNames && publicNames.length > 0 && (
        <div className="mb-6 rounded-xl border border-card-border bg-card-bg p-4">
          <div className="mb-2 flex items-center gap-2">
            <div className="h-5 w-1 bg-gold" />
            <h2 className="text-sm font-semibold text-white">Signed up · {publicNames.length}</h2>
          </div>
          <p className="text-sm leading-relaxed text-text-muted">{publicNames.join(', ')}</p>
        </div>
      )}
      {/* Post-event actions — one quiet card that folds in whichever of the recap / survey CTAs apply,
          rather than two stacked gold banners shouting the same "event ended" note twice. */}
      {(showRecapCta || showSurveyCta) && (
        <div className="mb-6 rounded-xl border border-card-border bg-card-bg p-4 flex items-center justify-between gap-4 flex-wrap">
          <div className="min-w-0 flex items-center gap-3">
            <div className="min-w-0">
              <p className="font-semibold">This event has ended</p>
              <p className="text-sm text-text-muted">
                {showRecapCta && showSurveyCta
                  ? 'See who took home the awards, then let the hosts know how it went.'
                  : showRecapCta
                    ? 'See who took home MVP, the biggest drop, the most kills, and more.'
                    : 'Take a moment to share your feedback with the hosts.'}
              </p>
            </div>
          </div>
          <div className="flex items-center gap-2 sm:shrink-0 min-w-0 max-w-full flex-wrap">
            {showRecapCta && (
              <ClanLink
                href={`/events/${id}/recap`}
                className="text-sm font-semibold bg-gold/20 text-gold border border-gold/30 px-4 py-2 rounded-lg hover:bg-gold/30 transition-colors"
              >
                See the recap
              </ClanLink>
            )}
            {showRecapCta && (
              <ClanLink
                href={`/events/${id}/wrapped`}
                className="text-sm font-semibold bg-gold/20 text-gold border border-gold/30 px-4 py-2 rounded-lg hover:bg-gold/30 transition-colors"
              >
                Your Wrapped card
              </ClanLink>
            )}
            {showSurveyCta && (
              <ClanLink
                href={`/events/${id}/survey`}
                className="text-sm font-medium text-text-muted border border-card-border px-4 py-2 rounded-lg hover:text-gold hover:border-gold/30 transition-colors"
              >
                Fill out the survey →
              </ClanLink>
            )}
          </div>
        </div>
      )}
      {hideBoardFromPlayer ? (
        <>
        {/* A draft usually runs before the tiles are out, so the board's own link to it isn't here yet. */}
        {(event.draftStatus === 'active' || event.draftStatus === 'paused') && <DraftLink eventId={event.id} seat={seats[0] ?? null} className="mb-4" />}
        {window.reason === 'not_open_yet' ? (
          <div className="border border-dashed border-card-border rounded-xl p-10 text-center text-text-muted">
            <p className="text-lg font-semibold mb-1">The board is hidden until sign-ups open</p>
            {event.signupOpensAt && (
              <p className="text-sm">Opens {new Date(event.signupOpensAt).toLocaleString()}.</p>
            )}
          </div>
        ) : (
          <div className="border border-dashed border-card-border rounded-xl p-10 text-center text-text-muted">
            <p className="text-lg font-semibold mb-1">The tiles haven&apos;t been revealed yet</p>
            {event.startDate && new Date(event.startDate).getTime() <= Date.now() ? (
              // Start time reached: the tiles are revealed by the minute-by-minute start check, or the
              // start is being held until the event is ready (teams, draft). Not "before it begins".
              <p className="text-sm">This event has reached its start time. The tiles appear as soon as it goes live, usually within a minute. If it stays hidden, the host still has something to finish.</p>
            ) : event.startDate ? (
              <p className="text-sm">The tiles appear when the event starts, <LocalTime date={event.startDate} />.</p>
            ) : (
              <p className="text-sm">The host will unveil the board before the event begins. Check back soon.</p>
            )}
          </div>
        )}
        {/* Staff see the curtain too (above: no staff exception), with the one line that says so and
            the way to the real board, so View is never a dead end before the start. */}
        {staffBoardHref && (
          <p className="mt-3 text-center text-sm text-text-muted">
            This is what members see right now.{' '}
            <ClanLink href={staffBoardHref} prefetch={false} className="font-medium text-gold hover:underline">
              See the board in {staffTabs?.board?.edit && !staffTabs.board.editLocked ? 'Edit' : 'Manage'}
            </ClanLink>
          </p>
        )}
        </>
      ) : (
        <>
        {/* Who got it moving, and who drew first blood. Above the board because they're the part
            that stops being true the moment someone else claims one. */}
        {staffSeesCurtain && (
          <div className="mb-4 rounded-xl border border-gold/25 bg-gold/5 px-4 py-2.5 text-sm text-foreground/90">
            Standings are hidden from players
            {staffCurtainAt ? <> until <LocalTime date={staffCurtainAt} /></> : ' until the event ends'}
            <span className="text-text-muted">. You see them because you&apos;re staff.</span>
          </div>
        )}
        {/* A challenge event leads with every challenge's leaderboard (lib/eventModes 'challenge'). */}
        {ladderBoard}
        {!ladderBoard && rules.challenge && (
          <ChallengeBoard eventId={event.id} ended={isEventEnded(event)} challenges={boardTiles.filter((t) => !!t.compete).map((t) => ({ id: t.id, label: t.label, compete: t.compete ?? null, prizes: prizeLine(settledPlaces(parsePlaces(t.places), { pointsBoard: pointsMode, challenge: true }), event.practice ? null : parsePlacePrize(t.places)) }))} />
        )}
        {regionsOn && <RegionUnlocksBoard eventId={event.id} />}
        {/* Every board opens on the viewer's own team and the board; what already happened follows it. */}
        {!ladderBoard && <ScoreboardClient
          hideTileList={regionsOn}
          gameMode={gameModeKey}
            modeBonus={modeBonus}
          creator={isCreatorSpace(hostClan)}
          curtain={curtain}
          event={clientEvent(event)}
          tiles={withSearchText(boardTiles.map((t) => (!t.icon && tilePictures[t.id] ? { ...t, icon: tilePictures[t.id] } : t)))}
          lockedMissions={lockedMissionPreviews(eventTiles)}
          raceStandings={raceStandings}
          raceStepProgress={raceStepProgress}
          teams={safeTeams.map(({ id, eventId, name, color }) => ({ id, eventId, name, color }))}
          packedCompletions={packCompletions(eventCompletions)}
          tierBands={tierBands}
          mvp={mvp}
          mvpToday={mvpToday}
          // A line per team on the cards and the short race lists; a crowd's lists don't show it.
          teamMvps={raceFieldSize(safeTeams.length) !== 'huge' ? teamMvps : {}}
          hiddenTileCount={hiddenTileCount}
          nextRevealAt={upcomingRevealAt}
          staffOnlyTileIds={staffOnlyTileIds}
          hiddenSchedule={hiddenSchedule}
          boardPointsTotal={pointsOnBoard}
          initialTileId={Number.isInteger(initialTileId) && initialTileId > 0 ? initialTileId : null}
          tileHighlights={tileHighlights}
          solo={soloBoard}
          manyTeams={manyTeamsBoard}
          teamMembers={teamMembers}
          myTeamIds={myTeamIds}
          proofTeamId={viewerTeamIds[0] ?? null}
          seats={seats}
          playingAs={playingAs}
          staffJobs={staffJobs}
          hasFees={(event.signupFee ?? 0) > 0 || (event.guestSignupFee ?? 0) > 0}
          hasRules={!!rulesFacts}
          signedIn={!!session?.userId}
        />}
        {/* A ladder has its own feed beside its standings. */}
        {!ladderBoard && <EventLatest
          loot={lootWords}
          lines={latestLines}
          feedHref={eventTabs.live ? `/events/${event.id}/live` : null}
          statsHref={eventTabs.stats ? `/events/${event.id}/stats` : null}
          mvpTitle={isEventEnded(event) ? 'How it ended' : mvpToday ? 'Today' : 'So far'}
          mvps={[
            ...(mvpToday && !isEventEnded(event) ? [{ label: 'MVP of the day', name: mvpToday.name, score: mvpScore(mvpToday) }] : []),
            ...(mvp ? [{ label: 'Event MVP', name: mvp.name, score: mvpScore(mvp) }] : []),
          ]}
        >
          {/* No Feed & chat tab for this viewer (not on the board): the moments stay within reach here. */}
          {!eventTabs.live && eventMoments.length > 5 ? (
            <MomentsFeed moments={eventMoments} streamLinks={momentStreamLinks} reactions={momentReactions} looks={momentLooks} />
          ) : null}
        </EventLatest>}
        <div className="mt-8">
          <HighlightsStrip highlights={highlightStrip} canReport={canReport} />
        </div>
        </>
      )}
      {/* A co-host clan's players can suggest tiles when the host opened that to everyone in it. */}
      {cohostSuggest && (
        <section className="mx-auto mt-8 max-w-3xl rounded-xl border border-card-border bg-card-bg p-5">
          <h2 className="mb-1 font-bold">Suggest a tile to {hostClan?.name ?? 'the host'}</h2>
          <p className="mb-3 text-sm text-text-muted">They decide what goes on the board.</p>
          <CohostTileSuggest eventId={event.id} hostName={hostClan?.name ?? 'the host'} />
        </section>
      )}
      {/* To Anvil staff, not the host (lib/platformReports). Signed-in viewers who don't run it. */}
      {canReport && (
        <div className="mt-8 flex justify-end">
          <ReportButton type="event" id={event.id} label="Report this event" />
        </div>
      )}
      {creatorEvent && !session && window.open && (
        // Viewers arrive from a stream and scroll the board first: the way in follows them down.
        <div className="sticky bottom-4 z-30 mx-auto mt-8 flex max-w-2xl flex-wrap items-center justify-between gap-3 rounded-2xl border border-card-border bg-card-bg-hover/95 py-3 pl-5 pr-3 shadow-[0_18px_44px_rgba(0,0,0,.55)] backdrop-blur">
          <div className="min-w-0 text-sm">
            <div className="text-base font-semibold">Watching on stream?</div>
            <div className="text-text-muted">Join in about a minute. Sign in with Discord.</div>
          </div>
          <div className="flex flex-col gap-1.5">
            <a
              href={/* clan-prefix: platform -- the Discord start is the platform's */ discordStartHref(await clanHref(`/events/${event.id}`))}
              className="inline-flex min-h-12 items-center justify-center rounded-xl bg-[var(--sa)] px-6 text-base font-bold text-[var(--sa-ink)] transition-opacity hover:opacity-90"
            >
              Join
            </a>
            <SignInReceives className="max-w-[16rem]" />
          </div>
        </div>
      )}
    </div>
  );
}

/** A guest price that differs from the member one: the sentence names only the member fee. */
function guestNote(flow: JoinFlowEvent): string {
  const g = flow.guestSignupFee;
  return flow.signupFee && g != null && g !== flow.signupFee ? ` Guests pay ${g > 0 ? formatGp(g) : 'nothing'}.` : '';
}

function SignupBanner({
  eventId,
  loggedIn,
  mySignup,
  editOpen,
  hasVerifiedAccount,
  windowOpen,
  windowReason,
  signupClosesAt,
  signupReturn,
  flow,
  me,
  addedByStaff,
}: {
  eventId: number;
  /** On the board with no sign-up of their own: staff (or keep-adding) put them there. */
  addedByStaff: boolean;
  /** How this board takes people in (lib/joinFlow), for the step tracker. */
  flow: JoinFlowEvent;
  /** Where the viewer is on it. */
  me: MyJoin;
  loggedIn: boolean;
  mySignup: { status: string } | null;
  editOpen: boolean;
  hasVerifiedAccount: boolean;
  windowOpen: boolean;
  windowReason: string | null;
  /** Explicit deadline when set; otherwise the event start is the final sign-up cutoff. */
  signupClosesAt: string | null;
  /** Where login should come back to — clan-prefixed, because `/login` is on the apex. */
  signupReturn: string;
}) {
  // Don't show anything once the event is underway and the viewer isn't already signed up —
  // the banner is just noise at that point.
  if (windowReason === 'event_started' && !mySignup) return null;

  const isActiveSignup = mySignup && mySignup.status !== 'withdrawn';

  // The "you're signed up" banner is only meaningful while the sign-up is genuinely active. Once an
  // existing sign-up can no longer be edited (past the pay/sign-up deadline), hide it entirely —
  // a stale "edit your details" note over a live, locked event is just noise.
  if (isActiveSignup && !editOpen) return null;

  let title: string;
  let body: string;
  let ctaLabel: string | null = '/events/' + eventId + '/signup';
  let ctaText: string;
  let tone: 'info' | 'success' | 'muted' = 'info';
  // The way in, step by step, as it stands for this viewer (lib/joinFlow myJourney).
  const journey = myJourney(flow, me);
  const nowStep = journey.steps.find((s) => s.key === journey.now) ?? null;
  const lower = (t: string) => t.charAt(0).toLowerCase() + t.slice(1);

  if (addedByStaff) {
    if (windowReason === 'event_started') return null;
    title = me.teamName ? `You're on ${me.teamName}` : "You're in";
    body = `Staff added you, so there is nothing to sign up for.${nowStep && nowStep.key !== 'join' && nowStep.key !== 'ok' ? ` Next: ${lower(nowStep.line)}.` : ''}`;
    ctaLabel = null;
    ctaText = '';
    tone = 'success';
  } else if (isActiveSignup) {
    title = me.teamName ? `You're on ${me.teamName}` : mySignup.status === 'approved' ? "You're in" : "You're signed up";
    body = nowStep ? `Next: ${lower(nowStep.line)}. You can change your details until the deadline.` : 'All set. See you when it starts. You can change your details until the deadline.';
    ctaText = 'Manage sign-up';
    tone = 'success';
  } else if (windowReason === 'off') {
    title = 'Staff add players to this one';
    body = flow.autoEnroll ? 'There is no sign-up form. Clan members with the plugin are added by themselves.' : 'There is no sign-up form. Ask the hosts if you want in.';
    ctaLabel = null;
    ctaText = '';
    tone = 'muted';
  } else if (!windowOpen) {
    title = windowReason === 'closed' ? 'Sign-ups closed' : 'Sign-ups not open yet';
    body =
      windowReason === 'closed'
        ? 'The deadline has passed.'
        : 'Check back when the window opens.';
    ctaLabel = null;
    ctaText = '';
    tone = 'muted';
  } else if (!loggedIn) {
    title = 'Sign-ups are open';
    body = joinSentence(flow) + guestNote(flow);
    ctaText = 'Sign in to sign up';
    // Prefixed. `/login` is a platform path so ClanLink leaves it alone — which is right, and is
    // also why the return inside it has to arrive already carrying the clan.
    ctaLabel = `/login?return=${encodeURIComponent(signupReturn)}`;
  } else if (!hasVerifiedAccount) {
    // The sign-up page links a character in place now, so send them there rather than to /profile,
    // which never brought them back.
    title = 'Sign-ups are open';
    body = 'First, link your RuneScape character — it takes a minute and the sign-up page walks you through it.';
    ctaText = 'Sign up';
  } else {
    title = 'Sign-ups are open';
    body = joinSentence(flow) + guestNote(flow);
    ctaText = 'Sign up';
  }
  // The tracker shows while there is a way in to follow: an open form, or a sign-up of theirs.
  const showSteps = addedByStaff || !!isActiveSignup || (windowOpen && windowReason !== 'off');

  const toneCls =
    tone === 'success'
      ? 'border-accent-green/30 bg-accent-green/10'
      : tone === 'muted'
        ? 'border-card-border bg-brown-dark'
        : 'border-gold/30 bg-gold/10';

  return (
    <div className={`mb-6 rounded-xl border p-4 flex flex-wrap items-center justify-between gap-4 ${toneCls}`}>
      <div className="min-w-0 flex-[1_1_20rem]">
        <div className="font-semibold">{title}</div>
        <div className="text-sm text-text-muted">{body}</div>
        {showSteps && (
          <ol aria-label="How you join" className="mt-3 grid grid-cols-2 gap-x-4 gap-y-2 sm:grid-cols-[repeat(auto-fit,minmax(8.5rem,1fr))]">
            {journey.steps.map((s, i) => {
              const now = s.key === journey.now;
              return (
                <li key={s.key} className="flex min-w-0 items-start gap-2" aria-current={now ? 'step' : undefined}>
                  <span
                    className={`mt-0.5 flex h-5 w-5 shrink-0 items-center justify-center rounded-full text-[11px] font-bold ${
                      s.done ? 'bg-accent-green/80 text-brown-dark' : now ? 'bg-gold text-brown-dark' : 'border border-card-border text-text-muted'
                    }`}
                  >
                    {s.done ? '✓' : i + 1}
                  </span>
                  <span className="min-w-0">
                    <span className="block text-[11px] uppercase tracking-wide text-text-muted">{s.name}</span>
                    <span className={`block text-[13px] leading-snug ${now ? 'font-semibold text-foreground' : s.done ? 'text-foreground/80' : 'text-text-muted'}`}>{s.line}</span>
                  </span>
                </li>
              );
            })}
          </ol>
        )}
        {signupClosesAt && windowReason !== 'event_started' && (
          <div className="text-xs text-text-muted mt-1">
            Sign-ups {windowReason === 'closed' ? 'closed' : 'close'} at{' '}
            <LocalTime date={signupClosesAt} />.
          </div>
        )}
      </div>
      {ctaLabel && (
        <ClanLink
          href={ctaLabel}
          className="text-sm font-medium px-4 py-2 rounded-lg border border-gold/30 text-gold bg-gold/10 hover:bg-gold/20 transition-colors shrink-0"
        >
          {ctaText}
        </ClanLink>
      )}
    </div>
  );
}
