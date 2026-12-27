// What the slash commands actually answer.
//
// lib/discordInteractions owns the protocol (signatures, payload shapes, response envelopes) and
// lib/discordContext owns "which clan, which board, who else is in it". This module is the part a
// clan actually experiences: four read-only commands that put the board in the chat window.
//
// Design rules, learned from the notification embeds:
//   - Every answer is EPHEMERAL. Someone checking their own standing shouldn't spam the channel,
//     so the answer comes back private with a Share button under it — one click to post it. There
//     is no `share` option: Discord has no valueless option, so a flag has to read `share: True`,
//     and a button is both fewer keystrokes and visible to people who never knew the option existed.
//   - Every answer is in the reader's language. A PRIVATE answer follows the member's own Discord
//     locale; a SHARED one follows the server's, because the channel reads it and not the sharer.
//   - Every answer carries the same provenance subtext (lib/discordContext contextLine) naming the
//     clan and the board, because one bot serves many clans and a screenshot has no other context.
//   - Every answer goes through stampBrand, so these look like the rest of Anvil's posts.
//   - Nothing here writes. A read command that can't hurt anything can be answered without asking
//     what the invoker's site role is — the board is already visible to every member on the web.
//     Unrevealed boards are the one exception and stay hidden here too.

import { handlePollButton } from '@/lib/clanPollsDb';
import { handleRolePanelComponent } from '@/lib/rolePanelsDb';
import { handlePointsCommand, handleSplitButton, SPLIT_WITH_OPTIONS } from '@/lib/discordPointsCommands';
import { publicRaceLabels } from '@/lib/raceHideAheadDb';
import { activityOn, isLaunchButton, launchRow, parseScreen, rememberScreen } from '@/lib/discordActivity';
import { getSetting } from '@/lib/settings';
import { after } from 'next/server';
import { anvilContext, ownCharacters, searchPublicPlayers } from '@/lib/discordPublicStats';
import { COMMANDS_OFF_KEY, parseCommandsOff } from '@/lib/discordCommandToggles';
import { db } from '@/db';
import { events, teams, tiles, completions, clanRoster, eventSignups, eventParticipants } from '@/db/schema';
import { eventBoardTiles } from '@/lib/comboSql';
import { and, desc, eq, inArray, isNull, or } from 'drizzle-orm';
import { getTeamStandings, type TeamStanding } from '@/lib/statStandings';
import { clanMarkUrl } from '@/lib/clanMarkUrl';
import {
  parseEventRules,
  hasRevealPolicy,
  visibleTiles,
  boardTiles,
  missionTiles,
  nextRevealAt,
  nextMissionAt,
} from '@/lib/eventRules';
import { signupWindowState } from '@/lib/signup';
import { formatGp } from '@/lib/adminEventsFormat';
import { loadRulesFacts } from '@/lib/eventRulebook';
import { buildRulesEmbeds, feeAmountText } from '@/lib/rulesMechanics';
import { eventShapeBadge } from '@/lib/utils';
import {
  EMBED_COLOR,
  LIMIT,
  clamp,
  code,
  field,
  statField,
  teamColorToDecimal,
  type DiscordEmbed,
} from '@/lib/discordEmbeds';
import {
  getClanContext,
  resolveForeignClan,
  pickEvent,
  listLiveEvents,
  loadEvent,
  getCrossClanContext,
  contextLine,
  resolveInvoker,
  resolveRosterPlayer,
  searchRosterPlayers,
  checkGuild,
  type ClanContext,
  type EventContext,
  type CrossClanContext,
} from '@/lib/discordContext';
import {
  CLAN_COMMANDS,
  CLAN_WRITE_SUBS,
  suggestClogPages,
  activeWeeklies,
  weeklyCard,
  type Competition,
  type ClanCommand,
  type ClanCommandCtx,
} from '@/lib/discordClanCommands';
import { COMMAND_NAME, EVENTS_COMMAND, SETUP_TOPICS, SUBCOMMAND_ORDER } from '@/lib/discordCommandDefs';
import {
  BOARD_VIEWS,
  defaultView,
  endsInWords,
  eventKey,
  orderActive,
  parseEventKey,
  parseEventsComponent,
  pickRow,
  shareEventId,
  suggestActive,
  viewRows,
  type ActiveItem,
  type ActiveKind,
} from '@/lib/discordEventsPick';
import { weeklyBadge } from '@/lib/weeklyStage';
import { parseStamp } from '@/lib/dbTime';
import { weeklyCompetitions } from '@/db/schema';
import {
  answerInTime,
  isBotDm,
  embedReply,
  textReply,
  invokerId,
  invokerName,
  readSubcommand,
  readFocusedOption,
  autocompleteReply,
  shareRow,
  CALLBACK_TYPE,
  type ActionRow,
  type Interaction,
  type InteractionResponse,
} from '@/lib/discordInteractions';
import { suggestGameGuides } from '@/lib/discordGameGuides';
import { fmt, plural, getDiscordDict, resolveLocale, findDiscordLocale, type DiscordDict } from '@/lib/discordI18n';
import { standingsHidden, standingsHiddenFor } from '@/lib/standingsVisibility';

// ── Shared embed furniture ──────────────────────────────────────────────────────────────────────

/** The author line: whose Anvil answered. Links to the clan's site when it has a public URL, and
 *  wears the clan's mark (its logo, else the monogram /api/og/crest draws; by slug, since a clan
 *  on the shared domain has no host of its own) — the clan's mark on top,
 *  the Anvil mark in the footer. */
function authorOf(clan: ClanContext): DiscordEmbed['author'] {
  return {
    name: clamp(clan.name, LIMIT.author),
    url: clan.origin ?? undefined,
    icon_url: clan.origin ? clanMarkUrl(clan.origin, clan.slug, clan.logoUrl) : undefined,
  };
}

function eventUrl(clan: ClanContext, eventId: number): string | undefined {
  return clan.origin ? `${clan.origin}/events/${eventId}` : undefined;
}

/** "in 3 days" / "2 days left" — Discord's own relative timestamp, so it ticks in every timezone. */
function relativeTs(iso: string | null): string | null {
  if (!iso) return null;
  const ms = Date.parse(iso);
  if (Number.isNaN(ms)) return null;
  return `<t:${Math.floor(ms / 1000)}:R>`;
}

/** The medal column on a standings table. */
function placeMark(index: number): string {
  return ['🥇', '🥈', '🥉'][index] ?? `${index + 1}.`;
}

/**
 * A standings block as one description body rather than a field per team: Discord caps embeds at 25
 * fields and renders 8 teams of fields as an unreadable grid, where a monospaced list stays a table.
 *
 * `visitingTeamIds` marks teams carrying players from other clans — the cross-clan tell that a
 * leaderboard otherwise hides completely.
 */
function standingsBody(
  t: DiscordDict,
  standings: TeamStanding[],
  cross: CrossClanContext,
  highlightTeamId?: number | null,
): string {
  if (standings.length === 0) return t.common.noTeams;
  const lines = standings.slice(0, 15).map((s, i) => {
    const visiting = cross.visitingTeamIds.has(s.teamId) ? ' 🤝' : '';
    const mine = highlightTeamId === s.teamId ? ' ←' : '';
    // The percentage is BOARD progress, so a team carrying mission bonus shows a score ahead of its
    // percentage. Naming the bonus is what stops that reading as a bug.
    const bonus = s.bonusScore > 0 ? ` ⚡+${s.bonusScore}` : '';
    return `${placeMark(i)} **${clamp(s.name, 60)}**${visiting} — ${code(`${s.score} ${s.unit}`)}${bonus} · ${s.pct}%${mine}`;
  });
  if (standings.length > 15) lines.push(`-# ${fmt(t.common.moreOnSite, { n: standings.length - 15 })}`);
  return lines.join('\n');
}

/** The legend for the ⚡ marker, only when a mission has actually scored for someone. */
function bonusNote(t: DiscordDict, standings: TeamStanding[]): string | null {
  if (!standings.some((s) => s.bonusScore > 0)) return null;
  return t.common.bonusLegend;
}

/** The legend for the 🤝 marker, only when something actually carries it. */
function crossClanNote(t: DiscordDict, cross: CrossClanContext): string | null {
  if (!cross.shared) return null;
  if (cross.visitingTeamNames.length) {
    const names = cross.visitingTeamNames.map((n) => `**${clamp(n, 40)}**`).join(', ');
    return fmt(
      cross.visitingTeamNames.length === 1 ? t.common.visitingClansOne : t.common.visitingClansMany,
      { names },
    );
  }
  return plural(cross.visitingPlayers, t.common.visitingPlayersOne, t.common.visitingPlayersMany);
}

/**
 * The board's shape, in the same words the site and the admin list use: "5×5", "Leagues of 261",
 * "Race of 40". Hand-rolling this said "261×261" for a Leagues board, because `boardSize` is a SIDE
 * on a square grid and a tile COUNT everywhere else — the exact distinction eventShapeBadge exists
 * to encode. Reuse it rather than re-derive it.
 */
function shapeLabel(event: EventContext): string {
  return eventShapeBadge(event.format, event.scoringMode, event.boardSize, event.rules, event.boardCols);
}

// ── Hidden standings ────────────────────────────────────────────────────────────────────────────
//
// Discord can't prove who is staff (see `team` below), so while a board's standings are hidden
// (lib/standingsVisibility) every answer is the member's answer: no leaderboard, no ranks, no other
// team's card, and the invoker's own team only privately — the Share button would put it in a
// shared channel, which is exactly where the curtain is meant to hold.

/** The notice line for a hidden board, or null when its standings are public. */
function curtainLine(t: DiscordDict, event: EventContext): string | null {
  const scope = standingsHiddenFor(event, null);
  if (!scope.hidden) return null;
  const name = clamp(event.name, 80);
  const ms = scope.revealAt ? Date.parse(scope.revealAt) : NaN;
  // Discord renders <t:…:f> in each reader's own timezone.
  return scope.mode === 'at-date' && Number.isFinite(ms)
    ? fmt(t.standings.hiddenUntil, { event: name, when: `<t:${Math.floor(ms / 1000)}:f>` })
    : fmt(t.standings.hiddenUntilEnd, { event: name });
}

// ── /bingo board ────────────────────────────────────────────────────────────────────────────────

async function boardEmbed(
  t: DiscordDict,
  clan: ClanContext,
  event: EventContext,
  cross: CrossClanContext,
): Promise<DiscordEmbed> {
  const curtain = curtainLine(t, event);
  const [standings, eventRow, allTiles] = await Promise.all([
    curtain ? Promise.resolve([]) : getTeamStandings(event.id, event.scoringMode),
    // clan-scope: global -- takes an entity id whose caller has already settled the clan — the 'one hop, never a copy' rule in lib/eventScope. Every route and page that reaches this is verified scoped.
    db.query.events.findFirst({ where: eq(events.id, event.id), columns: { rules: true } }),
    db
      .select({
        id: tiles.id,
        mission: tiles.mission,
        revealAt: tiles.revealAt,
        revealedAt: tiles.revealedAt,
        closedAt: tiles.closedAt,
      })
      .from(tiles)
      // Board cells only (combo parts — lib/combo — aren't tiles).
      .where(eventBoardTiles(event.id)),
  ]);

  // Count what a MEMBER can see, matching the denominator the standings percentages use: never the
  // hidden mission pool (announcing those is the whole mechanic), and on a drip-feed board only the
  // tiles actually drawn so far — otherwise "3/50" quietly tells everyone how long the board is.
  const rules = parseEventRules(eventRow?.rules);
  const countable = hasRevealPolicy(rules) ? visibleTiles(rules, allTiles) : boardTiles(allTiles);
  const tileIds = countable.map((t) => t.id);
  const doneRows = tileIds.length
    ? await db.select({ tileId: completions.tileId }).from(completions).where(inArray(completions.tileId, tileIds))
    : [];
  const distinctDone = new Set(doneRows.map((r) => r.tileId)).size;

  const when =
    event.phase === 'upcoming'
      ? relativeTs(event.startDate)
      : event.phase === 'running'
        ? relativeTs(event.endDate)
        : null;

  const body: string[] = [];
  if (event.phase === 'upcoming' && when) body.push(fmt(t.board.starts, { when }));
  else if (event.phase === 'running' && when) body.push(fmt(t.board.ends, { when }));
  else if (event.phase === 'ended') body.push(t.board.finished);
  else if (event.phase === 'draft') body.push(t.board.notScheduled);

  if (!event.tilesRevealed) body.push(t.board.hidden);
  if (curtain) body.push('', curtain);
  if (standings.length) body.push('', standingsBody(t, standings, cross));
  const bonus = bonusNote(t, standings);
  if (bonus) body.push('', `-# ${bonus}`);
  const note = crossClanNote(t, cross);
  if (note) body.push('', note);
  body.push('', contextLine(clan, event, cross, t));

  return {
    title: clamp(fmt(t.board.title, { event: event.name }), LIMIT.title),
    url: eventUrl(clan, event.id),
    description: clamp(body.join('\n'), LIMIT.description),
    color: event.phase === 'running' ? EMBED_COLOR.green : event.phase === 'ended' ? EMBED_COLOR.blue : EMBED_COLOR.gold,
    author: authorOf(clan),
    fields: [
      field(t.common.fieldFormat, shapeLabel(event)),
      statField(t.common.fieldTeams, event.teamCount),
      statField(t.common.fieldPlayers, event.playerCount),
      // Tile progress is meaningless before a reveal, and stating it would leak the board's size.
      // Board-wide claims are progress, so the curtain holds this back too.
      ...(event.tilesRevealed && !curtain
        ? [statField(t.common.fieldTilesDone, `${distinctDone}/${countable.length}`)]
        : []),
    ],
  };
}

// ── /bingo leaderboard ──────────────────────────────────────────────────────────────────────────

async function leaderboardEmbed(
  t: DiscordDict,
  clan: ClanContext,
  event: EventContext,
  cross: CrossClanContext,
  myTeamId: number | null,
): Promise<DiscordEmbed> {
  const standings = await getTeamStandings(event.id, event.scoringMode);
  const body: string[] = [standingsBody(t, standings, cross, myTeamId)];
  const bonus = bonusNote(t, standings);
  if (bonus) body.push('', `-# ${bonus}`);
  const note = crossClanNote(t, cross);
  if (note) body.push('', note);
  body.push('', contextLine(clan, event, cross, t));

  const leader = standings[0];
  return {
    title: clamp(fmt(t.leaderboard.title, { event: event.name }), LIMIT.title),
    url: eventUrl(clan, event.id),
    description: clamp(body.join('\n'), LIMIT.description),
    // The leader's colour, so the embed's spine matches who's winning.
    color: leader ? teamColorToDecimal(leader.color) : EMBED_COLOR.gold,
    author: authorOf(clan),
  };
}

// ── Multiple live boards ──────────────────────────────────────────────────────────────────────────
//
// A clan can run several bingos at once. Rather than silently pick one — which is how a member ends
// up reading the wrong board's standings — /bingo board and /bingo leaderboard list every RUNNING
// board when there is more than one, one compact block each. The single-board case keeps its full
// embed; this only takes over when it has to.

/** One compact block per live board: shape, when it ends, teams, and who's leading it. */
async function liveBoardsEmbed(t: DiscordDict, clan: ClanContext, events_: EventContext[]): Promise<DiscordEmbed> {
  const blocks = await Promise.all(
    events_.map(async (e) => {
      const curtain = curtainLine(t, e);
      const standings = curtain ? [] : await getTeamStandings(e.id, e.scoringMode);
      const leader = standings[0];
      const meta: string[] = [];
      const ends = relativeTs(e.endDate);
      if (ends) meta.push(fmt(t.board.ends, { when: ends }));
      meta.push(plural(e.teamCount, t.multi.teamsOne, t.multi.teamsMany));
      if (leader) meta.push(fmt(t.multi.leader, { team: clamp(leader.name, 30), score: `${leader.score} ${leader.unit}` }));
      const head = `**${clamp(e.name, 60)}** — ${shapeLabel(e)}`;
      return `${head}\n-# ${meta.join(' · ')}${curtain ? `\n${curtain}` : ''}`;
    }),
  );
  const body = [fmt(t.multi.liveIntro, { n: events_.length }), '', blocks.join('\n\n'), '', `-# ${clamp(clan.name, 80)}`];
  return {
    title: t.multi.liveTitle,
    url: clan.origin ? `${clan.origin}/events` : undefined,
    description: clamp(body.join('\n'), LIMIT.description),
    color: EMBED_COLOR.green,
    author: authorOf(clan),
  };
}

/** Each live board's top three, stacked — the multi-board answer to /bingo leaderboard. */
async function liveStandingsEmbed(t: DiscordDict, clan: ClanContext, events_: EventContext[]): Promise<DiscordEmbed> {
  const blocks = await Promise.all(
    events_.map(async (e) => {
      const curtain = curtainLine(t, e);
      if (curtain) return [`**${clamp(e.name, 60)}**`, curtain].join('\n');
      const standings = await getTeamStandings(e.id, e.scoringMode);
      const top = standings
        .slice(0, 3)
        .map((s, i) => `${placeMark(i)} ${clamp(s.name, 40)} — ${code(`${s.score} ${s.unit}`)}`);
      return [`**${clamp(e.name, 60)}**`, ...(top.length ? top : [t.common.noTeams])].join('\n');
    }),
  );
  const body = [fmt(t.multi.standingsIntro, { n: events_.length }), '', blocks.join('\n\n'), '', `-# ${clamp(clan.name, 80)}`];
  return {
    title: t.multi.standingsTitle,
    url: clan.origin ? `${clan.origin}/events` : undefined,
    description: clamp(body.join('\n'), LIMIT.description),
    color: EMBED_COLOR.gold,
    author: authorOf(clan),
  };
}

// ── /bingo rules ────────────────────────────────────────────────────────────────────────────────
//
// Mechanics (derived from the board) and the rulebook (the host's prose), built in lib/rulesMechanics
// from facts read in lib/eventRulebook — the same words the event page and the rules post show. On a
// co-hosted board the rulebook is the HOST's, in every clan's Discord.

async function rulesEmbeds(
  t: DiscordDict,
  clan: ClanContext,
  event: EventContext,
  cross: CrossClanContext,
): Promise<DiscordEmbed[]> {
  const facts = await loadRulesFacts(event.id);
  if (!facts) return [];
  return buildRulesEmbeds(t, facts, {
    origin: clan.origin,
    eventUrl: eventUrl(clan, event.id),
    author: authorOf(clan),
    fields: [field(t.common.fieldFormat, shapeLabel(event)), statField(t.common.fieldTeams, event.teamCount)],
    footer: contextLine(clan, event, cross, t),
  });
}

// ── /bingo me ───────────────────────────────────────────────────────────────────────────────────

/**
 * Everything the invoker did on this board. Contributions come from two places that both mean "this
 * person finished it": a completion credited to them directly (stat tiles, solo count tiles) and an
 * approved submission they were credited on. Counting distinct TILES across both keeps a tile that
 * took four drops from reading as four tiles.
 */
async function meEmbed(
  t: DiscordDict,
  clan: ClanContext,
  event: EventContext,
  cross: CrossClanContext,
  memberIds: number[],
  accountIds: number[],
  who: string,
  shared = false,
): Promise<DiscordEmbed> {
  const myPlayers = memberIds.length || accountIds.length
    ? await db
        .select({ id: eventParticipants.id, name: eventParticipants.name, teamId: eventParticipants.teamId })
        .from(eventParticipants)
        .where(and(eq(eventParticipants.eventId, event.id), mineOnBoard(memberIds, accountIds)))
    : [];

  if (myPlayers.length === 0) {
    const lines = [
      shared
        ? fmt(t.me.notEnteredOther, { who, event: clamp(event.name, 100) })
        : fmt(t.me.notEntered, { event: clamp(event.name, 100) }),
    ];
    if (!shared && clan.origin) lines.push(fmt(t.me.notEnteredWhere, { url: clan.origin }));
    lines.push('', contextLine(clan, event, cross, t));
    return {
      title: t.me.notEnteredTitle,
      description: lines.join('\n'),
      color: EMBED_COLOR.blue,
      author: authorOf(clan),
    };
  }

  const playerIds = myPlayers.map((p) => p.id);
  const teamId = myPlayers.find((p) => p.teamId != null)?.teamId ?? null;

  const [team, credited, standings] = await Promise.all([
    teamId ? db.query.teams.findFirst({ where: eq(teams.id, teamId) }) : Promise.resolve(undefined),
    db
      .select({ tileId: completions.tileId, label: tiles.label, at: completions.completedAt })
      .from(completions)
      .innerJoin(tiles, eq(completions.tileId, tiles.id))
      .where(and(eventBoardTiles(event.id), inArray(completions.creditPlayerId, playerIds)))
      .orderBy(desc(completions.completedAt))
      // A race tile another team can't see yet (lib/raceHideAhead) isn't named in a channel.
      .then((rows) => publicRaceLabels(event, rows)),
    getTeamStandings(event.id, event.scoringMode),
  ]);

  // Behind the curtain the invoker still sees their own work, but not where it places them.
  const rank = teamId && !standingsHidden(event) ? standings.findIndex((s) => s.teamId === teamId) + 1 : 0;
  const mine = teamId ? standings.find((s) => s.teamId === teamId) : undefined;

  const body: string[] = [];
  if (team) {
    const name = clamp(team.name, 60);
    body.push(
      rank
        ? fmt(shared ? t.me.onTeamRankedOther : t.me.onTeamRanked, { who, team: name, place: placeMark(rank - 1), total: standings.length })
        : fmt(shared ? t.me.onTeamOther : t.me.onTeam, { who, team: name }),
    );
  } else {
    body.push(shared ? fmt(t.me.noTeamYetOther, { who }) : t.me.noTeamYet);
  }
  if (credited.length && !event.tilesRevealed) {
    // Same gate as the team card: an unrevealed board doesn't name its tiles anywhere, so the count
    // stands in for the list. The field below still shows how many they've finished.
    body.push(
      '',
      shared
        ? fmt(credited.length === 1 ? t.me.finishedHiddenOneOther : t.me.finishedHiddenManyOther, { who, n: credited.length })
        : plural(credited.length, t.me.finishedHiddenOne, t.me.finishedHiddenMany),
    );
  } else if (credited.length) {
    body.push('', shared ? fmt(t.me.finishedHeadingOther, { who }) : t.me.finishedHeading, ...credited.slice(0, 8).map((c) => `• ${clamp(c.label, 70)}`));
    if (credited.length > 8) body.push(`-# ${fmt(t.common.more, { n: credited.length - 8 })}`);
  } else if (event.phase === 'running') {
    body.push('', shared ? fmt(t.me.nothingYetOther, { who }) : t.me.nothingYet);
  }
  body.push('', contextLine(clan, event, cross, t));

  const accountNote =
    myPlayers.length > 1
      ? [field(t.common.fieldAccounts, myPlayers.map((p) => p.name).join(', '), false)]
      : [];

  return {
    title: clamp(fmt(t.me.title, { who, event: event.name }), LIMIT.title),
    url: eventUrl(clan, event.id),
    description: clamp(body.join('\n'), LIMIT.description),
    color: team ? teamColorToDecimal(team.color) : EMBED_COLOR.blue,
    author: authorOf(clan),
    fields: [
      ...(mine ? [statField(t.common.fieldTeamScore, `${mine.score} ${mine.unit}`)] : []),
      statField(shared ? t.common.fieldTilesDone : t.common.fieldYourTiles, credited.length),
      ...accountNote,
    ],
  };
}

// ── /bingo team ─────────────────────────────────────────────────────────────────────────────────

async function teamEmbed(
  t: DiscordDict,
  clan: ClanContext,
  event: EventContext,
  cross: CrossClanContext,
  wanted: string | null,
  fallbackTeamId: number | null,
): Promise<DiscordEmbed> {
  const eventTeams = await db.select().from(teams).where(eq(teams.eventId, event.id));
  if (eventTeams.length === 0) {
    return {
      title: t.team.noTeamsTitle,
      description: `${fmt(t.team.noTeamsBody, { event: clamp(event.name, 100) })}\n\n${contextLine(clan, event, cross, t)}`,
      color: EMBED_COLOR.blue,
      author: authorOf(clan),
    };
  }

  const needle = wanted?.trim().toLowerCase() ?? '';
  const team = needle
    ? (eventTeams.find((t) => t.name.toLowerCase() === needle) ??
      eventTeams.find((t) => t.name.toLowerCase().includes(needle)))
    : (eventTeams.find((t) => t.id === fallbackTeamId) ?? undefined);

  if (!team) {
    return {
      title: t.team.noMatchTitle,
      description: [
        needle
          ? fmt(t.team.noMatch, { event: clamp(event.name, 80), needle: clamp(wanted ?? '', 40) })
          : t.team.noneOfYours,
        '',
        fmt(t.team.teamsList, { names: eventTeams.map((row) => clamp(row.name, 30)).join(' · ') }),
        '',
        contextLine(clan, event, cross, t),
      ].join('\n'),
      color: EMBED_COLOR.amber,
      author: authorOf(clan),
    };
  }

  const [standings, roster, recent] = await Promise.all([
    getTeamStandings(event.id, event.scoringMode),
    // clan-scope: global -- takes an entity id whose caller has already settled the clan — the 'one hop, never a copy' rule in lib/eventScope. Every route and page that reaches this is verified scoped.
    db
      .select({ name: eventParticipants.name, source: clanRoster.source })
      .from(eventParticipants)
      .leftJoin(clanRoster, eq(eventParticipants.clanMemberId, clanRoster.id))
      .where(eq(eventParticipants.teamId, team.id)),
    db
      .select({ tileId: completions.tileId, label: tiles.label, at: completions.completedAt })
      .from(completions)
      .innerJoin(tiles, eq(completions.tileId, tiles.id))
      .where(and(eq(completions.teamId, team.id), isNull(tiles.parentTileId)))
      .orderBy(desc(completions.completedAt))
      .limit(5)
      // A race tile another team can't see yet (lib/raceHideAhead) isn't named in a channel.
      .then((rows) => publicRaceLabels(event, rows)),
  ]);

  const standing = standings.find((s) => s.teamId === team.id);
  // Only ever the invoker's own team behind the curtain (SUBCOMMANDS.team) — its score, not its place.
  const curtained = standingsHidden(event);
  const rank = curtained ? 0 : standings.findIndex((s) => s.teamId === team.id) + 1;

  const body: string[] = [];
  if (standing && !curtained) {
    const bonus = standing.bonusScore > 0 ? fmt(t.team.bonusSuffix, { n: standing.bonusScore }) : '';
    body.push(
      fmt(t.team.standing, {
        place: placeMark(rank - 1),
        total: standings.length,
        score: code(`${standing.score} ${standing.unit}`),
        bonus,
        pct: standing.pct,
      }),
    );
  }
  // Name visiting members individually here: on a team card the roster is short enough that "who is
  // actually from another clan" is the useful answer, where the leaderboard only has room for a mark.
  const visitors = roster.filter((r) => r.source === 'federation');
  if (visitors.length) {
    const names = visitors.map((v) => clamp(v.name, 20)).join(', ');
    body.push(
      '',
      visitors.length === roster.length
        ? fmt(t.team.visitingWholeTeam, { names })
        : plural(visitors.length, t.team.visitingSomeOne, t.team.visitingSomeMany, { names }),
    );
  }
  if (recent.length) {
    body.push('', t.team.recentHeading, ...recent.map((r) => `• ${clamp(r.label, 70)}`));
  }
  body.push('', contextLine(clan, event, cross, t));

  return {
    title: clamp(fmt(t.team.title, { team: team.name }), LIMIT.title),
    url: eventUrl(clan, event.id),
    description: clamp(body.join('\n'), LIMIT.description),
    color: teamColorToDecimal(team.color),
    author: authorOf(clan),
    fields: [
      statField(t.common.fieldRank, rank ? `#${rank}` : '—'),
      statField(t.common.fieldRoster, roster.length),
      ...(standing ? [statField(t.common.fieldScore, `${standing.score} ${standing.unit}`)] : []),
    ],
  };
}

// ── /bingo apply ────────────────────────────────────────────────────────────────────────────────

/**
 * How someone gets into the event, and where they already stand.
 *
 * "Can I still sign up?" has four different answers depending on the clock — not open yet, open,
 * closed, event already started — and they're the four states lib/signup.signupWindowState already
 * distinguishes. Reusing it means Discord and the web sign-up page can't disagree about whether the
 * door is open, which they would within a week of me re-deriving it here.
 */
async function applyEmbed(
  t: DiscordDict,
  clan: ClanContext,
  event: EventContext,
  cross: CrossClanContext,
  memberIds: number[],
  accountIds: number[],
  shared = false,
): Promise<DiscordEmbed> {
  // clan-scope: global -- takes an entity id whose caller has already settled the clan — the 'one hop, never a copy' rule in lib/eventScope. Every route and page that reaches this is verified scoped.
  const row = await db.query.events.findFirst({ where: eq(events.id, event.id) });
  const window = signupWindowState({
    signupOpensAt: row?.signupOpensAt ?? null,
    signupDeadline: row?.signupDeadline ?? null,
    startDate: row?.startDate ?? null,
    signupsEnabled: row?.signupsEnabled,
  });

  // Where THEY stand comes first: someone already approved doesn't need the sign-up pitch. But a
  // SHARED post isn't the asker — it's a "how to get into this event" note for the channel — so it
  // drops the personal status entirely and shows only the event's own sign-up state.
  const personal = !shared;
  const mine = personal && memberIds.length
    ? await db
        .select({ status: eventSignups.status })
        .from(eventSignups)
        .where(and(eq(eventSignups.eventId, event.id), inArray(eventSignups.clanMemberId, memberIds)))
    : [];
  const already = mine[0]?.status ?? null;
  const onTeam = personal && memberIds.length ? await myTeamId(event.id, memberIds, accountIds) : null;

  const body: string[] = [];
  if (onTeam) {
    body.push(t.apply.drafted);
  } else if (already === 'approved') {
    body.push(t.apply.approved);
  } else if (already === 'pending') {
    body.push(t.apply.pending);
  } else if (window.open) {
    body.push(t.apply.open);
  } else {
    body.push(
      window.reason === 'not_open_yet'
        ? t.apply.notOpenYet
        : window.reason === 'event_started'
          ? t.apply.eventStarted
          : t.apply.closed,
    );
  }

  // Only pitch the door when it's actually open and they aren't already through it.
  if (!already && !onTeam && window.open) {
    const deadline = relativeTs(row?.signupDeadline ?? null);
    if (deadline) body.push(fmt(t.apply.closesIn, { when: deadline }));
    // Members and guests can owe different fees; the phrase names both when they do.
    const feeText = row ? feeAmountText(t, row.signupFee, row.guestSignupFee) : null;
    if (feeText) {
      body.push(fmt(row?.feeMode === 'per-account' ? t.apply.feePerAccount : t.apply.fee, { amount: feeText }));
    }
    if (clan.origin) body.push('', fmt(t.apply.signUpAt, { url: `${clan.origin}/events/${event.id}` }));
  } else if (!already && !onTeam && window.reason === 'not_open_yet') {
    const opens = relativeTs(row?.signupOpensAt ?? null);
    if (opens) body.push(fmt(t.apply.opensIn, { when: opens }));
  }

  // The roster gate is the thing that surprises people: signing up needs an account Anvil knows.
  // Personal only — a channel post isn't about the reader's own account.
  if (personal && memberIds.length === 0) {
    body.push(
      '',
      clan.origin ? fmt(t.apply.noAccountUrl, { url: clan.origin }) : t.apply.noAccountNoUrl,
    );
  }

  body.push('', contextLine(clan, event, cross, t));

  return {
    title: clamp(fmt(t.apply.title, { event: event.name }), LIMIT.title),
    url: eventUrl(clan, event.id),
    description: clamp(body.join('\n'), LIMIT.description),
    color: onTeam || already === 'approved' ? EMBED_COLOR.green : window.open ? EMBED_COLOR.gold : EMBED_COLOR.blue,
    author: authorOf(clan),
  };
}

// ── /bingo next ─────────────────────────────────────────────────────────────────────────────────

/**
 * The next thing on the clock. On a drip-feed board that's the next draw; on a board with missions
 * it may be the next mission; otherwise it's the start or the end. Everything here is a Discord
 * relative timestamp, so it ticks by itself in whatever timezone the reader is in — the one thing a
 * static "in about 3 hours" can never do.
 */
async function nextEmbed(
  t: DiscordDict,
  clan: ClanContext,
  event: EventContext,
  cross: CrossClanContext,
): Promise<DiscordEmbed> {
  const [row, allTiles] = await Promise.all([
    // clan-scope: global -- takes an entity id whose caller has already settled the clan — the 'one hop, never a copy' rule in lib/eventScope. Every route and page that reaches this is verified scoped.
    db.query.events.findFirst({ where: eq(events.id, event.id) }),
    db
      .select({ id: tiles.id, mission: tiles.mission, revealAt: tiles.revealAt, revealedAt: tiles.revealedAt, closedAt: tiles.closedAt })
      .from(tiles)
      .where(eventBoardTiles(event.id)),
  ]);
  const rules = parseEventRules(row?.rules);

  const upcoming: { what: string; at: string }[] = [];
  if (event.phase === 'upcoming' && row?.startDate) upcoming.push({ what: t.next.eventStarts, at: row.startDate });
  if (event.phase === 'running' && row?.endDate) upcoming.push({ what: t.next.eventEnds, at: row.endDate });

  const reveal = nextRevealAt({ startDate: row?.startDate ?? null, rules: row?.rules }, rules, allTiles);
  if (reveal) upcoming.push({ what: t.next.nextTile, at: reveal });

  const mission = nextMissionAt({ startDate: row?.startDate ?? null }, rules, allTiles);
  if (mission) upcoming.push({ what: t.next.nextMission, at: mission });

  if (row?.signupDeadline && event.phase === 'upcoming') {
    upcoming.push({ what: t.next.signupsClose, at: row.signupDeadline });
  }

  const body: string[] = [];
  if (upcoming.length === 0) {
    body.push(event.phase === 'ended' ? t.next.nothingEnded : t.next.nothingScheduled);
  } else {
    // Soonest first: "what's next" is a question about the top of this list.
    body.push(
      ...upcoming
        .sort((a, b) => Date.parse(a.at) - Date.parse(b.at))
        .map((u) => `${u.what} — ${relativeTs(u.at)}`),
    );
  }

  // A mission pool that still has entries is worth saying even when its timing is staff's call.
  const hiddenMissions = missionTiles(allTiles).filter((t) => !t.revealedAt).length;
  if (hiddenMissions > 0 && !mission) {
    body.push('', plural(hiddenMissions, t.next.hiddenMissionsOne, t.next.hiddenMissionsMany));
  }

  body.push('', contextLine(clan, event, cross, t));

  return {
    title: clamp(fmt(t.next.title, { event: event.name }), LIMIT.title),
    url: eventUrl(clan, event.id),
    description: clamp(body.join('\n'), LIMIT.description),
    color: EMBED_COLOR.blue,
    author: authorOf(clan),
  };
}

// ── /bingo help ─────────────────────────────────────────────────────────────────────────────────

/**
 * What the bot can answer. Built from SUBCOMMAND_NAMES and the registered descriptions rather than a
 * hand-written list, so a command added to the tree can't be missing from its own help.
 */
function helpEmbed(
  t: DiscordDict,
  clan: ClanContext,
  event: EventContext | null,
  cross: CrossClanContext,
): DiscordEmbed {
  const body = [
    // The command NAMES come from the registered tree so help can't list one that doesn't exist;
    // the blurbs come from the dictionary so they're in the reader's language.
    ...SUBCOMMAND_ORDER.map(
      (name) => `${code(`/${COMMAND_NAME} ${name}`)} — ${t.help.subs[name as keyof typeof t.help.subs] ?? ''}`,
    ),
    '',
    fmt(t.help.privateNote, { share: t.common.shareButton }),
    '',
    contextLine(clan, event, cross, t),
  ];
  return {
    title: t.help.title,
    description: clamp(body.join('\n'), LIMIT.description),
    color: EMBED_COLOR.gold,
    author: authorOf(clan),
  };
}

// ── Dispatcher ──────────────────────────────────────────────────────────────────────────────────

/** The team the invoker plays for on this event, if any — the default subject of `/bingo team`. */
async function myTeamId(eventId: number, memberIds: number[], accountIds: number[] = []): Promise<number | null> {
  if (memberIds.length === 0 && accountIds.length === 0) return null;
  const rows = await db
    .select({ teamId: eventParticipants.teamId })
    .from(eventParticipants)
    .where(and(eq(eventParticipants.eventId, eventId), mineOnBoard(memberIds, accountIds)));
  return rows.find((r) => r.teamId != null)?.teamId ?? null;
}

/**
 * "One of my rows on this board" — by seat OR by account.
 *
 * The seat is where they signed up; the account is the character. A swapped player's row carries a
 * seat this clan may not know, and matching on the seat alone answered "you have not entered" to
 * somebody who was drafted. Returns undefined when both lists are empty, which Drizzle treats as no
 * predicate — so every caller checks for that first.
 */
function mineOnBoard(memberIds: number[], accountIds: number[]) {
  const clauses = [];
  if (memberIds.length) clauses.push(inArray(eventParticipants.clanMemberId, memberIds));
  if (accountIds.length) clauses.push(inArray(eventParticipants.accountId, accountIds));
  return clauses.length > 1 ? or(...clauses) : clauses[0];
}

/** Everything a subcommand needs, resolved once by the dispatcher rather than per handler. */
interface CommandContext {
  t: DiscordDict;
  clan: ClanContext;
  /** The primary board — running first, then upcoming, then most-recently ended. What the detail
   *  subcommands (rules, next, apply, team, me) answer about. */
  event: EventContext;
  cross: CrossClanContext;
  /** Every board RUNNING right now. Two or more and board/leaderboard list them all instead of
   *  answering about `event` alone. */
  liveEvents: EventContext[];
  /** The invoker's linked roster rows on this instance. Empty = they're not on the roster. */
  memberIds: number[];
  /**
   * Their ACCOUNTS, which is what a board is actually keyed by.
   *
   * `memberIds` is seats in THIS clan. On a co-hosted board an admin can point somebody's player row
   * at a seat in their own clan, and that seat is not in this list — so a drafted player asking
   * /bingo in the host's Discord was told they had not entered. The account survives that, because
   * it is the same character either way.
   */
  accountIds: number[];
  /** A Discord id is stored for them here but nothing proves it (lib/discordContext InvokerIdentity):
   *  they are answered as not linked, and told how to link. */
  unconfirmedLink?: boolean;
  /** Their display name, for prose. */
  who: string;
  options: Record<string, string | number | boolean>;
  /** True when the answer is being posted to the CHANNEL (the Share re-run), false/absent when it is
   *  the private ephemeral reply. The personal subcommands (me/apply) speak second-person privately
   *  and switch to naming the sharer when shared, since the channel isn't the asker. */
  shared?: boolean;
}

/**
 * What a subcommand produces: embeds, or one sentence when there's nothing to draw.
 *
 * Handlers deliberately don't build the response envelope. Ephemerality, the share button and the
 * "shared by" line are decided identically for every command, and a handler that assembled its own
 * would be the one that eventually forgets the button.
 */
type SubResult = { embeds: DiscordEmbed[] } | { text: string };

/**
 * The subcommands, as a lookup rather than a switch — so the set Discord advertises
 * (COMMAND_DEFINITIONS) and the set the server answers are the same list of strings, checkable by a
 * test. A command that autocompletes and then fails in front of a member is worse than one that
 * never existed.
 */
const SUBCOMMANDS: Record<string, (ctx: CommandContext) => Promise<SubResult>> = {
  async board({ t, clan, event, cross, liveEvents }) {
    if (liveEvents.length >= 2) return { embeds: [await liveBoardsEmbed(t, clan, liveEvents)] };
    return { embeds: [await boardEmbed(t, clan, event, cross)] };
  },

  async rules({ t, clan, event, cross }) {
    return { embeds: await rulesEmbeds(t, clan, event, cross) };
  },

  async leaderboard({ t, clan, event, cross, liveEvents, memberIds, accountIds }) {
    if (liveEvents.length >= 2) return { embeds: [await liveStandingsEmbed(t, clan, liveEvents)] };
    const curtain = curtainLine(t, event);
    if (curtain) return { text: `${curtain}\n${t.standings.ownTeamOnly}` };
    const teamId = await myTeamId(event.id, memberIds, accountIds);
    return { embeds: [await leaderboardEmbed(t, clan, event, cross, teamId)] };
  },

  async apply({ t, clan, event, cross, memberIds, accountIds, shared }) {
    return { embeds: [await applyEmbed(t, clan, event, cross, memberIds, accountIds, shared)] };
  },

  async next({ t, clan, event, cross }) {
    return { embeds: [await nextEmbed(t, clan, event, cross)] };
  },

  async help({ t, clan, event, cross }) {
    return { embeds: [helpEmbed(t, clan, event, cross)] };
  },

  async me({ t, clan, event, cross, memberIds, accountIds, who, shared }) {
    // Shared = posted to the channel. Your own progress stays yours while the standings are hidden.
    const curtain = shared ? curtainLine(t, event) : null;
    if (curtain) return { text: `${curtain}\n${t.standings.ownTeamOnly}` };
    return { embeds: [await meEmbed(t, clan, event, cross, memberIds, accountIds, who, shared)] };
  },

  async team({ t, clan, event, cross, memberIds, accountIds, unconfirmedLink, options, shared }) {
    // Hidden boards stay hidden. Staff see them on the web; Discord is a member-facing surface with
    // no way to prove a staff role, so it shows what a member would see.
    if (!event.tilesRevealed) return { text: fmt(t.team.hiddenBoard, { event: event.name }) };
    const wanted = typeof options.name === 'string' ? options.name : null;
    const fallback = await myTeamId(event.id, memberIds, accountIds);
    // Hidden standings: your own team, privately. A named team that isn't yours, or a share, is the
    // notice — matching names here would let anyone read every card by guessing.
    const curtain = curtainLine(t, event);
    if (curtain) {
      if (shared) return { text: `${curtain}\n${t.standings.ownTeamOnly}` };
      if (fallback == null) {
        // Not linked (a stored Discord id nothing proves): say how to link, since that is why their
        // own team's card is not shown.
        const link = unconfirmedLink ? `\n${clan.origin ? fmt(t.apply.noAccountUrl, { url: clan.origin }) : t.apply.noAccountNoUrl}` : '';
        return { text: `${curtain}\n${t.standings.notYourTeam}${link}` };
      }
      const own = await db.query.teams.findFirst({ where: eq(teams.id, fallback), columns: { name: true } });
      const needle = wanted?.trim().toLowerCase() ?? '';
      if (needle && !own?.name.toLowerCase().includes(needle)) return { text: `${curtain}\n${t.standings.notYourTeam}` };
      return { embeds: [await teamEmbed(t, clan, event, cross, null, fallback)] };
    }
    return { embeds: [await teamEmbed(t, clan, event, cross, wanted, fallback)] };
  },
};

/** The subcommands this server answers. Asserted against COMMAND_DEFINITIONS in the tests. */
export const SUBCOMMAND_NAMES = Object.keys(SUBCOMMANDS);

// ── Share ───────────────────────────────────────────────────────────────────────────────────────
//
// The button carries everything needed to rebuild the answer, because there is nothing else to
// carry it in: Discord gives a component interaction the custom_id and nothing more, and holding
// server-side state keyed by message id would mean a share that stops working after a redeploy.
// Rebuilding also means a leaderboard shared ten minutes later shows the standings as they are NOW,
// which is what a channel reading it would assume anyway.

const SHARE_PREFIX = 'share:';

/** `share:team:Reds`. Discord caps custom_id at 100 characters, so the argument is clamped. */
export function shareId(sub: string, options: Record<string, string | number | boolean>): string {
  const arg = typeof options.name === 'string' ? options.name.trim() : '';
  return arg ? `${SHARE_PREFIX}${sub}:${arg.slice(0, 80)}` : `${SHARE_PREFIX}${sub}`;
}

/** The inverse. Splits on the first two colons only — a team name may contain its own. */
export function parseShareId(customId: string): { sub: string; options: Record<string, string> } | null {
  if (!customId.startsWith(SHARE_PREFIX)) return null;
  const rest = customId.slice(SHARE_PREFIX.length);
  const cut = rest.indexOf(':');
  if (cut === -1) return { sub: rest, options: {} };
  return { sub: rest.slice(0, cut), options: { name: rest.slice(cut + 1) } };
}

/**
 * Turn a subcommand result into a reply.
 *
 * Private answers get the share button; a shared one doesn't (it is already in the channel, and a
 * second button would just invite a duplicate). A `text` result never gets one either — "no teams
 * yet" is not worth a channel post.
 */
function reply(result: SubResult, opts: { t: DiscordDict; ephemeral: boolean; shareId?: string; sharedBy?: string }): InteractionResponse {
  if ('text' in result) return textReply(result.text, { ephemeral: opts.ephemeral });
  const response = embedReply(result.embeds, {
    ephemeral: opts.ephemeral,
    components: opts.shareId ? [shareRow(opts.t.common.shareButton, opts.shareId)] : undefined,
  });
  if (opts.sharedBy && response.data) {
    response.data.content = fmt(opts.t.common.sharedBy, { who: opts.sharedBy });
  }
  return response;
}

// ── /events ─────────────────────────────────────────────────────────────────────────────────────
//
// One command for everything running: boards (bingo, races, point hunts…) and weekly competitions
// (SOTW, BOTW, efficiency, item hunts, Boss Rush). One thing running opens straight on its card;
// several give a short list and a menu. A board's card has buttons for its other views, which are
// the /bingo subcommands bound to THAT board rather than the clan's primary one. Every pick and view
// rewrites the same private message (UPDATE_MESSAGE); Share posts the open view to the channel.
// Ids, labels and component packing: lib/discordEventsPick.

const plainPlural = (n: number, one: string, many: string) => `${n} ${n === 1 ? one : many}`;

/** What is running in the clan right now, as menu items: boards first, then weeklies ending soonest. */
async function activeItems(clanId: number, nowMs: number = Date.now()): Promise<ActiveItem[]> {
  const [boards, weeklies] = await Promise.all([listLiveEvents(clanId, new Date(nowMs)), activeWeeklies(clanId, nowMs)]);
  const boardItems = boards.map((e): ActiveItem => ({
    key: eventKey('e', e.id),
    kind: 'e',
    id: e.id,
    label: `${eventShapeBadge(e.format, e.scoringMode, null, e.rules, e.boardCols)}: ${e.name}`,
    detail: [plainPlural(e.teamCount, 'team', 'teams'), endsInWords(parseStamp(e.endDate), nowMs)].filter(Boolean).join(', '),
  }));
  const weekItems = weeklies.map((c) => ({
    key: eventKey('w', c.id),
    kind: 'w' as const,
    id: c.id,
    label: `${weeklyBadge(c.type, c.hunt)}: ${c.title}`,
    detail: endsInWords(parseStamp(c.endDate), nowMs),
    endMs: parseStamp(c.endDate),
  }));
  return orderActive(boardItems, weekItems);
}

/** The private, rewritable answer: a result plus the menu, view buttons and Share under it. */
interface EventsCard {
  result: SubResult;
  key: string;
  kind: ActiveKind;
  view: string;
}

/**
 * One running thing's card, in `view`. Null when the key names nothing of this clan's (a stale menu,
 * a hand-typed id, another clan's board): every id is checked against the clan here.
 */
async function eventsCard(
  interaction: Interaction,
  clan: ClanContext,
  t: DiscordDict,
  target: { kind: ActiveKind; id: number },
  view: string,
  shared = false,
): Promise<EventsCard | null> {
  const discordId = invokerId(interaction);
  const identity = discordId ? await resolveInvoker(discordId, clan.clanId) : null;
  const key = eventKey(target.kind, target.id);
  // Only what is running now: a typed or replayed id must not reach a draft, practice or finished board
  // (or an upcoming weekly) that the list itself would never offer.
  if (!(await activeItems(clan.clanId)).some((i) => i.key === key)) return null;
  if (target.kind === 'w') {
    // clan-scope: this clan -- by id AND clan, so a menu from another server can't read this one's week.
    const comp: Competition | undefined = await db.query.weeklyCompetitions.findFirst({
      where: and(eq(weeklyCompetitions.id, target.id), eq(weeklyCompetitions.clanId, clan.clanId)),
    });
    if (!comp) return null;
    return { result: { embeds: [await weeklyCard({ t, clan, identity, shared }, comp)] }, key, kind: 'w', view: defaultView('w') };
  }
  const event = await loadEvent(target.id, clan.clanId);
  if (!event) return null;
  const sub = (BOARD_VIEWS as readonly string[]).includes(view) ? view : defaultView('e');
  const result = await SUBCOMMANDS[sub]({
    t,
    clan,
    event,
    cross: await getCrossClanContext(event.id),
    // This board alone: board and standings never fold into the several-boards summary here.
    liveEvents: [event],
    memberIds: identity?.memberIds ?? [],
    accountIds: identity?.accountIds ?? [],
    unconfirmedLink: identity?.unconfirmedLink,
    who: invokerName(interaction),
    options: {},
    shared,
  });
  return { result, key, kind: 'e', view: sub };
}

function viewLabels(t: DiscordDict): Record<(typeof BOARD_VIEWS)[number], string> {
  return t.events.views;
}

/** The private card with its controls: the menu (when there's a choice), a board's views, and Share. */
function eventsCardReply(card: EventsCard, items: readonly ActiveItem[], t: DiscordDict): InteractionResponse {
  const rows: ActionRow[] = [];
  const pick = pickRow(items, t.events.pickPlaceholder, card.key);
  if (pick) rows.push(pick);
  if (card.kind === 'e') rows.push(...viewRows(card.key, card.view, viewLabels(t)));
  // Open the board in the call, for everyone there (lib/discordActivity). Only when the app has Activities on.
  const picked = parseEventKey(card.key);
  if (activityOn() && picked && rows.length < 5) rows.push(launchRow(picked.kind === 'e' ? { kind: 'event', id: picked.id } : { kind: 'weekly', id: picked.id }));
  if ('text' in card.result) {
    return { type: CALLBACK_TYPE.CHANNEL_MESSAGE, data: { content: card.result.text, flags: 1 << 6, components: rows } };
  }
  rows.push(shareRow(t.common.shareButton, shareEventId(card.key, card.view)));
  return embedReply(card.result.embeds, { ephemeral: true, components: rows });
}

/** The short list shown when several things run: one line each, and the menu under it. */
function eventsOverview(items: readonly ActiveItem[], clan: ClanContext, t: DiscordDict): InteractionResponse {
  const lines = items.slice(0, 25).map((it) => `**${clamp(it.label, 80)}**${it.detail ? `\n-# ${it.detail}` : ''}`);
  const embed: DiscordEmbed = {
    title: clamp(fmt(t.events.overviewTitle, { clan: clan.name }), LIMIT.title),
    description: clamp([fmt(t.events.overviewIntro, { n: items.length }), '', ...lines, '', `-# ${clamp(clan.name, 80)}`].join('\n'), LIMIT.description),
    color: EMBED_COLOR.gold,
  };
  const pick = pickRow(items, t.events.pickPlaceholder);
  return embedReply([embed], { ephemeral: true, components: pick ? [pick] : undefined });
}

/** A component's answer that rewrites the message it was pressed on. */
function asUpdate(r: InteractionResponse): InteractionResponse {
  // An update keeps the message's own flags (it stays private); sending them again is refused.
  const data = { ...r.data };
  delete data.flags;
  return { type: CALLBACK_TYPE.UPDATE_MESSAGE, data: { content: '', embeds: [], components: [], ...data } };
}

/** `/events [event]`. */
async function handleEventsCommand(interaction: Interaction, clan: ClanContext, t: DiscordDict): Promise<InteractionResponse> {
  const { options } = readSubcommand(interaction);
  const items = await activeItems(clan.clanId);
  const asked = typeof options.event === 'string' ? options.event.trim() : '';
  if (asked) {
    // A picked suggestion is a key; typed words are matched against what's running.
    const needle = asked.toLowerCase();
    const target = parseEventKey(asked) ?? items.find((it) => it.label.toLowerCase().includes(needle)) ?? null;
    if (!target) return textReply(t.events.gone);
    const card = await eventsCard(interaction, clan, t, target, defaultView(target.kind));
    return card ? eventsCardReply(card, items, t) : textReply(t.events.gone);
  }
  if (items.length === 0) return textReply(fmt(t.events.none, { clan: clan.name }));
  if (items.length === 1) {
    const card = await eventsCard(interaction, clan, t, items[0], defaultView(items[0].kind));
    return card ? eventsCardReply(card, items, t) : textReply(fmt(t.events.none, { clan: clan.name }));
  }
  return eventsOverview(items, clan, t);
}

/** The menu, a view button, or Share, on an /events answer. Null when the custom_id isn't one of ours. */
async function handleEventsComponent(interaction: Interaction): Promise<InteractionResponse | null> {
  const parsed = parseEventsComponent(interaction.data?.custom_id ?? '');
  if (!parsed) return null;
  // The private rewrites speak the member's language; a channel post speaks the server's.
  const shared = parsed.action === 'share';
  const base = await resolveClan(interaction, resolveLocale(shared ? (interaction.guild_locale ?? interaction.locale) : interaction.locale));
  if (!base.ok) return base.response;
  const { clan, t } = base;
  if (parseCommandsOff(await getSetting(clan.clanId, COMMANDS_OFF_KEY).catch(() => null)).has(EVENTS_COMMAND)) {
    return textReply(fmt(t.errors.commandOff, { clan: clan.name, command: code(`/${EVENTS_COMMAND}`) }));
  }
  const target = parsed.action === 'pick' ? parseEventKey(interaction.data?.values?.[0]) : parsed;
  if (!target) return textReply(t.events.gone);
  const view = parsed.action === 'pick' ? defaultView(target.kind) : parsed.view;
  const card = await eventsCard(interaction, clan, t, target, view, shared);
  if (shared) {
    if (!card) return textReply(t.events.gone);
    return reply(card.result, { t, ephemeral: false, sharedBy: invokerName(interaction) });
  }
  if (!card) return asUpdate(textReply(t.events.gone));
  return asUpdate(eventsCardReply(card, await activeItems(clan.clanId), t));
}

/** The one-line pointer to /events under the commands it replaces (kept for this release). */
function withEventsTip(r: InteractionResponse, t: DiscordDict): InteractionResponse {
  if (!r.data) return r;
  const tip = `-# ${t.events.tip}`;
  r.data.content = r.data.content ? `${r.data.content}\n${tip}` : tip;
  return r;
}

// ── Entry points ────────────────────────────────────────────────────────────────────────────────

/**
 * WHICH CLAN, and in whose language — the part every command resolves the same way, before it ever
 * looks at a board. One app serves every clan now, so a server no clan has claimed is refused rather
 * than answered by whichever clan came back first.
 */
async function resolveClan(
  interaction: Interaction,
  locale: string,
): Promise<
  { ok: true; clan: ClanContext; t: DiscordDict; locale: string } | { ok: false; response: InteractionResponse }
> {
  const t = await getDiscordDict(locale);
  // A server no clan bound (a co-hosted event's joint server, a friend's server): answer for the
  // invoker's own clan when it's public — lib/discordContext resolveForeignClan.
  const clan =
    (await getClanContext(interaction.guild_id ?? null)) ??
    (interaction.guild_id ? await resolveForeignClan(interaction.guild_id, invokerId(interaction)) : null);
  if (!clan) {
    return {
      ok: false,
      response: textReply(interaction.guild_id ? t.errors.wrongGuild.replace('{clan}', 'this server') : t.errors.dm),
    };
  }
  // The clan's chosen language, when it has one, overrides whatever Discord detected. The effective
  // code travels with the dict, for a command that reads another dictionary — the guides — in the
  // same language.
  const effectiveLocale = clan.language ? resolveLocale(null, clan.language) : locale;
  const t2 = clan.language ? await getDiscordDict(effectiveLocale) : t;
  const guildCheck = checkGuild(clan, interaction.guild_id);
  if (guildCheck === 'dm') return { ok: false, response: textReply(t2.errors.dm) };
  if (guildCheck === 'wrong-guild') {
    return { ok: false, response: textReply(fmt(t2.errors.wrongGuild, { clan: clan.name })) };
  }
  return { ok: true, clan, t: t2, locale: effectiveLocale };
}

/** /stats' clan leaderboards: the only two of its answers that need a clan. */
const STATS_CLAN_SUBS = new Set(['collectors', 'luckboard']);

/**
 * WHO ANSWERS /stats. In a clan's server that clan, as for any command. Anywhere else (a DM, a server
 * Anvil isn't in) Anvil itself, because a character's stats are public; the clan leaderboards then
 * fall back to the asker's own public clan.
 */
async function resolveStatsClan(
  interaction: Interaction,
  locale: string,
  sub: string | null,
): Promise<{ ok: true; clan: ClanContext; t: DiscordDict; locale: string }> {
  if (interaction.guild_id) {
    const base = await resolveClan(interaction, locale);
    if (base.ok) return base;
  }
  const clan = sub && STATS_CLAN_SUBS.has(sub) ? await resolveForeignClan(null, invokerId(interaction)) : null;
  return { ok: true, clan: clan ?? anvilContext(), t: await getDiscordDict(locale), locale };
}

/** Run /stats inside Discord's 3 seconds: a name off the hiscores can take longer than that. */
function answerStats(interaction: Interaction, answer: Promise<InteractionResponse>, ephemeral: boolean, t: DiscordDict) {
  return answerInTime(interaction, answer, { ephemeral, failed: t.errors.failed, later: (task) => after(task) });
}

/**
 * The board context /bingo needs on top of the clan: the primary board, every live board, who else
 * is in it, and who is asking. The clan-wide commands (/sotw, /coffer, …) don't need any of this.
 */
async function resolveBingo(
  interaction: Interaction,
  clan: ClanContext,
  t: DiscordDict,
): Promise<{ ok: true; ctx: Omit<CommandContext, 'options'> } | { ok: false; response: InteractionResponse }> {
  const [event, liveEvents] = await Promise.all([pickEvent(clan.clanId), listLiveEvents(clan.clanId)]);
  if (!event) {
    const where = clan.origin ? ` ${fmt(t.errors.noBoardsStaff, { url: clan.origin })}` : '';
    return { ok: false, response: textReply(`${fmt(t.errors.noBoards, { clan: clan.name })}${where}`) };
  }
  const cross = await getCrossClanContext(event.id);
  const discordId = invokerId(interaction);
  const identity = discordId ? await resolveInvoker(discordId, clan.clanId) : null;
  return {
    ok: true,
    ctx: {
      t,
      clan,
      event,
      cross,
      liveEvents,
      memberIds: identity?.memberIds ?? [],
      accountIds: identity?.accountIds ?? [],
      unconfirmedLink: identity?.unconfirmedLink,
      who: invokerName(interaction),
    },
  };
}

// ── Clan-command sharing ──────────────────────────────────────────────────────────────────────────
//
// The /bingo share ids are hand-packed strings; the clan commands carry a subcommand and arbitrary
// options, so they ride a compact JSON blob instead. Same contract as /bingo: the button rebuilds
// the answer from its own custom_id, so a share survives a redeploy and shows the numbers as NOW.

// Two prefixes. `cy:` is the current, compact form: `cy:<name>|<sub>|k=v&k=v`, escaping only the four
// separator characters. `cx:` was base64url JSON — and was CLIPPED to Discord's 100-char custom_id
// cap, so any share whose options ran long (`/stats pbs account:Drenvox mdps activity:Tombs of
// Amascut` encodes to 115) produced a button that could never decode: "too old to share", every
// time, the moment it was pressed. Old `cx:` buttons already in channels still decode below.
const CLAN_SHARE_PREFIX = 'cy:';
const LEGACY_CLAN_SHARE_PREFIX = 'cx:';
const CUSTOM_ID_MAX = 100;

const escShare = (v: string) => v.replace(/[%|&=]/g, (c) => `%${c.charCodeAt(0).toString(16).padStart(2, '0')}`);
const unescShare = (v: string) => v.replace(/%([0-9a-f]{2})/gi, (_, h: string) => String.fromCharCode(parseInt(h, 16)));

/** The Share button's custom_id, or null when it cannot fit — no button beats a broken one. */
export function encodeClanShare(
  name: string,
  sub: string | null,
  options: Record<string, string | number | boolean>,
): string | null {
  const opts = Object.entries(options)
    .map(([k, v]) => {
      // Type rides in the first character so a number or boolean comes back as itself.
      const typed = typeof v === 'number' ? `n${v}` : typeof v === 'boolean' ? `b${v ? 1 : 0}` : `s${v}`;
      return `${escShare(k)}=${escShare(typed)}`;
    })
    .join('&');
  const id = `${CLAN_SHARE_PREFIX}${escShare(name)}|${escShare(sub ?? '')}|${opts}`;
  return id.length <= CUSTOM_ID_MAX ? id : null;
}

export function decodeClanShare(
  customId: string,
): { n: string; s: string | null; o: Record<string, string | number | boolean> } | null {
  if (customId.startsWith(CLAN_SHARE_PREFIX)) {
    const parts = customId.slice(CLAN_SHARE_PREFIX.length).split('|');
    if (parts.length !== 3 || !parts[0]) return null;
    const o: Record<string, string | number | boolean> = {};
    for (const pair of parts[2] ? parts[2].split('&') : []) {
      const eq = pair.indexOf('=');
      if (eq <= 0) return null;
      const key = unescShare(pair.slice(0, eq));
      const raw = unescShare(pair.slice(eq + 1));
      const kind = raw[0];
      const body = raw.slice(1);
      if (kind === 'n') o[key] = Number(body);
      else if (kind === 'b') o[key] = body === '1';
      else if (kind === 's') o[key] = body;
      else return null;
    }
    const sub = unescShare(parts[1]);
    return { n: unescShare(parts[0]), s: sub || null, o };
  }
  if (!customId.startsWith(LEGACY_CLAN_SHARE_PREFIX)) return null;
  try {
    const json = Buffer.from(customId.slice(LEGACY_CLAN_SHARE_PREFIX.length), 'base64url').toString('utf8');
    const parsed = JSON.parse(json) as { n?: unknown; s?: unknown; o?: unknown };
    if (typeof parsed.n !== 'string') return null;
    return {
      n: parsed.n,
      s: typeof parsed.s === 'string' ? parsed.s : null,
      o: parsed.o && typeof parsed.o === 'object' ? (parsed.o as Record<string, string | number | boolean>) : {},
    };
  } catch {
    return null;
  }
}

/**
 * A `language:` option (present on the read commands) overrides the answer's language for that one
 * reply — beating the member's detected locale AND the clan's bot-language setting, because an
 * explicit ask is the clearest intent there is. Blank or unknown leaves the resolved locale alone.
 * Rides through the Share button too (the id carries the option), so a shared answer keeps the
 * language the sharer chose.
 */
export async function applyLanguage(
  options: Record<string, string | number | boolean>,
  base: { t: DiscordDict; locale: string },
): Promise<{ t: DiscordDict; locale: string }> {
  const lang = typeof options.language === 'string' ? options.language.trim() : '';
  const meta = lang ? findDiscordLocale(lang) : undefined;
  if (!meta) return base;
  return { t: await getDiscordDict(meta.code), locale: meta.code };
}

/**
 * Answer a clan command (sotw/botw/eff/coffer/clog/luck): private, with a Share button when the
 * result allows it. A write (coffer add/remove) never gets a button — re-running one from a click
 * would move gp twice — and a bare-sentence result is never worth a channel post.
 */
async function replyClanCommand(
  handler: ClanCommand,
  ctx: ClanCommandCtx,
  opts: { name: string; ephemeral: boolean; sharedBy?: string; botDm?: boolean },
): Promise<InteractionResponse> {
  const isWrite = CLAN_WRITE_SUBS[opts.name]?.has(ctx.sub ?? '') ?? false;
  // Outside the clan's own server the bot only reads: money moves from home, where its staff are.
  if (isWrite && ctx.clan.visiting) {
    return textReply(fmt(ctx.t.errors.writeAtHome, { clan: ctx.clan.name }), { ephemeral: true });
  }
  const result = await handler(ctx);
  if ('text' in result) return textReply(result.text, { ephemeral: !opts.botDm });
  const shareCustomId =
    (opts.ephemeral && result.shareable && !isWrite ? encodeClanShare(opts.name, ctx.sub, ctx.options) : null) ?? undefined;
  const response = embedReply(result.embeds, {
    ephemeral: opts.ephemeral,
    components: shareCustomId ? [shareRow(ctx.t.common.shareButton, shareCustomId)] : undefined,
  });
  if (opts.sharedBy && response.data) response.data.content = fmt(ctx.t.common.sharedBy, { who: opts.sharedBy });
  return response;
}

/**
 * Turn a verified slash command into a reply.
 *
 * Never throws: an unhandled error here becomes a Discord timeout, which shows the member "the
 * application did not respond" and tells them nothing. Every failure path answers in words.
 */
export async function handleCommand(interaction: Interaction): Promise<InteractionResponse> {
  // A private answer speaks the member's own language — nobody else is reading it.
  const locale = resolveLocale(interaction.locale);
  const name = interaction.data?.name ?? '';

  const base = name === 'stats'
    ? await resolveStatsClan(interaction, locale, readSubcommand(interaction).sub)
    : await resolveClan(interaction, locale);
  if (!base.ok) return base.response;
  const { clan, t, locale: dictLocale } = base;

  // The clan switched this command off on its Discord page. Commands are registered once for every
  // server, so it still shows in the list; it just says so.
  if (interaction.guild_id && !clan.anvil && parseCommandsOff(await getSetting(clan.clanId, COMMANDS_OFF_KEY).catch(() => null)).has(name)) {
    return textReply(fmt(t.errors.commandOff, { clan: clan.name, command: code(`/${name}`) }));
  }

  // /bingo — the board commands, which resolve an event (and every live board) first.
  if (name === COMMAND_NAME) {
    const { sub, options } = readSubcommand(interaction);
    const handler = sub ? SUBCOMMANDS[sub] : undefined;
    if (!handler) {
      return textReply(
        fmt(t.errors.unknownSub, { list: SUBCOMMAND_NAMES.map((n) => code(`/${COMMAND_NAME} ${n}`)).join(', ') }),
      );
    }
    const resolved = await resolveBingo(interaction, clan, t);
    if (!resolved.ok) return resolved.response;
    const result = await handler({ ...resolved.ctx, options });
    return withEventsTip(reply(result, { t, ephemeral: true, shareId: shareId(sub!, options) }), t);
  }

  // /events — everything running, boards and weeklies alike.
  if (name === EVENTS_COMMAND) return handleEventsCommand(interaction, clan, t);

  // /thanks and /split (lib/discordPointsCommands): clan points and splits, posted in the channel.
  const points = await handlePointsCommand(interaction, clan, name, readSubcommand(interaction).options);
  if (points) return points;

  // The clan-wide commands — no event needed, just the clan and who is asking.
  const clanHandler = CLAN_COMMANDS[name];
  if (clanHandler) {
    const { sub, options } = readSubcommand(interaction);
    const discordId = invokerId(interaction);
    const identity = discordId && !clan.anvil ? await resolveInvoker(discordId, clan.clanId) : null;
    const lang = await applyLanguage(options, { t, locale: dictLocale });
    // Alone with the bot there is nobody to hide an answer from, and a private one vanishes on reload.
    const botDm = isBotDm(interaction);
    const pending = replyClanCommand(
      clanHandler,
      { t: lang.t, clan, identity, discordId, sub, options, who: invokerName(interaction), locale: lang.locale },
      { name, ephemeral: !botDm, botDm },
    );
    const answer = await (name === 'stats' ? answerStats(interaction, pending, !botDm, lang.t) : pending);
    return name === 'sotw' || name === 'botw' ? withEventsTip(answer, lang.t) : answer;
  }

  // A name we don't answer — a stale registration from an older deploy.
  return textReply(
    fmt(t.errors.unknownCommand, { command: code(`/${name || '?'}`), suggestion: code(`/${COMMAND_NAME} board`) }),
  );
}

/**
 * The Share button: the same answer, rebuilt and posted to the channel.
 *
 * In the SERVER's language, not the sharer's — a channel post is read by everyone in it, and
 * putting Swedish in front of an English-speaking clan because Sven pressed a button is a worse
 * outcome than Sven reading English for one message.
 */
export async function handleComponent(interaction: Interaction): Promise<InteractionResponse> {
  // A launch button (act:…, lib/discordActivity): open the Activity on the screen it names. Only where
  // the Activity can run: a server, with Activities switched on for the app.
  const launch = parseScreen(interaction.data?.custom_id ?? '');
  if (launch && isLaunchButton(interaction.data?.custom_id ?? '')) {
    const who = invokerId(interaction);
    if (who) await rememberScreen(who, launch).catch(() => null);
    return { type: CALLBACK_TYPE.LAUNCH_ACTIVITY };
  }

  // A vote on a clan poll (pv:…, lib/clanPolls). It names its own poll, and so its own clan.
  const vote = await handlePollButton(interaction);
  if (vote) return vote;

  // /events' menu and buttons: their own ids, their own language rules.
  const events = await handleEventsComponent(interaction);
  if (events) return events;

  const locale = resolveLocale(interaction.guild_locale ?? interaction.locale);

  const customId = interaction.data?.custom_id ?? '';
  const clanShare = decodeClanShare(customId);
  const base = clanShare?.n === 'stats'
    ? await resolveStatsClan(interaction, locale, clanShare.s)
    : await resolveClan(interaction, locale);
  if (!base.ok) return base.response;
  const { clan, t, locale: dictLocale } = base;

  // A role panel's button or dropdown (rp:…, lib/rolePanels).
  const panel = await handleRolePanelComponent(interaction, clan.clanId);
  if (panel) return panel;

  // "Got my split" under a /split post (sp:…, lib/discordPointsCommands).
  const split = await handleSplitButton(interaction, clan);
  if (split) return split;

  // A clan-command share (cx:…). Reads only — a write sub is dropped to its read view so a button
  // can never move the coffer, however the custom_id was formed.
  if (clanShare) {
    const clanHandler = CLAN_COMMANDS[clanShare.n];
    if (!clanHandler) return textReply(t.errors.shareExpired);
    const sub = CLAN_WRITE_SUBS[clanShare.n]?.has(clanShare.s ?? '') ? null : clanShare.s;
    const discordId = invokerId(interaction);
    const identity = discordId && !clan.anvil ? await resolveInvoker(discordId, clan.clanId) : null;
    const lang = await applyLanguage(clanShare.o, { t, locale: dictLocale });
    const pending = replyClanCommand(
      clanHandler,
      { t: lang.t, clan, identity, discordId, sub, options: clanShare.o, who: invokerName(interaction), locale: lang.locale, shared: true },
      { name: clanShare.n, ephemeral: false, sharedBy: invokerName(interaction) },
    );
    return clanShare.n === 'stats' ? answerStats(interaction, pending, false, lang.t) : pending;
  }

  // A /bingo share — hand-packed id, rebuilt against the board.
  const parsed = parseShareId(customId);
  const handler = parsed ? SUBCOMMANDS[parsed.sub] : undefined;
  if (!parsed || !handler) return textReply(t.errors.shareExpired);

  const resolved = await resolveBingo(interaction, clan, t);
  if (!resolved.ok) return resolved.response;
  const result = await handler({ ...resolved.ctx, options: parsed.options, shared: true });
  return reply(result, { t, ephemeral: false, sharedBy: invokerName(interaction) });
}

/**
 * Type-ahead suggestions as a member fills in an option. Must be fast and never error (an error
 * shows as a broken command), so it resolves the clan, reads the focused option, and answers with at
 * most 25 choices — falling back to an empty list for anything it doesn't recognise.
 *
 *   page    → collection-log pages matching what's typed (there are ~125, too many for static choices)
 *   topic   → /setup's guides whose name or key matches what's typed
 *   player  → RSNs matching what's typed: the invoker's own accounts, the clan roster, then anyone on Anvil
 *   account → (retired from /stats; kept answering until Discord drops the old registration)
 */
/** /setup topics matching `q` (name or key, case-insensitive); everything, in menu order, when empty. */
export function suggestSetupTopics(q: string): { name: string; value: string }[] {
  const needle = q.trim().toLowerCase();
  const hits = needle
    ? SETUP_TOPICS.filter((t) => t.name.toLowerCase().includes(needle) || t.value.includes(needle.replace(/[^a-z]/g, '')))
    : SETUP_TOPICS;
  return hits.slice(0, 25);
}

export async function handleAutocomplete(interaction: Interaction): Promise<InteractionResponse> {
  const focused = readFocusedOption(interaction);
  if (!focused) return autocompleteReply([]);

  if (focused.name === 'page') return autocompleteReply(suggestClogPages(focused.value));

  // /events: what's running, matched on what's typed.
  if (focused.name === 'event') {
    const clan =
      (await getClanContext(interaction.guild_id ?? null)) ??
      (interaction.guild_id ? await resolveForeignClan(interaction.guild_id, invokerId(interaction)) : null);
    return autocompleteReply(clan ? suggestActive(await activeItems(clan.clanId), focused.value) : []);
  }

  // /setup's guides: more than Discord's 25 static choices, so matched on what's typed.
  if (focused.name === 'topic') return autocompleteReply(suggestSetupTopics(focused.value));

  if (focused.name === 'guide') {
    const clan =
      (await getClanContext(interaction.guild_id ?? null)) ??
      (interaction.guild_id ? await resolveForeignClan(interaction.guild_id, invokerId(interaction)) : null);
    return autocompleteReply(clan ? await suggestGameGuides(clan.clanId, focused.value) : []);
  }

  // /coffer add's donors, /thanks's who and /split's with: anyone on this clan's roster.
  if (focused.name === 'donor' || focused.name === 'donor2' || focused.name === 'donor3' || focused.name === 'who' || (SPLIT_WITH_OPTIONS as readonly string[]).includes(focused.name)) {
    const clan = await getClanContext(interaction.guild_id ?? null);
    if (!clan) return autocompleteReply([]);
    const roster = await searchRosterPlayers(focused.value, clan.clanId);
    return autocompleteReply(roster.slice(0, 25).map((p) => ({ name: p.rsn, value: p.rsn })));
  }

  if (focused.name === 'player' || focused.name === 'account') {
    const clan =
      (await getClanContext(interaction.guild_id ?? null)) ??
      (interaction.guild_id ? await resolveForeignClan(interaction.guild_id, invokerId(interaction)) : null);
    if (focused.name === 'player') {
      // Your own accounts first (the common case is "my alt"), then this clan's roster, then anyone
      // on Anvil. Any other name can still be typed in full.
      const q = focused.value.trim().toLowerCase();
      const me = invokerId(interaction);
      const [seated, mine, roster, anyone] = await Promise.all([
        me && clan ? resolveInvoker(me, clan.clanId) : null,
        me ? ownCharacters(me) : [],
        clan ? searchRosterPlayers(focused.value, clan.clanId) : [],
        searchPublicPlayers(focused.value),
      ]);
      const seen = new Set<string>();
      const fresh = (p: { rsn: string }) => !seen.has(p.rsn.toLowerCase()) && !!seen.add(p.rsn.toLowerCase());
      const own = [...(seated?.accounts ?? []), ...mine].filter((a) => (!q || a.rsn.toLowerCase().includes(q)) && fresh(a));
      return autocompleteReply(
        [
          ...own.map((a) => ({ name: `${a.rsn} (you)`, value: a.rsn })),
          ...[...roster, ...anyone].filter(fresh).map((p) => ({ name: p.rsn, value: p.rsn })),
        ].slice(0, 25),
      );
    }
    if (!clan) return autocompleteReply([]);
    // Whose accounts: the `player` sibling, else the `member` sibling, else the invoker.
    const playerOpt = typeof focused.siblings.player === 'string' ? focused.siblings.player.trim() : '';
    const memberOpt = typeof focused.siblings.member === 'string' ? focused.siblings.member : '';
    const discordId = memberOpt || invokerId(interaction) || '';
    const identity = playerOpt
      ? await resolveRosterPlayer(playerOpt, clan.clanId)
      : discordId
        ? await resolveInvoker(discordId, clan.clanId)
        : null;
    if (!identity) return autocompleteReply([]);
    const q = focused.value.trim().toLowerCase();
    return autocompleteReply(
      identity.accounts
        .filter((a) => !q || a.rsn.toLowerCase().includes(q))
        .map((a) => ({ name: a.rsn, value: a.rsn })),
    );
  }

  return autocompleteReply([]);
}
