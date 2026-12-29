import { formatGp } from '@/lib/itemPrices';
import type { ActivityEntry } from '@/lib/pluginActivity';
import type { ClanEventView } from '@/lib/clanEvents';
import type { PollView } from '@/lib/clanPollsDb';
import { CHANNEL_SLOT_LABELS, channelList } from '@/lib/clanEventChannels';
import { takesNames } from '@/lib/clanEventModules';
import { SKILLS } from '@/lib/constants';
import type { PanelActive, PanelTile } from '@/lib/pluginPanel';
import type { ScheduleBingo, ScheduleWeekly } from '@/lib/pluginConfig';
import type { RosterPersonOut, RosterTeamOut } from '@/lib/eventRoster';
import type { StandingsWindow } from '@/lib/standingsWindow';
import type { BoardSummary } from '@/lib/pluginBoards';

import { type Action, type Color, type Node, button, col, count, eventName, exact, gap, icon, muted, nameText, percent, row, text } from './nodes';
import { missionTileState } from '@/lib/tileState';
import { goalBoardPath } from '@/lib/goalBoardRules';
import { FELL_TITLE, HCW_ENTRANT_TITLE, HCW_PRIZE_TITLE } from '@/lib/competitionGame';
import { boardFeedLinks } from './feedUi';
import type { Board as RaceBoard, BoardContext } from './boardUi';
import { racePageUi } from './raceUi';
import { type PinRow, trackedCard } from './trackedUi';
import { ordinal } from '@/lib/raceSummary';
import { type WeeklyGroupsPayload, groupStandingsNodes, yourGroupCard } from './teamStandingsUi';
import { type PanelHighlights, highlightNodes } from './highlightsUi';
import { BLUE, CARD_W, CORAL, FAINT, GOLD, GREEN, PROGRESS, SOFT, big, cells, chip, clip, clock, compactStandings, goldCard, link, more, openRow, pageHead, section, small, standingsCard, stop, thin, title, withMove } from './sections';
import { type DiscoverCard, discoverCard } from './discoverUi';
import { bingoSignupCard, weeklyEntryRow, type BingoSignupState, type WeeklyEntryState } from './signupPanelUi';

// The plugin's Clan tab, built here (was the event list and event page in AnvilSidebarPanel, fed by
// AnvilSidebarDataSource/ConnectionView): the clan's events as cards, and one event's page — the
// board's summary, standings, what you've pinned, who's on what, missions, the team feed and the
// tiles nearest done; a weekly's standings; an upcoming bingo. Pure: views.ts gathers the data.

const NEAREST = 10;
/** Missions card: the latest finished and next locked missions shown (live ones always). */
const MISSIONS_DONE_SHOWN = 2;
const MISSIONS_LOCKED_SHOWN = 2;
/** Other live boards listed before the rest fold behind a toggle. */
const SWITCHER_SHOWN = 3;
/** A weekly's standings show the top ten (then you): one metric, so the top three alone looked empty. */
const WEEKLY_SHOWN = 10;
const ACTIVITY_SHOWN = 12;
const EFFICIENCY_SCALE = 1000;
const IN_PROGRESS: Color = 'progress';
const SKILL_KEYS = new Set<string>(SKILLS);

export interface Mission {
  tileId: number;
  label: string;
  points: number;
  revealedAt: string | null;
  expiresAt?: string | null;
}

/** The config fields the Clan tab reads (the same answer /api/plugin/config gives this caller). */
export interface HomeConfig {
  clanName?: string | null;
  event?: {
    id: number;
    name: string;
    startDate?: string | null;
    endDate?: string | null;
    format?: string | null;
    scoringMode?: string | null;
    revealPolicy?: string | null;
    hiddenTileCount?: number;
    nextRevealAt?: string | null;
    decay?: { hours: number; targetPct: number } | null;
    missions?: Mission[];
    missionsLeft?: number;
    /** Missions shown as Locked before they drop — their names only. */
    lockedMissions?: { label: string }[];
    standings?: { yourRank: number } | null;
    monthlyStandings?: { yourRank: number; yourPoints: number } | null;
    /** A branching tile race (lib/raceRoutes): the "Your race" card. */
    race?: {
      steps: number; stepsDone: number; finished: boolean; mode: 'achieve' | 'choose' | 'open';
      open: { tileId: number; label: string; road: string }[]; pickFrom: { tileId: number; label: string; road: string }[];
      rank: number | null; entrants: number; leaderSteps: number; atYourStep: number; ahead: number;
    } | null;
    /** Shortcuts and skulls (lib/gameModes/snakes): the "Your road" card. */
    snakes?: { steps: number; step: number; finished: boolean; place: number | null; roll: 'auto' | 'captain'; tileId: number | null } | null;
  } | null;
  board?: { tilesComplete: number; tilesTotal: number; pointsScored: boolean } | null;
  homeBoard?: { eventId: number; eventName: string; tilesComplete: number; tilesTotal: number; pointsScored: boolean } | null;
  /** Every live board this character is on, the addressed one first (X-Anvil-Boards, lib/pluginBoards). */
  boards?: BoardSummary[];
  unlinkedActiveEvent?: string | null;
  startProof?: unknown;
  panel?: { tiles?: PanelTile[]; activeNow?: PanelActive[]; scheduled?: ScheduleBingo[]; weeklies?: ScheduleWeekly[] };
  clans?: {
    slug: string;
    name: string | null;
    live: { kind?: string; eventId: number; eventName: string; tilesComplete: number; tilesTotal: number; pointsScored: boolean } | null;
    liveCount?: number;
  }[];
  /** `kind` 'creator': a creator space (lib/creatorSpaces) — the tab speaks of it by name, not as "your clan". */
  activeClan?: { slug: string; name?: string | null; gameName?: string | null; kind?: string | null; boostLevel?: number } | null;
}

export interface WeeklyStanding {
  rank: number;
  rsn: string;
  gained: number;
  self: boolean;
  /** A dim line under the row. An item hunt's: "412 kills, no drop" (kills at the source since it started). */
  sub?: string | null;
  /** Drawn on the right instead of the count: a v2 item hunt's "8 pts · 2/3" or "61% due". */
  figure?: string | null;
  /** Places climbed since the UTC day began (lib/rankMoves); null = unchanged or unknown. */
  move?: number | null;
  /** 'HCW': a Hardcore Worlds character (lib/competitionGame tableTag). Absent on the main game. */
  tag?: string | null;
  /** A Hardcore Worlds character that died mid-way: keeps what it gained, scores nothing more. */
  stopped?: boolean;
}

/** Everything the tab draws, gathered by the view. */
export interface HomeData {
  cfg: HomeConfig;
  /** Show the Support Anvil line: the viewer isn't a supporter (or isn't signed in). */
  supportCta?: boolean;
  /** The board is live for this character (a team on it, the clock running). */
  live: boolean;
  /** In game on a character with no team on the home board: it watches rather than plays. */
  inGame: boolean;
  feed: ActivityEntry[];
  standings: RosterTeamOut[];
  /**
   * A players board (solo placement, or a big board of one-person teams — lib/standingsWindow): the
   * standings cut to the top five and the caller's own line(s) with two either side, never the
   * whole list. Set, it replaces `standings`; "View all players" pages the rest with a search.
   */
  soloStandings?: StandingsWindow<RosterPersonOut> | null;
  /**
   * A board of many teams of any size (12+, lib/standingsWindow isManyTeams): the same cut, worded as
   * teams — top five, the caller's team(s) with two either side. Set, it replaces `standings`.
   */
  teamStandings?: StandingsWindow<RosterTeamOut> | null;
  /** Set while the host keeps the standings hidden (lib/standingsVisibility): the notice to show. */
  standingsNotice?: string | null;
  /** Live weeklies' boards by competition id: the caller's line and the top. */
  weekly: Map<number, { total: number; top: WeeklyStanding[]; you: WeeklyStanding | null; /** Team / clan standings of a group competition (weekly-leaderboard `groups`); null when solo. */ groups?: WeeklyGroupsPayload | null; /** Best drops and the newest few, under the standings (highlightsUi). */ highlights?: PanelHighlights | null }>;
  /** Tiles this client has pinned on the live board; null where it can't pin. */
  pins: number[] | null;
  /** Every pin with its name, board and count (views.ts pinRowsFor), this board's and the others'. */
  pinRows?: PinRow[];
  /** The member picked this clan rather than leaving it on Auto: no "Also live" then. */
  chosen: boolean;
  /** The clan's own card, already built (clanUi), or null. */
  ownClan: Node | null;
  /** Site path of the live board's page. */
  boardPath: string | null;
  /** The plugin opens a board's Feed / Chat on its Feed tab (load hasTabArgs). */
  feedTab?: boolean;
  /** The live board's chat is on (lib/eventChat boardChatOn). */
  chatOn?: boolean;
  /** Site path prefix for this clan (`/c/<slug>`), for weekly and event links. */
  clanPath: string;
  /** The open scheduled board's sign-up (lib/pluginUi/signupPanel); only gathered for its page. */
  signup?: BingoSignupState | null;
  /** The open weekly's entry for this character, to opt out or back in; only gathered for its page. */
  weeklyEntry?: WeeklyEntryState | null;
  now: number;
  /** The clan's events (a mass, a hangout) in the next fortnight, soonest first (lib/clanEvents). */
  clanEvents?: ClanEventView[];
  /** The clan's open polls (lib/clanPollsDb openPollsFor), and whether this member can vote in them. */
  polls?: { polls: PollView[]; canVote: boolean };
  /** Every OTHER live board this character is on, any clan (lib/pluginBoards). Absent = not looked up. */
  myBoards?: BoardSummary[];
  /** A tile race's whole board, for its page (lib/pluginUi/raceUi); only gathered when it's opened. */
  raceBoard?: { board: RaceBoard; ctx: BoardContext } | null;
  /** A notice from Anvil for this login (lib/notices): text only, never a link. */
  notice?: { id: number; title: string; body: string; important: boolean } | null;
  /** One Discover tip (lib/discover): Anvil Reel or a part of the site they haven't used. Never beside a notice. */
  discover?: DiscoverCard | null;
}

// ---- Small words ----------------------------------------------------------------------------------

const ms = (iso: string | null | undefined) => {
  if (!iso) return -1;
  const t = Date.parse(/[zZ]|[+-]\d\d:\d\d$/.test(iso) ? iso.replace(' ', 'T') : `${iso.replace(' ', 'T')}Z`);
  return Number.isNaN(t) ? -1 : t;
};

/** "42m", "3h 10m", "2d 4h". */
export function minutesText(mins: number): string {
  return mins < 60 ? `${mins}m` : mins < 1440 ? `${Math.floor(mins / 60)}h ${mins % 60}m` : `${Math.floor(mins / 1440)}d ${Math.floor(mins / 60) % 24}h`;
}

function gapLabel(prefix: string, iso: string | null | undefined, passed: string, now: number): string | null {
  const at = ms(iso);
  if (at < 0) return null;
  const left = at - now;
  return left <= 0 ? passed : prefix + minutesText(Math.max(1, Math.floor(left / 60_000)));
}

/** When it starts if it hasn't, else when it ends. */
export const timingLabel = (upcoming: boolean, start: string | null | undefined, end: string | null | undefined, now: number) =>
  upcoming ? gapLabel('Starts in ', start, 'Starting…', now) : gapLabel('Ends in ', end, 'Ended', now);

const pct = (done: number, total: number) => (total > 0 ? Math.min(100, Math.round((done * 100) / total)) : 0);
const isLadder = (format: string | null | undefined) => (format ?? '').toLowerCase() === 'ladder';

export function weeklyKind(type: string): string {
  if (type === 'skill') return 'Skill of the Week';
  if (type === 'hunt') return 'Item hunt';
  return type === 'efficiency' ? 'Efficiency of the Week' : 'Boss of the Week';
}

/** The game's picture for a weekly's metric: the boss, else the skill (none for efficiency). */
function weeklyIcon(w: ScheduleWeekly): Node | undefined {
  if (!w.metric) return undefined;
  // Several skills added together draw as the first: the plugin looks a skill up by its one name.
  if (w.type === 'skill') return icon({ skill: w.metric.split(',')[0].trim(), w: 14, h: 14, alt: 'S' });
  if (w.type === 'boss') return icon({ boss: w.metric, w: 16, h: 16, alt: 'B' });
  // An item hunt: the item or pet it hunts.
  if (w.type === 'hunt' && w.iconItem) return icon({ item: w.iconItem, w: 16, h: 16 });
  return undefined;
}

function weeklyGain(w: ScheduleWeekly, gained: number): string {
  const safe = Math.max(0, gained);
  // A Boss Rush's number is its points; an item hunt's, its drops (lib/itemHuntDb competitionBoard).
  if (w.rushRules) return `${count(safe)} ${safe === 1 ? 'pt' : 'pts'}`;
  if (w.type === 'hunt') return `${count(safe)} ${safe === 1 ? 'drop' : 'drops'}`;
  if (w.type === 'efficiency') return `${(safe / EFFICIENCY_SCALE).toFixed(2)} hrs`;
  return `${count(safe)} ${w.type === 'skill' ? 'xp' : 'kc'}`;
}

/** A gain reads "+4.1m xp"; a hunt's drops are a count, with no plus. */
const plus = (w: ScheduleWeekly) => (w.type === 'hunt' ? '' : '+');

export function scheduledKind(b: ScheduleBingo): string {
  if (isLadder(b.format)) return 'Ladder';
  if (b.format === 'tilerace') return 'Tile race';
  return b.scoringMode === 'points' ? 'Point Hunt' : 'Bingo';
}

/** "5×5, 25 tiles" (columns × rows) for a grid, "240 tiles" for a list (Leagues, races, ladders), or "". */
export function sizeLabel(b: ScheduleBingo): string {
  const tiles = b.tileCount ?? 0;
  const side = b.boardSize ?? 0;
  // A grid's columns (lib/gridDims): absent = square.
  const cols = b.boardCols ?? side;
  const square = b.format ? b.format === 'bingo' && b.scoringMode !== 'points' : tiles > 0 && side > 0 && side * cols === tiles;
  const n = (k: number) => `${k} ${k === 1 ? 'tile' : 'tiles'}`;
  if (square) {
    if (side <= 0) return tiles > 0 ? n(tiles) : '';
    return tiles > 0 ? `${cols}×${side}, ${n(tiles)}` : `${cols}×${side}`;
  }
  const c = tiles > 0 ? tiles : side;
  return c > 0 ? n(c) : '';
}

/** A mission's value now: face scaled by the decay ramp (grows above 100%, decays below). */
export function liveValue(face: number, revealedAt: string | null | undefined, decay: { hours: number; targetPct: number } | null | undefined, now: number): number {
  const at = ms(revealedAt);
  if (!decay || decay.hours <= 0 || at < 0) return face;
  const frac = Math.min(1, Math.max(0, (now - at) / (decay.hours * 3_600_000)));
  return Math.max(0, Math.round(face * (1 - (1 - decay.targetPct / 100) * frac)));
}

/** "Bob +3 · Zulrah", "Kayle & 2 more completed Zulrah", "New tile revealed: …". */
export function feedLine(e: ActivityEntry): string {
  if (e.kind === 'reveal') return `New tile revealed: ${e.tileLabel}`;
  const who = e.isSelf ? 'You' : e.player || null;
  const others = (e.participants ?? []).filter((p) => p && p !== e.player);
  if (e.kind === 'complete') {
    const lead = who ?? others[0] ?? null;
    const more = others.length - (who != null || !others.length ? 0 : 1);
    return lead ? `${lead}${more > 0 ? ` & ${more} more` : ''} completed ${e.tileLabel}` : `Team completed ${e.tileLabel}`;
  }
  const amt = `+${e.amount > 0 ? e.amount : 1}`;
  return who ? `${who} ${amt}, ${e.tileLabel}` : `${e.tileLabel} ${amt}`;
}

/** The feed newest first, each run of one worker's progress on one tile folded into one "+N" line. */
export function foldFeed(feed: ActivityEntry[]): ActivityEntry[] {
  const out: ActivityEntry[] = [];
  const at = new Map<string, number>();
  for (const e of [...feed].reverse()) {
    if (e.kind !== 'progress') {
      out.push(e);
      continue;
    }
    const key = `${e.isSelf ? ' you' : e.player ?? ''} ${e.tileId}`;
    const i = at.get(key);
    if (i == null) {
      at.set(key, out.length);
      out.push({ ...e });
    } else out[i] = { ...out[i], amount: out[i].amount + e.amount };
  }
  return out;
}

/** "Kurrozive 312 · You 45 · +2", or "A + B", "A + 3 others". */
export function workersLine(a: PanelActive): string {
  if (!a.workers.length) return '';
  if (a.gains && Object.keys(a.gains).length) {
    const shown = a.workers.slice(0, 3).map((w) => (a.gains?.[w] ? `${w} ${count(a.gains[w])}` : w));
    return shown.join(', ') + (a.workers.length > 3 ? `, +${a.workers.length - 3}` : '');
  }
  if (a.workers.length === 1) return a.workers[0];
  if (a.workers.length === 2) return `${a.workers[0]} + ${a.workers[1]}`;
  return `${a.workers[0]} + ${a.workers.length - 1} others`;
}

/** "4 tiles hidden · next in 42m" on a reveal-policy board; null otherwise. */
export function revealNote(e: NonNullable<HomeConfig['event']>, now: number): string | null {
  if (!e.revealPolicy || !e.hiddenTileCount || e.hiddenTileCount <= 0) return null;
  const n = e.hiddenTileCount;
  const bounty = e.revealPolicy === 'bounty';
  const what = bounty ? `${n} ${n === 1 ? 'bounty' : 'bounties'} left` : `${n} ${n === 1 ? 'tile' : 'tiles'} hidden`;
  const at = ms(e.nextRevealAt);
  const next = bounty ? 'next on claim' : at < 0 ? null : at - now < 60_000 ? 'next any minute' : `next in ${minutesText(Math.floor((at - now) / 60_000))}`;
  return what + (next ? `, ${next}` : '');
}

// ---- The board ----------------------------------------------------------------------------------

interface Board {
  /** The event's id; 0 when only its name is known (an unlinked character). */
  id: number;
  title: string;
  /** Null when there's no tally (no live board); then `note` says why. */
  done: number;
  total: number;
  points: boolean;
  note: string | null;
  ladder: boolean;
  spectating: boolean;
}

function boardOf(d: HomeData): Board | null {
  const c = d.cfg;
  if (d.live && c.event) {
    const tiles = c.panel?.tiles ?? [];
    // A branching race is counted in STEPS, and the race card already holds them: the same two numbers
    // its own page shows ("Step 3 of 8"), so the home card can never disagree with it.
    const race = c.event.race;
    // A road is counted in steps too: the steps behind the team (all of them once over the line).
    const road = c.event.snakes;
    const scored = race && race.steps > 0
      ? { tilesComplete: race.stepsDone, tilesTotal: race.steps, pointsScored: false }
      : road && road.steps > 0
        ? { tilesComplete: road.finished ? road.steps : Math.max(0, road.step - 1), tilesTotal: road.steps, pointsScored: false }
      : c.board && c.board.tilesTotal > 0 ? c.board : { tilesComplete: tiles.filter((t) => t.complete).length, tilesTotal: tiles.length, pointsScored: false };
    return { id: c.event.id, title: c.event.name, done: scored.tilesComplete, total: scored.tilesTotal, points: scored.pointsScored, note: null, ladder: isLadder(c.event.format), spectating: false };
  }
  if (c.homeBoard) {
    return {
      id: c.homeBoard.eventId,
      title: c.homeBoard.eventName,
      done: c.homeBoard.tilesComplete,
      total: c.homeBoard.tilesTotal,
      points: c.homeBoard.pointsScored,
      note: d.inGame ? 'This character isn’t on a team in this event.' : 'Log in in-game for live tracking.',
      ladder: false,
      spectating: d.inGame,
    };
  }
  if (c.unlinkedActiveEvent) return { id: 0, title: c.unlinkedActiveEvent, done: 0, total: 0, points: false, note: 'Log in in-game to load your board.', ladder: false, spectating: false };
  return null;
}

const statusLine = (b: Board, d: HomeData): string => {
  const m = d.cfg.event?.monthlyStandings;
  if (b.ladder) return m && m.yourRank > 0 ? `You: #${m.yourRank}, ${m.yourPoints} pts this month` : 'Unranked — claim a mission';
  if (b.total > 0) return `${b.done} / ${b.total} ${b.points ? 'pts' : 'tiles'}, ${pct(b.done, b.total)}%`;
  return b.note ?? 'No board to show yet.';
};

const home = (open?: string): Action => ({ a: 'load', v: 'home', args: open ? { open } : {} });
/** A tile's detail on the board page, with a way back to this event. */
/** The live board's tiles page; a tile opens on it as a pane, so every tile is the one answer the page warms. */
const allTiles = (title: string): Action => ({ a: 'load', v: 'board', args: { event: '0', back: 'board', backLabel: title } });
const openTile = (tileId: number, title: string): Action => ({ ...(allTiles(title) as Extract<Action, { a: 'load' }>), open: { into: 'tile', pane: `t:${tileId}` } });
const siteLink = (label: string, tip: string, path: string): Node =>
  text(label, 'brand', { tip, on: { a: 'site', path }, icon: icon({ glyph: 'external', w: 11, h: 11, color: 'brand' }), iconAfter: true });

/** Every event the tab lists, by id: a name two of them share gets its "#id" (nodes eventName). */
function listed(d: HomeData): { id: number; name: string }[] {
  const b = boardOf(d);
  return [
    ...(b?.id ? [{ id: b.id, name: b.title }] : []),
    ...(d.cfg.panel?.scheduled ?? []).map((s) => ({ id: s.id, name: s.title || 'Bingo' })),
    ...(d.myBoards ?? []).map((m) => ({ id: m.eventId, name: m.name })),
  ];
}

/** A board opened from the list: its own page, with a way back to the list (eventUi has no page called 'events'). */
const boardFromList = (id: number, title: string): Action => ({ a: 'load', v: 'board', args: { event: String(id), back: 'events', backLabel: 'All events', title } });

/** "3 / 25 tiles" as cells or a bar. */
const tally = (done: number, total: number, points: boolean): Node => (points ? thin(pct(done, total), done >= total) : cells(done, total));

// ---- Where you stand on the live board ----------------------------------------------------------

interface Place {
  rank: number | null;
  of: number;
  team: string | null;
  /** "2 behind Iron Lads", "In the lead", or null. */
  gap: string | null;
  move: number | null;
}

const scoreOf = (s: string | null | undefined) => {
  const n = Number.parseFloat((s ?? '').replace(/,/g, ''));
  return Number.isFinite(n) ? n : null;
};
/** The rows a standings window drew, best first (its gaps dropped). */
const windowRows = <T,>(w: StandingsWindow<T>): T[] => w.parts.flatMap((p) => (p.kind === 'rows' ? p.rows : []));

/** Your place on the live board, from whichever standings it has. */
function placeOf(d: HomeData): Place {
  const none: Place = { rank: null, of: 0, team: null, gap: null, move: null };
  if (!d.live) return none;
  const gapTo = (mine: number | null, top: number | null, name: string, rank: number | null): string | null => {
    if (rank === 1) return 'In the lead';
    if (mine == null || top == null || top <= mine) return null;
    const n = Math.round((top - mine) * 100) / 100;
    return `${count(n)} behind ${clip(name, 14)}`;
  };
  if (d.soloStandings) {
    const rows = windowRows(d.soloStandings);
    const me = rows.find((p) => p.you);
    return { rank: me?.rank ?? null, of: d.soloStandings.total, team: null, gap: me ? gapTo(scoreOf(me.score), scoreOf(rows[0]?.score), rows[0]?.name ?? '', me.rank) : null, move: me?.move ?? null };
  }
  const teamsList = d.teamStandings ? windowRows(d.teamStandings) : d.standings;
  const of = d.teamStandings ? d.teamStandings.total : d.standings.length;
  const me = teamsList.find((t) => t.yours);
  if (!me) return { ...none, of };
  const top = teamsList[0];
  return { rank: me.rank, of, team: me.name, gap: gapTo(scoreOf(me.score), scoreOf(top?.score), top?.name ?? '', me.rank), move: me.move ?? null };
}

/** "Live · ends in 56:13", or a plain "Ends 24 Nov" while it is more than a week off; "Live" with no date. */
function endsNode(end: string | null | undefined, now: number): Node {
  if (!end) return small('Live', BLUE);
  const at = Date.parse(/[zZ]|[+-]\d\d:\d\d$/.test(end) ? end.replace(' ', 'T') : `${end.replace(' ', 'T')}Z`);
  if (Number.isFinite(at) && at - now > 7 * 86_400_000) return small(`Ends ${new Date(at).toLocaleDateString('en-GB', { day: 'numeric', month: 'short', timeZone: 'UTC' })}`, BLUE);
  return clock(end, 'Live, ends in ', 'Ended', now);
}
const endOf = (d: HomeData) => d.cfg.event?.endDate ?? null;
const placeText = (p: Place) => (p.rank != null && p.of > 1 ? `${ordinal(p.rank)} of ${count(p.of)}` : null);
/** "3rd of 6" and its move, right-aligned in a top card. */
const placeNode = (p: Place): Node | undefined => {
  const t = placeText(p);
  return t ? withMove(text(t, SOFT), p.move) : undefined;
};

// ---- The list ------------------------------------------------------------------------------------

/** One clan event on a list: what, when, where and who, and its "I'm going" / "Register" right there. */
function clanEventRow(d: HomeData, ce: ClanEventView): Node {
  const when = ce.phase === 'live' ? clock(ce.occurrence.end, 'Live now, ends in ', 'Just finished', d.now, { color: GREEN }) : clock(ce.occurrence.start, 'Starts in ', 'Starting now', d.now);
  const who = [where(ce), takesNames(ce.modules) ? goingLabel(ce) : null].filter(Boolean).join(', ');
  const cta = clanEventCta(d, ce, '', true);
  return openRow(text(clip(ce.title, 24), '#e6e6e6'), undefined, [when, ...(who ? [muted(clip(who, 34))] : []), ...(cta ? [cta] : [])], home(`clan-event:${ce.id}`), ce.title);
}

/** A poll with more options than this scrolls inside its card, cut mid-row so it shows there is more. */
const POLL_ROWS = 6;
const POLL_HEIGHT = 258;

/**
 * Who is ahead, when a leader sits below the rows a long poll shows before it's scrolled: one in sight
 * already says it with its own bar. The rows themselves never move.
 */
function pollLead(p: PollView): string | null {
  const top = Math.max(0, ...p.options.map((o) => o.votes));
  if (top === 0 || !p.options.slice(POLL_ROWS).some((o) => o.votes === top)) return null;
  const ahead = p.options.filter((o) => o.votes === top);
  const votes = `${count(top)} ${top === 1 ? 'vote' : 'votes'}`;
  if (ahead.length === 1) return `Leading: ${clip(ahead[0].label, 20)}, ${votes}`;
  if (ahead.length === 2) return `Tied: ${clip(ahead[0].label, 13)}, ${clip(ahead[1].label, 13)}`;
  return `${count(ahead.length)} tied on ${votes}`;
}

/** An open clan poll: each option with its votes, pressed to vote for it. */
function pollCard(d: HomeData, p: PollView, canVote: boolean): Node {
  const top = Math.max(1, ...p.options.map((o) => o.votes));
  const rowOf = (o: PollView['options'][number]): Node => {
    const mine = p.mine.includes(o.id);
    const first = o.metric.split(',')[0].trim();
    const pic = o.type === 'skill' ? icon({ skill: first, w: 18, h: 16 }) : o.type === 'boss' ? icon({ boss: first, w: 18, h: 16 }) : undefined;
    const press: Action | undefined = canVote ? { a: 'post', act: 'poll-vote', args: { poll: String(p.id), option: o.id, clan: d.cfg.activeClan?.slug ?? '' } } : undefined;
    const tip = [o.detail, canVote ? (mine ? 'Your vote. Press to take it back' : 'Press to vote for this') : null].filter(Boolean).join('. ');
    return col(
      [
        // The picture in a box of its own size: one arriving late inside the text made each row taller,
        // and the card, already measured, cut its last options off.
        row(pic, text(clip(o.label, 24), mine ? GOLD : '#e6e6e6'), text(`${mine ? '\u2713 ' : ''}${count(o.votes)}`, mine ? GOLD : SOFT)),
        { t: 'bar', pct: Math.round((o.votes / top) * 100), color: mine ? GOLD : '#8a6a1e', h: 3 },
      ],
      { gap: 3, bg: 'raised', inset: 6, ...(mine ? { edge: GOLD } : {}), ...(press ? { on: press } : {}), ...(tip ? { tip } : {}) },
    );
  };
  // Always the order it was written in, as on Discord and the site: a vote never moves a row.
  const long = p.options.length > POLL_ROWS;
  const lead = pollLead(p);
  const rows = p.options.map(rowOf);
  const how = !canVote ? 'Clan members signed in to Anvil can vote.' : p.multi ? 'Press as many as you like.' : null;
  return section(
    [
      row(text('Clan vote', GOLD, { font: 'bold' }), undefined, muted(`${long ? `${p.options.length} options, ` : ''}${p.voters > 0 ? `${count(p.voters)} voted` : 'no votes yet'}`)),
      text(clip(p.question, 120), 'white', { wrap: CARD_W }),
      clock(p.closesAt, 'Closes in ', 'Closing now', d.now),
      ...(lead ? [text(lead, GOLD, { font: 'small' })] : []),
      ...(long ? [{ t: 'filter', h: POLL_HEIGHT, c: [{ t: 'grid', cols: 1, vgap: 6, c: rows }] } as Node] : rows),
      ...(how ? [muted(how, { wrap: CARD_W })] : []),
    ],
    { edge: GOLD },
  );
}

/** The clan's events and your boards, under a "where am I" card; then your clan's card. */
export function homeUi(d: HomeData): Node {
  const parts: Node[] = [];
  if (d.notice) parts.push(noticeCard(d.notice, d.cfg.activeClan?.slug ?? null, d.chosen), gap(12));
  const b = boardOf(d);
  const all = listed(d);
  const titled = (id: number, t: string) => eventName(all, { id, name: t }, 22);
  const seated = new Map((d.myBoards ?? []).map((m) => [m.eventId, m]));
  const scheduled = d.cfg.panel?.scheduled ?? [];
  const weeklies = d.cfg.panel?.weeklies ?? [];
  const others = d.chosen ? [] : otherBoards(d.cfg);
  // Each clan card under "Also live" stands for its live board; every OTHER board this character is
  // on gets a row of its own (several in one clan included), which is what "+ N more" hinted at.
  const inAlsoLive = new Set(others.flatMap((c) => (c.live && (!c.live.kind || c.live.kind === 'bingo') ? [c.live.eventId] : [])));
  const shownBoard = d.cfg.event?.id ?? d.cfg.homeBoard?.eventId ?? null;
  const onList = new Set(scheduled.map((x) => x.id));
  // A goals board is the character's own list, not a clan event: it lives on the You tab's goals.
  const mine = (d.myBoards ?? []).filter((m) => !m.goals && m.eventId !== shownBoard && !inAlsoLive.has(m.eventId) && !onList.has(m.eventId));

  const upcoming = [
    ...scheduled.filter((s) => s.status !== 'active').map((s) => ({ at: ms(s.startDate), node: scheduledRow(d, s, seated.get(s.id), titled), yours: !!s.yourEntry || seated.has(s.id) })),
    ...weeklies.filter((w) => w.status !== 'active').map((w) => ({ at: ms(w.startDate), node: weeklyRow(d, w), yours: false })),
    ...(d.clanEvents ?? []).filter((ce) => ce.phase !== 'live').map((ce) => ({ at: ms(ce.occurrence.start), node: clanEventRow(d, ce), yours: ce.mine })),
  ].sort((x, y) => x.at - y.at);
  const running = [
    ...weeklies.filter((w) => w.status === 'active').map((w) => weeklyRow(d, w)),
    ...scheduled.filter((s) => s.status === 'active').map((s) => scheduledRow(d, s, seated.get(s.id), titled)),
    ...(d.clanEvents ?? []).filter((ce) => ce.phase === 'live').map((ce) => clanEventRow(d, ce)),
  ];

  // Where am I: how many boards you're playing, or that nothing is on and what's next.
  const playing = (b && d.live && !b.spectating ? 1 : 0) + mine.length;
  const clanName = clip(d.cfg.activeClan?.name || d.cfg.clanName || '', 16);
  const p = placeOf(d);
  const votes = (d.polls?.polls ?? []).map((v) => pollCard(d, v, d.polls!.canVote));
  if (playing > 0 || b) {
    const sub = [p.team && b ? `You’re on ${clip(p.team, 14)} in ${clip(b.title, 18)}` : null, upcoming.length ? `${upcoming.length} more coming up` : null].filter(Boolean).join(', ');
    parts.push(section([
      row(undefined, big(playing > 0 ? `${playing} live board${playing === 1 ? '' : 's'}` : 'On the board'), clanName ? text(clanName, SOFT) : undefined),
      ...(sub ? [muted(sub, { wrap: CARD_W })] : []),
    ]));
  } else if (!votes.length) {
    // An open vote is what's on: it takes the place of "nothing live".
    const next = upcoming[0];
    const nextName = next ? firstText(next.node) : null;
    parts.push(section([
      big(running.length ? 'Nothing of yours live' : 'Nothing live right now'),
      muted(nextName ? `No active board, next up: ${clip(nextName, 22)}` : 'No active event yet.', { wrap: CARD_W }),
    ]));
  }

  // Your live board: the gold card.
  let playingHere: Node | null = null;
  if (b) {
    const kind = b.ladder ? 'Ladder' : d.cfg.event?.race ? 'Tile race' : d.cfg.event?.snakes ? 'Shortcuts and skulls' : d.cfg.event?.revealPolicy === 'bounty' ? 'Bounty hunt' : d.cfg.event?.revealPolicy ? 'Showdown' : b.points ? 'Point Hunt' : 'Bingo';
    const lines: Node[] = [];
    if (b.total > 0 && !b.ladder && !b.spectating) {
      lines.push(row(muted(clip([kind, p.team].filter(Boolean).join(', '), 24)), undefined, placeNode(p)));
      lines.push(tally(b.done, b.total, b.points));
      lines.push(row(muted(`${count(b.done)} / ${count(b.total)} ${b.points ? 'pts' : d.cfg.event?.race || d.cfg.event?.snakes ? 'steps' : 'tiles'}`), undefined, d.live && endOf(d) ? clock(endOf(d), 'Live, ends in ', 'Ended', d.now) : d.live ? small('Live', BLUE) : undefined));
    } else lines.push(muted(clip(statusLine(b, d), 34), { wrap: CARD_W }));
    const open = openRow(text(clip(titled(b.id, b.title), 24), 'white'), undefined, lines, home('board'), `Open ${b.title}`);
    if (d.live && !b.spectating) playingHere = open;
    else parts.push(section([title('Board'), open]));
  }
  // Every live board you're on, side by side in one card, each with its own progress: no one of them
  // is "the" tracked board — the plugin tracks them all (lib/pluginBoards).
  const mineRows = mine.map((m) => {
    const t = titled(m.eventId, m.name);
    // The same four things as the board above: clan · team and the rank, the bar, the count and the clock.
    const rank = m.rank != null && (m.of ?? 0) > 1 ? text(`${ordinal(m.rank)} of ${count(m.of ?? 0)}`, SOFT) : undefined;
    // The clan · team line on its own, wrapped: beside the rank it was cut to "Anvil Tile Lab · dead p…".
    // The rank sits on the title row instead.
    const lines: Node[] = [muted(clip(`${m.clanName}, ${m.teamName}`, 48), { wrap: CARD_W })];
    if (m.tilesTotal > 0) lines.push(tally(m.tilesComplete, m.tilesTotal, m.pointsScored), row(muted(`${count(m.tilesComplete)} / ${count(m.tilesTotal)} ${m.pointsScored ? 'pts' : 'tiles'}`), undefined, endsNode(m.endDate, d.now)));
    else lines.push(muted('Board not revealed yet'));
    return openRow(text(clip(t, 24), '#e6e6e6'), rank, lines, home(`board:${m.eventId}`), `Open ${t}`);
  });
  const liveRows = [...(playingHere ? [playingHere] : []), ...mineRows];
  if (liveRows.length > 1) {
    // Several boards: the card folds to its heading (open by default, the choice kept per toggle key).
    const flip: Action = { a: 'flip', key: 'liveboards' };
    const head = (open: boolean) =>
      row(
        text(`Your live boards (${liveRows.length})`, GOLD, { font: 'bold', icon: icon({ glyph: open ? 'down' : 'chevron-right', w: 10, h: 10, color: GOLD }) }),
        undefined,
        muted(open ? 'Hide' : 'Show'),
        { on: flip, tip: open ? 'Fold the list' : 'Show every live board' },
      );
    parts.push({
      t: 'toggle',
      key: 'liveboards',
      off: section([head(true), ...liveRows], { edge: GOLD }),
      lit: section([head(false)], { edge: GOLD }),
    });
  } else if (liveRows.length) parts.push(goldCard('Your live board', liveRows));

  parts.push(...votes);

  const heading = (s: string) => title(s);
  if (running.length) parts.push(col([heading('Running'), ...running], { gap: 5 }));
  if (upcoming.length) {
    if (b || running.length) parts.push(col([heading('Coming up'), ...upcoming.map((u) => u.node)], { gap: 5 }));
    // Nothing live: the next things are the page, in one card — gold-edged when you're signed up to one.
    else parts.push(section([text('Coming up', upcoming.some((u) => u.yours) ? GOLD : 'white', { font: 'bold' }), ...upcoming.map((u) => u.node)], upcoming.some((u) => u.yours) ? { edge: GOLD } : {}));
  }
  if (others.length) {
    parts.push(col([heading('Also live'), ...others.map((c) => {
      const name = c.name || c.slug;
      const live = c.live!;
      const weekly = live.kind === 'weekly' || live.tilesTotal <= 0;
      const lines: Node[] = [muted(clip(live.eventName, 32)), ...(weekly ? [muted('Competition running')] : [tally(live.tilesComplete, live.tilesTotal, live.pointsScored), muted(`${count(live.tilesComplete)} / ${count(live.tilesTotal)} ${live.pointsScored ? 'pts' : 'tiles'}`)])];
      // Once the boards are looked up they are listed as rows of their own above.
      if (!mine.some((m) => m.clan.toLowerCase() === c.slug.toLowerCase()) && (c.liveCount ?? 0) > 1) lines.push(small(`+ ${(c.liveCount ?? 0) - 1} more here`, GOLD));
      return openRow(text(clip(name, 24), '#e6e6e6'), undefined, lines, { a: 'switch', slug: c.slug }, `Switch to ${name} — the sidebar and your submissions follow`);
    })], { gap: 5 }));
  }
  if (d.ownClan) parts.push(col([heading(ownHeading(d.cfg)), d.ownClan], { gap: 5 }));
  // Under everything that's yours: a tip is the least of what the page is for. One "From Anvil" notice at a time.
  if (d.discover && !d.notice) parts.push(discoverCard(d.discover, homeArgs(d)));
  if (d.supportCta) parts.push(supportLine());
  return col(parts, { gap: 10 });
}

/** The first words of a node (a row's title), for "next up: …". */
function firstText(n: Node): string | null {
  if (n.t === 'text') return n.s ?? null;
  const kids: (Node | undefined)[] = n.t === 'col' ? n.c : n.t === 'row' ? [n.l, n.c, n.r] : [];
  for (const k of kids) {
    const s = k ? firstText(k) : null;
    if (s) return s;
  }
  return null;
}

/** A weekly on the list: its metric and clock, and your rank and gain once it runs. */
function weeklyRow(d: HomeData, w: ScheduleWeekly): Node {
  const upcoming = w.status !== 'active';
  const s = d.weekly.get(w.id);
  const name = w.title || weeklyKind(w.type);
  const when = () => (upcoming ? clock(w.startDate, 'Starts in ', 'Starting…', d.now) : clock(w.endDate, 'Ends in ', 'Ended', d.now));
  // A title that already names the metric ("Pet hunt: Pet chaos elemental") does not get it again,
  // clipped, on the line below: the picture and the clock take the line.
  // A hunt's label carries its rule too ("Pet chaos elemental · first to get it"), so its bare target (`metric`) is checked as well.
  const lower = name.toLowerCase();
  const named = lower.includes(w.metricLabel.toLowerCase()) || (!!w.metric && w.type === 'hunt' && lower.includes(w.metric.toLowerCase()));
  // The picture rides on a text, as on every other row (on its own in a row it is drawn cut off). Beside
  // it, something the title does not already say: a hunt's rule, else what is being counted.
  const shortLabel =
    w.type === 'hunt' ? (w.metricLabel.split(' · ')[1] ?? 'Item hunt') : w.type === 'skill' ? 'XP gained' : w.type === 'boss' ? 'Kills gained' : 'Hours gained';
  // The label and the clock each get their own line: side by side, a long label (a hunt for four pets,
  // "Baron + Butcher + …") ran under "Starts in 11:24:30" and the two were drawn over each other.
  const lines: Node[] = [muted(clip(named ? shortLabel : w.metricLabel, 30), { icon: weeklyIcon(w) }), when()];
  if (!upcoming) lines.push(withMove(small(clip(yourWeeklyLine(w, s), 32), s?.you ? GOLD : FAINT), s?.you?.move));
  return openRow(text(name, '#e6e6e6', { wrap: 170 }), undefined, lines, home(`weekly:${w.id}`), name);
}

/** A bingo on the clan's schedule: your team on it opens the board, else its page. */
function scheduledRow(d: HomeData, s: ScheduleBingo, on: BoardSummary | undefined, titled: (id: number, t: string) => string): Node {
  const live = s.status === 'active';
  const t = titled(s.id, s.title || on?.name || 'Bingo');
  const when = live ? (s.endDate ? clock(s.endDate, 'Ends in ', 'Ended', d.now) : small('Running', BLUE)) : clock(s.startDate, 'Starts in ', 'Starting…', d.now);
  const size = sizeLabel(s);
  const lines: Node[] = [muted(clip([scheduledKind(s), size].filter(Boolean).join(', '), 32))];
  if (on) {
    lines.push(row(when, undefined, small(clip(`On ${on.teamName}`, 16), GOLD)));
    if (on.tilesTotal > 0) lines.push(tally(on.tilesComplete, on.tilesTotal, on.pointsScored));
    return openRow(text(clip(t, 24), '#e6e6e6'), undefined, lines, boardFromList(s.id, t), `Open ${t}`);
  }
  const entry = s.yourEntry === 'entered' ? chip('Signed up ✓', 'green') : s.yourEntry === 'pending' ? chip('Waiting on host', 'gold') : live ? small('You’re not in it', FAINT) : gateChip(s);
  lines.push(row(when, undefined, entry ?? undefined));
  return openRow(text(clip(t, 24), '#e6e6e6'), undefined, lines, home(`event:${s.id}`), t);
}

/** Over the card of the place the plugin is pointed at: "Your clan", or a creator space by its name. */
export function ownHeading(cfg: Pick<HomeConfig, 'activeClan'>): string {
  const c = cfg.activeClan;
  if (c?.kind !== 'creator') return 'Your clan';
  return clip((c.name ?? '').trim() || 'This space', 30);
}

function yourWeeklyLine(w: ScheduleWeekly, s: { top: WeeklyStanding[]; you: WeeklyStanding | null } | undefined): string {
  // On +0 the rank is only an alphabetical place among everyone else on +0 — not worth a number.
  if (s?.you) return s.you.gained > 0 ? `You: #${s.you.rank}, ${plus(w)}${weeklyGain(w, s.you.gained)}` : w.type === 'hunt' ? 'You: no drop yet' : `You: +${weeklyGain(w, 0)} so far`;
  if (w.type === 'hunt' && s && !s.top.some((r) => r.gained > 0)) return 'No one has a drop yet';
  return !s || !s.top.length ? 'No one has scored yet' : 'You’re not on the board yet';
}

/** Your boards in the clans this plugin isn't addressing, one per board (a co-hosted one once). */
export function otherBoards(cfg: HomeConfig): NonNullable<HomeConfig['clans']> {
  const addressed = (cfg.activeClan?.slug ?? '').toLowerCase();
  const id = (l: NonNullable<NonNullable<HomeConfig['clans']>[number]['live']>) => (!l.kind || l.kind === 'bingo' ? `bingo:${l.eventId}` : `${l.kind}:${l.eventId}`);
  const seen = new Set<string>();
  const shown = cfg.event?.id ?? cfg.homeBoard?.eventId;
  if (shown) seen.add(`bingo:${shown}`);
  for (const c of cfg.clans ?? []) if (c.live && c.slug.toLowerCase() === addressed) seen.add(id(c.live));
  return (cfg.clans ?? []).filter((c) => {
    if (!c.live || !c.slug || c.slug.toLowerCase() === addressed) return false;
    const k = id(c.live);
    if (seen.has(k)) return false;
    seen.add(k);
    return true;
  });
}

// ---- One event -----------------------------------------------------------------------------------

/**
 * Re-points a board page's links at board `id`: "the active board" (event 0, back/open/home 'board')
 * becomes that board's own, so tiles, teams, the feed and back all stay on it.
 */
export function refocus<T>(node: T, id: number): T {
  const own = `board:${id}`;
  const walk = (v: unknown): unknown => {
    if (Array.isArray(v)) return v.map(walk);
    if (!v || typeof v !== 'object') return v;
    const o = v as Record<string, unknown>;
    const out: Record<string, unknown> = {};
    for (const [k, x] of Object.entries(o)) out[k] = walk(x);
    if (typeof o.a === 'string' && (o.a === 'load' || o.a === 'post') && o.args && typeof o.args === 'object') {
      const args = { ...(out.args as Record<string, unknown>) };
      if (args.event === '0') args.event = String(id);
      for (const k of ['back', 'open', 'home']) if (args[k] === 'board') args[k] = own;
      out.args = args;
    }
    return out;
  };
  return walk(node) as T;
}

/** One event's page: the board, a weekly, or a bingo on the schedule. Null when `open` names nothing. */
export function eventUi(d: HomeData, open: string): Node | null {
  // `board:<id>`: another board this character is seated on, built from that board's own data
  // (lib/pluginUi/views homeView); its links keep naming it instead of "the active board".
  const other = /^board:(\d+)$/.exec(open);
  if (other) {
    const page = eventUi(d, 'board');
    return page ? refocus(page, Number(other[1])) : null;
  }
  const all = listed(d);
  if (open === 'board') {
    const b = boardOf(d);
    if (!b) return null;
    const titled = { ...b, title: eventName(all, { id: b.id, name: b.title }) };
    // A goals board (lib/goalBoards) is one character's own list: its goals, never a bingo page.
    if ((d.cfg.boards ?? []).some((x) => x.eventId === b.id && x.goals)) return col(goalsPage(d, titled), { gap: 10 });
    const race = d.live && d.raceBoard && !b.spectating
      ? racePageUi(d.raceBoard.board, { title: titled.title, back: home(), rest: boardPage(d, titled, true), ctx: d.raceBoard.ctx, teams: teams(titled.title), reload: home('board'), pick: { event: '0', home: 'board' }, tracked: trackedOf(d, titled) })
      : null;
    return race ?? col(boardPage(d, titled), { gap: 10 });
  }
  const weekly = /^weekly:(\d+)$/.exec(open);
  if (weekly) {
    const w = d.cfg.panel?.weeklies?.find((x) => x.id === Number(weekly[1]));
    return w ? col(weeklyPage(d, w), { gap: 10 }) : null;
  }
  const clanEvent = /^clan-event:(\d+)$/.exec(open);
  if (clanEvent) {
    const ce = d.clanEvents?.find((x) => x.id === Number(clanEvent[1]));
    return ce ? col(clanEventPage(d, ce), { gap: 10 }) : null;
  }
  const event = /^event:(\d+)$/.exec(open);
  if (event) {
    const s = d.cfg.panel?.scheduled?.find((x) => x.id === Number(event[1]));
    return s ? col(scheduledPage(d, { ...s, title: eventName(all, { id: s.id, name: s.title || 'Bingo' }) }), { gap: 10 }) : null;
  }
  return null;
}

// ---- A clan event (a mass, a hangout): scheduled, not tracked -------------------------------------------

const where = (ce: ClanEventView) => [ce.location, ce.world ? `W${ce.world}` : null].filter(Boolean).join(', ');

/** "4 going", or with sign-ups "4/10 registered". */
function goingLabel(ce: ClanEventView): string {
  return ce.signup ? `${ce.going}${ce.signup.cap != null ? `/${ce.signup.cap}` : ''} registered` : `${ce.going} going`;
}

/**
 * "I'm going" / "Register", or once tapped "Going ✓ · undo" / "Registered ✓ · undo" — the real
 * clan-event-going act (lib/clanEvents setGoing: an RSVP, or a sign-up when the host takes them).
 * `compact`: a list row's chips; else the page's big button. Null when there's nothing to tap.
 */
function clanEventCta(d: HomeData, ce: ClanEventView, open: string, compact: boolean): Node | null {
  if (!takesNames(ce.modules)) return null;
  const post = (going: boolean): Action => ({ a: 'post', act: 'clan-event-going', args: { id: String(ce.id), going: going ? '1' : '0', open, clan: d.cfg.activeClan?.slug ?? '' } });
  const tap = (label: string, tip: string): Node => (compact ? text(label, 'white', { chip: '#5a5a5a', font: 'small', on: post(true), tip }) : button(label, post(true), tip));
  const done = (label: string, undo: boolean, tip: string): Node => row(chip(label, 'green'), undo ? small('undo', FAINT, { on: post(false), tip }) : undefined, undefined, { gap: 6 });
  const s = ce.signup;
  if (!s) return ce.mine ? done('Going ✓', true, 'Take your name off the list') : tap('I’m going', 'Put your name on the list — your clan sees it here, on the site and in Discord');
  // The host's questions are answered here too (lib/pluginUi/signupPanel clanEventForm).
  const form: Action = { a: 'load', v: 'clan-event-signup', args: { id: String(ce.id), clan: d.cfg.activeClan?.slug ?? '' } };
  if (s.myStatus === 'pending' || s.myStatus === 'approved') {
    const held = done('Registered ✓', s.open, 'Withdraw your sign-up');
    return s.hasForm && s.open && !compact ? col([held, small('Edit answers', GOLD, { on: form, tip: 'Change what you told the host' })], { gap: 4 }) : held;
  }
  if (s.myStatus === 'rejected') return small('The host turned this sign-up down', CORAL);
  if (!s.open) return small(s.reason ?? 'Sign-ups are closed', FAINT);
  if (s.hasForm) return compact ? text('Register', 'white', { chip: '#5a5a5a', font: 'small', on: form, tip: 'The host has a few questions' }) : button('Register', form, 'The host has a few questions — answer them here');
  return tap('Register', 'Put your name down — the host sees it here, on the site and in Discord');
}

function clanEventPage(d: HomeData, ce: ClanEventView): Node[] {
  const picture = ce.icon ? icon(SKILL_KEYS.has(ce.icon) ? { skill: ce.icon, w: 20, h: 20 } : { boss: ce.icon, w: 20, h: 20 }) : undefined;
  const parts: Node[] = [
    col([
      pageHead(home(), 'All events', ce.repeat === 'weekly' ? 'Clan event, every week' : 'Clan event'),
      row(picture, text(ce.title, 'brand', { font: 'bold', wrap: 180 }), undefined, { gap: 6 }),
    ], { gap: 4 }),
  ];
  const about: Node[] = [
    ce.phase === 'live'
      ? clock(ce.occurrence.end, 'Live now, ends in ', 'Just finished', d.now, { color: GREEN, font: 'bold' })
      : clock(ce.occurrence.start, 'Starts in ', 'Starting now', d.now, { font: 'bold' }),
  ];
  if (where(ce)) about.push(text(where(ce), 'text', { wrap: CARD_W }));
  if (ce.host) about.push(muted(`Hosted by ${ce.host}`, { wrap: CARD_W }));
  for (const { slot, channel } of channelList(ce.channels)) about.push(muted(`${CHANNEL_SLOT_LABELS[slot]}: ${slot === 'voice' ? '' : '#'}${channel.name} on Discord`, { wrap: CARD_W }));
  if (ce.description) about.push(muted(ce.description, { wrap: CARD_W }));
  parts.push(section(about));
  if (takesNames(ce.modules)) {
    const s = ce.signup;
    const head = s ? `Registered: ${ce.going}${s.cap != null ? `/${s.cap}` : ''}` : `Going: ${ce.going}`;
    const body: Node[] = [title(head), ...(ce.modules.fee.on ? [row(chip(`Entry ${ce.modules.fee.amount.toLocaleString('en-US')} gp`, 'blue'), undefined, undefined)] : [])];
    if (ce.goingNames.length) body.push(muted(ce.goingNames.join(', ') + (ce.going > ce.goingNames.length ? ` +${ce.going - ce.goingNames.length}` : ''), { wrap: CARD_W }));
    const cta = clanEventCta(d, ce, `clan-event:${ce.id}`, false);
    if (cta) body.push(cta);
    if (s && (s.myStatus === 'pending' || s.myStatus === 'approved')) {
      const waits = [s.myStatus === 'pending' ? 'Waiting on the host' : null].filter(Boolean);
      if (waits.length || s.myFee === 'pending') {
        body.push(text('', 'muted', { wrap: CARD_W, font: 'small', runs: [...waits.map((w) => ({ s: w as string })), ...(s.myFee === 'pending' ? [{ s: `${waits.length ? ', ' : ''}entry fee not marked paid yet`, color: CORAL }] : [])] }));
      }
    }
    // Your action: the gold card, at most one on the page.
    parts.push(section(body, { edge: GOLD }));
  }
  const links: Node[] = [];
  if (ce.surveyOpen && d.clanPath) links.push(siteLink('Answer the survey', 'Tell the host how it went', `${d.clanPath}/clan-events/${ce.id}/survey`));
  if (d.clanPath) links.push(siteLink('Open on Anvil', 'Open this clan event on the Anvil site', `${d.clanPath}/clan-events/${ce.id}`));
  if (links.length) parts.push(col(links, { gap: 6 }));
  return parts;
}

// ---- A live board ----------------------------------------------------------------------------------

type Kind = 'tiles' | 'points' | 'reveal' | 'bounty' | 'ladder' | 'road';
function kindOf(d: HomeData, b: Board): Kind {
  if (b.ladder) return 'ladder';
  const e = d.cfg.event;
  if (e?.snakes) return 'road';
  if (e?.revealPolicy === 'bounty') return 'bounty';
  if (e?.revealPolicy && (e.hiddenTileCount ?? 0) > 0) return 'reveal';
  return b.points ? 'points' : 'tiles';
}
const KIND_WORDS: Record<Kind, string> = { tiles: 'Bingo', points: 'Bingo, points', reveal: 'Showdown', bounty: 'Bounty hunt', ladder: 'Ladder', road: 'Shortcuts and skulls' };
function kindWords(d: HomeData, b: Board, k: Kind): string {
  if (k === 'tiles' && d.soloStandings) return 'Bingo, solo';
  if (k === 'tiles' && b.total > 0) {
    const side = Math.round(Math.sqrt(b.total));
    if (side * side === b.total && side > 1) return `Bingo ${side}×${side}`;
  }
  return KIND_WORDS[k];
}

/** `raceRest`: only what goes under a race's own page (raceUi draws the top and the standings). */
function boardPage(d: HomeData, b: Board, raceRest = false): Node[] {
  const tiles = new Map((d.cfg.panel?.tiles ?? []).map((t) => [t.tileId, t]));
  const event = d.cfg.event;
  const feedChat = event?.id ? boardFeedLinks(event.id, { open: 'board', label: b.title }, d.feedTab, d.chatOn ?? true) : null;
  if (raceRest) return [...(feedChat ? [feedChat] : []), ...boardTail(d, b, tiles, event, true)];
  const k = kindOf(d, b);
  const parts: Node[] = [pageHead(home(), 'All events', kindWords(d, b, k), b.title)];
  const other = switcher(d, b.id);
  if (other) parts.push(other);
  // Not playing this board (an alt while the main is on a team): the whole board, read-only.
  if (b.spectating && b.total > 0) {
    const eventId = d.cfg.homeBoard?.eventId ?? 0;
    return [...parts, section([muted(b.note ?? '', { wrap: CARD_W }), button('View the board', { a: 'load', v: 'board', args: { event: String(eventId), back: 'board', backLabel: b.title } })])];
  }
  const top = topCard(d, b, k, tiles);
  if (top) parts.push(top);
  const next = d.live ? nextCard(d, b, k, tiles) : null;
  if (next) parts.push(next);
  if (d.live && (k === 'reveal' || k === 'bounty')) {
    const track = revealTrack(d, k, tiles, b.title);
    if (track) parts.push(track);
  }
  if (d.live && event && (k === 'ladder' || event.missions?.length || event.lockedMissions?.length)) parts.push(missionsCard(d, event, b.title, k === 'ladder'));
  if (feedChat) parts.push(feedChat);
  parts.push(...standingsPart(d, b));
  parts.push(...boardTail(d, b, tiles, event, false));
  return parts;
}

/** A goals board's page: done of set, each goal with how far along it is, and the site link. No feed, chat, teams or points. */
function goalsPage(d: HomeData, b: Board): Node[] {
  const goals = [...(d.cfg.panel?.tiles ?? [])].sort((x, y) => x.position - y.position);
  const done = goals.filter((t) => t.complete).length;
  const head = pageHead(home(), 'All events', 'Goals', b.title);
  const site = button('Open on the Anvil website', { a: 'site', path: goalBoardPath(b.id) });
  if (!goals.length) return [head, section([muted('No goals set yet. Add them on the website.', { wrap: CARD_W }), site])];
  const line = (t: PanelTile) =>
    row(
      text(clip(t.label, 26), t.complete ? FAINT : '#e6e6e6'),
      undefined,
      t.complete ? small('Done', GREEN) : t.goal > 1 ? small(`${count(Math.min(t.current, t.goal))} / ${count(t.goal)}`, SOFT) : small('Not yet', FAINT),
    );
  return [
    head,
    section([
      big(done >= goals.length ? `All ${count(goals.length)} done` : `${count(done)} of ${count(goals.length)} done`),
      ...(goals.length > 2 ? [cells(done, goals.length)] : []),
    ]),
    section([...more(goals.filter((t) => !t.complete).concat(goals.filter((t) => t.complete)).map(line), 8, `goals:${b.id}`)]),
    site,
  ];
}

/** On one board's page, the character's other live boards, one tap away (the board switcher). */
function switcher(d: HomeData, current: number): Node | null {
  const others = (d.cfg.boards ?? []).filter((m) => m.eventId !== current && !m.goals);
  if (!others.length) return null;
  return section([
    muted('Your other live boards'),
    ...more(others.map((m) => link(clip(m.tilesTotal > 0 ? `${m.name}, ${count(m.tilesComplete)} / ${count(m.tilesTotal)}` : m.name, 32), home(`board:${m.eventId}`), `Open ${m.name}`)), SWITCHER_SHOWN, `switcher:${current}`),
  ]);
}

/** Where you are: the tally, your place, a bar, and one quiet line with the clock. */
function topCard(d: HomeData, b: Board, k: Kind, tiles: Map<number, PanelTile>): Node | null {
  if (b.total <= 0 && k !== 'ladder') return section([big(b.title), muted(b.note ?? 'No active event yet.', { wrap: CARD_W })]);
  const p = placeOf(d);
  const e = d.cfg.event;
  const ends = d.live && endOf(d) ? clock(endOf(d), 'Ends in ', 'Ended', d.now) : undefined;
  const whoLine = (extra: string[] = []) => muted(clip([p.team, ...extra, p.gap].filter(Boolean).join(', '), 34), { wrap: CARD_W });
  if (k === 'ladder' && e) {
    const m = e.monthlyStandings;
    const ranked = !!m && m.yourRank > 0;
    return section([
      row(undefined, big(ranked ? `#${m!.yourRank} this month` : 'Unranked'), ranked ? text(`${count(m!.yourPoints)} pts`, SOFT) : undefined),
      muted(ranked ? (e.standings && e.standings.yourRank > 0 ? `#${e.standings.yourRank} all-time` : 'This month’s ladder') : 'Finish a mission to get on the board', { wrap: CARD_W }),
      ...(d.boardPath ? [siteLink('View standings', 'Open the full standings on the Anvil site', d.boardPath)] : []),
    ]);
  }
  if (k === 'road' && e?.snakes) {
    const r = e.snakes;
    const head = r.finished ? (r.place === 1 ? 'First over the line' : r.place ? `${ordinal(r.place)} over the line` : 'Over the line') : r.step > 0 ? `Step ${count(r.step)} of ${count(r.steps)}` : 'At the start';
    return section([row(undefined, big(head), placeNode(p)), tally(b.done, b.total, false), row(whoLine([]), undefined, ends)]);
  }
  const open = [...tiles.values()];
  const hidden = e?.hiddenTileCount ?? 0;
  if (k === 'reveal' && e) {
    const done = open.filter((t) => t.complete).length;
    return section([
      { t: 'countdown', at: e.nextRevealAt ?? null, prefix: 'Next reveal in ', due: 'Revealing…', none: 'Waiting on the host', font: 'bold', color: BLUE },
      row(undefined, text(clip([`${count(b.done)} ${b.points ? 'pts' : 'tiles'}`, placeText(p)].filter(Boolean).join(', '), 24), 'text'), muted(`${open.length} of ${open.length + hidden} open`)),
      cells(done, open.length + hidden, open.length - done),
      whoLine([`${hidden} hidden`]),
    ]);
  }
  if (k === 'bounty') {
    const live = open.filter((t) => !t.complete).length;
    const done = open.length - live;
    return section([
      row(undefined, big(`${live} ${live === 1 ? 'bounty' : 'bounties'} open`), placeNode(p)),
      cells(done, open.length + hidden, live),
      muted(clip([e ? revealNote(e, d.now) : null, p.team ? `${p.team} ${count(b.done)} ${b.points ? 'pts' : 'tiles'}` : null].filter(Boolean).join(', '), 40), { wrap: CARD_W }),
    ]);
  }
  if (d.soloStandings && p.rank != null && p.of > 1) {
    return section([
      row(undefined, withMove(big(`${ordinal(p.rank)} of ${count(p.of)}`), p.move), text(`${count(b.done)} / ${count(b.total)} ${b.points ? 'pts' : 'tiles'}`, SOFT)),
      tally(b.done, b.total, b.points),
      row(muted(clip(p.gap ?? 'Solo board', 22)), undefined, ends),
    ]);
  }
  // A live Point Hunt board with standings: Standings already shows rank and points, and the clock rides on Nearest tiles.
  if (b.points && hasStandings(d) && nearestOf(tiles).length) return null;
  const head = b.points ? `${count(b.done)} pts` : `${count(b.done)} of ${count(b.total)} tiles`;
  return section([
    row(undefined, big(head), placeNode(p)),
    tally(b.done, b.total, b.points),
    // The points total and the clock each get room: side by side they ran into each other.
    ...(b.points ? [whoLine([`${count(b.total)} pts on the board`]), row(undefined, undefined, ends)] : [row(whoLine([]), undefined, ends)]),
  ]);
}

/** A tile to open, with its count and bar: a row in the gold card or a list. */
function tileLine(t: PanelTile, title: string, right?: Node, sub?: Node): Node {
  const moving = !t.complete && t.goal > 1;
  const prog = moving ? text(`${count(Math.min(t.current, t.goal))}/${count(t.goal)}`, PROGRESS, { font: 'small', live: { tile: t.tileId, cur: t.current, goal: t.goal, fmt: 'raw' } }) : undefined;
  const lines: Node[] = [];
  if (moving && t.current > 0) lines.push(thin(percent(t.current, t.goal), false, { tile: t.tileId, cur: t.current, goal: t.goal }));
  if (sub) lines.push(sub);
  return openRow(text(clip(t.label, 24), '#e6e6e6'), right ?? prog, lines, openTile(t.tileId, title), tileTip(t));
}

/** The open tiles closest to done, nearest first. */
function nearestOf(tiles: Map<number, PanelTile>): PanelTile[] {
  return [...tiles.values()].filter((t) => !t.complete).sort((x, y) => frac(y) - frac(x) || x.position - y.position).slice(0, NEAREST);
}

/** Whether the board page will show a Standings card with rows (rank and score live there). */
function hasStandings(d: HomeData): boolean {
  return !!d.live && !d.standingsNotice && !!(d.soloStandings || d.teamStandings || d.standings.length);
}

/** At most one gold card: the starting shot, the mission running out, the tile just opened, or the nearest. */
function nextCard(d: HomeData, b: Board, k: Kind, tiles: Map<number, PanelTile>): Node | null {
  if (d.cfg.startProof) return goldCard('Up next: starting shot', [{ t: 'native', name: 'start-proof' }]);
  const e = d.cfg.event;
  // A road: the one tile that counts, the one on the team's step.
  if (k === 'road' && e?.snakes) {
    const r = e.snakes;
    if (r.finished) return null;
    const t = r.tileId != null ? tiles.get(r.tileId) : undefined;
    if (!t) return goldCard('Your step', [muted(r.step > 0 ? 'Your tile is done. The die rolls you on.' : 'The road opens when the event starts.', { wrap: CARD_W })]);
    const how = t.complete ? 'Done. The die rolls you on.' : r.roll === 'captain' ? 'Only this tile counts. Finish it, then your captain rolls.' : 'Only this tile counts. Finish it and the die rolls you on.';
    return goldCard('Your step', [muted(how, { wrap: CARD_W }), tileLine(t, b.title)]);
  }
  if (k === 'ladder' && e) {
    const live = (e.missions ?? []).filter((m) => !tiles.get(m.tileId)?.complete).sort((x, y) => (ms(x.expiresAt) < 0 ? Infinity : ms(x.expiresAt)) - (ms(y.expiresAt) < 0 ? Infinity : ms(y.expiresAt)));
    const m = live[0];
    if (!m) return null;
    const val = liveValue(m.points, m.revealedAt, e.decay ?? null, d.now);
    const t = tiles.get(m.tileId) ?? { tileId: m.tileId, label: m.label, current: 0, goal: 0, points: m.points, complete: false, position: 0, description: null };
    const worth = small(val === m.points ? `${m.points}` : `${m.points} → ${val}`, val < m.points ? CORAL : val > m.points ? GREEN : SOFT);
    return goldCard('Up next', [tileLine({ ...t, label: m.label }, b.title, worth, m.expiresAt ? clock(m.expiresAt, 'Expires in ', 'Expired', d.now) : undefined)]);
  }
  if (k === 'reveal' || k === 'bounty') {
    const fresh = foldFeed(d.feed).find((x) => x.kind === 'reveal' && tiles.has(x.tileId) && !tiles.get(x.tileId)!.complete);
    if (fresh) {
      const t = tiles.get(fresh.tileId)!;
      return goldCard('Up next', [muted(k === 'bounty' ? 'First team to finish it takes the points.' : t.current > 0 ? 'Just opened. Your team is on it.' : 'Just opened. Nobody has it yet.', { wrap: CARD_W }), tileLine(t, b.title, b.points ? chip(`${t.points} pts`, 'blue') : undefined)]);
    }
  }
  // A Point Hunt board: its nearest tiles and what each is worth lead the page (one card, not two).
  if (b.points) {
    const near = nearestOf(tiles);
    if (!near.length) return null;
    const ends = endOf(d) ? clock(endOf(d), 'Ends in ', 'Ended', d.now) : undefined;
    const foot = hasStandings(d) ? [row(muted(`${count(b.total)} pts on the board`), undefined, ends)] : [];
    return goldCard('Nearest tiles', [...more(near.map((t) => tileLine(t, b.title, chip(`${t.points} pts`, 'blue'))), 3, `nearest:${b.id}`, 5), ...foot]);
  }
  const nearest = [...tiles.values()].filter((t) => !t.complete).sort((x, y) => frac(y) - frac(x) || x.position - y.position).slice(0, 2);
  if (!nearest.length) return null;
  return goldCard('Closest to done', [...nearest.map((t) => tileLine(t, b.title, b.points && !(t.goal > 1 && !t.complete) ? chip(`${t.points} pts`, 'blue') : undefined))]);
}

/** A showdown's reveals or a bounty hunt's bounties so far, as a vertical track. */
function revealTrack(d: HomeData, k: Kind, tiles: Map<number, PanelTile>, title: string): Node | null {
  const e = d.cfg.event!;
  const reveals = foldFeed(d.feed).filter((x) => x.kind === 'reveal' && tiles.has(x.tileId)).reverse().slice(-4);
  const hidden = e.hiddenTileCount ?? 0;
  if (!reveals.length && hidden <= 0) return null;
  const sub = (s: string, color: Color = FAINT) => small(s, color, { wrap: 170 });
  const newestOpen = [...reveals].reverse().find((r) => !tiles.get(r.tileId)!.complete)?.tileId;
  const stops: { dot: 'done' | 'now' | 'todo' | 'end'; head: Node; sub: Node; on?: Action }[] = reveals.map((r) => {
    const t = tiles.get(r.tileId)!;
    const on = openTile(t.tileId, title);
    if (t.complete) return { dot: 'done', head: text(clip(t.label, 26), GREEN), sub: sub(k === 'bounty' ? `Claimed by your team${b2p(t)}` : 'Done by your team', GREEN), on };
    if (t.tileId === newestOpen) return { dot: 'now', head: text(clip(t.label, 26), 'white', { font: 'bold' }), sub: sub('Open now', GOLD), on };
    return { dot: 'todo', head: text(clip(t.label, 26), 'text'), sub: sub('Open'), on };
  });
  if (hidden > 0) {
    if (k === 'reveal' && e.nextRevealAt) stops.push({ dot: 'end', head: text('Next reveal', 'white', { font: 'bold' }), sub: clock(e.nextRevealAt, 'in ', 'any minute', d.now) });
    stops.push({ dot: 'todo', head: text(`${hidden} more ${k === 'bounty' ? '' : 'hidden'}`.trim(), 'text'), sub: sub(k === 'bounty' ? 'Drawn one at a time' : 'Names stay hidden until each drops') });
  }
  return col([title2(k === 'bounty' ? 'Bounties so far' : 'Reveals'), ...stops.map((s, i) => stop(s.dot, s.head, s.sub, s.on, i === stops.length - 1))], { gap: 0 });
}
const b2p = (t: PanelTile) => (t.points > 1 ? `, ${t.points} pts` : '');
const title2 = (s: string): Node => col([title(s), gap(4)]);

/** Missions as a track: Live (coral under 15 minutes), Done, Expired, Locked. */
function missionsCard(d: HomeData, e: NonNullable<HomeConfig['event']>, boardTitle: string, ladder: boolean): Node {
  const tiles = new Map((d.cfg.panel?.tiles ?? []).map((t) => [t.tileId, t]));
  const missions = e.missions ?? [];
  const locked = e.lockedMissions ?? [];
  const none = ladder ? 'Next on a claim' : 'Whenever staff drop it';
  const head = row(undefined, title('Missions'), { t: 'countdown', at: e.nextRevealAt ?? null, prefix: 'Next in ', due: 'Dropping…', none, font: 'small', color: BLUE });
  // Built first, drawn after trimming: live missions always show, finished ones only the latest
  // two and locked ones the next two, so a long event never grows the card without end.
  type Spec = { kind: 'done' | 'live' | 'locked'; draw: (last: boolean) => Node };
  const specs: Spec[] = [];
  missions.forEach((m) => {
    const val = liveValue(m.points, m.revealedAt, e.decay ?? null, d.now);
    const p = tiles.get(m.tileId);
    const hours = m.expiresAt && m.revealedAt ? (ms(m.expiresAt) - ms(m.revealedAt)) / 3_600_000 : null;
    const st = missionTileState({ revealedAt: m.revealedAt, expiryHours: hours != null && Number.isFinite(hours) ? hours : null }, { done: !!p?.complete, now: d.now });
    const on = openTile(m.tileId, boardTitle);
    const worth = val === m.points ? String(m.points) : `${m.points} → ${val}`;
    if (st.kind === 'done') {
      specs.push({ kind: 'done', draw: (last) => stop('done', row(undefined, text(clip(m.label, 22), GREEN), muted(worth)), small('Done', GREEN), on, last) });
    } else if (st.kind === 'expired') {
      specs.push({ kind: 'done', draw: (last) => stop('todo', row(undefined, text(clip(m.label, 22), 'muted'), muted(worth)), small('Expired', FAINT), on, last) });
    } else {
      const prog = p && p.goal > 1 ? `, ${count(Math.min(p.current, p.goal))}/${count(p.goal)}` : '';
      const sub: Node = m.expiresAt
        ? clock(m.expiresAt, `Live${prog}, ends in `, 'Expired', d.now)
        : small(`Live${val > m.points ? ', growing' : ''}${prog}`, BLUE);
      specs.push({ kind: 'live', draw: (last) => stop('now', row(undefined, text(clip(m.label, 22), 'white'), small(worth, val < m.points ? CORAL : val > m.points ? GREEN : SOFT)), sub, on, last) });
    }
  });
  locked.forEach((m) => {
    specs.push({ kind: 'locked', draw: (last) => stop('todo', row(undefined, text(clip(m.label, 22), 'muted'), muted('Locked')), small('Not announced yet', FAINT), undefined, last) });
  });
  const finished = specs.filter((x) => x.kind === 'done');
  const lockedSpecs = specs.filter((x) => x.kind === 'locked');
  const keepDone = new Set(finished.slice(-MISSIONS_DONE_SHOWN));
  const keepLocked = new Set(lockedSpecs.slice(0, MISSIONS_LOCKED_SHOWN));
  const kept = specs.filter((x) => x.kind === 'live' || keepDone.has(x) || keepLocked.has(x));
  const earlier = finished.length - keepDone.size;
  const later = lockedSpecs.length - keepLocked.size;
  const stops: Node[] = [];
  if (earlier > 0) stops.push(muted(`${earlier} earlier mission${earlier === 1 ? '' : 's'} finished`));
  stops.push(...kept.map((x, i) => x.draw(i === kept.length - 1)));
  if (later > 0) stops.push(muted(`+${later} more locked`));
  if (!stops.length) stops.push(muted('Waiting for the next mission…'));
  return section([head, col(stops)]);
}

/** The standings, compact on every board: the top three and your own, the rest one click away. */
function standingsPart(d: HomeData, b: Board): Node[] {
  if (!d.live || b.ladder) return [];
  if (d.standingsNotice) return [section([title('Standings'), muted(d.standingsNotice, { wrap: CARD_W })])];
  const solo = d.soloStandings ?? null;
  const many = !solo ? d.teamStandings ?? null : null;
  if (solo) return soloStandingRows(solo, teams(b.title));
  if (many) return teamStandingRows(many, b.title);
  if (!d.standings.length) return [button('Teams', teams(b.title), 'Who’s on which team')];
  const line = (t: RosterTeamOut) => {
    const ink: Color = t.yours ? GOLD : SOFT;
    return row(withMove(text(`${t.rank}  ${clip(t.name, 18)}${t.yours ? ', you' : ''}`, ink, { icon: swatch(t.color) }), t.move), undefined, text(t.score ?? '', t.yours ? GOLD : FAINT), {
      tip: `${t.name} — ${t.members} member${t.members === 1 ? '' : 's'}. Click for the roster.`,
      on: teams(b.title),
      gap: 6,
    });
  };
  const n = d.standings.length;
  return [standingsCard(compactStandings(d.standings, (t) => !!t.yours, line, teams(b.title), `board:${b.id}`), `${n} team${n === 1 ? '' : 's'}`, link('All teams & members', teams(b.title), 'Who’s on which team'))];
}

const swatch = (color: string | null | undefined) => icon({ glyph: 'swatch', color: (/^#[0-9a-f]{6}$/i.test(color ?? '') ? color : '#989898') as Color, w: 8, h: 8 });

/** The "Tracked on screen" card for this board's page: every pin, on any board, or null. */
function trackedOf(d: HomeData, b: Board): Node | null {
  const event = d.cfg.event;
  if (!d.live || !event) return null;
  // views.ts looks every pin up (other boards too); without that, this board's own from the panel tiles.
  const own = (d.cfg.panel?.tiles ?? []);
  const rows = d.pinRows ?? (d.pins ?? []).flatMap((id) => {
    const t = own.find((x) => x.tileId === id);
    return t ? [{ tileId: id, label: t.label, eventId: event.id, board: null, cur: t.current, goal: t.goal, done: t.complete }] : [];
  });
  return trackedCard(rows, event.id, home('board'));
}

/** Under the standings: pins, who's active, the feed and the nearest tiles. */
function boardTail(d: HomeData, b: Board, tiles: Map<number, PanelTile>, event: HomeConfig['event'], race: boolean): Node[] {
  const parts: Node[] = [];
  // On a race the starting shot sits under the race's own page (it has no gold card of ours).
  if (race && d.live && d.cfg.startProof) parts.push({ t: 'native', name: 'start-proof' });

  // Race boards draw it inside their own page (raceUi), right under the next tile.
  if (!race) {
    const tr = trackedOf(d, b);
    if (tr) parts.push(tr);
  }

  const active = (d.cfg.panel?.activeNow ?? []).filter((a) => tiles.has(a.tileId) && !tiles.get(a.tileId)!.complete && a.workers.length);
  if (d.live && active.length && !race) {
    parts.push(section([title('Active now'), ...more(active.map((a) => progressRow(tiles.get(a.tileId)!.label, tiles.get(a.tileId)!, a, a.self ? 'brand' : IN_PROGRESS, b.title)), 2, `active:${b.id}`, 8)]));
  }

  const feed = foldFeed(d.feed).filter((e) => e.kind !== 'reveal');
  if (d.live && feed.length) parts.push(activityCard(d, feed, tiles, b));

  // The buttons below sit under the Feed | Chat row: keep a gap so they never touch.
  // Space the button off a bare row (Feed | Chat) only: after a card the column's own spacing is enough.
  const spacer = (): Node[] => ((parts[parts.length - 1] as { card?: boolean } | undefined)?.card ? [] : [gap(8)]);
  // Every tile on the board, not the steps on the route (b.total counts steps on a race).
  const raceTiles = d.raceBoard?.board.tiles.length ?? b.total;
  if (d.live && b.total > 0 && race) parts.push(...spacer(), button(`View all ${raceTiles} tiles`, allTiles(b.title), 'Every tile on the route, with search'));
  // A road holds one tile at a time here; the whole road, jumps and all, is on the site.
  else if (d.live && event?.snakes) {
    if (d.boardPath) parts.push(...spacer(), siteLink('View the road', 'The whole road, its shortcuts and skulls, on the Anvil site', d.boardPath));
  } else if (d.live && b.total > 0) {
    parts.push(...spacer(), button(b.points ? 'View all tiles' : `View all ${b.total} tiles`, allTiles(b.title), 'Search the full board, including manual tiles'), { t: 'warm', on: allTiles(b.title) });
  }
  return parts;
}

/** The team's latest, a few lines: finished tiles green, yours gold; the rest on the Feed. */
function activityCard(d: HomeData, entries: ActivityEntry[], tiles: Map<number, PanelTile>, b: Board): Node {
  const lines = entries.slice(0, ACTIVITY_SHOWN).map((e) => {
    const line = feedLine(e);
    const color: Color = e.kind === 'complete' ? GREEN : e.isSelf ? GOLD : 'text';
    const t = tiles.get(e.tileId);
    const others = (e.participants ?? []).filter((p) => p && p !== e.player);
    const detail = e.kind === 'complete' && others.length ? `${line} — with ${others.join(', ')}` : line;
    return text(clip(`${e.kind === 'complete' ? '✓ ' : ''}${line}`, 36), color, { tip: t ? `${tileTip(t)}\n\n${detail}` : detail, ...(e.tileId > 0 ? { on: openTile(e.tileId, b.title) } : {}) });
  });
  const shown = 4;
  const event = d.cfg.event;
  const rest = entries.length - shown;
  const toFeed: Action | null = event?.id
    ? d.feedTab ? { a: 'tab', tab: 'feed', args: { s: `event:${event.id}`, p: 'feed' } } : { a: 'load', v: 'feed', args: { s: `event:${event.id}`, p: 'feed', back: 'board', backLabel: b.title } }
    : null;
  const body = rest > 0 && toFeed ? [...lines.slice(0, shown), link(`+${rest} more`, toFeed, 'This board’s feed')] : more(lines, shown, `activity:${b.id}`, 3);
  return section([title(b.ladder ? 'Recent activity' : 'Team activity'), ...body], { gap: 4 });
}

const frac = (t: PanelTile) => (t.goal > 0 ? Math.min(1, t.current / t.goal) : 0);

/**
 * A players board's standings: the top, a "· · ·" over each stretch left out, and the caller's own
 * line(s) with their neighbours. A row looks the player up.
 */
export function soloStandingRows(w: StandingsWindow<RosterPersonOut>, all?: Action): Node[] {
  const line = (p: RosterPersonOut) => {
    const ink: Color = p.you ? GOLD : SOFT;
    return row(withMove(row(text(p.rank == null ? '–' : `${p.rank}`, ink, { w: 26 }), nameText(p.name, ink), undefined, { gap: 2 }), p.move), undefined, text(p.score ?? '', p.you ? GOLD : FAINT), {
      tip: `Look up ${p.name}`,
      on: { a: 'lookup', rsn: p.name },
      gap: 6,
    });
  };
  const rows = compactStandings(windowRows(w), (p) => !!p.you, line, null, 'players', w.total);
  const foot: Node[] = [];
  if (w.mineMore > 0) foot.push(muted(`+${w.mineMore} more of your accounts`));
  if (all) foot.push(link(w.complete ? 'Players' : `View all ${w.total.toLocaleString('en-US')} players`, all, 'Every player, a page at a time, with a search by name'));
  return [standingsCard([...rows, ...foot], `${w.total.toLocaleString('en-US')} player${w.total === 1 ? '' : 's'}`)];
}

/** A many-teams board's standings: like the players cut, each row a team with its colour and size. */
export function teamStandingRows(w: StandingsWindow<RosterTeamOut>, title: string): Node[] {
  const line = (t: RosterTeamOut) => {
    const ink: Color = t.yours ? GOLD : SOFT;
    const singleton = t.members === 1 && !!t.soleMember;
    const label = singleton ? t.soleMember! : t.name;
    const on: Action = singleton
      ? { a: 'lookup', rsn: t.soleMember! }
      : { a: 'load', v: 'teams', args: { event: '0', team: String(t.teamId), back: 'board', backLabel: title } };
    return row(
      withMove(text(`${t.rank == null ? '–' : t.rank}  ${clip(label, 16)}${t.yours && !singleton ? `, ${t.members} members` : ''}`, ink, { icon: swatch(t.color) }), t.move),
      undefined,
      text(t.score ?? '', t.yours ? GOLD : FAINT),
      { tip: singleton ? `Look up ${t.soleMember}` : `${t.name} — ${t.members} members. Click for the roster.`, on, gap: 6 },
    );
  };
  const rows = compactStandings(windowRows(w), (t) => !!t.yours, line, null, `teams:${title}`, w.total);
  const foot: Node[] = [];
  if (w.mineMore > 0) foot.push(muted(`+${w.mineMore} more of your teams`));
  foot.push(link(w.complete ? 'All teams & members' : `View all ${w.total.toLocaleString('en-US')} teams`, teams(title), 'Every team, a page at a time, with a search by team or player name'));
  return [standingsCard([...rows, ...foot], `${w.total.toLocaleString('en-US')} team${w.total === 1 ? '' : 's'}`)];
}

const teams = (title: string): Action => ({ a: 'load', v: 'teams', args: { event: '0', back: 'board', backLabel: title } });

/** A tile's line: name and count, a "who" byline, a bar; a click opens it on the board page. */
function progressRow(label: string, t: PanelTile, a: PanelActive | null, color: Color, title: string): Node {
  const value = t.goal > 0 ? `${count(t.current)} / ${count(t.goal)}` : '';
  const who = a ? workersLine(a) : '';
  const moving = !t.complete && t.goal > 0;
  return col(
    [
      row(undefined, text(clip(label, 24), a?.self ? 'brand' : 'text'), muted(value, { tip: t.complete ? undefined : exact(t.current, t.goal), ...(moving ? { live: { tile: t.tileId, cur: t.current, goal: t.goal, fmt: 'of' } } : {}) })),
      ...(t.sets ? [muted(clip(t.sets, 40), { tip: t.sets })] : []),
      ...(who ? [text(clip(who, 36), a?.self ? 'brand' : 'muted', { tip: who, font: 'small' })] : []),
      { t: 'bar', pct: t.complete ? 100 : percent(t.current, t.goal), color: t.complete ? 'done' : color, h: 5, bg: 'panel', ...(moving ? { live: { tile: t.tileId, cur: t.current, goal: t.goal } } : {}) },
    ],
    { on: openTile(t.tileId, title), tip: tileTip(t), gap: 3 },
  );
}

const tileTip = (t: PanelTile) => (t.description?.trim() && t.description.trim().toLowerCase() !== t.label.trim().toLowerCase() ? `${t.label}\n${t.description.trim()}` : t.label);

// ---- A weekly, and a bingo on the schedule -----------------------------------------------------

const ORDINAL = ['1st', '2nd', '3rd'];
/** The prize ladder: one line per paying place, with the pot when more than one place pays. */
function weeklyPrizeCard(w: ScheduleWeekly): Node | null {
  const gp = w.prizeGp ?? [];
  if (!gp.length) return null;
  const pot = gp.reduce((a, b) => a + b, 0);
  // Paid from the clan's Hardcore Worlds coffer: the panel can't draw the game's icon (icon nodes
  // take game sprites, not pictures), so the amounts say "HCW gp" and the tooltip says the rest.
  const hcw = w.prizeCurrency === 'hcw';
  const tip = hcw ? { tip: HCW_PRIZE_TITLE } : {};
  const total = gp.length > 1 ? `${formatGp(pot)}${hcw ? ' HCW gp' : ''} in all` : hcw ? 'HCW gp' : null;
  return section([
    row(title('Prizes'), undefined, total ? muted(total, tip) : undefined),
    ...gp.map((n, i) =>
      row(text(ORDINAL[i] ?? `${i + 1}th`, i === 0 ? GOLD : SOFT), undefined, text(hcw ? `${formatGp(n)} HCW gp` : formatGp(n), i === 0 ? GOLD : 'white', { font: i === 0 ? 'bold' : 'regular', ...tip })),
    ),
  ]);
}

/** "21 Nov 20:00": a date and time in UTC, short enough for the panel. */
const utcDayTime = (iso: string): string => {
  const t = new Date(iso);
  if (Number.isNaN(t.getTime())) return '?';
  const day = t.toLocaleDateString('en-GB', { day: 'numeric', month: 'short', timeZone: 'UTC' });
  return `${day} ${t.toLocaleTimeString('en-GB', { hour: '2-digit', minute: '2-digit', timeZone: 'UTC' })}`;
};

/**
 * Everything an item hunt is after, one row each with its picture, so nobody has to open the site to
 * see the list: who got it first (green), else its points on a points hunt, else "not yet".
 */
function huntTargetsCard(w: ScheduleWeekly): Node | null {
  if (w.rushRules) return rushDropsCard(w);
  const items = w.huntItems ?? [];
  if (!items.length) return null;
  const found = items.filter((it) => it.got).length;
  const allPets = /^pet hunt/i.test(w.title || '') || w.metricLabel.toLowerCase().startsWith('pet');
  return section(
    [
      row(title(w.rushRules ? 'Drops that score' : allPets ? 'Pets' : 'Targets'), undefined, muted(found ? `${found} of ${items.length} found` : `${items.length} to find`)),
      ...items.map((it) => {
        const name = text(clip(it.name, 18), it.got ? 'white' : SOFT, { icon: icon({ item: it.id, w: 24, h: 22 }), tip: it.name });
        const right = it.got
          ? small(`✓ ${clip(it.got.rsn, 11)}${it.n ? ` +${it.n - 1}` : ''}`, GREEN, { tip: `First: ${it.got.rsn}${it.n ? ` (${it.n} in all)` : ''}` })
          : small(it.pts ? `${it.pts} pts` : 'not yet', FAINT);
        const line = row(name, undefined, right, { gap: 6 });
        if (!it.bounty) return line;
        // "Bounty 20m / 10m · 1 of 2 claimed (Minyol)", under the row it pays for.
        const b = it.bounty;
        const words = `Bounty ${b.amounts.map(formatGp).join(' / ')}, ${b.claimedBy.length === 0 ? 'open' : `${b.claimedBy.length} of ${b.amounts.length} claimed`}`;
        return col([line, small(clip(words, 34), b.claimedBy.length < b.amounts.length ? GOLD : FAINT, { tip: b.claimedBy.length ? `Claimed by ${b.claimedBy.join(', ')}` : 'Nobody has claimed it yet' })], { gap: 1 });
      }),
    ],
    { gap: 4 },
  );
}

/** A Boss Rush's rules, spelled out where the player looks: what scores, what costs, who counts. */
function rushRulesCard(w: ScheduleWeekly, open: boolean): Node | null {
  const rules = w.rushRules ?? [];
  if (!rules.length) return null;
  const key = `rush-rules:${w.id}`;
  const flip: Action = { a: 'flip', key };
  // One rule a row: the name, its worth on the right, a line more under it when it helps. Spaced, so
  // it reads at a glance.
  const ruleRows = rules.map((r) =>
    col(
      [
        row(text(r.k, SOFT), undefined, text(r.v, /^-/.test(r.v) ? CORAL : /^\+/.test(r.v) ? GOLD : 'white', { font: 'bold', align: 'r' }), { gap: 6 }),
        ...(r.note ? [small(r.note, FAINT, { wrap: true })] : []),
      ],
      { gap: 1 },
    ),
  );
  const gp = w.prizeGp ?? [];
  const hcw = w.prizeCurrency === 'hcw';
  const prizeRows = gp.map((n, i) =>
    row(text(ORDINAL[i] ?? `${i + 1}th`, i === 0 ? GOLD : SOFT), undefined, text(hcw ? `${formatGp(n)} HCW gp` : formatGp(n), i === 0 ? GOLD : 'white', { font: i === 0 ? 'bold' : 'regular', ...(hcw ? { tip: HCW_PRIZE_TITLE } : {}) })),
  );
  const head = (arrow: string) =>
    row(title(gp.length ? 'How it scores, prizes' : 'How it scores'), undefined, link(arrow, flip), { gap: 6, on: flip });
  const body = col(
    [
      head('Hide'),
      ...ruleRows,
      ...(prizeRows.length ? [gap(4), row(title('Prizes'), undefined, gp.length > 1 ? muted(`${formatGp(gp.reduce((a, b) => a + b, 0))}${hcw ? ' HCW gp' : ''} in all`) : undefined), ...prizeRows] : []),
    ],
    { gap: 7 },
  );
  // Closed once it runs (the standings matter then), open before it starts.
  const shut = head('Show');
  return section([{ t: 'toggle', key, off: open ? body : shut, lit: open ? shut : body }]);
}

/** The drops a Boss Rush scores, most points first; a drop worth nothing is not listed. Who got each, once someone has. */
function rushDropsCard(w: ScheduleWeekly): Node | null {
  const items = (w.huntItems ?? []).filter((it) => (it.pts ?? 0) > 0).sort((a, b) => (b.pts ?? 0) - (a.pts ?? 0));
  if (!items.length) return null;
  const rows = items.map((it) => {
    const name = text(clip(it.name, 19), it.got ? 'white' : SOFT, { icon: icon({ item: it.id, w: 24, h: 22 }), tip: it.got ? `${it.name}: first ${it.got.rsn}${it.n ? ` (${it.n} in all)` : ''}` : it.name });
    // Gold whoever has one: a got row still scores for everyone (bar a "first only" row, which reads taken).
    const taken = !!it.first && !!it.got;
    const label = it.first ? `+${it.pts} first` : it.once ? `+${it.pts} once` : `+${it.pts}`;
    const tip = it.first ? (taken ? `Taken by ${it.got!.rsn}` : 'Only the first player to get one scores it') : it.once ? 'Only your first one scores' : undefined;
    return row(name, undefined, text(label, taken ? FAINT : GOLD, { font: 'bold', ...(tip ? { tip } : {}) }), { gap: 6 });
  });
  return section([row(title('Drops that score'), undefined, muted(`${items.length}`)), ...more(rows, 5, `rush-drops:${w.id}`, 4)], { gap: 4 });
}

function weeklyPage(d: HomeData, w: ScheduleWeekly): Node[] {
  const upcoming = w.status !== 'active';
  const s = d.weekly.get(w.id);
  const path = `${d.clanPath}/weekly/${w.id}`;
  const headcount = s && s.total > 0 ? `${s.total} ${s.total === 1 ? 'player' : 'players'}` : null;
  const parts: Node[] = [pageHead(home(), 'All events', w.rushRules ? 'Boss Rush' : weeklyKind(w.type), w.title || `${w.metricLabel} week`)];
  const you = s?.you;
  const top: Node[] = upcoming
    ? [
        // Each on its own line: side by side the clock and the name clipped each other ("Starts in 4…").
        clock(w.startDate, 'Starts in ', 'Starting…', d.now, { font: 'bold' }),
        ...(w.rushRules ? [] : [text(w.metricLabel, SOFT, { icon: weeklyIcon(w), wrap: 175 })]),
        muted(`${utcDayTime(w.startDate)} to ${utcDayTime(w.endDate)} UTC`, { wrap: true }),
        muted('Standings appear here when it starts.', { wrap: true }),
      ]
    : [
        // What it is, whole, on its own line; then where you stand; then the clock. Side by side the
        // name was clipped and its picture sat in the middle of the card.
        ...(w.rushRules ? [] : [text(w.metricLabel, SOFT, { icon: weeklyIcon(w), wrap: 175 })]),
        withMove(big(you && you.gained > 0 ? `#${you.rank}, ${plus(w)}${weeklyGain(w, you.gained)}` : you ? (w.rushRules ? 'No points yet' : w.type === 'hunt' ? 'No drop yet' : `+${weeklyGain(w, 0)} so far`) : 'Not on the board'), you?.move),
        row(clock(w.endDate, 'Ends in ', 'Ended', d.now), headcount ? muted(`, ${headcount}`) : undefined, undefined, { gap: 0 }),
      ];
  // In or out: before it starts as well as while it runs (lib/pluginUi/signupPanel).
  if (d.weeklyEntry) top.push(weeklyEntryRow(d.weeklyEntry, w.id, upcoming));
  top.push(siteLink(upcoming ? 'View event' : 'View standings', upcoming ? 'Open this event on the Anvil site' : 'Open the full standings on the Anvil site', path));
  parts.push(section(top));
  // A rush: how it scores and its prizes right under the title (closed once it runs), then the leaderboard.
  const rules = rushRulesCard(w, upcoming);
  if (rules) parts.push(rules);
  const standingsFirst = !!w.rushRules && !upcoming;
  if (standingsFirst) parts.push(...weeklyStandingsNodes(d, w, s, headcount, path));
  const targets = huntTargetsCard(w);
  if (targets) parts.push(targets);
  const prizes = w.rushRules ? null : weeklyPrizeCard(w);
  if (prizes) parts.push(prizes);
  if (!upcoming && !standingsFirst) parts.push(...weeklyStandingsNodes(d, w, s, headcount, path));
  // A team or clan-vs-clan weekly: where your group stands, then every group (names and totals only).
  if (!upcoming && s?.groups) {
    const mine = yourGroupCard(w.type, s.groups);
    if (mine) parts.push(mine);
    parts.push(section(groupStandingsNodes(w.type, s.groups, 6), { gap: 3 }));
  }
  // Under the standings: the competition's best drops, then the newest few. Nothing when there are none.
  if (!upcoming) parts.push(...highlightNodes(s?.highlights, `weekly:${w.id}`));
  // The rest of the clan's weekly schedule, one line each.
  const rest = (d.cfg.panel?.weeklies ?? []).filter((x) => x.id !== w.id);
  if (rest.length) {
    parts.push(col([title('Also on the schedule'), ...rest.map((x) => weeklyRow(d, x))], { gap: 5 }));
  }
  return parts;
}

/** A weekly's standings card, or the line that says there are none yet. */
function weeklyStandingsNodes(d: HomeData, w: ScheduleWeekly, s: ReturnType<HomeData['weekly']['get']>, headcount: string | null, path: string): Node[] {
  if (!s || !s.top.length) return [section([title('Standings'), muted(w.type === 'hunt' ? 'No one is entered yet.' : 'No one has scored yet.')])];
  // A rush nobody has scored in yet: a list of zeros says nothing. One line, and where you are.
  if (w.rushRules && s.top.every((r) => r.gained <= 0)) {
    return [section([row(title('Standings'), undefined, headcount ? muted(headcount) : undefined), muted('No points yet. The first kill takes the lead.', { wrap: true }), ...(s.you ? [standingRow(w, s.you)] : []), link('View standings', { a: 'site', path })], { gap: 4 })];
  }
  const rows = [...s.top, ...(s.you && !s.top.some((r) => r.self) ? [s.you] : [])];
  const line = (r: WeeklyStanding) => standingRow(w, r);
  return [standingsCard(compactStandings(rows, (r) => r.self, line, { a: 'site', path }, `weekly:${w.id}`, Math.max(s.total, rows.length), WEEKLY_SHOWN), headcount ?? undefined)];
}

function standingRow(w: ScheduleWeekly, r: WeeklyStanding): Node {
  const ink: Color = r.self ? GOLD : SOFT;
  // A hunt counts drops, which are not a gain: "2 drops", not "+2 drops".
  const figure = r.figure ? r.figure : w.type === 'hunt' ? weeklyGain(w, r.gained) : `+${weeklyGain(w, r.gained)}`;
  // A Hardcore Worlds character, or one that died there: a short mark after the name, which gives
  // up a little of the name's room so the row stays one line.
  const mark = r.tag ? small(r.stopped ? `${r.tag} fell` : r.tag, CORAL, { tip: r.stopped ? FELL_TITLE : HCW_ENTRANT_TITLE }) : r.stopped ? small('fell', FAINT, { tip: FELL_TITLE }) : undefined;
  const name = text(clip(r.rsn, mark ? 11 : 14), ink, { tip: r.rsn, who: r.rsn });
  const line = row(withMove(row(text(String(r.rank), ink, { w: 26 }), mark ? row(name, undefined, mark, { gap: 3 }) : name, undefined, { gap: 2 }), r.move), undefined, text(figure, r.self ? GOLD : FAINT, { align: 'r' }), { gap: 6 });
  // The dim line sits under the name, past the rank column.
  return r.sub ? col([line, row(undefined, small(clip(r.sub, 30), FAINT, { tip: r.sub }), undefined, { inset: 28 })], { gap: 1 }) : line;
}

/**
 * Who may join a gated event, in a few words ("Subs only (Twitch)", "Discord role: Raiders") — from
 * the schedule's `gate` (lib/entryGates gatesShortLabel). Nothing on an open event, or once you're in.
 */
export function gateLine(s: ScheduleBingo): Node[] {
  const c = gateChip(s);
  return c ? [c] : [];
}
function gateChip(s: ScheduleBingo): Node | null {
  if (!s.gate || s.yourEntry === 'entered') return null;
  return chip(clip(s.gate, 28), 'blue', { tip: `Who can join: ${s.gate}` });
}

function scheduledPage(d: HomeData, s: ScheduleBingo): Node[] {
  const live = s.status === 'active';
  const name = s.title || 'Bingo';
  const back = `event:${s.id}`;
  const entry: Node =
    s.yourEntry === 'entered'
      ? row(chip('Signed up ✓', 'green'), muted(live ? 'your board shows once it loads' : 'waiting for it to start'), undefined, { gap: 6 })
      : s.yourEntry === 'pending'
        ? row(chip('Signed up', 'gold'), muted('waiting for the host to approve'), undefined, { gap: 6 })
        : muted(live ? 'You’re not enrolled in this one.' : 'Sign up on the site to take part.', { wrap: CARD_W });
  // Sign up right here (lib/pluginUi/signupPanel) while the host takes names; else the line as it was.
  const signup = d.signup ? bingoSignupCard(d.signup, s.id, back, name, d.cfg.activeClan?.slug ?? '') : null;
  const top: Node[] = [
    live ? (s.endDate ? clock(s.endDate, 'Running, ends in ', 'Ended', d.now, { font: 'bold' }) : big('Running', BLUE)) : clock(s.startDate, 'Starts in ', 'Starting…', d.now, { font: 'bold' }),
    ...(sizeLabel(s) || s.scoringMode === 'points' ? [muted([sizeLabel(s), s.scoringMode === 'points' ? 'points' : null].filter(Boolean).join(', '))] : []),
    ...(signup && (d.signup!.status || d.signup!.open) ? [] : [entry]),
    ...gateLine(s),
  ];
  const before: Node[] = [
    title(live ? 'The board' : 'Before it starts'),
    openRow(text('Teams', '#e6e6e6'), undefined, [], { a: 'load', v: 'teams', args: { event: String(s.id), back, backLabel: name } }, 'Who’s on which team'),
  ];
  if ((s.tileCount ?? 0) > 0) {
    before.push(openRow(text(live ? `Tiles (${s.tileCount})` : `Revealed tiles (${s.tileCount})`, '#e6e6e6'), undefined, [], { a: 'load', v: 'board', args: { event: String(s.id), pre: live ? '' : '1', back, backLabel: name } }, 'The tiles so far'));
  }
  if (!live) before.push(muted((s.tileCount ?? 0) > 0 ? 'More tiles appear as the host reveals them.' : 'Tiles will appear here when the host reveals them.', { wrap: CARD_W }));
  return [
    pageHead(home(), 'All events', scheduledKind(s), name),
    section(top),
    ...(signup ? [signup] : []),
    section(before),
    siteLink('View event', 'Open this event on the Anvil site', `${d.clanPath}/events/${s.id}`),
  ];
}

/**
 * One quiet line at the foot of the panel for anyone who isn't a supporter: what pays for Anvil,
 * and the way to the tier page. Opens the site; nothing is bought in the client.
 */
export function supportLine(): Node {
  return row(
    text('Support Anvil', '#ffd35c', { icon: icon({ glyph: 'star', w: 10, h: 10, color: '#ffd35c', alt: '★' }) }),
    undefined,
    muted('from $1 a month', { font: 'small' }),
    {
      bg: 'card',
      pad: 8,
      on: { a: 'site', path: '/supporter' },
      tip: 'Anvil is free and made by one dev. Supporters pay for the servers, and their name shows it.',
    },
  );
}

/** The home page's own args, so an action answered with the home page lands back on the same one. */
function homeArgs(d: HomeData): Record<string, string> {
  const args: Record<string, string> = {};
  if (d.cfg.activeClan?.slug) args.clan = d.cfg.activeClan.slug;
  if (d.chosen) args.chosen = '1';
  return args;
}

/**
 * "From Anvil": a notice the operator wrote, at the top of the panel until it's read on the site or
 * hidden. TEXT ONLY, on purpose (Plugin Hub review): the notice's own link never reaches the plugin.
 * The one place it can go is the person's inbox on Anvil, a fixed site path.
 */
export function noticeCard(n: NonNullable<HomeData['notice']>, slug: string | null, chosen: boolean): Node {
  const args: Record<string, string> = { id: String(n.id) };
  if (slug) args.clan = slug;
  if (chosen) args.chosen = '1';
  return section([
    row(
      text('From Anvil', n.important ? '#ffd35c' : 'brand', { font: 'small' }),
      undefined,
      muted('Hide', { font: 'small', on: { a: 'post', act: 'notice-hide', args }, tip: 'Hide this here. It stays in your inbox on Anvil.' }),
    ),
    gap(4),
    text(n.title, 'white', { font: 'bold', wrap: true }),
    n.body ? muted(n.body, { wrap: true }) : null,
    gap(6),
    text('Open in your Anvil inbox', 'brand', { font: 'small', on: { a: 'site', path: '/inbox' } }),
  ], n.important ? { edge: GOLD } : {});
}

/** For the tests: one weekly's page with nothing else loaded. */
export const __weeklyPageForTest = (w: ScheduleWeekly, now: number): Node[] =>
  weeklyPage({ cfg: {}, weekly: new Map(), clanPath: '/c/test', now } as unknown as HomeData, w);
