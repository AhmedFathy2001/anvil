import { momentLabel } from '@/lib/petName';
import { topPlayers } from '@/lib/clanLeaderboard';
import { isClanless, mainCheckedCharacter, myRecruitRequests, recruitDirectory, typeLabelOf } from '@/lib/recruit';
import { checkFit, fitRank, requirementLine, PLAY_TIME_LABEL } from '@/lib/recruitRules';
import { clanRecruitUi, lookupClansUi, lookupPlayersUi, type LookupClanRow } from './recruitUi';
import { tripEnabled } from '@/lib/serverInfo';
import type { PanelHighlights } from './highlightsUi';
import { spendLifeline, teamEasePayload } from '@/lib/raceEaseDb';
import { withoutPetDoubles } from '@/lib/momentDupes';
import { mayPickRoad, pickRaceRoad } from '@/lib/raceRoutesDb';
import type { TenureGlyph } from '@/lib/supporterTiers';
import { and, eq, ilike, inArray, isNull, or } from 'drizzle-orm';
import { clanBeforeSpace, slugWhere } from '@/lib/clanSlugLookup';
import { type PinRow, revealedTileIds, trackedCard } from './trackedUi';

import { buildBoard, pluginBoardScope } from '@/app/api/plugin/board/route';
import { configFor as configRoute } from '@/app/api/plugin/config/route';
import { GET as weeklyRoute } from '@/app/api/plugin/weekly-leaderboard/route';
import { db } from '@/db';
import { clanPolls, clans, eventParticipants, events, eventStartProofs, memberClogItems, memberClogKc, memberPersonalBests, settings, tiles, users } from '@/db/schema';
import { bossKillsFor, luckCandidates } from '@/lib/clogLuckBoard';
import { formatPersonalBest, matchBestsToPages, titleCaseActivity } from '@/lib/clogProfile';
import { itemLuck, pageBestRows } from '@/lib/logPageFacts';
import { challengesForAccount, respondToChallenge } from '@/lib/h2h';
import { h2hUi } from './h2hUi';
import { apexCharacter } from '@/lib/apexProfiles';
import { FEED_KINDS, loadClanCard } from '@/lib/clanCard';
import { listedClanWhere, showcaseJoinOn } from '@/lib/clanListing';
import { clogPageItems, clogPageNames } from '@/lib/clogDataset';
import { caLookup, combatTasks } from '@/lib/combatTasks';
import { deleteGoal, goalsAndClosest, saveGoal } from '@/lib/goals';
import { getMemberItems } from '@/lib/memberProgressRead';
import { buildActivity } from '@/lib/pluginActivity';
import { canSeeClan } from '@/lib/clanAccess';
import { type ClanEventView, listClanEvents, setGoing } from '@/lib/clanEvents';
import { isClanMemberPlayer, openPollsFor, setSiteVote, voterKeysOf, votesOf } from '@/lib/clanPollsDb';
import { pressVote } from '@/lib/clanPolls';
import { ttlMemo } from '@/lib/ttlMemo';
import { loadPlayerCard } from '@/lib/playerCard';
import { accountForCharacter, accountStanding, playedCharacter } from '@/lib/pluginAccount';
import { pluginCharacterRefusal } from '@/lib/pluginForeign';
import { checkOwnershipClaim, myClaimOn, startOwnershipClaim } from '@/lib/ownershipClaims';
import { pluginClaimCaller } from '@/lib/pluginClaimCaller';
import { buildEnrolledConfig } from '@/lib/pluginConfigEnrolled';
import { liveBoardsForCharacter } from '@/lib/pluginBoards';
import { resolveClanById } from '@/lib/clanContext';
import { RSN_HINT_HEADER, pluginRsnHintOnly, resolvePluginMember } from '@/lib/auth';
import type { PanelTile } from '@/lib/pluginPanel';
import { pluginRoster } from '@/lib/pluginRoster';
import type { RosterPersonOut, RosterTeamOut, RosterTeamPage } from '@/lib/eventRoster';
import { parseEventRules } from '@/lib/eventRules';
import { startProofWindowOpen } from '@/lib/startProof';
import { streakWeeksForRsns } from '@/lib/activityStreaks';
import { rankMove, teamBaselineRanks } from '@/lib/rankMoves';
import type { StandingsWindow } from '@/lib/standingsWindow';
import { rateLimit } from '@/lib/rate-limit';
import type { WeeklyGroupsPayload } from './teamStandingsUi';
import { claimTile, cleanNote, unclaimTile } from '@/lib/tileClaims';
import { normalizeRsn, resolvePluginClan, verifyPluginToken, verifyPluginTokenUser } from '@/lib/auth';
import { type SupporterInk, supporterForUser, supporterInksForRsns } from '@/lib/supporter';
import { displayCaseSlots } from '@/lib/profileMediaRules';
import { inkForSurface } from '@/lib/supporterStyle';
import { hidePanelNotice, panelNoticeFor } from '@/lib/notices';
import { discoverTipFor, hideDiscoverTip, nextDiscoverTip, setDiscoverPrefs } from '@/lib/discover';
import { discoverCard } from './discoverUi';
import { momentsForClan } from '@/lib/momentsStore';
import { NO_REACTIONS, isClanMember, momentInClan, reactionSummaries, toggleReaction } from '@/lib/momentReactions';
import { emitReactionRows } from '@/lib/panelRows';
import { REACT_ERRORS, checkReaction } from '@/lib/reactionAccess';
import { FEED_MAX, FEED_STEP, type FeedItem, momentsFeedUi } from './momentsUi';
import { chatAct, chatCharacter, feedView } from './feedView';

import { type BoardContext, type BoardState, type BoardTile, STATUSES, type Status, TILE_PROGRESS_VIEW, boardRowsUi, boardUi, joinToClaimLine, tileProgressUi } from './boardUi';
import { clanCardUi, clanCompareUi, clanSearchUi } from './clanUi';
import { type HomeConfig, type HomeData, eventUi, homeUi } from './homeUi';
import { proofImagePath } from '@/lib/proofImage';
import { gatesForEvent } from '@/lib/entryGatesDb';
import { gatesShortLabel } from '@/lib/entryGates';
import { deleteTileProof, listTileProofs } from '@/lib/tileProofs';
import { PROOFS_MAX, PROOFS_STEP, type ProofRow, proofsUi } from './proofsUi';
import { boardChatOn } from '@/lib/eventChat';
import { guideAct, guideNextView, guidePanelView, guidesSearchView, guideYouCard } from './guidesView';
import { tripAct, tripView } from './tripView';
import { tripEntryUi } from './tripUi';
import { type RecState, recCard, recSlot } from './recUi';
import { getNotifyPrefs, setNotifyPrefs } from '@/lib/notifyPrefsStore';
import { mySessions } from '@/lib/replaySession';
import { myLiveStream } from '@/lib/liveStream';
import { targetLabel } from '@/lib/tripTargetStore';
import { hasBrbAction, hasGuidesPanel, hasFeedTab, hasLiveAction, hasLogSearch, hasPanelImages, hasRecAction, hasTabArgs, hasTabLinks, hasTenureGlyphs, loadPanelPlayerCard, lookupPlayerCard, pluginStaff, viewerPlayerId, visibleClan } from './load';
import { LAB_CLAN_SLUG } from '@/lib/lab';
import { isCreatorSpace } from '@/lib/creatorSpaces';
import { clanBoostLevels } from '@/lib/clanBoosts';
import { racePageUi, raceTileProgressUi } from './raceUi';
import { boardFeedLinks } from './feedUi';
import { section } from './sections';
import { type Action, type Node, type View, applyFlair, backRow, button, card, col, count, gap, message, muted, namesIn, text } from './nodes';
import { notFoundUi, playerCardUi } from './playerCardUi';
import { bingoSignupAct, bingoSignupForm, bingoSignupState, bingoWithdrawAct, clanEventForm, clanEventSignupAct, weeklyEntryState, weeklyOptAct } from './signupPanel';
import { type GoalBoardBrief, casUi, clogPageUi, compareUi, dueOnFrom, goalFormUi, goalsUi } from './playerMoreUi';
import { defaultGoalBoard, goalBoardsOf } from '@/lib/goalBoards';
import { goalBoardPage } from '@/lib/goalBoardView';
import { missingStartShots, rosterUi, teamsUi } from './teamsUi';
import { standingsScopeForPlugin } from '@/lib/standingsAccess';
import { curtainInfo, standingsHiddenNotice } from '@/lib/standingsVisibility';
import { clanBasePath } from '@/lib/clanScopedPaths';
import { recordingOn } from '@/lib/recordingSwitch';

// Every view the panel can ask for, by name, and every action it can send. The plugin passes the
// view's args as query parameters, plus `clan` (the clan it is pointed at) on every call.

type Args = Record<string, string>;

/** The character being played (X-RSN), when the Account Token owns it: whose goals these are. */
async function ownedAccount(request: Request) {
  const viewer = await verifyPluginTokenUser(request);
  const character = playedCharacter(request);
  if (!viewer || !character) return null;
  if ((await accountStanding(viewer.userId, character)) !== 'yours') return null;
  const account = await accountForCharacter(character);
  return account ? { userId: viewer.userId, accountId: account.id, rsn: character.rsn } : null;
}

const NOT_YOURS = 'Log in to a character that is yours on Anvil to keep goals.';

async function goalsView(request: Request, error: string | null = null): Promise<View> {
  const owner = await ownedAccount(request);
  if (!owner) return { ui: goalsUi([], NOT_YOURS) };
  const { goals: mine, closest } = await goalsAndClosest(owner.accountId, owner.rsn);
  // The quick goals ARE tiles on the "My goals" board (lib/goals): listed once, above, not again under the board.
  const [boards, home] = await Promise.all([goalBoardBriefs(owner.accountId, new Set(mine.map((g) => g.id))).catch(() => []), defaultGoalBoard(owner.accountId, false).catch(() => null)]);
  return { ui: goalsUi(mine, error, boards, home, closest) };
}

/** The character's running goals boards for the You tab (lib/goalBoards): each one's goals and how far along. */
async function goalBoardBriefs(accountId: number, quick: Set<number>): Promise<GoalBoardBrief[]> {
  const now = Date.now();
  const at = (s: string | null) => (s ? Date.parse(s.includes('T') ? s : `${s.replace(' ', 'T')}Z`) : NaN);
  const rows = (await goalBoardsOf(accountId)).filter((b) => !b.forceEndedAt && !(at(b.endDate) <= now));
  const pages = await Promise.all(rows.map((b) => goalBoardPage(b.id).catch(() => null)));
  return pages.flatMap((p) => {
    if (!p || p.waiting) return [];
    const rest = p.goals.filter((g) => !quick.has(g.tileId));
    // A board that holds only quick goals is already listed in full above.
    if (!rest.length && p.goals.length) return [];
    return [{ eventId: p.eventId, name: p.name, done: rest.filter((g) => g.done).length, goals: rest.map((g) => ({ label: g.label, text: g.text, percent: g.percent, done: g.done, dueText: g.dueText, art: g.art })) }];
  });
}

async function playerView(request: Request, rsn: string): Promise<View> {
  const found = await lookupPlayerCard(request, rsn);
  const retry = button('Try again', { a: 'load', v: 'player', args: { rsn } });
  switch (found.kind) {
    case 'card':
      return { ui: playerCardUi(found.card, { tint: (await supporterInksForRsns([found.card.rsn]).catch(() => null))?.get(found.card.rsn)?.color ?? null, sectionKey: 'lookup', cas: true, me: playedCharacter(request)?.rsn ?? null, images: hasPanelImages(request), logSearch: hasLogSearch(request) }) };
    case 'busy':
      return message('Hiscores busy — try again in a moment.', [gap(6), retry]);
    case 'limited':
      return message('That’s a lot of lookups — give it a minute.', [gap(6), retry]);
    default:
      return { ui: notFoundUi(rsn) };
  }
}

/**
 * The played character belongs to another Anvil player: say so, and offer "This is my account" (an
 * ownership claim, lib/ownershipClaims) — or show where an earlier claim stands, with "Check" while
 * its XP check is running. Never names the owner.
 */
async function ownershipCard(request: Request, note: string | null = null): Promise<Node | null> {
  const viewer = await verifyPluginTokenUser(request);
  const me = playedCharacter(request);
  if (!viewer || !me || (await accountStanding(viewer.userId, me)) !== 'other') return null;
  const claim = await myClaimOn(viewer.userId, me);
  const inFlight = claim && ['verifying', 'open', 'approved', 'transferring'].includes(claim.status);
  const withStaff = claim && (claim.status === 'staff' || claim.status === 'objected' || claim.status === 'declined');
  return card([
    text(`${me.rsn} belongs to another Anvil player`, 'brand'),
    gap(2),
    muted('Nothing is sent for it from this login: no drops, progress or proofs.', { wrap: true }),
    ...(claim ? [gap(4), text(claim.line, inFlight ? 'progress' : 'muted', { wrap: true })] : []),
    ...(note ? [gap(4), text(note, 'error', { wrap: true })] : []),
    ...(claim?.status === 'verifying'
      ? [gap(6), button('Check', { a: 'post', act: 'ownership-check', args: { id: String(claim.id) } }, 'Read the hiscores again')]
      : !inFlight && !withStaff
        ? [
            gap(6),
            button(
              'This is my account',
              { a: 'post', act: 'ownership-claim' },
              'Prove it with a quick XP check; then the current owner (or Anvil staff) is asked',
            ),
          ]
        : []),
  ]);
}

/** "This is my account" from the panel: the same claim as the account row's "It's mine". */
async function ownershipClaimAct(request: Request, act: string, args: Args): Promise<View> {
  const viewer = await verifyPluginTokenUser(request);
  const me = playedCharacter(request);
  if (!viewer || !me) return message('Log in to the character first.');
  const rl = await rateLimit(request, `plugin-ownership-claim:${viewer.userId}`, { limit: 20, windowMs: 10 * 60_000 });
  if (!rl.ok) return youView(request, 'Too many requests — try again in a few minutes.');
  if (act === 'ownership-check') {
    const id = Number(args.id);
    const out = Number.isInteger(id) && id > 0 ? await checkOwnershipClaim({ claimId: id, userId: viewer.userId }) : null;
    return youView(request, !out ? 'Couldn’t find that claim.' : out.ok ? (out.status === 'verifying' ? out.message : null) : out.error);
  }
  const out = await startOwnershipClaim({ userId: viewer.userId, character: me });
  return youView(request, out.ok ? null : out.error);
}

/**
 * At the login screen (no X-RSN yet) the Jagex Launcher's character (X-RSN-Hint) stands in for the
 * You tab, as it does for config and the board: read-only, and only when it is already this person's
 * on Anvil, so the tab never shows someone else's card as yours. Actions still need the real login.
 */
async function asLauncherCharacter(request: Request): Promise<Request> {
  if (!pluginRsnHintOnly(request)) return request;
  const headers = new Headers(request.headers);
  headers.set('X-RSN', request.headers.get(RSN_HINT_HEADER)!.trim());
  headers.delete(RSN_HINT_HEADER);
  headers.delete('X-Account-Hash');
  const as = new Request(request.url, { headers });
  const viewer = await verifyPluginTokenUser(request);
  const character = playedCharacter(as);
  return viewer && character && (await accountStanding(viewer.userId, character).catch(() => null)) === 'yours' ? as : request;
}

/** Your own card and goals: the character being played, private or not, if it's yours to see. */
async function youView(request: Request, note: string | null = null): Promise<View> {
  const me = playedCharacter(request);
  if (!me) return message('Log in to a character to see your card.');
  const ownership = await ownershipCard(request, note).catch(() => null);
  const character = await apexCharacter(me.rsn, await viewerPlayerId(request));
  // Head-to-head only when something is open: an empty card on everybody's tab is noise. A
  // challenge to answer is the tab's gold card, right under the top card.
  const owner = await ownedAccount(request);
  const challenges = owner ? await challengesForAccount(owner.accountId).catch(() => []) : [];
  const slots = owner ? displayCaseSlots((await supporterForUser(owner.userId).catch(() => null))?.tier.id) : 0;
  const goalsNode = (await goalsView(request)).ui;
  const cardUi = character
    ? playerCardUi(await loadPanelPlayerCard(character), {
        sectionKey: 'you',
        cas: true,
        images: hasPanelImages(request),
        logSearch: hasLogSearch(request),
        own: true,
        ...(slots ? { slots } : {}),
        afterTop: challenges.length ? [h2hUi(challenges)] : [],
        tint: (await supporterInksForRsns([me.rsn]).catch(() => null))?.get(me.rsn)?.color ?? null,
        above: ownership ? [ownership] : [],
        // Record and Go live: one slim card under who you are and your streak, not at the top.
        afterStreak: owner && hasRecAction(request) && (await recordingOn(owner.userId)) ? [await recState(request, owner.userId, null, localRecAt(request)).then(recSlot).catch(() => null)].filter((n): n is Node => !!n) : [],
        // The guides card (pluginUi/guidesView): the route followed, else recent guides; none when empty.
        // The pre-trip check's way in: the next-trip target, else "Pre-trip check ›".
        below: [
          goalsNode,
          ...(owner && hasGuidesPanel(request)
            ? [tripEnabled() ? tripEntryUi(await targetLabel(owner.userId, owner.accountId).catch(() => null)) : null, await guideYouCard(request).catch(() => null)].filter((n): n is Node => !!n)
            : []),
        ],
      })
    : notFoundUi(me.rsn);
  return { ui: character ? cardUi : col([...(ownership ? [ownership] : []), cardUi, goalsNode], { gap: 8 }) };
}

/** The session recording card (pluginUi/recUi): Clips on, and the newest session still taking parts; with the live stream for a plugin that streams. */
async function recState(request: Request, userId: number, asked: RecState['asked'], localAt: number | null, liveAsked: 'on' | 'off' | null = null): Promise<RecState> {
  const streams = hasLiveAction(request);
  const [prefs, [last], stream] = await Promise.all([getNotifyPrefs(userId), mySessions(userId, 1), streams ? myLiveStream(userId).catch(() => null) : null]);
  const live = last?.live ? { id: last.id, startedAtMs: Date.parse(last.startedAt) } : null;
  return {
    clipsOn: prefs.clips.on,
    live,
    paused: last?.closed === 'idle',
    asked,
    localAt,
    now: Date.now(),
    ...(streams
      ? { stream: { localAt: localStamp(request, 'liveAt'), live: stream, asked: liveAsked, withRec: prefs.clips.liveWithRec, delay: prefs.clips.liveDelay, visibility: prefs.clips.liveVis, brb: hasBrbAction(request) } }
      : {}),
  };
}

/** The plugin's own recording or stream, when it says (`recAt` / `liveAt`: when it started, 0 for none); null when it doesn't. */
function localStamp(request: Request, name: 'recAt' | 'liveAt'): number | null {
  const v = new URL(request.url).searchParams.get(name);
  const n = v == null ? NaN : Number(v);
  return Number.isFinite(n) && n >= 0 ? n : null;
}

const localRecAt = (request: Request) => localStamp(request, 'recAt');

/** The card again after Start or Stop (`rec`: what was just asked), or Go live and End stream (`live`). */
async function recView(request: Request, a: Args): Promise<View> {
  const owner = await ownedAccount(request);
  // Recording off for this person (lib/recordingSwitch): no card at all.
  if (!owner || !hasRecAction(request) || !(await recordingOn(owner.userId))) return { ui: gap(0) };
  const asked = (v: string | undefined) => (v === '1' ? 'on' : v === '0' ? 'off' : null);
  return { ui: recCard(await recState(request, owner.userId, asked(a.rec), localRecAt(request), asked(a.live))) };
}

/** Start or Stop pressed in the plugin (it already started or stopped): Record session on Anvil follows. */
async function recSetAct(request: Request, a: Args): Promise<View> {
  const owner = await ownedAccount(request);
  if (!owner || !(await recordingOn(owner.userId))) return { ui: gap(0) };
  const rl = await rateLimit(request, `plugin-rec:${owner.userId}`, { limit: 20, windowMs: 60_000 });
  if (!rl.ok) return { ui: gap(0) };
  const on = a.on === 'true' || a.on === '1';
  const prefs = await getNotifyPrefs(owner.userId);
  if (prefs.clips.session !== on) await setNotifyPrefs(owner.userId, { ...prefs, clips: { ...prefs.clips, session: on } });
  return { ui: recCard(await recState(request, owner.userId, on ? 'on' : 'off', null)) };
}

/** The played character's head-to-head challenges (lib/h2h), when it is yours. */
async function h2hView(request: Request, error: string | null = null): Promise<View> {
  const owner = await ownedAccount(request);
  if (!owner) return { ui: h2hUi([], error) };
  return { ui: h2hUi(await challengesForAccount(owner.accountId).catch(() => []), error) };
}

/** Accept or decline an invitation from the panel. Only the invited person's own character may. */
async function h2hAct(request: Request, act: string, args: Args): Promise<View> {
  const owner = await ownedAccount(request);
  if (!owner) return h2hView(request, 'Log in to a character that is yours on Anvil.');
  const rl = await rateLimit(request, `plugin-h2h:${owner.userId}`, { limit: 20, windowMs: 60_000 });
  if (!rl.ok) return h2hView(request, 'Too many changes — give it a minute.');
  const id = Number(args.id);
  // clan-scope: global -- a person's login, by id, to find whose answer this is.
  const login = await db.query.users.findFirst({ where: eq(users.id, owner.userId), columns: { playerId: true } });
  if (!login?.playerId || !Number.isInteger(id) || id <= 0) return h2hView(request, 'Couldn’t find that challenge.');
  const out = await respondToChallenge({ id, playerId: login.playerId, accept: act === 'h2h-accept' });
  return h2hView(request, out.ok ? null : out.error);
}

async function casView(request: Request, a: Args): Promise<View> {
  const character = await apexCharacter(a.rsn ?? '', await viewerPlayerId(request));
  const items = character ? await getMemberItems(character.accountId, 'ca') : null;
  if (!items) return message('No combat achievements synced yet.');
  const tier = Number(a.tier);
  return {
    ui: casUi(character!.rsn, caLookup(combatTasks(items.items)), {
      tier: Number.isInteger(tier) && tier >= 0 ? tier : -1,
      byTask: a.mode === 'task',
      missingOnly: a.missing === '1',
    }),
  };
}

async function clogPageView(request: Request, a: Args): Promise<View> {
  const wanted = (a.page ?? '').trim().toLowerCase();
  const page = clogPageNames().find((p) => p.toLowerCase() === wanted);
  const character = page ? await apexCharacter(a.rsn ?? '', await viewerPlayerId(request)) : null;
  if (!page || !character) return message('Couldn’t load this page — try again in a moment.');
  // Owned is by ITEM, not by the page it was stored under: an item shows on every page it belongs to.
  // clan-scope: global -- an OSRS account is one account however many clans roster it (and the
  // kill counts and best times read with it are facts about the character too).
  const [owned, lines, bestRows, bossKills] = await Promise.all([
    db
      .select({ itemId: memberClogItems.itemId, quantity: memberClogItems.quantity, kcAtUnlock: memberClogItems.kcAtUnlock })
      .from(memberClogItems)
      .where(eq(memberClogItems.accountId, character.accountId)),
    db
      .select({ label: memberClogKc.label, count: memberClogKc.count })
      .from(memberClogKc)
      .where(and(eq(memberClogKc.accountId, character.accountId), eq(memberClogKc.pageName, page))),
    db
      .select({ activity: memberPersonalBests.activity, teamSize: memberPersonalBests.teamSize, centis: memberPersonalBests.centis })
      .from(memberPersonalBests)
      .where(eq(memberPersonalBests.accountId, character.accountId)),
    // Decoration: a failed read is a page without kill counts or luck.
    bossKillsFor(character.accountId).catch(() => ({}) as Record<string, number>),
  ]);
  const have = new Map(owned.map((o) => [o.itemId, o]));
  const rates = new Map(luckCandidates().map((c) => [c.itemId, c.sources]));
  const items = clogPageItems(page).map((i) => {
    const o = have.get(i.id);
    // How the drop went against its rate (a missing one once it's owed); only where both the rate and the kills behind it are known.
    const luck = itemLuck({ quantity: o?.quantity ?? 0, kcAtUnlock: o?.kcAtUnlock }, rates.get(i.id) ?? [], bossKills);
    return { id: i.id, name: i.name, owned: !!o, quantity: o?.quantity ?? 0, ...(luck ? { luck } : {}) };
  });
  // Matched to this page the way the profile matches them (lib/clogRead), then labelled as the card labels them (lib/playerCard).
  const raw = bestRows.map((b) => ({ activity: b.activity, teamSize: b.teamSize, time: formatPersonalBest(b.centis) }));
  const mine = new Set((matchBestsToPages(raw, clogPageNames()).get(page) ?? []).map((b) => `${b.activity}|${b.time}`));
  const onPage = raw
    .filter((b) => mine.has(`${b.activity}|${b.time}`))
    .map((b) => ({ activity: titleCaseActivity(b.activity) + (b.teamSize > 0 ? ` (${b.teamSize})` : ''), time: b.time }));
  const kc = Number(a.kc);
  return {
    ui: clogPageUi(
      character.rsn,
      { page, obtained: items.filter((i) => i.owned).length, total: items.length, items, bests: pageBestRows(page, onPage, lines, bossKills) },
      a.back || 'main',
      kc > 0 ? kc : null,
    ),
  };
}

async function compareView(request: Request, rsn: string): Promise<View> {
  const me = playedCharacter(request);
  const [mine, theirs] = await Promise.all([me ? lookupPlayerCard(request, me.rsn) : null, lookupPlayerCard(request, rsn)]);
  if (theirs.kind !== 'card') return playerView(request, rsn);
  if (mine?.kind !== 'card') return message('Couldn’t load your card — try again in a moment.');
  return { ui: compareUi(mine.card, theirs.card) };
}

async function clanView(request: Request, a: Args): Promise<View> {
  const clan = await visibleClan(request, a.slug ?? '');
  if (!clan) return message('That clan isn’t listed on Anvil.');
  const mine = (a.clan ?? '').trim().toLowerCase();
  // "Compare with my clan" only between two clans: a creator space has no members to compare.
  const compare = !!mine && mine !== clan.slug && a.own !== '1' && !isCreatorSpace(clan) && !(await mineIsSpace(request, mine));
  // The Feed tab is the plugin's own clan's feed, so pointing at it from someone else's card opened
  // the wrong clan. Any other clan gets its drops live in place instead.
  const own = mine === clan.slug;
  const cardUi = clanCardUi(await loadClanCard(clan), compare, own && hasFeedTab(request), own && hasTabLinks(request), hasPanelImages(request), hasTenureGlyphs(request));
  // Someone else's clan: whether it takes members, who is in it, whether you meet it, and the way to ask.
  const recruit = !own && !isCreatorSpace(clan) ? await clanRecruitNode(request, clan.id, clan.slug).catch(() => null) : null;
  return { ui: recruit ? col([recruit, cardUi], { gap: 8 }) : cardUi };
}

async function clanRecruitNode(request: Request, clanId: number, slug: string): Promise<Node | null> {
  const c = (await recruitDirectory()).find((x) => x.id === clanId);
  if (!c) return null;
  const playerId = await viewerPlayerId(request);
  const [main, asks] = await Promise.all([
    playerId != null ? mainCheckedCharacter(playerId).catch(() => null) : null,
    playerId != null ? myRecruitRequests(playerId).catch(() => new Map()) : new Map(),
  ]);
  return clanRecruitUi({
    slug,
    recruiting: c.settings.recruiting,
    mix: c.mix,
    reqLine: requirementLine(c.settings.welcomeTypes, c.settings.requirements),
    fit: main ? checkFit(main, c.settings.welcomeTypes, c.settings.requirements) : null,
    asked: asks.get(clanId)?.status === 'open',
  });
}

/** Look up's Clans before anything is typed. */
async function lookupClansView(request: Request): Promise<View> {
  const all = await recruitDirectory();
  const playerId = await viewerPlayerId(request);
  const main = playerId != null ? await mainCheckedCharacter(playerId).catch(() => null) : null;
  const withFit = all.map((c) => ({ c, fit: main ? checkFit(main, c.settings.welcomeTypes, c.settings.requirements) : null }));
  const toRow = ({ c }: { c: (typeof all)[number] }): LookupClanRow => ({
    slug: c.slug,
    name: c.name,
    members: c.members,
    line:
      c.tagline ??
      ([requirementLine(c.settings.welcomeTypes, c.settings.requirements), (c.settings.requirements.plays ?? []).map((p) => PLAY_TIME_LABEL[p].toLowerCase()).join(', ')]
        .filter(Boolean)
        .join(', ') ||
        null),
    mix: c.mix,
  });
  // Taking members, the ones the viewer meets first (an iron sees iron-friendly clans first).
  const fits = withFit
    .filter((x) => x.c.settings.recruiting)
    .sort((a, b) => fitRank({ recruiting: true, fit: a.fit }) - fitRank({ recruiting: true, fit: b.fit }) || b.c.activeThisWeek - a.c.activeThisWeek || b.c.members - a.c.members)
    .slice(0, 5);
  const taken = new Set(fits.map((x) => x.c.id));
  const active = withFit
    .filter((x) => !taken.has(x.c.id) && x.c.members > 0)
    .sort((a, b) => b.c.activeThisWeek - a.c.activeThisWeek || b.c.members - a.c.members)
    .slice(0, 5);
  return { ui: lookupClansUi(fits.map(toRow), active.map(toRow), { checked: !!fits[0]?.fit?.meets }) };
}

/** Look up's Players before anything is typed: your clan's busiest this week, then the top of Anvil. */
async function lookupPlayersView(request: Request, a: Args): Promise<View> {
  const clan = a.clan ? await visibleClan(request, a.clan).catch(() => null) : null;
  const ownClan = clan && !isCreatorSpace(clan) ? clan : null;
  const [mineTop, anvilTop] = await Promise.all([
    ownClan ? topPlayers('7d', 5, ownClan.slug).catch(() => []) : Promise.resolve([]),
    topPlayers('7d', 5).catch(() => []),
  ]);
  const xp = (n: number) => `+${count(n)} xp`;
  const toRow = (p: (typeof anvilTop)[number], withClan: boolean) => ({
    rsn: p.rsn,
    value: xp(p.xpGained),
    line: [typeLabelOf(p.accountType), withClan ? p.clanName : null].filter(Boolean).join(', ') || null,
  });
  return {
    ui: lookupPlayersUi(
      ownClan?.name ?? null,
      mineTop.filter((p) => p.xpGained > 0).map((p) => toRow(p, false)),
      anvilTop.filter((p) => p.xpGained > 0).map((p) => toRow(p, true)),
    ),
  };
}

/**
 * `lookup-home`: what Look up shows before anything is typed (capability 'lookup-home'). `mode`
 * players | clans; with no mode, a clanless viewer gets Clans (they are here to find one).
 */
async function lookupHomeView(request: Request, a: Args): Promise<View> {
  let mode: 'players' | 'clans';
  if (a.mode === 'players' || a.mode === 'clans') mode = a.mode;
  else {
    const playerId = await viewerPlayerId(request);
    mode = playerId != null && (await isClanless(playerId).catch(() => false)) ? 'clans' : 'players';
  }
  // The mode picked rides along so the plugin can light the matching tab (Players or Clans).
  const v = mode === 'clans' ? await lookupClansView(request) : await lookupPlayersView(request, a);
  return { ...v, mode };
}

/** Is the place the plugin is pointed at a creator space? */
async function mineIsSpace(request: Request, slug: string): Promise<boolean> {
  return isCreatorSpace(await visibleClan(request, slug).catch(() => null));
}

async function clanCompareView(request: Request, a: Args): Promise<View> {
  const [theirs, mine] = await Promise.all([visibleClan(request, a.slug ?? ''), visibleClan(request, a.clan ?? '')]);
  if (!theirs) return message('That clan isn’t listed on Anvil.');
  if (!mine) return message('Couldn’t load your clan — try again in a moment.');
  if (isCreatorSpace(theirs) || isCreatorSpace(mine)) return message('A creator space has no members to compare.');
  const [x, y] = await Promise.all([loadClanCard(mine), loadClanCard(theirs)]);
  return { ui: clanCompareUi(x, y) };
}

/** Public, listed clans only (the directory's own rule) — an unlisted clan is not something to search for. */
async function clansView(request: Request, q: string): Promise<View> {
  const query = q.trim().slice(0, 60);
  // Nothing typed yet: clans worth a look (taking members and fitting you, then the most active).
  if (query.length === 0) return lookupClansView(request);
  if (query.length < 2) return message('Search a clan by name.');
  const like = `%${query.replace(/[\\%_]/g, (c) => `\\${c}`)}%`;
  // clan-scope: global -- searching the public directory is a platform question.
  const found = await db
    .select({ id: clans.id, slug: clans.slug, name: clans.name, kind: clans.kind })
    .from(clans)
    .leftJoin(settings, showcaseJoinOn())
    .where(and(listedClanWhere(), or(ilike(clans.name, like), ilike(clans.slug, like))))
    .orderBy(clans.name)
    .limit(8);
  // Staff can find the hidden lab clan (its test drops, /staff/lab/supporter); nobody else ever sees it.
  if ('anvil tile lab'.includes(query.toLowerCase()) || LAB_CLAN_SLUG.includes(query.toLowerCase())) {
    if (await pluginStaff(request)) found.unshift({ id: -1, slug: LAB_CLAN_SLUG, name: 'Anvil Tile Lab (staff)', kind: 'clan' });
  }
  const levels = await clanBoostLevels(found.filter((c) => c.id > 0).map((c) => c.id)).catch(() => new Map());
  return { ui: clanSearchUi(query, found.map((c) => ({
    ...c,
    boostLevel: levels.get(c.id)?.level ?? 0,
    boostNameStyle: levels.get(c.id)?.nameStyle ?? null,
  }))) };
}

async function goalFormView(request: Request, kind: string): Promise<View> {
  const owner = await ownedAccount(request);
  if (!owner) return { ui: goalsUi([], NOT_YOURS) };
  // Log pages are offered once the log is synced.
  const character = await apexCharacter(owner.rsn, await viewerPlayerId(request));
  const pages = character ? (await loadPlayerCard(character)).clogPages.map((p) => p.name) : [];
  return { ui: goalFormUi(kind, pages) };
}

// ---- The board and its teams -----------------------------------------------------------------------

const positive = (v: string | undefined) => {
  const n = Number(v);
  return Number.isInteger(n) && n > 0 ? n : null;
};

function boardState(a: Args): BoardState {
  const status = STATUSES.some((x) => x.v === a.status) ? (a.status as Status) : 'all';
  const nav = Object.fromEntries((['back', 'backLabel', 'title'] as const).flatMap((k) => (a[k] ? [[k, a[k]]] : [])));
  return { event: positive(a.event) ?? 0, pre: a.pre === '1', q: (a.q ?? '').slice(0, 80), status, page: Math.max(0, Number(a.page) || 0), nav };
}

/**
 * The team's count per tile, as the side panel's rows read it (the config builder, with the caller as
 * the viewer so per-member tiles are theirs). The live board only: a preview has no team counts.
 */
/** One panel row's count, and under a combo (lib/pluginPanel foldCombos) each part's own. */
function noteProgress(out: BoardContext['progress'], t: PanelTile): void {
  out.set(t.tileId, { current: t.current, goal: t.goal, ...(t.sets ? { sets: t.sets } : {}) });
  for (const p of t.parts ?? []) out.set(p.tileId, { current: p.current, goal: p.goal, ...(p.complete ? { done: true } : {}) });
}

async function teamProgress(request: Request, eventId: number | null = null): Promise<BoardContext['progress']> {
  const out: BoardContext['progress'] = new Map();
  const auth = await verifyPluginToken(request);
  // Another live board this character sits on: that board's own seat, team, reveal and hidden-standings
  // rules, exactly as the Clan tab's focus on it builds them (focusBoard) — never the followed board's.
  if (eventId != null && auth?.eventId !== eventId) {
    const f = await focusSeat(request, eventId, null);
    if (!f) return out;
    for (const t of (f.body as { panel?: { tiles?: PanelTile[] } }).panel?.tiles ?? []) noteProgress(out, t);
    return out;
  }
  const user = auth?.userId != null ? { userId: auth.userId } : await verifyPluginTokenUser(request);
  const clan = auth && user ? await resolvePluginClan(request, user.userId) : null;
  if (!auth || !clan) return out;
  const built = await buildEnrolledConfig({
    eventId: auth.eventId,
    teamId: auth.teamId,
    clan,
    viewer: { playerId: auth.playerId, userId: auth.userId, rsn: auth.rsn, request },
  });
  if (!built.ok) return out;
  for (const t of (built.body as { panel?: { tiles?: PanelTile[] } }).panel?.tiles ?? []) noteProgress(out, t);
  return out;
}

/** "Join this event to claim tiles", saying who may join when the host gates entry (lib/entryGates). */
async function joinToClaim(eventId: number): Promise<string> {
  const gated = await gatesForEvent(eventId).catch(() => null);
  return joinToClaimLine(gated ? gatesShortLabel(gated.gates) : null);
}

/**
 * `/c/<slug>` or `/s/<slug>` for a bare slug the plugin echoed back. A clan and a space may share it,
 * so the one that owns the event wins; otherwise the clan.
 */
async function siteBaseFor(slug: string, ownerClanId: number | null): Promise<string> {
  // clan-scope: global -- a slug the plugin echoed; only its id and kind are read, to pick the prefix.
  const rows = await db.select({ id: clans.id, kind: clans.kind }).from(clans).where(slugWhere(slug.toLowerCase(), null)).orderBy(clanBeforeSpace);
  const hit = rows.find((r) => r.id === ownerClanId) ?? rows[0];
  return clanBasePath({ slug: encodeURIComponent(slug), kind: hit?.kind });
}

/** The board, the caller's place on it and what they may do there: what the board page and a tile's progress block draw from. */
async function boardSetup(request: Request, a: Args) {
  const state = boardState(a);
  const scope = await pluginBoardScope(request, state.event || null);
  if (!scope) return null;
  const [board, progress] = await Promise.all([
    buildBoard(scope.event, scope.teamId, scope.userId, scope.curtainUserId ?? scope.userId),
    !state.pre && scope.teamId != null ? teamProgress(request, state.event || null) : Promise.resolve(new Map()),
  ]);
  const clan = (a.clan ?? '').trim();
  const ctx: BoardContext = {
    eventId: scope.event.id,
    claimBlock: board.readOnly ? await joinToClaim(scope.event.id) : playedCharacter(request) ? null : 'Log in to claim tiles.',
    // The plugin says which tiles it has pinned, and whether it can pin here at all (in game, tracker on).
    pins: a.track === '1' ? (a.pins ?? '').split(',').map(Number).filter((n) => Number.isInteger(n) && n > 0) : null,
    progress,
    boardPath: `${clan ? await siteBaseFor(clan, scope.event.clanId) : ''}/events/${scope.event.id}`,
    // The feed opens in this tab: it needs the same way back this page has.
    feedBack: { open: a.back || 'board', label: a.backLabel || 'Back' },
    feedTab: hasTabArgs(request),
    chatOn: await boardChatOn(scope.event.id).catch(() => true),
    ease: board.readOnly ? null : await panelEase(scope.event, scope.teamId, scope.userId),
  };
  return { state, scope, board, ctx };
}

/**
 * A tile detail's `progress` slot (boardUi tileDetailUi, raceUi tilePage with `race=1`): the same block the detail pane carries
 * inline, built fresh. Asked for on every refresh while the tile is open, which is what keeps plugin
 * 1.17.3's count current (its refresh asks only for a pane's self-loading slots).
 */
async function tileProgressView(request: Request, a: Args): Promise<View> {
  const setup = await boardSetup(request, a);
  if (!setup) return message('Couldn’t load this tile.');
  // A tile race's tile page (raceUi tilePage): its header and what counts.
  if (a.race === '1') {
    const block = positive(a.tile) ? raceTileProgressUi(setup.board, setup.ctx, Number(a.tile)) : null;
    return { ui: block ?? muted('This tile isn’t on your race now.', { wrap: true }) };
  }
  const tile = positive(a.tile) ? (setup.board.tiles as BoardTile[]).find((t) => t.tileId === Number(a.tile)) : undefined;
  if (!tile) return { ui: muted('This tile isn’t on the board now.', { wrap: true }) };
  return { ui: tileProgressUi(setup.board, tile, setup.state, setup.ctx) };
}

async function boardView(request: Request, a: Args, error: string | null = null): Promise<View> {
  const setup = await boardSetup(request, a);
  // No scope: the board ended, was deleted (a lab board expiring), or isn't open to this character
  // any more. A Retry here could never succeed and the panel would stay stuck on it, so show the
  // events list with a note instead; its links lead anywhere a normal home page does.
  if (!setup) {
    const home = await homeView(request, a.clan ? { clan: a.clan } : {});
    return { ...home, ui: col([muted('That board has ended or isn’t open to you now.', { wrap: true }), gap(6), home.ui]) };
  }
  const { state, scope, board, ctx } = setup;
  const tile = positive(a.tile) && a.list !== '1' ? (board.tiles as BoardTile[]).find((t) => t.tileId === Number(a.tile)) : undefined;
  // A tile race opened from the event list is its race page (lib/pluginUi/raceUi); its "View all
  // tiles", and the home board page's tile links (back 'board'), keep the searchable list.
  // 'board:<id>' is the same home board page for a character's other boards (homeUi refocus).
  const fromHome = a.back === 'board' || /^board:\d+$/.test(a.back ?? '');
  if (!error && a.part !== 'rows' && a.tiles !== '1' && !fromHome && !tile) {
    const back: Action = { a: 'load', v: 'home', args: a.back ? { open: a.back } : {} };
    const nav = { back: a.back ?? '', backLabel: a.backLabel ?? '' };
    const page = racePageUi(board, {
      title: a.title || scope.event.name,
      back,
      backLabel: a.backLabel || 'All events',
      rest: [
        boardFeedLinks(ctx.eventId, ctx.feedBack, ctx.feedTab, ctx.chatOn ?? true),
        gap(12),
        button(`View all ${board.tiles.length} tiles`, { a: 'load', v: 'board', args: { ...a, tiles: '1', title: 'All tiles' } }, 'Every tile on the route, with search'),
      ],
      ctx,
      teams: { a: 'load', v: 'teams', args: { event: String(scope.event.id), ...nav } },
      reload: { a: 'load', v: 'board', args: { ...a, tile: '' } },
      pick: { ...a, tile: '' },
      tracked: trackedCard(
        (ctx.pins ?? []).flatMap((id) => {
          const t = (board.tiles as BoardTile[]).find((x) => x.tileId === id);
          const p = ctx.progress.get(id);
          return t ? [{ tileId: id, label: t.label?.trim() || `Tile ${id}`, eventId: ctx.eventId, board: null, cur: p?.current ?? null, goal: p?.goal ?? null, done: !!t.complete }] : [];
        }),
        ctx.eventId,
        { a: 'load', v: 'board', args: { ...a, tile: '' } },
      ),
    });
    if (page) return { ui: page };
  }
  const inner = boardRowsUi(board, state, ctx, tile, error);
  return { ui: a.part === 'rows' ? inner : withBack(a, a.title || 'All tiles', boardUi(board, state, ctx, inner)) };
}

async function claimAct(request: Request, act: 'claim' | 'unclaim', a: Args, note: string | undefined): Promise<View> {
  const event = positive(a.event);
  const tileId = positive(a.tile);
  const c = await pluginClaimCaller(request, event ?? undefined);
  let error: string | null = c.ok ? null : c.error;
  if (c.ok && tileId) {
    if (act === 'unclaim') await unclaimTile(c.auth.teamId, tileId, c.userId);
    else {
      const r = await claimTile({ eventId: c.auth.eventId, teamId: c.auth.teamId, tileId, userId: c.userId, participantId: c.auth.playerId, note: cleanNote(note) });
      if (!r.ok) error = r.error;
    }
  }
  // The answer always goes into slot `tiles` (boardUi claimMenu): only the list, never the whole page,
  // even from a plugin built against an older site that left `part` out.
  return boardView(request, { ...a, part: 'rows' }, error);
}

/** "Pick your road" at a fork on a "Choose and lock in" race (lib/raceRoutesDb). */
async function racePickAct(request: Request, a: Args): Promise<View> {
  const event = positive(a.event);
  const tileId = positive(a.tile);
  const c = await pluginClaimCaller(request, event ?? undefined);
  let error: string | null = c.ok ? null : c.error;
  if (c.ok && tileId) {
    // clan-scope: global -- the event id is the caller's own plugin-token board, already resolved by pluginClaimCaller.
    const ev = await db.query.events.findFirst({ where: eq(events.id, c.auth.eventId) });
    if (!ev) error = 'Event not found';
    else if (!(await mayPickRoad(c.auth.teamId, c.userId, true))) error = 'Your team’s captain picks the road.';
    else {
      const r = await pickRaceRoad(ev, c.auth.teamId, tileId, c.userId);
      if (!r.ok) error = r.error;
    }
  }
  // Picked from the race page on the Clan tab: back to that page (its pick is drawn there).
  if (a.home && !error) return homeView(request, { open: a.home });
  return boardView(request, { ...a, tile: '' }, error);
}

/** "Use a lifeline" on a race tile (lib/raceEaseDb): the same people who pick a road may spend one. */
async function raceLifelineAct(request: Request, a: Args): Promise<View> {
  const event = positive(a.event);
  const tileId = positive(a.tile);
  const c = await pluginClaimCaller(request, event ?? undefined);
  let error: string | null = c.ok ? null : c.error;
  if (c.ok && tileId) {
    // clan-scope: global -- the event id is the caller's own plugin-token board, already resolved by pluginClaimCaller.
    const ev = await db.query.events.findFirst({ where: eq(events.id, c.auth.eventId) });
    if (!ev) error = 'Event not found';
    else if (!(await mayPickRoad(c.auth.teamId, c.userId, true))) error = 'Your team’s captain decides when to use a lifeline.';
    else {
      const r = await spendLifeline(ev, c.auth.teamId, tileId, c.userId);
      if (!r.ok) error = r.error;
    }
  }
  if (a.home && !error) return homeView(request, { open: a.home });
  return boardView(request, { ...a, tile: '' }, error);
}

/** A race's easier options and lifelines for the panel's viewer (lib/raceEase). Best effort. */
async function panelEase(event: { id: number; format: string | null; rules: string | null; startDate?: string | null; endDate?: string | null; forceEndedAt?: string | null }, teamId: number | null, userId: number | null): Promise<BoardContext['ease']> {
  if (event.format !== 'tilerace' || teamId == null) return null;
  try {
    return await teamEasePayload(event, teamId, userId != null && (await mayPickRoad(teamId, userId, true)));
  } catch {
    return null;
  }
}

/**
 * A tile race's page needs the whole board (every road, who's done what): gathered only when the race
 * is the page being opened. Best effort: without it the plain board page shows.
 */
async function raceBoardFor(request: Request, a: Args, boardPath: string | null, other: { eventId: number; tiles: PanelTile[] } | null = null): Promise<HomeData['raceBoard']> {
  try {
    const scope = await pluginBoardScope(request, other?.eventId ?? null);
    if (!scope || scope.teamId == null) return null;
    // Another board: its team's counts come from its own enrolled config (already built), not the token's active event.
    const own: BoardContext['progress'] = new Map((other?.tiles ?? []).map((t) => [t.tileId, { current: t.current, goal: t.goal, ...(t.sets ? { sets: t.sets } : {}) }]));
    const [board, progress] = await Promise.all([buildBoard(scope.event, scope.teamId, scope.userId, scope.curtainUserId ?? scope.userId), other ? Promise.resolve(own) : teamProgress(request)]);
    if (board.readOnly || !('race' in board) || !board.race) return null;
    const ctx: BoardContext = {
      eventId: scope.event.id,
      claimBlock: playedCharacter(request) ? null : 'Log in to claim tiles.',
      pins: a.track === '1' ? (a.pins ?? '').split(',').map(Number).filter((n) => Number.isInteger(n) && n > 0) : null,
      progress,
      boardPath,
      ease: await panelEase(scope.event, scope.teamId, scope.userId),
    };
    return { board, ctx };
  } catch {
    return null;
  }
}

// ---- A tile's proofs ------------------------------------------------------------------------------

/** Who is looking at proofs on board `ev`: the token's seat there, or just its login (staff, spectators). */
async function proofScope(request: Request, ev: number | null) {
  const scope = ev ? await pluginBoardScope(request, ev) : null;
  if (!scope) return null;
  const userId = scope.userId ?? (await verifyPluginTokenUser(request))?.userId ?? null;
  return { event: scope.event, viewer: { userId, playerId: scope.playerId, teamId: scope.teamId } };
}

const unitFor = (t: { statType: string | null; tileType: string | null }) =>
  t.statType === 'skill' ? ' XP' : t.statType === 'boss' || t.statType === 'kc' || t.tileType === 'kill' ? ' KC' : t.tileType === 'value' || t.tileType === 'valuetotal' ? ' gp' : '';

async function proofsView(request: Request, a: Args): Promise<View> {
  const ps = await proofScope(request, positive(a.ev));
  const tileId = positive(a.tile);
  // `box`: the board's tile pane, which leaves the card to this answer, so a tile with nothing to show
  // shows no card at all (an empty one read as broken). The race page draws its own card around it.
  const boxed = a.box === '1';
  const nothing = (): View => {
    const ui = col([]);
    ui.k = `proofs:${tileId ?? 0}:${Date.now()}`;
    return { ui };
  };
  if (!ps || !tileId) {
    return boxed ? nothing() : { ui: col([text('Proofs', 'brand'), muted('Proofs aren’t available for this board here. Open it on Anvil to see them.', { wrap: true })]) };
  }
  const n = Math.min(PROOFS_MAX, Math.max(PROOFS_STEP, positive(a.n) ?? PROOFS_STEP));
  const [list, tile] = await Promise.all([
    listTileProofs(ps.event, tileId, ps.viewer, n, a.mine === '1'),
    // clan-scope: global -- listTileProofs only answers for a tile on this event.
    db.query.tiles.findFirst({ where: eq(tiles.id, tileId), columns: { statType: true, tileType: true } }),
  ]);
  const images = hasPanelImages(request);
  const rows: ProofRow[] = list.proofs.map((p) => ({
    id: p.id,
    who: p.who,
    credit: p.credit,
    team: p.teamName,
    at: p.at,
    amount: p.amount,
    mode: p.mode,
    thumb: p.imageUrl ? proofImagePath(p.id, p.imageUrl) : null,
    full: p.imageUrl ? proofImagePath(p.id, p.imageUrl, true) : null,
    canDelete: p.canDelete,
  }));
  const empty = ps.viewer.teamId == null && !list.allTeams ? 'Proofs show for your own team.' : 'No proofs yet.';
  // Nothing to show and no team switch to offer: no card.
  if (boxed && rows.length === 0 && !(list.allTeams && ps.viewer.teamId != null)) return nothing();
  const inner = proofsUi(rows, { args: a, n, more: list.more, images, unit: tile ? unitFor(tile) : '', teams: list.allTeams, ...(list.allTeams && ps.viewer.teamId != null ? { scope: a.mine === '1' ? 'mine' as const : 'all' as const } : {}) }, empty);
  // An older plugin skips an answer equal to the last one in this slot, even into a new tile's empty
  // slot — so reopening a tile would sit on "Loading proofs…". A plugin that draws images doesn't.
  const ui = boxed ? section([inner]) : inner;
  if (!images && ui.t === 'col') ui.k = `proofs:${tileId}:${Date.now()}`;
  return { ui };
}

async function proofDeleteAct(request: Request, a: Args, reason: string | undefined): Promise<View> {
  const ps = await proofScope(request, positive(a.ev));
  const id = positive(a.id);
  let error: string | null = null;
  if (!ps || !id || ps.viewer.userId == null) error = 'Sign in to the plugin to remove proofs.';
  else if (!(await rateLimit(request, `plugin-proof-delete:${ps.viewer.userId}`, { limit: 20, windowMs: 60_000 })).ok) error = 'Slow down a moment and try again.';
  else error = await deleteTileProof(ps.event, id, ps.viewer, reason?.trim().slice(0, 300) || 'Removed from the RuneLite panel');
  return boardView(request, a, error);
}

/**
 * A team's captain sees who on it still owes a starting shot. Only the team's own captain (the
 * roster marks the caller `you` and `captain`), and only while the ask is open: names are the
 * enrolments' own, never anyone's login.
 */
async function missingShotsFor(eventId: number, data: RosterTeamPage): Promise<string[]> {
  if (!data.players.some((p) => p.you && p.captain)) return [];
  // clan-scope: global -- the event the roster call above already resolved for this viewer.
  const ev = await db.query.events.findFirst({ where: eq(events.id, eventId) });
  if (!ev || !ev.startProofDrawnAt || !parseEventRules(ev.rules).startProof) return [];
  const open = startProofWindowOpen({ ...ev, id: ev.id } as never);
  if (!open) return [];
  const members = await db.select({ id: eventParticipants.id, name: eventParticipants.name }).from(eventParticipants).where(and(eq(eventParticipants.eventId, eventId), eq(eventParticipants.teamId, data.team.teamId)));
  if (!members.length) return [];
  const proofs = await db.select({ playerId: eventStartProofs.playerId, status: eventStartProofs.status }).from(eventStartProofs).where(inArray(eventStartProofs.playerId, members.map((m) => m.id)));
  return missingStartShots(members, new Map(proofs.map((p) => [p.playerId, p.status])), open);
}

async function teamsView(request: Request, a: Args): Promise<View> {
  const scope = positive(a.event) ? null : await pluginBoardScope(request, null);
  const event = positive(a.event) ?? scope?.event.id ?? 0;
  const state = { event, team: positive(a.team) ?? 0, page: positive(a.page) ?? 1, back: positive(a.back) ?? 1 };
  const q = (a.q ?? '').trim().slice(0, 40);
  const data = event ? await pluginRoster(request, event, { query: q, team: state.team || null, page: state.page, pageSize: 25 }) : null;
  // Streak weeks beside the names this page lists: decoration, so a failed read is plain names.
  const people = data && 'players' in data && Array.isArray(data.players) ? (data.players as RosterPersonOut[]) : [];
  if (people.length) {
    const weeks = await streakWeeksForRsns(people.map((p) => p.name)).catch(() => new Map<string, number>());
    for (const p of people) {
      const w = weeks.get(normalizeRsn(p.name));
      if (w) p.streak = w;
    }
  }
  const players = !!data && (data.mode === 'players' || (data.mode === 'search' && !!data.ranked));
  const missing = data && data.mode === 'members' ? await missingShotsFor(event, data).catch(() => []) : [];
  return { ui: a.part === 'list' ? rosterUi(data, state, missing) : withBack(a, players ? 'Players' : 'Teams', teamsUi(data, state, q, missing)) };
}

/** A page opened from the Clan tab: "‹ <event>" back to it, then the page's title over it. */
function withBack(a: Args, title: string, page: Node): Node {
  if (!a.back) return page;
  return col([backRow(a.backLabel || 'Back', { a: 'load', v: 'home', args: { open: a.back } }), gap(8), text(title, 'brand'), gap(6), page]);
}

// ---- The Clan tab -----------------------------------------------------------------------------------

/**
 * The Clan tab: the clan's events, or one of them. Built from the answer /api/plugin/config gives this
 * same caller — the route itself, so the tab can never show a board the plugin isn't tracking — plus
 * the team feed, the standings, the live weeklies' boards and the clan's card.
 */
/**
 * The config of another live board this character sits on, as that board's own seat would get it.
 * Null unless the board is one of the character's live seats (liveBoardsForCharacter).
 */
/** The enrolled config body of this character's own live seat on board `eventId`; null when it isn't one. */
async function focusSeat(request: Request, eventId: number, preferClanId: number | null) {
  const member = await resolvePluginMember(request, { hintOnly: pluginRsnHintOnly(request) });
  if (!member) return null;
  const seat = (await liveBoardsForCharacter(request, member.accountId, { preferClanId })).find((b) => b.eventId === eventId);
  if (!seat) return null;
  const clan = await resolveClanById(seat.clanId);
  const user = await verifyPluginTokenUser(request);
  if (!clan) return null;
  const built = await buildEnrolledConfig({ eventId, teamId: seat.teamId, clan, viewer: { playerId: seat.playerId, userId: user?.userId ?? null, rsn: seat.rsn, request } });
  if (!built.ok) return null;
  return { body: built.body as unknown as HomeConfig, seat, userId: user?.userId ?? null };
}

async function focusBoard<C extends HomeConfig>(request: Request, cfg: C, eventId: number) {
  const clanNow = cfg.activeClan?.slug ? await visibleClan(request, cfg.activeClan.slug) : null;
  const f = await focusSeat(request, eventId, clanNow?.id ?? null);
  if (!f) return null;
  const { seat } = f;
  const next = { ...cfg, ...f.body, boards: cfg.boards, activeClan: { ...cfg.activeClan, slug: seat.clan, name: seat.clanName } } as unknown as C;
  return { cfg: next, seat: { eventId, teamId: seat.teamId, playerId: seat.playerId, rsn: seat.rsn, userId: f.userId } };
}

async function homeView(request: Request, a: Args): Promise<View> {
  const res = await configRoute(request);
  // No dead end: the two ways to get a clan are one click each. Your own characters are on the You tab.
  const noClan = async (): Promise<View> => {
    const base = message('You’re signed in, but not in a clan or an event yet. Find your clan, or open an invite link from your host. Your characters are on the You tab.', [
      gap(6),
      button('Find a clan', { a: 'site', path: '/clans' }),
      gap(4),
      button('Events open to everyone', { a: 'site', path: '/events' }),
      gap(4),
      button('Start a clan', { a: 'site', path: '/clans/new' }),
    ]);
    // A Discover tip (lib/discover) under it: a player with no clan is who most needs to hear what else Anvil does.
    const viewer = await verifyPluginTokenUser(request).catch(() => null);
    const tip = viewer ? await discoverTipFor(viewer.userId) : null;
    return tip ? { ui: col([base.ui, discoverCard(tip, {})], { gap: 10 }) } : base;
  };
  if (!res.ok) {
    return res.status === 404 ? noClan() : message('Couldn’t reach Anvil — try again in a moment.');
  }
  let cfg = (await res.json()) as HomeConfig & { clanless?: boolean; event?: { startDate: string | null; endDate: string | null; forceEndedAt?: string | null } | null };
  // In no clan, but in a head-to-head drop race: the config answered only to carry the race's items
  // (lib/pluginConfigClanless). The Clan tab still has no clan to show.
  if (cfg.clanless) return noClan();
  const now = Date.now();
  // `open: board:<id>`: another board this character is on gets the same event page the followed one
  // does. Only a seat liveBoardsForCharacter names (live, visible clan, this character's own entry),
  // built through that board's own enrolled config, so the reveal and hidden-standings rules are its own.
  let focus: { eventId: number; teamId: number; playerId: number; rsn: string; userId: number | null } | null = null;
  const want = /^board:(\d+)$/.exec(a.open ?? '');
  if (want && Number(want[1]) !== cfg.event?.id) {
    const f = await focusBoard(request, cfg, Number(want[1]));
    if (f) {
      cfg = f.cfg;
      focus = f.seat;
    }
  } else if (want) a = { ...a, open: 'board' };
  // A board that isn't one of this character's live seats opens nothing: the Clan tab, never the followed board's page.
  if (want && Number(want[1]) !== cfg.event?.id && !focus) a = { ...a, open: '' };
    // Running: started, not force-ended, and not past an end — an open-ended event (no end date) runs
  // until the host ends it, as the plugin's tracking reads it (eventTimeState calls that 'none').
  const ev = cfg.event;
  const at = (iso: string | null | undefined) => (iso ? Date.parse(iso) : NaN);
  const live = !!ev && !ev.forceEndedAt && !(at(ev.startDate) > now) && !(at(ev.endDate) <= now);
  const slug = cfg.activeClan?.slug ?? (a.clan ?? '').trim();
  // A site path, so it carries the right prefix; `a.clan` alone has no kind and means a clan.
  const clanPath = slug ? clanBasePath({ slug: encodeURIComponent(slug), kind: cfg.activeClan?.slug ? cfg.activeClan.kind : null }) : '';
  const me = playedCharacter(request);
  const open = a.open ?? '';

  const auth = live ? (focus ? { eventId: focus.eventId, teamId: focus.teamId, playerId: focus.playerId, rsn: focus.rsn, userId: focus.userId } : await verifyPluginToken(request)) : null;
  const liveWeeklies = (cfg.panel?.weeklies ?? []).filter((w) => w.status === 'active');
  const [feed, roster, boards, ownClan, clanEvents, polls, myBoards, dayRanks] = await Promise.all([
    auth
      ? buildActivity({ teamId: auth.teamId, eventId: auth.eventId, selfPlayerId: auth.playerId, selfRsn: auth.rsn, since: { sub: 0, comp: 0, rev: 0 } }).then((p) => p.activity)
      : Promise.resolve([]),
    live && cfg.event ? pluginRoster(request, cfg.event.id, { query: '', team: null, page: 1, pageSize: 50, window: true }) : Promise.resolve(null),
    Promise.all(
      liveWeeklies.map(async (w) => {
        const url = new URL(request.url);
        url.search = `?id=${w.id}${me ? `&rsn=${encodeURIComponent(me.rsn)}` : ''}`;
        const r = await weeklyRoute(new Request(url, { headers: request.headers }));
        type Row = { rank: number; rsn: string; gained: number; move?: number | null; sub?: string | null; tag?: string | null; stopped?: boolean };
        return [w.id, r.ok ? ((await r.json()) as { total: number; entries: Row[]; you?: Row | null; groups?: WeeklyGroupsPayload | null; highlights?: PanelHighlights | null }) : null] as const;
      }),
    ),
    !open && slug ? ownClanCard(request, slug) : Promise.resolve(null),
    // A creator space has no in-game clan events (lib/creatorSpaces).
    slug && cfg.activeClan?.kind !== 'creator' ? clanEventsFor(request, slug) : Promise.resolve([] as ClanEventView[]),
    // Only the home page draws them, and never a reason it fails.
    !open && slug && cfg.activeClan?.kind !== 'creator' ? pollsFor(request, slug).catch(() => undefined) : Promise.resolve(undefined),
    // Every live board this character is on rides the config (X-Anvil-Boards, lib/pluginBoards): the
    // tab lists them without asking again.
    Promise.resolve((cfg.boards ?? []).filter((b) => b.eventId !== (cfg.event?.id ?? cfg.homeBoard?.eventId))),
    // Ranks as the event day began (lib/rankMoves), for "▲2" by the standings; a race ranks its own way.
    live && cfg.event && !cfg.event.race ? teamBaselineRanks(cfg.event.id).catch(() => null) : Promise.resolve(null),
  ]);
  // Hidden standings: the roster above came back unranked; say why where the table would be.
  // clan-scope: global -- the board this caller's own config just named.
  const curtainEvent = live && cfg.event ? await db.query.events.findFirst({ where: eq(events.id, cfg.event.id) }) : null;
  const curtain = curtainEvent
    ? curtainInfo(await standingsScopeForPlugin(curtainEvent, { userId: auth?.userId ?? null, teamId: auth?.teamId ?? null }))
    : null;
  // Moves only beside standings this viewer may see: behind a curtain the daily baseline would leak
  // how the hidden table has shifted.
  if (roster && roster.mode !== 'members' && dayRanks && !curtain) withMoves(roster, dayRanks);
  const norm = (s: string) => s.replace(/\s+/g, ' ').trim().toLowerCase();
  const weekly: HomeData['weekly'] = new Map();
  for (const [id, b] of boards) {
    if (!b) continue;
    const top = (b.entries ?? []).map((e) => ({ ...e, self: !!me && norm(e.rsn) === norm(me.rsn) }));
    // Past the top 50 the route still names your own row.
    weekly.set(id, { total: b.total, top, you: top.find((e) => e.self) ?? (b.you ? { ...b.you, self: true } : null), groups: b.groups ?? null, highlights: b.highlights ?? null });
  }
  // An opened board on the schedule: its sign-up; an opened weekly: this character's entry. Only for
  // the page on screen, and never a reason the page fails.
  const openEvent = /^event:(\d+)$/.exec(open);
  const openWeekly = /^weekly:(\d+)$/.exec(open);
  const [signup, weeklyEntry] = await Promise.all([
    openEvent ? bingoSignupState(request, Number(openEvent[1])).catch(() => null) : Promise.resolve(null),
    openWeekly ? weeklyEntryState(request, Number(openWeekly[1])).catch(() => null) : Promise.resolve(null),
  ]);
  // Cheap and best effort: the support line is a nudge, never a reason the panel fails.
  const viewer = await verifyPluginTokenUser(request).catch(() => null);
  const [supporterNow, notice, discover] = viewer
    ? await Promise.all([
        supporterForUser(viewer.userId).catch(() => null),
        open ? null : panelNoticeFor(viewer.userId).catch(() => null),
        // A Discover tip (lib/discover) only on the home page, and only when no notice is up.
        open ? null : discoverTipFor(viewer.userId, now),
      ])
    : [null, null, null];
  const supportCta = !supporterNow;
  const chatEventId = cfg.event?.id ?? null;
  const data: HomeData = {
    signup,
    weeklyEntry,
    feedTab: hasTabArgs(request),
    chatOn: chatEventId ? await boardChatOn(chatEventId).catch(() => true) : false,
    cfg,
    supportCta,
    live,
    inGame: !!me,
    feed,
    standings: roster && roster.mode === 'teams' ? roster.teams.filter((t) => t.rank != null).sort((x, y) => x.rank! - y.rank!) : [],
    // A players board: the cut list, once anyone is ranked (hidden standings come back unranked).
    soloStandings: roster && roster.mode === 'players' && roster.window && roster.players.some((p) => p.rank != null) ? roster.window : null,
    // 12+ teams of any size: the cut list worded as teams, once anyone is ranked.
    teamStandings: roster && roster.mode === 'teams' && roster.window && roster.teams.some((t) => t.rank != null) ? roster.window : null,
    // Plain UTC: the panel has no browser locale to format with.
    standingsNotice: curtain
      ? standingsHiddenNotice(curtain, (iso) => new Date(iso).toUTCString().replace(':00 GMT', ' UTC'))
      : null,
    weekly,
    pinRows: await pinRowsFor(pinsOf(a), cfg).catch(() => []),
    pins: a.track === '1' ? (a.pins ?? '').split(',').map(Number).filter((n) => Number.isInteger(n) && n > 0) : null,
    chosen: a.chosen === '1',
    ownClan,
    boardPath: cfg.event ? `${clanPath}/events/${cfg.event.id}` : null,
    clanPath,
    now,
    clanEvents,
    polls,
    myBoards,
    raceBoard: (open === 'board' || focus) && live && cfg.event?.race ? await raceBoardFor(request, a, cfg.event ? `${clanPath}/events/${cfg.event.id}` : null, focus ? { eventId: focus.eventId, tiles: cfg.panel?.tiles ?? [] } : null) : null,
    notice,
    discover: notice ? null : discover,
  };
  const page = open ? eventUi(data, open) : null;
  if (page) return { ui: page };
  if (open) {
    // The page asked for is gone (its event just ended): the plain home, with what only it loads.
    data.ownClan = slug ? await ownClanCard(request, slug).catch(() => null) : null;
    data.notice = viewer ? await panelNoticeFor(viewer.userId).catch(() => null) : null;
    data.discover = viewer && !data.notice ? await discoverTipFor(viewer.userId, now) : null;
  }
  return { ui: homeUi(data) };
}

/** At most this many pin ids are read from one request. */
const MAX_PIN_IDS = 50;
const pinsOf = (a: Args): number[] => (a.track === '1' ? (a.pins ?? '').split(',').map(Number).filter((n) => Number.isInteger(n) && n > 0).slice(0, MAX_PIN_IDS) : []);

/**
 * Every pinned tile with its name, board and count. The addressed board's come from the config's
 * panel tiles; pins on the character's other live boards are looked up, but only within the boards
 * the config itself names, so a pin id can't read any other event's tiles.
 */
export async function pinRowsFor(pins: number[], cfg: { event?: { id: number } | null; panel?: { tiles?: PanelTile[] }; boards?: { eventId: number; name: string }[] }): Promise<PinRow[]> {
  if (!pins.length) return [];
  const here = cfg.event?.id ?? 0;
  const known = new Map((cfg.panel?.tiles ?? []).map((t) => [t.tileId, t]));
  const rows: PinRow[] = [];
  const rest: number[] = [];
  for (const id of pins) {
    const t = known.get(id);
    if (t) rows.push({ tileId: id, label: t.label, eventId: here, board: null, cur: t.current, goal: t.goal, done: t.complete });
    else rest.push(id);
  }
  const names = new Map((cfg.boards ?? []).map((b) => [b.eventId, b.name]));
  if (here) names.set(here, names.get(here) ?? '');
  if (rest.length && names.size) {
    // clan-scope: global -- limited to the boards this caller's own config lists.
    const [found, evs] = await Promise.all([
      db.select().from(tiles).where(and(inArray(tiles.id, rest), inArray(tiles.eventId, [...names.keys()]), isNull(tiles.parentTileId))),
      db.select({ id: events.id, rules: events.rules, tilesRevealed: events.tilesRevealed }).from(events).where(inArray(events.id, [...names.keys()])),
    ]);
    // Only what the board itself shows this viewer: revealed boards, tiles past the reveal rules (no hidden missions).
    const shown = revealedTileIds(found, evs);
    for (const f of found) {
      if (!shown.has(f.id)) continue;
      rows.push({ tileId: f.id, label: f.label, eventId: f.eventId, board: f.eventId === here ? null : names.get(f.eventId) ?? null, cur: null, goal: null, done: false });
    }
  }
  const order = new Map(pins.map((id, i) => [id, i]));
  return rows.sort((x, y) => order.get(x.tileId)! - order.get(y.tileId)!);
}

/** Each ranked team (or one-person team's player) gets its places climbed since the day began. */
function withMoves(roster: { teams?: RosterTeamOut[]; players?: RosterPersonOut[]; window?: StandingsWindow<RosterTeamOut | RosterPersonOut> | null }, before: Map<number, number>) {
  const mark = (r: RosterTeamOut | RosterPersonOut) => {
    const id = 'teamId' in r ? r.teamId : null;
    if (id != null) r.move = rankMove(before.get(id), r.rank);
  };
  roster.teams?.forEach(mark);
  roster.players?.forEach(mark);
  for (const p of roster.window?.parts ?? []) if (p.kind === 'rows') p.rows.forEach(mark);
}

/** The clan's events in the next fortnight, with the caller's own "going" marked. */
async function clanEventsFor(request: Request, slug: string): Promise<ClanEventView[]> {
  const clan = await visibleClan(request, slug);
  if (!clan) return [];
  const user = await verifyPluginTokenUser(request);
  return listClanEvents(clan.id, { userId: user?.userId ?? null, withinDays: 14 });
}

/** "I'm going" from the panel: a member of the event's clan (a seat or a staff grant), signed in to the plugin. */
async function clanEventGoingAct(request: Request, a: Args): Promise<View> {
  // A post carries no ?clan=; the answer is the Clan tab of the clan the button was drawn for.
  const url = new URL(request.url);
  url.search = new URLSearchParams({ clan: a.clan ?? '' }).toString();
  const asGet = new Request(url, { headers: request.headers });
  const back = () => homeView(asGet, { clan: a.clan ?? '', open: a.open ?? '' });
  const user = await verifyPluginTokenUser(request);
  const clan = await visibleClan(request, a.clan ?? '');
  if (!user || !clan) return message('Sign in to the plugin to say you’re going.');
  const playerId = await viewerPlayerId(request);
  const member = await canSeeClan({ clanId: clan.id, visibility: 'private', playerId, userId: user.userId });
  if (!member) return message('Only members of this clan can say they’re going.');
  if (!(await rateLimit(request, `plugin-clan-event-going:${user.userId}`, { limit: 20, windowMs: 60_000 })).ok) {
    // Redraw as it was, with one line saying why the tap did nothing.
    const v = await back();
    return { ui: col([text('Too many taps — give it a minute.', 'error', { wrap: true }), gap(4), v.ui]) };
  }
  const r = await setGoing(clan.id, Number(a.id), { userId: user.userId, playerId: playerId ?? null, displayName: null }, a.going === '1');
  return r.ok ? back() : message(r.error);
}

/** The clan's open polls, with the caller's own vote marked. */
async function pollsFor(request: Request, slug: string): Promise<HomeData['polls']> {
  const clan = await visibleClan(request, slug);
  return clan ? openPollsFor(clan.id, (await viewerPlayerId(request)) ?? null) : undefined;
}

/** A vote pressed in the panel: the same vote as on the site or in Discord. Members of the poll's clan only. */
async function pollVoteAct(request: Request, a: Args): Promise<View> {
  const url = new URL(request.url);
  url.search = new URLSearchParams({ clan: a.clan ?? '' }).toString();
  const back = async (say?: string) => {
    const v = await homeView(new Request(url, { headers: request.headers }), { clan: a.clan ?? '' });
    return say ? { ui: col([text(say, 'error', { wrap: true }), gap(4), v.ui]) } : v;
  };
  const [clan, playerId] = await Promise.all([visibleClan(request, a.clan ?? ''), viewerPlayerId(request)]);
  if (!clan || playerId == null) return message('Sign in to the plugin to vote.');
  if (!(await isClanMemberPlayer(clan.id, playerId))) return message(`Only ${clan.name} members can vote.`);
  if (!(await rateLimit(request, `plugin-poll-vote:${playerId}`, { limit: 30, windowMs: 60_000 })).ok) return back('Too many votes at once. Give it a minute.');
  const id = Number(a.poll);
  const poll = Number.isInteger(id) ? await db.query.clanPolls.findFirst({ where: and(eq(clanPolls.id, id), eq(clanPolls.clanId, clan.id)) }) : null;
  if (!poll || poll.status !== 'open' || (poll.closesAt && Date.parse(poll.closesAt) <= Date.now())) return back('This poll has closed.');
  const mine = await votesOf(poll, await voterKeysOf({ playerId }));
  return (await setSiteVote(poll, playerId, pressVote(mine, a.option ?? '', poll.multi))) ? back() : back('This poll has closed.');
}

/** Your clan's card under its events; the same answer for a few minutes, the clan doesn't change by the second. */
async function ownClanCard(request: Request, slug: string): Promise<Node | null> {
  const clan = await visibleClan(request, slug);
  if (!clan) return null;
  return clanCardUi(await ttlMemo(`plugin-ui-clan-card:${clan.id}`, () => loadClanCard(clan), 5 * 60_000), false, hasFeedTab(request), hasTabLinks(request), hasPanelImages(request), hasTenureGlyphs(request));
}

/** Supporters' names in a finished view get their flair: one lookup for every name it shows. */
async function flaired(view: View | null, glyphs: boolean): Promise<View | null> {
  if (!view) return view;
  const names = namesIn(view.ui);
  // Each name in its owner's own colours (a Champion's preset, a Patron's custom stops).
  const inks = names.length ? await supporterInksForRsns(names).catch(() => new Map<string, SupporterInk>()) : new Map<string, SupporterInk>();
  applyFlair(view.ui, (name) => {
    const ink = inks.get(normalizeRsn(name));
    if (!ink) return null;
    // A plugin that can't draw the tenure shapes gets the plain star it always had.
    const worn = inkForSurface(ink, 'dark') as ReturnType<typeof inkForSurface<SupporterInk>> & { glyph?: TenureGlyph };
    return glyphs ? worn : { ...worn, glyph: undefined };
  });
  return view;
}

/** Clanmates react; in the lab clan, so does staff testing it. */
async function canReactIn(request: Request, userId: number, clan: { id: number; slug: string }): Promise<boolean> {
  if (await isClanMember(userId, clan.id)) return true;
  return clan.slug === LAB_CLAN_SLUG && (await pluginStaff(request));
}

/** The clan's Recent drops with their reactions: never cached, the counts are the point. */
async function momentsView(request: Request, a: Args, note?: string): Promise<View> {
  const clan = await visibleClan(request, a.slug ?? '');
  if (!clan) return message('That clan isn’t listed on Anvil.');
  const n = Math.min(FEED_MAX, Math.max(FEED_STEP, positive(a.n) ?? FEED_STEP));
  const viewer = await verifyPluginTokenUser(request);
  const rows = withoutPetDoubles((await momentsForClan(clan.id, n + 12)).filter((m) => FEED_KINDS.has(m.kind)));
  const shown = rows.slice(0, n);
  const [summaries, supporter, member] = await Promise.all([
    reactionSummaries(shown.map((m) => m.id), viewer?.userId ?? null),
    viewer ? supporterForUser(viewer.userId) : Promise.resolve(null),
    viewer ? canReactIn(request, viewer.userId, clan) : Promise.resolve(false),
  ]);
  const items: FeedItem[] = shown.map((m) => ({
    id: m.id,
    rsn: m.rsn,
    label: momentLabel(m),
    itemId: m.itemId,
    kind: m.kind,
    at: m.occurredAt,
    ...(summaries.get(m.id) ?? NO_REACTIONS),
  }));
  const feed = momentsFeedUi(items, { slug: clan.slug, n, more: rows.length > n, canGold: !!supporter, canReact: member });
  return { ui: note ? col([text(note, 'error', { wrap: true }), gap(4), feed]) : feed };
}

async function reactAct(request: Request, a: Args): Promise<View> {
  const viewer = await verifyPluginTokenUser(request);
  const clan = await visibleClan(request, a.slug ?? '');
  const id = positive(a.id);
  // The old Recent drops list: its drops take a GZ or a gold one, never a death's Sad / Sit.
  const kind = (['gz', 'gold'] as const).find((k) => k === a.kind);
  if (!viewer || !clan || !id || !kind) return momentsView(request, a, 'Couldn’t react to that.');
  const rl = await rateLimit(request, `plugin-react:${viewer.userId}`, { limit: 40, windowMs: 60_000 });
  if (!rl.ok) return momentsView(request, a, 'Slow down a little — try again in a minute.');
  if (!(await canReactIn(request, viewer.userId, clan))) return momentsView(request, a, 'Only clanmates can GZ these drops.');
  if (kind === 'gold' && !(await supporterForUser(viewer.userId))) {
    return momentsView(request, a, 'Gold GZs are an Anvil Supporter reaction.');
  }
  if (!(await momentInClan(id, clan.id))) return momentsView(request, a, 'That drop isn’t in this clan’s feed.');
  await toggleReaction(id, viewer.userId, kind);
  emitReactionRows(id, viewer.userId);
  return momentsView(request, a);
}

/**
 * A reaction from a live Feed row: the plugin has already flipped it on screen, so the answer is just
 * whether it stuck (an error line) — nothing is redrawn. A clan's row (`slug`) takes a GZ, or a
 * death's Sad / Sit, from a clanmate; a board's death (`e`) takes Sad / Sit from anyone playing on it.
 */
async function reactRowAct(request: Request, a: Args): Promise<View> {
  const viewer = await verifyPluginTokenUser(request);
  const id = positive(a.id);
  const eventId = a.e ? positive(a.e) : null;
  const clan = a.e ? null : await visibleClan(request, a.slug ?? '');
  if (!viewer || !id || !(eventId || clan)) return { ui: text(REACT_ERRORS.bad, 'error') };
  const rl = await rateLimit(request, `plugin-react:${viewer.userId}`, { limit: 40, windowMs: 60_000 });
  if (!rl.ok) return { ui: text('Slow down a little.', 'error') };
  // The rule is shared with the site's reactions (lib/reactionAccess), so the two can't drift.
  const verdict = eventId
    ? await checkReaction(viewer.userId, { eventId }, id, a.kind, { seat: chatCharacter(request) })
    : await checkReaction(viewer.userId, { clanId: clan!.id }, id, a.kind, {
        labStaff: clan!.slug === LAB_CLAN_SLUG && (await pluginStaff(request)),
      });
  if (!verdict.ok) return { ui: text(verdict.error, 'error') };
  await toggleReaction(id, viewer.userId, verdict.kind);
  // Everyone else's open Feed (and this person's other clients) follows live.
  emitReactionRows(id, viewer.userId);
  return { ui: gap(0) };
}

export async function pluginView(request: Request, v: string, a: Args): Promise<View | null> {
  return flaired(await viewFor(request, v, a), hasTenureGlyphs(request));
}

async function viewFor(request: Request, v: string, a: Args): Promise<View | null> {
  switch (v) {
    case 'player':
      // Nothing typed: the pre-search players list.
      return (a.rsn ?? '').trim() ? playerView(request, (a.rsn ?? '').trim()) : lookupPlayersView(request, a);
    case 'lookup-home':
      return lookupHomeView(request, a);
    case 'you':
      return youView(await asLauncherCharacter(request));
    case 'cas':
      return casView(request, a);
    case 'clog-page':
      return clogPageView(request, a);
    case 'compare':
      return compareView(request, (a.rsn ?? '').trim());
    case 'clan':
      return clanView(request, a);
    case 'clan-compare':
      return clanCompareView(request, a);
    case 'clans':
      return clansView(request, a.q ?? '');
    case 'goals':
      return goalsView(request);
    case 'h2h':
      return h2hView(request);
    case 'goal-new':
      return goalFormView(request, a.kind ?? 'skill');
    case 'board':
      return boardView(request, a);
    case 'teams':
      return teamsView(request, a);
    case 'proofs':
      return proofsView(request, a);
    case TILE_PROGRESS_VIEW:
      return tileProgressView(request, a);
    case 'home':
      return homeView(request, a);
    case 'moments':
      return momentsView(request, a);
    case 'feed':
      return feedView(request, a);
    case 'event-signup':
      return bingoSignupForm(request, a);
    case 'clan-event-signup':
      return clanEventForm(request, a);
    // Guides (pluginUi/guidesView): the Lookup tab's Guides half, one guide, the You tab's route card.
    case 'guides':
      return guidesSearchView(request, a);
    case 'guide':
      return guidePanelView(request, a);
    case 'guide-next':
      return guideNextView(request, a);
    // The pre-trip check (pluginUi/tripView): loaded when the bank closes in a trip region.
    case 'trip':
      return tripView(request, a);
    case 'rec':
      return recView(request, a);
    default:
      return null;
  }
}

/** An action from the panel: `args` as the view gave them, `fields` from its inputs. */
export async function pluginAct(request: Request, act: string, args: Args, fields: Args): Promise<View | null> {
  return flaired(await actFor(request, act, args, fields), hasTenureGlyphs(request));
}

async function actFor(request: Request, act: string, args: Args, fields: Args): Promise<View | null> {
  // The one thing a character that isn't this login's may do: ask for it (and run its XP check).
  if (act === 'ownership-claim' || act === 'ownership-check') return ownershipClaimAct(request, act, args);
  // Every other action is refused for somebody else's character (lib/pluginForeign) — even the ones
  // that are the login's own (a reaction, "I'm going", chat), so nothing is done while on it.
  const foreign = await pluginCharacterRefusal(request, { allowUnclaimed: true }).catch(() => null);
  if (foreign) return message(foreign.error);
  if (act === 'claim' || act === 'unclaim') return claimAct(request, act, args, fields.note);
  if (act === 'race-pick') return racePickAct(request, args);
  if (act === 'race-lifeline') return raceLifelineAct(request, args);
  if (act === 'proof-delete') return proofDeleteAct(request, args, fields.note);
  if (act === 'clan-event-going') return clanEventGoingAct(request, args);
  if (act === 'poll-vote') return pollVoteAct(request, args);
  // Signing up from the panel (lib/pluginUi/signupPanel): the site's own writes, then the page again.
  if (act === 'event-signup') return bingoSignupAct(request, args, fields, homeView);
  if (act === 'event-withdraw') return bingoWithdrawAct(request, args, homeView);
  if (act === 'clan-event-signup') return clanEventSignupAct(request, args, fields, homeView);
  if (act === 'weekly-opt') return weeklyOptAct(request, args, homeView);
  if (act === 'react') return reactAct(request, args);
  if (act === 'react-row') return reactRowAct(request, args);
  if (act === 'h2h-accept' || act === 'h2h-decline') return h2hAct(request, act, args);
  if (act === 'rec.set') return recSetAct(request, args);
  if (act.startsWith('guide')) {
    const g = await guideAct(request, act, args, fields);
    if (g) return g;
  }
  if (act.startsWith('trip-')) {
    const t = await tripAct(request, act, args, fields);
    if (t) return t;
  }
  if (act === 'notice-hide') {
    // Hide a "From Anvil" card on this login, then the home list again (lib/notices).
    const viewer = await verifyPluginTokenUser(request).catch(() => null);
    const id = Number(args.id);
    if (viewer && Number.isInteger(id) && id > 0) await hidePanelNotice(viewer.userId, id).catch(() => {});
    return homeView(request, { clan: args.clan ?? '', ...(args.chosen === '1' ? { chosen: '1' } : {}) });
  }
  if (act === 'discover-hide' || act === 'discover-next' || act === 'discover-off') {
    // The Discover card (lib/discover): hide this tip, show another, or no more tips. Then the home page again.
    const viewer = await verifyPluginTokenUser(request).catch(() => null);
    if (viewer) {
      const rl = await rateLimit(request, `plugin-discover:${viewer.userId}`, { limit: 30, windowMs: 60_000 });
      if (rl.ok) {
        if (act === 'discover-hide') await hideDiscoverTip(viewer.userId, String(args.key ?? '')).catch(() => {});
        else if (act === 'discover-next') await nextDiscoverTip(viewer.userId).catch(() => {});
        else await setDiscoverPrefs(viewer.userId, { off: true }).catch(() => {});
      }
    }
    return homeView(request, { clan: args.clan ?? '', ...(args.chosen === '1' ? { chosen: '1' } : {}) });
  }
  const chat = await chatAct(request, act, args, fields);
  if (chat) return chat;
  if (act !== 'goal-add' && act !== 'goal-remove') return null;
  const owner = await ownedAccount(request);
  if (!owner) return { ui: goalsUi([], NOT_YOURS) };
  const rl = await rateLimit(request, `plugin-goals:${owner.userId}`, { limit: 30, windowMs: 60_000 });
  if (!rl.ok) return goalsView(request, 'Too many changes — give it a minute.');

  if (act === 'goal-remove') {
    const id = Number(args.id);
    if (Number.isInteger(id) && id > 0) await deleteGoal(owner.accountId, id);
    return goalsView(request);
  }
  // The form's fields, or a "Closest to you" row, which carries the whole goal itself.
  const target = Number(args.target ?? fields.target);
  const refused = await saveGoal(owner.accountId, {
    kind: args.kind,
    metric: args.metric ?? fields.metric,
    target: args.kind === 'clog' ? 0 : target,
    dueOn: args.metric ? null : dueOnFrom(fields.due ?? ''),
  });
  return goalsView(request, refused);
}
