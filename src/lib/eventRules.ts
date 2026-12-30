// The daily-schedule maths lives in lib/missionSchedule; the import is one-way (that file takes
// only the TYPE from here), so there is no runtime cycle.
import { nextSlotAfter } from '@/lib/missionSchedule';
import { isModeKey } from '@/lib/worldModes';
import { cleanChatTag } from '@/lib/eventChatRules';
import { type RegionUnlockRules, parseRegionUnlocks, regionUnlocksError } from '@/lib/regionUnlocks';
import { type BattleshipRules, type EliminationRules, type SnakesRules, type TerritoryRules, gameModeRulesError, parseBattleship, parseElimination, parseSnakes, parseTerritory } from '@/lib/gameModes/rules';

// Per-event game rules — the third axis on top of (format, scoringMode). Stored as JSON in
// `events.rules` (NULL = classic behaviour). Rules decide HOW tiles become playable (the reveal
// policy) and how points are awarded per completion (first-team bonus, reveal decay, lockout).
//
// Reveal policies:
//   'all'       — classic: every tile is visible once the event-level tilesRevealed flag flips.
//   'scheduled' — tiles carry a per-tile revealAt time (Tiles tab); the reveal engine flips each
//                 one live as its time passes. DMM All Stars-style "tile of the hour" boards.
//   'interval'  — the engine draws revealBatchSize hidden tiles every revealIntervalMinutes
//                 (random or in position order), starting at event start. "Bingo caller" boards.
//   'bounty'    — exactly one tile is open at a time; the first team to complete it claims it
//                 (tile closes) and the next tile is drawn immediately.
//   'rotating'  — a rolling WINDOW of revealWindowSize open tiles: each interval draw opens new
//                 random tiles and EXPIRES (closes) the oldest so the window stays that size.
//                 Unlike bounty, an open tile can be completed by many players before it expires
//                 (individual ladders). "Rotating tasks" boards.
//
// A tile on a reveal-policy event is member-visible iff tiles.revealedAt is set. The event-level
// tilesRevealed flag stays the master gate: while it's 0 nothing is visible and the engine does
// not run, so hosts still author privately and "arm" the board deliberately (or via start-now).
//
// Scoring modifiers (points-mode only; frozen into completions.awardedPoints at completion time):
//   firstBonus — extra points for the FIRST team to complete each tile.
//   decay      — a tile's points scale linearly from 100% at reveal to `targetPct%` after `hours`,
//                then hold. targetPct < 100 DECAYS (rewards racing; 0 = down to nothing), targetPct
//                > 100 GROWS (rewards patience / clearing older tasks). Independent of expiry — pair
//                with the 'rotating' reveal policy to also close the task, or leave it open.
//   lockout    — first completion locks the tile for every other team (works in tiles mode too;
//                affects gating, not weights).

export type RevealPolicy = 'all' | 'scheduled' | 'interval' | 'bounty' | 'rotating';
export type RevealOrder = 'random' | 'sequential';

/**
 * Who sees the standings while the board runs (lib/standingsVisibility).
 *
 * 'live' is every board before this existed: scores, ranks and every team's progress in public.
 * The other two draw a curtain over OTHER teams' progress — a member still sees their own team in
 * full — until the event ends ('at-end') or until a time the host picks ('at-date', e.g. the start
 * of the final week). Staff always see everything. Team names and rosters are not progress and stay
 * visible either way.
 */
export type StandingsVisibility = 'live' | 'at-end' | 'at-date';

export interface StandingsRule {
  visibility: StandingsVisibility;
  /** 'at-date' only: when the curtain lifts (ISO). Null for the other two. */
  revealAt: string | null;
}

export const LIVE_STANDINGS: StandingsRule = { visibility: 'live', revealAt: null };

// MISSIONS — a subset of a bingo's tiles authored up front but HIDDEN, announced mid-event from
// their own pool (independent of the board's revealPolicy). How/when they drop is the event-level
// `rules.mission` announce policy below; each mission's SCORING (lockout/firstBonus/decay/expiry)
// lives per-tile in `tiles.rules` (see MissionRules). Announcing a mission stamps its `revealedAt`
// (the decay anchor); the board's normal tiles stay visible throughout.
export type MissionAnnounceMode = 'manual' | 'interval' | 'scheduled' | 'daily';

/**
 * A recurring daily drop schedule — the shape of "one a day around when we play, two on weekends".
 *
 * Written in LOCAL wall time plus a zone, because that is what the clan means: 20:00 stays 20:00
 * across a DST switch, and a weekend is Saturday where they live. lib/missionSchedule turns it into
 * instants; lib/zonedTime does the conversion.
 */
export interface MissionDaily {
  /** IANA zone the times are written in ('Europe/London'). Everything else here is local to it. */
  timezone: string;
  /** Fixed local times, 'HH:MM'. Used when `window` is null — the drop lands on the hour, sharp. */
  times: string[];
  /**
   * Roll each drop somewhere inside this local range instead, so nobody can camp the exact minute.
   * May wrap midnight (22:00 -> 02:00), which reads as running into the small hours.
   */
  window: { from: string; to: string } | null;
  /** Drops per weekday, index 0 = Sunday. 0 means the schedule skips that day entirely. */
  perDay: number[];
  /**
   * Value multiplier per weekday, index 0 = Sunday. 1 = normal; 2 is a double-points weekend.
   *
   * Stamped onto each mission as it drops (MissionRules.multiplier), so a Saturday mission is worth
   * double whenever it is finished — the weekend is when the mission LANDED, not when you got round
   * to it.
   */
  multiplier: number[];
  /**
   * Does the multiplier apply to the gp prize too?
   *
   * Off by default, and that default is the whole reason this is a separate flag: doubling points
   * costs a clan nothing, and doubling prizes empties the coffer twice as fast. A host who wants a
   * double-prize weekend should have to say so.
   */
  multiplyPrizes: boolean;
}

/**
 * One phase of a mission difficulty curve: which tiers may be drawn until `throughPct` of the event
 * has passed. Declared here because this file owns the rule shape and imports nothing — the drawing
 * itself lives in lib/missionRamp, which needs the tier bands.
 */
export interface RampPhase {
  /** 1–100. The share of the event this phase covers up TO; the last phase should end at 100. */
  throughPct: number;
  /** Tier band keys (lib/tileFilter). Empty = no restriction during this phase. */
  tiers: string[];
}

/**
 * Closing out a month on a ladder that keeps running.
 *
 * A monthly board is a window over completedAt, not a table that gets wiped, so "the month ended"
 * has never been an event the site noticed. This is the clan asking it to: name the winner, and hand
 * them a role kept for exactly that.
 */
export interface MonthlyAwardConfig {
  /** Post the month's winner to the clan's event channel. */
  announce: boolean;
  /** Discord role to move onto the winner, taking it off whoever held it. Null = no role. */
  roleId: string | null;
}

export interface MissionConfig {
  /** manual = admin drops each; interval = every intervalMinutes; scheduled = per-tile revealAt. */
  announceMode: MissionAnnounceMode;
  /** Which hidden mission is drawn next (random, or by board position). */
  order: RevealOrder;
  /** 'interval' mode: minutes between mission drops. */
  intervalMinutes: number;
  /** 'daily' mode: the recurring local-time schedule. Null in every other mode. */
  daily: MissionDaily | null;
  /**
   * Difficulty curve over the run: each phase names the tiers eligible up to a share of the event
   * ("first third easy, middle medium and hard, last third ultra"). Empty = one pool, no phases.
   *
   * Shares rather than dates so a board cloned into a fortnight instead of a weekend still means
   * the same thing. See lib/missionRamp — including why an exhausted phase falls back to the whole
   * pool rather than announcing nothing.
   */
  tierRamp: RampPhase[];
}

// STARTING SHOT — the anti-stack start proof. When required, every enrolled player must upload a
// screenshot taken AFTER the event went live: the in-game Anvil overlay (plugin) or a per-player
// keyword typed in-game (mobile), taken at a location drawn at the start moment. See lib/startProof.
// The keyword is derived from `events.startProofDrawnAt`, a value that does not exist until start,
// so nothing about the shot can be staged in advance.
export type StartProofMissing = 'flag' | 'reject';

/**
 * How the spot comes out of the pool at the start. 'random' (the default, and what every policy
 * stored before this field existed parses to) draws one uniformly; 'first' always takes the first
 * entry, for a host who wants a specific place without deleting the rest of their list.
 */
export type StartProofPick = 'random' | 'first';

/**
 * One spot the start location can be drawn from. The label is what everyone reads ("Edgeville
 * bank"); the coordinates are optional and turn the spot from a written instruction into a CHECK —
 * the plugin reports where the player actually stood and the server measures the distance.
 *
 * Coordinate-less entries stay legal (and are what a plain string parses into), so a host can name
 * somewhere the map picker can't express and lose nothing but the automatic check.
 */
export interface StartLocation {
  label: string;
  /** Game coordinates of the spot, pinned on the map picker. Null/null = label only, no check. */
  x: number | null;
  y: number | null;
  /** How close counts, in game squares. Null = the built-in default (lib/startProof). */
  radius: number | null;
}

export interface StartProofConfig {
  /** What happens to a submission from a player with no accepted starting shot.
   *  'flag'   — take the submission, stamp submissions.flaggedReason for admin review (default;
   *             never loses evidence for a drop that really happened).
   *  'reject' — 409 `start_proof_required`; the plugin keeps the drop in its pending store. */
  onMissing: StartProofMissing;
  /** Accept a plugin capture outright when the server recomputes its keyword to a match. */
  autoAcceptPlugin: boolean;
  /** Host-supplied location pool to draw the start spot from. Empty = the built-in START_LOCATIONS. */
  locations: StartLocation[];
  /** Random draw from the pool, or always its first entry. See StartProofPick. */
  pick: StartProofPick;
  /**
   * How fresh the player's game session has to be when they take the shot, in minutes. 0 = off.
   *
   * The point isn't the screenshot: hiscores only flush on LOGOUT, so a player who has been logged
   * in since before the event started has a stale start baseline and their first sweep reads as
   * gains they made before the whistle. Making them log out and back in right before the shot
   * flushes it. The plugin knows when this session began and refuses to file a stale one; the
   * server records the reported age so staff can see it.
   */
  maxSessionMinutes: number;
  /**
   * Plugin behaviour, set by the host for everyone on the event (these used to be per-player plugin
   * settings). `autoShot`: the plugin takes the shot by itself once the player stands still on the
   * pinned spot and every check is green. `guide`: while a shot is owed, the plugin shows an on-screen
   * card with the checks, a hint arrow and a world map pin to the spot. Both default ON — what the
   * plugin did before the host could choose — and only an explicit false turns one off.
   */
  autoShot: boolean;
  guide: boolean;
}

// How much the player-profile engine steers team formation (balance-engine plan, Part C).
// 'off' = current behaviour. 'advisory' = staff see strength bars / badges, nothing enforced.
// 'tiered-snake' = the draft blocks stacking top-tier players while another team has none.
// 'dynamic-order' = the weakest projected team picks next each round instead of fixed serpentine.
// 'spread-cap' = a captain may only take someone whose rating wouldn't push their team further than
//                `balanceSpreadCapPct` above the average roster. The strongest team gets the
//                shortest list; the weakest can take anyone. Strictly stronger than tiered-snake,
//                which only polices the top two tiers.
// 'auto' = teams are built by the greedy balancer ("Balance teams" button); the draft is skipped.
export type BalanceMode = 'off' | 'advisory' | 'tiered-snake' | 'dynamic-order' | 'spread-cap' | 'auto';

export interface EventRules {
  revealPolicy: RevealPolicy;
  /**
   * A CHALLENGE event (lib/eventModes 'challenge'): every tile is competitive (lib/competeRules), the
   * best result holds it and the placings score when it ends. A points board under the hood.
   */
  challenge?: boolean;
  /** A BATTLESHIP board (lib/gameModes): hidden fleets on a bingo grid. Absent = not one. */
  battleship?: BattleshipRules;
  /** A TERRITORY WAR (lib/gameModes): regions of Gielinor held by the best result. Absent = not one. */
  territory?: TerritoryRules;
  /** An ELIMINATION (lib/gameModes): short rounds, the bottom teams go out. Absent = not one. */
  elimination?: EliminationRules;
  /** SHORTCUTS AND SKULLS (lib/gameModes/snakes): a road of tiles, a die, shortcuts up and skulls back. Absent = not one. */
  snakes?: SnakesRules;
  /**
   * POINT HUNT REGION UNLOCKS (lib/regionUnlocks): tiles belong to regions, a team opens more as it
   * scores, and only its regions (and Anywhere tiles) can be completed. Absent = off, every tile open.
   */
  regionUnlocks?: RegionUnlockRules;
  /**
   * Game modes (lib/worldModes keys: 'leagues', 'deadman', …) whose worlds COUNT on this board.
   * Empty, the default: a kill or drop on any game-mode world is another save's, and the board
   * ignores it. A clan running its bingo on Leagues names Leagues here, and then only Leagues counts
   * alongside the main game.
   */
  worldModes: string[];
  /**
   * A MODE-ONLY board: the main game doesn't count, only the modes in `worldModes`. Only ever true
   * with at least one mode named — a board that counts nothing is not a board. Ask `boardCountsWorld`.
   */
  mainGameOff: boolean;
  /**
   * A goals board whose owner turned off the one-time "make a board of your own" line viewers see
   * after their first call. Absent = shown.
   */
  noBoardInvite?: boolean;
  /** Standings curtain. Default live; see StandingsVisibility. */
  standings: StandingsRule;
  /** 'interval' policy: minutes between draws. */
  revealIntervalMinutes: number;
  /** 'interval' / 'rotating' policy: tiles revealed per draw. */
  revealBatchSize: number;
  /** 'rotating' policy: how many tiles stay open at once (older ones expire as new ones draw). */
  revealWindowSize: number;
  /** 'interval' / 'bounty' / 'rotating': which hidden tile is drawn next. */
  revealOrder: RevealOrder;
  /** Extra points for the first team completing a tile. 0 = off. */
  firstBonus: number;
  /** Linear points scaling after reveal: from 100% to `targetPct%` over `hours`, then held. < 100
   *  decays (0 = to nothing), > 100 grows. `floorPct` is the legacy key (still parsed). Null = off. */
  decay: { targetPct: number; hours: number } | null;
  /** First completion locks the tile for all other teams. Implied by 'bounty'. */
  lockout: boolean;
  /** Team-formation steering from player profiles. Never blocks event start; 'off' = classic. */
  balanceMode: BalanceMode;
  /** 'spread-cap' mode: how far above the average roster a team may go, in pct. */
  balanceSpreadCapPct: number;
  /**
   * Which of the sign-up form's optional sections this board asks for.
   *
   * THE FORM WAS THE SAME FORM FOR EVERY BOARD, and most of it is only useful to a draft. A clan
   * running a straight 5x5 asked its members for active hours per day, AFK hours per week, a
   * timezone, every boss they do and every skill they train — a page of questions to enter a bingo
   * nobody was being picked for. The optional sections are a choice now, and a host who does not
   * draft can ask for almost nothing.
   *
   * PLAY HOURS DEFAULT OFF. It is the longest part of the form and the least often read: four
   * ranges, asked of everybody, for a signal only the draft war room and the applicant drawer ever
   * show. Nothing that reads the answers requires them — every consumer already renders absent
   * hours as nothing, which is what made this safe to flip rather than a migration.
   */
  signupFields: SignupFields;
  /**
   * Seconds a captain gets per pick before the host may take it for them. 0 = no clock, which is
   * the default: a draft where nobody has agreed a time limit shouldn't grow one silently.
   * Expiring never auto-picks — it unlocks the admin's action and says so on both screens.
   */
  pickSeconds: number;
  /** Mission announce policy (how/when hidden mission tiles drop). Null = nothing saved: staff drop them by hand. Whether an event HAS missions is its tiles' business (missionTiles). */
  mission: MissionConfig | null;
  /** Starting-shot policy. Null = not required (classic). Non-null = every player must upload one. */
  startProof: StartProofConfig | null;
  /** Ladder boards: what happens when a month ends. Null = nothing, which is the historical behaviour. */
  monthlyAward: MonthlyAwardConfig | null;
  /**
   * May a team's own captain (and its staff seats) mint invite links for it? Off by default: on a
   * normal clan event the host builds the teams, and a captain handing out seats would be filling a
   * roster nobody approved. On a clan-v-clan it's the whole point — see lib/teamInvites.
   */
  captainInvites: boolean;
  /**
   * Do players choose their own team when they sign up?
   *
   * The alternative to a draft AND to handing out invite links: the host builds the teams up front,
   * sign-ups stay open to everyone, and each applicant names the team they're joining. It is a
   * REQUEST — approving the sign-up is what seats them — so a team can't be filled by strangers
   * picking it off a list. Off by default: a normal clan event drafts.
   */
  teamChoice: boolean;
  /**
   * Post the board's rules (mechanics + rulebook) to every participating clan's Discord when the
   * event starts. On by default — the moment a board opens is the moment people read the rules.
   */
  rulesAtStart: boolean;
  /**
   * Account-sharing checks (lib/integrityNetwork): note which network and country each player's
   * plugin connects from, hashed per event, so staff can see different people's accounts on one
   * network, one account played from two countries, and an account added mid-contest that connects
   * from somewhere its owner or team doesn't (lib/sharingRules; one person's own accounts sharing a
   * network is not a flag). OFF by default and disclosed to players wherever the rules are shown — a
   * check people know about is half the deterrent.
   */
  sharingChecks: boolean;
  /**
   * Tile race "Bank early finishes" (lib/raceRoutesDb). OFF by default: only a tile open on the
   * team's route credits. ON: a valid finish on a tile the team hasn't reached yet is kept, and the
   * tile completes the moment the route reaches it — never skipping ahead, never opening it early.
   */
  raceBank: boolean;
  /**
   * Tile race: how a team's road is set at a fork (lib/raceRoutes). 'achieve' (default): every
   * linked next tile is open and the first one finished sets the road. 'choose': the team picks the
   * next tile first (captain / team staff, or any member without a captain), only the pick is open,
   * and the pick is final (an admin can reset it). Stored in race_road_picks. 'open' ("Roads stay
   * open"): like 'achieve', but finishing a tile at an earlier fork opens that road too — every road
   * the team has opened stays open and the furthest one counts.
   */
  raceRoad: 'achieve' | 'choose' | 'open';
  /**
   * Tile race "Hide tiles past the next step" (lib/raceHideAhead). 'off' (default): every tile shows.
   * 'players': each team sees only its own road: the tiles it walked or finished and the tiles it can move to
   * next; every tile further along is a locked "?" until the team can reach it. Event staff still
   * see everything. 'staff': the same for event staff too — only the clan owner, the platform owner
   * and this board's own tile editors see through it (and only the owner may switch it on or off).
   */
  raceHideAhead: RaceHideAhead;
  /**
   * Tile race "Timed easing" (lib/raceEase). Null (default): off. `hours`: every that many hours after
   * the event starts, the next step's easier options go live for everyone (step 1 after one interval,
   * step 2 after two…), and a step already eased opens one more level where its tiles have one.
   * Easier options are tiles the host wrote under a board tile (tiles.ease_level).
   */
  raceEase: RaceEaseRule | null;
  /**
   * Tile race "Lifelines" (lib/raceEase). Null (default): off. Each team gets `count` for the whole
   * race; spending one on a tile it is playing turns that tile's easier option on for that team only.
   * `afterHours`: a lifeline can be spent on a tile only once it has been open to the team that long
   * (0 = straight away). `opens`: 'first' = the tile's first easier option, 'all' = every one.
   * Stored per use in race_lifelines.
   */
  raceLifelines: RaceLifelinesRule | null;
  /**
   * The board's short name in the game chatbox (lib/eventChatRules chatTagOf): "[<tag> · Team]" before
   * each event chat line. Null (default): derived from the event's name. At most CHAT_TAG_MAX chars.
   */
  chatTag: string | null;
  /**
   * The event chat's team channels are the teams' own (lib/eventChatRules canReadChannel): true when
   * the host switched off "Staff can read every team's chat". The host clan's staff then read and post
   * only in their own team's channel (none without a seat), like players; Anvil platform staff are not
   * narrowed. False (default, not stored): staff read every team's channel.
   */
  teamChatsPrivate: boolean;
  /**
   * Points boards: a bonus per difficulty tier, keyed by the clan's tier band key (lib/tileFilter):
   * `{ elite: 100, grandmaster: 500 }`. A team earns a tier's bonus once it has finished every board
   * tile in that tier (lib/boardScoring tierBonusStatus). Paid as bonus points, like a mission, so
   * board progress never reads past 100%. Absent or empty (the default): no tier bonuses.
   */
  tierBonus?: Record<string, number>;
  /** The tier bonuses the host switched off: their numbers, kept for when they go back on. Never paid. */
  tierBonusOff?: Record<string, number>;
  /**
   * Never stored (parseEventRules drops it): set only by {@link tierBonusOnlyRules}, so a surface that
   * scores without reveal narrowing still counts only revealed tiles toward a tier, like the scoreboard.
   */
  tierBonusReveal?: RevealPolicy;
}

/** Most tiers a bonus can be set on (the tier band list itself caps at 12). */
export const TIER_BONUS_MAX_TIERS = 12;
export const TIER_BONUS_MAX_POINTS = 100000;

/** Tolerant parse of `rules.tierBonus`: positive whole points per band key; anything else dropped. */
export function parseTierBonus(raw: unknown): Record<string, number> {
  if (!raw || typeof raw !== 'object' || Array.isArray(raw)) return {};
  const out: Record<string, number> = {};
  for (const [key, value] of Object.entries(raw as Record<string, unknown>)) {
    if (Object.keys(out).length >= TIER_BONUS_MAX_TIERS) break;
    if (!/^[a-z0-9-]{1,40}$/.test(key)) continue;
    if (typeof value !== 'number' || !Number.isFinite(value)) continue;
    const pts = Math.min(TIER_BONUS_MAX_POINTS, Math.round(value));
    if (pts > 0) out[key] = pts;
  }
  return out;
}

/**
 * The classic rules plus only this event's tier bonuses — for the single-team surfaces that score
 * exactly the tiles they were handed (lib/boardScoring scoreTeam without reveal narrowing) but must
 * still pay the tier bonus the scoreboard pays.
 */
export function tierBonusOnlyRules(raw: string | null | undefined): EventRules {
  const parsed = parseEventRules(raw);
  return parsed.tierBonus ? { ...DEFAULT_EVENT_RULES, tierBonus: parsed.tierBonus, tierBonusReveal: parsed.revealPolicy } : DEFAULT_EVENT_RULES;
}

export type RaceHideAhead = 'off' | 'players' | 'staff';

/** The optional halves of the sign-up form. The account picker and the fee are never optional. */
export interface SignupFields {
  /** Active/AFK hours per day and per week — four ranges. Off unless a board asks for it. */
  availability: boolean;
  timezone: boolean;
  bosses: boolean;
  skills: boolean;
  /** The free-text "anything else for captains?" box. */
  notes: boolean;
  /**
   * Not a section of the form: whether everyone can see WHO has signed up (their names, on the
   * event page and in the side panel), so people join their friends. Off by default — a sign-up
   * list is the host's to show. Answers are never shown, only names.
   */
  publicList: boolean;
}

export const DEFAULT_SIGNUP_FIELDS: SignupFields = {
  availability: false,
  timezone: true,
  bosses: true,
  skills: true,
  notes: true,
  publicList: false,
};

/** Is this exactly the shipped set? Used to decide whether the rules JSON can be dropped entirely. */
export function isDefaultSignupFields(f: SignupFields): boolean {
  return (Object.keys(DEFAULT_SIGNUP_FIELDS) as (keyof SignupFields)[]).every(
    (k) => f[k] === DEFAULT_SIGNUP_FIELDS[k],
  );
}

/** Tolerant of anything that is not the object it should be — an absent key keeps the default. */
export function parseSignupFields(raw: unknown): SignupFields {
  if (!raw || typeof raw !== 'object' || Array.isArray(raw)) return DEFAULT_SIGNUP_FIELDS;
  const o = raw as Record<string, unknown>;
  const pick = (k: keyof SignupFields) =>
    typeof o[k] === 'boolean' ? (o[k] as boolean) : DEFAULT_SIGNUP_FIELDS[k];
  return {
    availability: pick('availability'),
    timezone: pick('timezone'),
    bosses: pick('bosses'),
    skills: pick('skills'),
    notes: pick('notes'),
    publicList: pick('publicList'),
  };
}

/** Does this board count a world? `modeKey` null = the main game. */
export function boardCountsWorld(rules: Pick<EventRules, 'worldModes' | 'mainGameOff'>, modeKey: string | null | undefined): boolean {
  return modeKey ? rules.worldModes.includes(modeKey) : !rules.mainGameOff;
}

export interface RaceEaseRule {
  hours: number;
}
export interface RaceLifelinesRule {
  count: number;
  afterHours: number;
  opens: 'first' | 'all';
}
export const RACE_EASE_HOURS_MAX = 24 * 14;
export const RACE_LIFELINES_MAX = 20;

function parseRaceEase(v: unknown): RaceEaseRule | null {
  if (!v || typeof v !== 'object' || Array.isArray(v)) return null;
  const h = (v as { hours?: unknown }).hours;
  if (typeof h !== 'number' || !Number.isFinite(h) || h < 1) return null;
  return { hours: Math.min(RACE_EASE_HOURS_MAX, Math.round(h)) };
}

function parseRaceLifelines(v: unknown): RaceLifelinesRule | null {
  if (!v || typeof v !== 'object' || Array.isArray(v)) return null;
  const o = v as { count?: unknown; afterHours?: unknown; opens?: unknown };
  if (typeof o.count !== 'number' || !Number.isFinite(o.count) || o.count < 1) return null;
  const after = typeof o.afterHours === 'number' && Number.isFinite(o.afterHours) && o.afterHours > 0 ? o.afterHours : 0;
  return {
    count: Math.min(RACE_LIFELINES_MAX, Math.round(o.count)),
    afterHours: Math.min(RACE_EASE_HOURS_MAX, Math.round(after)),
    opens: o.opens === 'all' ? 'all' : 'first',
  };
}

export const DEFAULT_EVENT_RULES: EventRules = {
  worldModes: [],
  mainGameOff: false,
  signupFields: DEFAULT_SIGNUP_FIELDS,
  monthlyAward: null,
  revealPolicy: 'all',
  standings: LIVE_STANDINGS,
  revealIntervalMinutes: 60,
  revealBatchSize: 1,
  revealWindowSize: 3,
  revealOrder: 'random',
  firstBonus: 0,
  decay: null,
  lockout: false,
  balanceMode: 'off',
  balanceSpreadCapPct: 10,
  pickSeconds: 0,
  mission: null,
  startProof: null,
  captainInvites: false,
  teamChoice: false,
  rulesAtStart: true,
  sharingChecks: false,
  raceBank: false,
  raceRoad: 'achieve',
  raceHideAhead: 'off',
  raceEase: null,
  raceLifelines: null,
  chatTag: null,
  teamChatsPrivate: false,
};

/**
 * A starting-shot policy with nothing configured — what "just turn it on" stores. The session
 * window ships ON at 15 minutes: turning the rule on and not getting the baseline flush is the
 * strictly worse setting, and a host who wants it off says so. Events that stored a policy BEFORE
 * this field existed parse to 0 (off) and keep behaving exactly as they did.
 */
export const DEFAULT_START_PROOF: StartProofConfig = {
  onMissing: 'flag',
  autoAcceptPlugin: true,
  locations: [],
  pick: 'random',
  maxSessionMinutes: 15,
  autoShot: true,
  guide: true,
};

/** Host location pools stay small — this is a list to draw one line from, not a dataset. */
const MAX_START_LOCATIONS = 40;
const MAX_START_LOCATION_LEN = 80;
/** Sanity bounds on a pinned coordinate. Wide enough for every surface region, tight enough that a
 *  fat-fingered number is caught rather than drawn as the spot nobody can stand on. */
const MIN_START_COORD = 1000;
const MAX_START_COORD = 5000;
/** How close counts, in game squares. Generous: a bank is ~10 squares across and the point is the
 *  town, not the tile. */
export const MIN_START_RADIUS = 3;
export const MAX_START_RADIUS = 200;

const REVEAL_POLICIES: RevealPolicy[] = ['all', 'scheduled', 'interval', 'bounty', 'rotating'];
const STANDINGS_VISIBILITIES: StandingsVisibility[] = ['live', 'at-end', 'at-date'];

/** A stored or submitted instant, as canonical ISO — or null when it isn't one. */
function isoOrNull(raw: unknown): string | null {
  if (typeof raw !== 'string' || !raw.trim()) return null;
  const ms = Date.parse(raw);
  return Number.isFinite(ms) ? new Date(ms).toISOString() : null;
}

/**
 * Tolerant parse of the standings curtain.
 *
 * FAILS CLOSED. A stored 'at-date' whose date has gone missing or bad reads as 'at-end' rather than
 * 'live': the host asked for the standings to be hidden, and a malformed date is not them changing
 * their mind. Validation refuses that shape at the door, so only a hand-edited row can reach it.
 */
export function parseStandingsRule(raw: unknown): StandingsRule {
  if (!raw || typeof raw !== 'object' || Array.isArray(raw)) return LIVE_STANDINGS;
  const o = raw as { visibility?: unknown; revealAt?: unknown };
  const visibility = STANDINGS_VISIBILITIES.includes(o.visibility as StandingsVisibility)
    ? (o.visibility as StandingsVisibility)
    : 'live';
  if (visibility === 'live') return LIVE_STANDINGS;
  if (visibility === 'at-end') return { visibility: 'at-end', revealAt: null };
  const at = isoOrNull(o.revealAt);
  return at ? { visibility: 'at-date', revealAt: at } : { visibility: 'at-end', revealAt: null };
}
const MISSION_ANNOUNCE_MODES: MissionAnnounceMode[] = ['manual', 'interval', 'scheduled', 'daily'];
const BALANCE_MODES: BalanceMode[] = ['off', 'advisory', 'tiered-snake', 'dynamic-order', 'spread-cap', 'auto'];
const START_PROOF_MISSING: StartProofMissing[] = ['flag', 'reject'];
const START_PROOF_PICKS: StartProofPick[] = ['random', 'first'];

/** What a pinned spot is called when the host never named it — it is still a real place. */
export function pinnedSpotLabel(x: number, y: number): string {
  return `Pinned spot (${x}, ${y})`;
}

/** One coordinate, or null when it's missing/out of the world. Never throws on garbage. */
function cleanCoord(raw: unknown): number | null {
  if (typeof raw !== 'number' || !Number.isFinite(raw)) return null;
  const n = Math.round(raw);
  return n >= MIN_START_COORD && n <= MAX_START_COORD ? n : null;
}

/**
 * Trim + de-dupe a host location pool down to the stored shape. Bad entries drop, never throw.
 *
 * A bare string is still accepted — that's the shape every pool stored before the map picker
 * existed, and it stays the shape a host gets by typing a place we have no pin for.
 */
function cleanLocations(raw: unknown): StartLocation[] {
  if (!Array.isArray(raw)) return [];
  const seen = new Set<string>();
  const out: StartLocation[] = [];
  for (const entry of raw) {
    const obj = typeof entry === 'string'
      ? { label: entry }
      : (entry && typeof entry === 'object' && !Array.isArray(entry) ? entry as Record<string, unknown> : null);
    if (!obj) continue;
    const x = cleanCoord(obj.x);
    const y = cleanCoord(obj.y);
    // A pin with no name is still a spot the host chose on the map. Dropping it once sent a whole
    // event to a random built-in town instead, so it gets a name from its coordinates. Only an entry
    // with neither a name nor a pin is empty enough to drop.
    const named = typeof obj.label === 'string' ? obj.label.trim().slice(0, MAX_START_LOCATION_LEN) : '';
    const label = named || (x != null && y != null ? pinnedSpotLabel(x, y) : '');
    if (!label) continue;
    const key = label.toLowerCase();
    if (seen.has(key)) continue;
    seen.add(key);
    out.push({
      label,
      // Half a pin is no pin: a spot is only checkable with both coordinates.
      x: x != null && y != null ? x : null,
      y: x != null && y != null ? y : null,
      radius: x != null && y != null && obj.radius != null
        ? clampInt(obj.radius, MIN_START_RADIUS, MAX_START_RADIUS, 20)
        : null,
    });
    if (out.length >= MAX_START_LOCATIONS) break;
  }
  return out;
}

/** Tolerant parse of a stored ramp: bad phases are dropped, order is enforced, shares are clamped. */
function parseTierRamp(raw: unknown): RampPhase[] {
  if (!Array.isArray(raw)) return [];
  const phases: RampPhase[] = [];
  for (const entry of raw) {
    const phase = entry as { throughPct?: unknown; tiers?: unknown };
    const pct =
      typeof phase?.throughPct === 'number' && Number.isFinite(phase.throughPct)
        ? Math.max(1, Math.min(100, Math.round(phase.throughPct)))
        : null;
    if (pct == null) continue;
    const tiers = Array.isArray(phase?.tiers)
      ? phase.tiers.filter((t): t is string => typeof t === 'string' && t.length > 0)
      : [];
    phases.push({ throughPct: pct, tiers });
  }
  // Ascending, and never two phases ending at the same point — the later one could never be reached.
  const seen = new Set<number>();
  return phases
    .sort((a, b) => a.throughPct - b.throughPct)
    .filter((p) => (seen.has(p.throughPct) ? false : (seen.add(p.throughPct), true)));
}

const clampInt = (v: unknown, min: number, max: number, fallback: number): number => {
  const n = typeof v === 'number' && Number.isFinite(v) ? Math.round(v) : NaN;
  return Number.isNaN(n) ? fallback : Math.max(min, Math.min(max, n));
};

/** The counted game modes: valid keys only, each once, bounded. */
function parseWorldModesRule(v: unknown): string[] {
  if (!Array.isArray(v)) return [];
  return [...new Set(v.filter(isModeKey))].slice(0, 20);
}

/** Tolerant parse of the stored `events.rules` JSON. Anything missing/malformed → defaults. */
export function parseEventRules(raw: string | null | undefined): EventRules {
  if (!raw) return DEFAULT_EVENT_RULES;
  let obj: Record<string, unknown>;
  try {
    const parsed = JSON.parse(raw);
    if (!parsed || typeof parsed !== 'object' || Array.isArray(parsed)) return DEFAULT_EVENT_RULES;
    obj = parsed as Record<string, unknown>;
  } catch {
    return DEFAULT_EVENT_RULES;
  }
  const signupFields = parseSignupFields(obj.signupFields);
  const policy = REVEAL_POLICIES.includes(obj.revealPolicy as RevealPolicy)
    ? (obj.revealPolicy as RevealPolicy)
    : 'all';
  let decay: EventRules['decay'] = null;
  const d = obj.decay as { targetPct?: unknown; floorPct?: unknown; hours?: unknown } | null | undefined;
  if (d && typeof d === 'object') {
    decay = {
      // Accept the legacy `floorPct` key. Target may exceed 100 for growth (cap 1000% = 10×).
      targetPct: clampInt(d.targetPct ?? d.floorPct, 0, 1000, 50),
      hours: clampInt(d.hours, 1, 720, 24),
    };
  }
  let mission: EventRules['mission'] = null;
  const m = obj.mission as
    | { announceMode?: unknown; order?: unknown; intervalMinutes?: unknown; tierRamp?: unknown; daily?: unknown }
    | null
    | undefined;
  if (m && typeof m === 'object') {
    mission = {
      announceMode: MISSION_ANNOUNCE_MODES.includes(m.announceMode as MissionAnnounceMode)
        ? (m.announceMode as MissionAnnounceMode)
        : 'manual',
      order: m.order === 'sequential' ? 'sequential' : 'random',
      intervalMinutes: clampInt(m.intervalMinutes, 5, 10080, 60),
      daily: parseMissionDaily(m.daily),
      tierRamp: parseTierRamp(m.tierRamp),
    };
  }
  // Month-end on a ladder. Absent (the normal case) means the month simply rolls over, which is
  // what every board did before this existed.
  let monthlyAward: EventRules['monthlyAward'] = null;
  const ma = obj.monthlyAward as { announce?: unknown; roleId?: unknown } | null | undefined;
  if (ma && typeof ma === 'object') {
    monthlyAward = {
      announce: ma.announce !== false,
      roleId: typeof ma.roleId === 'string' && ma.roleId.trim() ? ma.roleId.trim() : null,
    };
  }
  let startProof: EventRules['startProof'] = null;
  const sp = obj.startProof as
    | {
        onMissing?: unknown; autoAcceptPlugin?: unknown; locations?: unknown; pick?: unknown; maxSessionMinutes?: unknown;
        autoShot?: unknown; guide?: unknown;
      }
    | null
    | undefined;
  if (sp && typeof sp === 'object' && !Array.isArray(sp)) {
    startProof = {
      onMissing: START_PROOF_MISSING.includes(sp.onMissing as StartProofMissing)
        ? (sp.onMissing as StartProofMissing)
        : 'flag',
      // Only an explicit false turns auto-accept off — an older/partial object keeps the default.
      autoAcceptPlugin: sp.autoAcceptPlugin !== false,
      locations: cleanLocations(sp.locations),
      // Absent = 'random', which is what every policy did before the host could choose.
      pick: sp.pick === 'first' ? 'first' : 'random',
      // Absent = 0 = off, so a policy stored before this field existed doesn't grow a new demand
      // on its players mid-event. `DEFAULT_START_PROOF` is what a fresh turn-on gets.
      maxSessionMinutes: clampInt(sp.maxSessionMinutes, 0, 720, 0),
      // Absent = on: what the plugin did before the host could choose.
      autoShot: sp.autoShot !== false,
      guide: sp.guide !== false,
    };
  }
  return {
    worldModes: parseWorldModesRule(obj.worldModes),
    mainGameOff: obj.mainGameOff === true && parseWorldModesRule(obj.worldModes).length > 0,
    ...(obj.noBoardInvite === true ? { noBoardInvite: true } : {}),
    monthlyAward,
    signupFields,
    revealPolicy: policy,
    standings: parseStandingsRule(obj.standings),
    revealIntervalMinutes: clampInt(obj.revealIntervalMinutes, 5, 10080, 60),
    revealBatchSize: clampInt(obj.revealBatchSize, 1, 50, 1),
    revealWindowSize: clampInt(obj.revealWindowSize, 1, 50, 3),
    revealOrder: obj.revealOrder === 'sequential' ? 'sequential' : 'random',
    firstBonus: clampInt(obj.firstBonus, 0, 100000, 0),
    decay,
    // Bounty is single-claim by definition — treat it as lockout everywhere.
    lockout: obj.lockout === true || policy === 'bounty',
    balanceMode: BALANCE_MODES.includes(obj.balanceMode as BalanceMode)
      ? (obj.balanceMode as BalanceMode)
      : 'off',
    // A cap under ~5% is unhittable once ratings differ at all, and one over 50% never binds.
    balanceSpreadCapPct: clampInt(obj.balanceSpreadCapPct, 5, 50, 10),
    // 0 = off. Below half a minute is a misconfiguration, not a fast draft.
    pickSeconds: obj.pickSeconds === 0 ? 0 : clampInt(obj.pickSeconds, 30, 3600, 0),
    mission,
    startProof,
    captainInvites: obj.captainInvites === true,
    teamChoice: obj.teamChoice === true,
    // Only an explicit false turns it off; every board stored before this existed posts.
    rulesAtStart: obj.rulesAtStart !== false,
    sharingChecks: obj.sharingChecks === true,
    raceBank: obj.raceBank === true,
    raceRoad: obj.raceRoad === 'choose' || obj.raceRoad === 'open' ? obj.raceRoad : 'achieve',
    raceHideAhead: obj.raceHideAhead === 'players' || obj.raceHideAhead === 'staff' ? obj.raceHideAhead : 'off',
    raceEase: parseRaceEase(obj.raceEase),
    raceLifelines: parseRaceLifelines(obj.raceLifelines),
    chatTag: cleanChatTag(obj.chatTag),
    teamChatsPrivate: obj.teamChatsPrivate === true,
    ...(obj.challenge === true ? { challenge: true } : {}),
    ...(parseBattleship(obj.battleship) ? { battleship: parseBattleship(obj.battleship)! } : {}),
    ...(parseTerritory(obj.territory) ? { territory: parseTerritory(obj.territory)! } : {}),
    ...(parseElimination(obj.elimination) ? { elimination: parseElimination(obj.elimination)! } : {}),
    ...(parseSnakes(obj.snakes) ? { snakes: parseSnakes(obj.snakes)! } : {}),
    ...(parseRegionUnlocks(obj.regionUnlocks) ? { regionUnlocks: parseRegionUnlocks(obj.regionUnlocks)! } : {}),
    ...(Object.keys(parseTierBonus(obj.tierBonus)).length ? { tierBonus: parseTierBonus(obj.tierBonus) } : {}),
    ...(Object.keys(parseTierBonus(obj.tierBonusOff)).length ? { tierBonusOff: parseTierBonus(obj.tierBonusOff) } : {}),
  };
}

/**
 * Validate an API-supplied rules object and return the canonical JSON to store, or an error.
 * Returns `{ rules: null }` when everything is at its default — store NULL, not '{}', so classic
 * events keep a NULL column and old code paths stay bit-identical.
 */
export function validateEventRules(input: unknown): { rules: string | null } | { error: string } {
  if (input == null) return { rules: null };
  if (typeof input !== 'object' || Array.isArray(input)) {
    return { error: 'rules must be an object' };
  }
  const o = input as Record<string, unknown>;
  const gameModeError = gameModeRulesError(o);
  if (gameModeError) return { error: gameModeError };
  const regionError = regionUnlocksError(o.regionUnlocks);
  if (regionError) return { error: regionError };
  if (o.revealPolicy !== undefined && !REVEAL_POLICIES.includes(o.revealPolicy as RevealPolicy)) {
    return { error: "rules.revealPolicy must be 'all', 'scheduled', 'interval', 'bounty', or 'rotating'" };
  }
  if (o.standings !== undefined && o.standings !== null) {
    const st = o.standings as { visibility?: unknown; revealAt?: unknown };
    if (typeof st !== 'object' || Array.isArray(st)) {
      return { error: 'rules.standings must be an object or null' };
    }
    if (!STANDINGS_VISIBILITIES.includes(st.visibility as StandingsVisibility)) {
      return { error: "rules.standings.visibility must be 'live', 'at-end', or 'at-date'" };
    }
    if (st.visibility === 'at-date' && !isoOrNull(st.revealAt)) {
      return { error: 'rules.standings.revealAt must be a date and time when standings are hidden until a date' };
    }
  }
  if (o.worldModes !== undefined && o.worldModes !== null) {
    if (!Array.isArray(o.worldModes) || !o.worldModes.every(isModeKey)) {
      return { error: 'rules.worldModes must be a list of game modes' };
    }
  }
  if (o.mainGameOff !== undefined && o.mainGameOff !== null && typeof o.mainGameOff !== 'boolean') {
    return { error: 'rules.mainGameOff must be true or false' };
  }
  if (o.revealOrder !== undefined && o.revealOrder !== 'random' && o.revealOrder !== 'sequential') {
    return { error: "rules.revealOrder must be 'random' or 'sequential'" };
  }
  for (const [key, min, max] of [
    ['revealIntervalMinutes', 5, 10080],
    ['revealBatchSize', 1, 50],
    ['revealWindowSize', 1, 50],
    ['firstBonus', 0, 100000],
    ['balanceSpreadCapPct', 5, 50],
  ] as const) {
    const v = o[key];
    if (v !== undefined && (typeof v !== 'number' || !Number.isInteger(v) || v < min || v > max)) {
      return { error: `rules.${key} must be an integer between ${min} and ${max}` };
    }
  }
  if (o.decay !== undefined && o.decay !== null) {
    const d = o.decay as { targetPct?: unknown; floorPct?: unknown; hours?: unknown };
    const t = d.targetPct ?? d.floorPct; // legacy key accepted
    if (
      typeof d !== 'object' ||
      typeof t !== 'number' || !Number.isInteger(t) || t < 0 || t > 1000 ||
      typeof d.hours !== 'number' || !Number.isFinite(d.hours) || d.hours < 1 || d.hours > 720
    ) {
      return { error: 'rules.decay must be { targetPct: 0–1000, hours: 1–720 } or null' };
    }
  }
  if (o.lockout !== undefined && typeof o.lockout !== 'boolean') {
    return { error: 'rules.lockout must be a boolean' };
  }
  if (o.balanceMode !== undefined && !BALANCE_MODES.includes(o.balanceMode as BalanceMode)) {
    return { error: "rules.balanceMode must be 'off', 'advisory', 'tiered-snake', 'dynamic-order', 'spread-cap', or 'auto'" };
  }
  if (
    o.pickSeconds !== undefined &&
    (typeof o.pickSeconds !== 'number' || !Number.isInteger(o.pickSeconds) ||
      (o.pickSeconds !== 0 && (o.pickSeconds < 30 || o.pickSeconds > 3600)))
  ) {
    return { error: 'rules.pickSeconds must be 0 (off) or an integer between 30 and 3600' };
  }
  if (o.mission !== undefined && o.mission !== null) {
    const m = o.mission as {
      announceMode?: unknown;
      order?: unknown;
      intervalMinutes?: unknown;
      tierRamp?: unknown;
    };
    if (typeof m !== 'object' || Array.isArray(m)) {
      return { error: 'rules.mission must be an object or null' };
    }
    if (m.announceMode !== undefined && !MISSION_ANNOUNCE_MODES.includes(m.announceMode as MissionAnnounceMode)) {
      return { error: "rules.mission.announceMode must be 'manual', 'interval', 'scheduled', or 'daily'" };
    }
    if (m.announceMode === 'daily') {
      // A daily schedule that names no time and no window would fire nothing forever, which is a
      // config bug wearing the costume of a quiet week. Refuse it at the door.
      const d = parseMissionDaily((m as { daily?: unknown }).daily);
      if (!d) return { error: 'rules.mission.daily is required when announceMode is "daily"' };
      if (d.times.length === 0 && !d.window) {
        return { error: 'rules.mission.daily needs either times or a window' };
      }
      if (!d.perDay.some((n) => n > 0)) {
        return { error: 'rules.mission.daily.perDay must let at least one weekday drop a mission' };
      }
    }
    if (m.order !== undefined && m.order !== 'random' && m.order !== 'sequential') {
      return { error: "rules.mission.order must be 'random' or 'sequential'" };
    }
    const iv = m.intervalMinutes;
    if (iv !== undefined && (typeof iv !== 'number' || !Number.isInteger(iv) || iv < 5 || iv > 10080)) {
      return { error: 'rules.mission.intervalMinutes must be an integer between 5 and 10080' };
    }
    if (m.tierRamp !== undefined) {
      if (!Array.isArray(m.tierRamp)) {
        return { error: 'rules.mission.tierRamp must be an array of phases' };
      }
      let previous = 0;
      for (const raw of m.tierRamp) {
        const phase = raw as { throughPct?: unknown; tiers?: unknown };
        const pct = phase?.throughPct;
        if (typeof pct !== 'number' || !Number.isFinite(pct) || pct < 1 || pct > 100) {
          return { error: 'each tierRamp phase needs a throughPct between 1 and 100' };
        }
        // Ascending, because a phase that ends before the one before it can never be reached.
        if (pct <= previous) {
          return { error: 'tierRamp phases must run in order, each ending later than the last' };
        }
        previous = pct;
        if (!Array.isArray(phase?.tiers) || phase.tiers.some((t) => typeof t !== 'string')) {
          return { error: 'each tierRamp phase needs a tiers array of band keys' };
        }
      }
    }
  }
  if (o.captainInvites !== undefined && typeof o.captainInvites !== 'boolean') {
    return { error: 'rules.captainInvites must be a boolean' };
  }
  if (o.teamChoice !== undefined && typeof o.teamChoice !== 'boolean') {
    return { error: 'rules.teamChoice must be a boolean' };
  }
  if (o.rulesAtStart !== undefined && typeof o.rulesAtStart !== 'boolean') {
    return { error: 'rules.rulesAtStart must be a boolean' };
  }
  if (o.sharingChecks !== undefined && typeof o.sharingChecks !== 'boolean') {
    return { error: 'rules.sharingChecks must be a boolean' };
  }
  if (o.raceBank !== undefined && typeof o.raceBank !== 'boolean') {
    return { error: 'rules.raceBank must be a boolean' };
  }
  if (o.raceRoad !== undefined && o.raceRoad !== 'achieve' && o.raceRoad !== 'choose' && o.raceRoad !== 'open') {
    return { error: "rules.raceRoad must be 'achieve', 'choose' or 'open'" };
  }
  if (o.raceHideAhead !== undefined && o.raceHideAhead !== 'off' && o.raceHideAhead !== 'players' && o.raceHideAhead !== 'staff') {
    return { error: "rules.raceHideAhead must be 'off', 'players' or 'staff'" };
  }
  if (o.raceEase !== undefined && o.raceEase !== null) {
    const h = (o.raceEase as { hours?: unknown } | undefined)?.hours;
    if (typeof h !== 'number' || !Number.isInteger(h) || h < 1 || h > RACE_EASE_HOURS_MAX) {
      return { error: `rules.raceEase.hours must be a whole number of hours between 1 and ${RACE_EASE_HOURS_MAX}` };
    }
  }
  if (o.raceLifelines !== undefined && o.raceLifelines !== null) {
    const l = (o.raceLifelines ?? {}) as { count?: unknown; afterHours?: unknown; opens?: unknown };
    if (typeof l.count !== 'number' || !Number.isInteger(l.count) || l.count < 1 || l.count > RACE_LIFELINES_MAX) {
      return { error: `rules.raceLifelines.count must be a whole number between 1 and ${RACE_LIFELINES_MAX}` };
    }
    if (l.afterHours !== undefined && (typeof l.afterHours !== 'number' || !Number.isInteger(l.afterHours) || l.afterHours < 0 || l.afterHours > RACE_EASE_HOURS_MAX)) {
      return { error: `rules.raceLifelines.afterHours must be a whole number of hours between 0 and ${RACE_EASE_HOURS_MAX}` };
    }
    if (l.opens !== undefined && l.opens !== 'first' && l.opens !== 'all') {
      return { error: "rules.raceLifelines.opens must be 'first' or 'all'" };
    }
  }
  if (o.tierBonus !== undefined && o.tierBonus !== null) {
    if (typeof o.tierBonus !== 'object' || Array.isArray(o.tierBonus)) {
      return { error: 'rules.tierBonus must be an object of tier key to bonus points' };
    }
    for (const [key, v] of Object.entries(o.tierBonus as Record<string, unknown>)) {
      if (v == null) continue;
      if (typeof v !== 'number' || !Number.isInteger(v) || v < 0 || v > TIER_BONUS_MAX_POINTS) {
        return { error: `rules.tierBonus.${key} must be a whole number of points between 0 and ${TIER_BONUS_MAX_POINTS}` };
      }
    }
  }
  if (o.startProof !== undefined && o.startProof !== null) {
    const s = o.startProof as {
      onMissing?: unknown; autoAcceptPlugin?: unknown; locations?: unknown; pick?: unknown; maxSessionMinutes?: unknown;
      autoShot?: unknown; guide?: unknown;
    };
    if (typeof s !== 'object' || Array.isArray(s)) {
      return { error: 'rules.startProof must be an object or null' };
    }
    if (s.onMissing !== undefined && !START_PROOF_MISSING.includes(s.onMissing as StartProofMissing)) {
      return { error: "rules.startProof.onMissing must be 'flag' or 'reject'" };
    }
    if (s.autoAcceptPlugin !== undefined && typeof s.autoAcceptPlugin !== 'boolean') {
      return { error: 'rules.startProof.autoAcceptPlugin must be a boolean' };
    }
    for (const key of ['autoShot', 'guide'] as const) {
      if (s[key] !== undefined && typeof s[key] !== 'boolean') {
        return { error: `rules.startProof.${key} must be a boolean` };
      }
    }
    if (s.pick !== undefined && !START_PROOF_PICKS.includes(s.pick as StartProofPick)) {
      return { error: "rules.startProof.pick must be 'random' or 'first'" };
    }
    if (s.locations !== undefined && !Array.isArray(s.locations)) {
      return { error: 'rules.startProof.locations must be an array of places' };
    }
    // A pin that lands outside the world would be silently dropped by the parser and the host would
    // never learn why their spot stopped being checked — so say it here instead.
    if (Array.isArray(s.locations)) {
      for (const entry of s.locations) {
        if (!entry || typeof entry !== 'object' || Array.isArray(entry)) continue;
        const e = entry as { x?: unknown; y?: unknown };
        for (const key of ['x', 'y'] as const) {
          const v = e[key];
          if (v == null) continue;
          if (typeof v !== 'number' || !Number.isFinite(v) || v < MIN_START_COORD || v > MAX_START_COORD) {
            return { error: `rules.startProof.locations[].${key} must be a game coordinate between ${MIN_START_COORD} and ${MAX_START_COORD}` };
          }
        }
      }
    }
    const ms = s.maxSessionMinutes;
    if (ms !== undefined && (typeof ms !== 'number' || !Number.isInteger(ms) || ms < 0 || ms > 720)) {
      return { error: 'rules.startProof.maxSessionMinutes must be an integer between 0 (off) and 720' };
    }
  }
  // Canonicalise through the parser so what we store is exactly what reads produce.
  const canonical = parseEventRules(JSON.stringify(o));
  const isDefault =
    canonical.worldModes.length === 0 &&
    canonical.revealPolicy === 'all' &&
    canonical.standings.visibility === 'live' &&
    canonical.firstBonus === 0 &&
    canonical.decay === null &&
    !canonical.lockout &&
    canonical.balanceMode === 'off' &&
    canonical.balanceSpreadCapPct === 10 &&
    canonical.pickSeconds === 0 &&
    canonical.mission === null &&
    canonical.startProof === null &&
    canonical.monthlyAward === null &&
    !canonical.captainInvites &&
    !canonical.teamChoice &&
    canonical.rulesAtStart &&
    !canonical.sharingChecks &&
    !canonical.raceBank &&
    canonical.raceRoad === 'achieve' &&
    canonical.raceHideAhead === 'off' &&
    canonical.raceEase === null &&
    canonical.raceLifelines === null &&
    canonical.chatTag == null &&
    !canonical.teamChatsPrivate &&
    !canonical.challenge &&
    !canonical.battleship &&
    !canonical.territory &&
    !canonical.elimination &&
    !canonical.snakes &&
    !canonical.regionUnlocks &&
    canonical.tierBonus == null &&
    canonical.tierBonusOff == null &&
    // WITHOUT THIS the toggles are wiped by any other rules edit. "Default" here means "storing
    // nothing loses nothing", and a board that has switched a sign-up section on or off has said
    // something that null cannot hold — so it has to be asked about like every other key.
    isDefaultSignupFields(canonical.signupFields);
  return { rules: isDefault ? null : JSON.stringify(canonical) };
}

/**
 * Fold a PATCH's `rules` object over the stored one, one top-level key at a time: a key in the
 * request replaces that key, a key it leaves out is kept, and an explicit null removes it (every
 * key's absent state is its default, so null and "off" read the same).
 *
 * The API used to replace the blob wholesale, and each panel on the Overview tab sends the rules it
 * was rendered with. Save the starting shot, then save the mission panel without a reload, and the
 * mission panel's stale copy wiped the starting shot. Panels now send only the keys they own, and
 * this is the half that lets them.
 *
 * Merged into the STORED object rather than the parsed one, for the same reason as the sign-up
 * fields route: writing the parsed shape back would pin every default as an explicit value.
 * A non-object patch (null included) is returned as-is for validateEventRules to judge — `rules:
 * null` on the PATCH still means "clear them all".
 */
export function mergeEventRulesPatch(storedRaw: string | null | undefined, patch: unknown): unknown {
  if (patch == null || typeof patch !== 'object' || Array.isArray(patch)) return patch;
  let stored: Record<string, unknown> = {};
  try {
    const parsed = storedRaw ? JSON.parse(storedRaw) : {};
    if (parsed && typeof parsed === 'object' && !Array.isArray(parsed)) stored = parsed;
  } catch {
    stored = {};
  }
  const merged: Record<string, unknown> = { ...stored };
  for (const [key, value] of Object.entries(patch as Record<string, unknown>)) {
    if (value === null) delete merged[key];
    else if (value !== undefined) merged[key] = value;
  }
  return merged;
}

/** True when the event reveals tiles per-tile (any policy other than classic 'all'). */
export function hasRevealPolicy(rules: EventRules): boolean {
  return rules.revealPolicy !== 'all';
}

/** True when players must upload a starting shot before their credits count (lib/startProof). */
export function requiresStartProof(rules: EventRules): boolean {
  return rules.startProof != null;
}

type RevealStateTile = {
  revealAt?: string | null;
  revealedAt?: string | null;
  closedAt?: string | null;
  mission?: boolean | number | null;
};

/** A mission tile (hidden until announced), across the DB int (0/1) and boolean shapes. */
export function isMissionTile(tile: { mission?: boolean | number | null }): boolean {
  return tile.mission === true || tile.mission === 1;
}

/**
 * Member-visibility of one tile. A MISSION tile is visible only once announced (`revealedAt` set),
 * regardless of the board's policy — so a classic bingo can hide missions while its normal tiles show.
 * A non-mission tile follows the board: always visible on classic, else visible once revealed.
 */
export function isTileRevealed(rules: EventRules, tile: RevealStateTile): boolean {
  if (isMissionTile(tile)) return tile.revealedAt != null;
  return !hasRevealPolicy(rules) || tile.revealedAt != null;
}

/**
 * The BOARD: the tiles an event is actually scored on, missions excluded.
 *
 * A mission is not a board tile that happens to be hidden — it's a separate kind of thing. It drops
 * mid-event from its own pool, carries its own scoring (lockout, first-clear bonus, decay), can
 * expire unclaimed, and is a bonus on top of the board rather than part of it. Counting one toward
 * "14 / 25 tiles" or "116 pts on the board" moves the denominator under everyone the moment it's
 * announced, and quietly changes what a completion percentage means mid-event.
 *
 * So every board total, progress bar and tile count runs through this; missions are surfaced and
 * scored on their own.
 */
//
// COMBO PARTS (lib/combo) are never board tiles either: a part is a real tile row that only exists as
// a piece of its parent combo, which is the cell that scores. They are dropped here as a belt — SQL
// readers filter them out at the query (lib/comboSql boardTileWhere) — so callers handing over every
// row of an event still get just the board.
export function boardTiles<T extends { mission?: boolean | number | null; parentTileId?: number | null }>(tiles: T[]): T[] {
  return tiles.filter((t) => !isMissionTile(t) && t.parentTileId == null);
}

/** The mission subset — the other half of {@link boardTiles}. Combo parts are neither. */
export function missionTiles<T extends { mission?: boolean | number | null; parentTileId?: number | null }>(tiles: T[]): T[] {
  return tiles.filter((t) => isMissionTile(t) && t.parentTileId == null);
}

/** The member-visible subset of an event's tiles. Closed (claimed/expired) tiles stay visible. */
export function visibleTiles<T extends RevealStateTile>(rules: EventRules, tiles: T[]): T[] {
  // Fast path: classic board with no mission tiles → everything is visible (bit-identical to before).
  if (!hasRevealPolicy(rules) && !tiles.some(isMissionTile)) return tiles;
  return tiles.filter((t) => isTileRevealed(rules, t));
}

/**
 * The missions a viewer may see BEFORE they drop: only those set to show as "Locked", and only their
 * name and icon — never their rules, target or count. Every other unannounced mission stays out of
 * every viewer-facing payload (visibleTiles drops them).
 */
export function lockedMissionPreviews<T extends RevealStateTile & { id: number; label: string; icon?: string | null; rules?: string | null; parentTileId?: number | null }>(
  tiles: T[],
): { id: number; label: string; icon: string | null }[] {
  return tiles
    .filter((t) => isMissionTile(t) && t.parentTileId == null && t.revealedAt == null && t.closedAt == null && parseTileMissionRules(t.rules ?? null).showLocked)
    .map((t) => ({ id: t.id, label: t.label, icon: t.icon ?? null }));
}

/** True when a tile can still accept completions under the rules (revealed and not claimed/expired). */
export function isTileOpen(rules: EventRules, tile: RevealStateTile): boolean {
  if (!isTileRevealed(rules, tile)) return false;
  return tile.closedAt == null;
}

/**
 * The interval/rotating draw clock, shared by the engine and every countdown so they can never
 * disagree. The first draw fires AT start; every later draw fires one interval after the LAST
 * draw. Anchoring on the last draw (not on start) is what makes the board safe to retune
 * mid-event: switching 2h → 6h simply means the next tile lands 6h after the previous one. A
 * start-anchored "N batches should be open by now" target instead dropped below the tiles already
 * open and froze the board for days, while the countdown read "now" on every page load. A host's
 * "Open next now" counts as a draw, so the clock carries on from it.
 */
function drawClock(
  startDate: string | null | undefined,
  intervalMinutes: number,
  tiles: RevealStateTile[],
): { nextMs: number; stepMs: number } | null {
  const startMs = startDate ? Date.parse(startDate) : NaN;
  if (!Number.isFinite(startMs)) return null;
  const stepMs = Math.max(1, intervalMinutes) * 60_000;
  let lastMs = -Infinity;
  for (const t of tiles) {
    const ms = t.revealedAt ? Date.parse(t.revealedAt) : NaN;
    if (Number.isFinite(ms) && ms > lastMs) lastMs = ms;
  }
  // A tile opened before the start (a preview, or a start moved later) isn't a draw: play's
  // first batch still lands at start.
  if (lastMs < startMs) return { nextMs: startMs, stepMs };
  return { nextMs: lastMs + stepMs, stepMs };
}

/** Batches due on a {@link drawClock}: one if it's time, plus one per further missed interval. */
function batchesDue(clock: { nextMs: number; stepMs: number } | null, nowMs: number): number {
  if (!clock || nowMs < clock.nextMs) return 0;
  return Math.floor((nowMs - clock.nextMs) / clock.stepMs) + 1;
}

/**
 * How many hidden tiles an interval/rotating board should draw right now (0 when not due). After
 * downtime it catches up one batch per missed interval, so a dead cron self-heals.
 */
export function intervalDrawsDue(
  event: { startDate: string | null },
  rules: EventRules,
  tiles: RevealStateTile[],
  nowMs: number,
): number {
  if (rules.revealPolicy !== 'interval' && rules.revealPolicy !== 'rotating') return 0;
  const batches = batchesDue(drawClock(event.startDate, rules.revealIntervalMinutes, tiles), nowMs);
  const hidden = tiles.filter((t) => t.revealedAt == null).length;
  return Math.min(hidden, batches * Math.max(1, rules.revealBatchSize));
}

/**
 * When the next tile(s) will appear, for countdowns. Null when nothing further is scheduled
 * (no hidden tiles left, bounty policy — where the next draw is completion-driven — or classic).
 */
export function nextRevealAt(
  event: { startDate: string | null; rules?: string | null },
  rules: EventRules,
  tiles: RevealStateTile[],
  nowMs: number = Date.now(),
): string | null {
  if (!hasRevealPolicy(rules)) return null;
  const hidden = tiles.filter((t) => t.revealedAt == null);
  if (hidden.length === 0) return null;
  if (rules.revealPolicy === 'scheduled') {
    const planned = hidden
      .map((t) => t.revealAt)
      .filter((v): v is string => !!v)
      .sort();
    return planned[0] ?? null;
  }
  if (rules.revealPolicy === 'interval' || rules.revealPolicy === 'rotating') {
    const clock = drawClock(event.startDate, rules.revealIntervalMinutes, tiles);
    if (!clock) return null;
    // If we're somehow past due (engine lag), show now-ish rather than a time in the past.
    return new Date(Math.max(clock.nextMs, nowMs)).toISOString();
  }
  return null; // bounty: next draw fires on completion, not on a clock
}

/**
 * When each currently-open tile will ROTATE OUT, on a 'rotating' board.
 *
 * The window holds `revealWindowSize` tiles: every draw opens `revealBatchSize` new ones and closes
 * the same number of oldest ones to make room. So the oldest open tile expires at the next draw,
 * the next-oldest one draw later, and so on — which means a member can be told how long a task has
 * left without the engine having to write an expiry column it would then have to keep in sync.
 *
 * Empty for every other policy: a lucky-draw tile stays open forever, a bounty closes on a claim,
 * and a scheduled board doesn't take anything away.
 */
export function rotationExpiries(
  rules: EventRules,
  openTiles: { id: number; revealedAt?: string | null }[],
  nextRevealAt: string | null,
): Map<number, string> {
  const out = new Map<number, string>();
  if (rules.revealPolicy !== 'rotating' || !nextRevealAt) return out;
  const nextMs = Date.parse(nextRevealAt);
  if (!Number.isFinite(nextMs)) return out;
  const stepMs = rules.revealIntervalMinutes * 60_000;
  const batch = Math.max(1, rules.revealBatchSize);
  const oldestFirst = [...openTiles]
    .filter((t) => !!t.revealedAt)
    .sort((a, b) => (a.revealedAt! < b.revealedAt! ? -1 : a.revealedAt! > b.revealedAt! ? 1 : a.id - b.id));
  oldestFirst.forEach((t, i) => {
    out.set(t.id, new Date(nextMs + Math.floor(i / batch) * stepMs).toISOString());
  });
  return out;
}

/**
 * When the next MISSION drops, for the in-game countdown. Mirrors {@link nextRevealAt} but over the
 * mission pool + `rules.mission` announce policy: scheduled → earliest hidden mission's revealAt;
 * interval → one interval after the last announced mission (or event start); manual/none → null.
 */
export function nextMissionAt(
  event: { startDate?: string | null; id?: number },
  rules: EventRules,
  tiles: RevealStateTile[],
  nowMs: number = Date.now(),
): string | null {
  const cfg = rules.mission;
  if (!cfg) return null;
  const eventId = event.id;
  const missionTiles = tiles.filter(isMissionTile);
  const hidden = missionTiles.filter((t) => t.revealedAt == null);
  if (hidden.length === 0) return null;
  if (cfg.announceMode === 'scheduled') {
    const earliest = hidden.map((t) => t.revealAt).filter((v): v is string => !!v).sort()[0];
    if (!earliest) return null;
    const at = Date.parse(earliest);
    return Number.isFinite(at) ? new Date(Math.max(at, nowMs)).toISOString() : null;
  }
  if (cfg.announceMode === 'daily') {
    // The schedule answers this directly — no need to look at what has already dropped, because a
    // day's slots are a property of the day, not of the pool.
    if (!cfg.daily) return null;
    const next = nextSlotAfter({ cfg: cfg.daily, nowMs, seed: eventId ?? 0 });
    return next == null ? null : new Date(next).toISOString();
  }
  if (cfg.announceMode === 'interval') {
    // Same clock as the engine (missionDrawsDue): at start, then an interval after the last drop.
    const clock = drawClock(event.startDate, cfg.intervalMinutes, missionTiles);
    return clock ? new Date(Math.max(clock.nextMs, nowMs)).toISOString() : null;
  }
  return null; // manual
}

/**
 * How many missions an 'interval' mission track should drop right now (0 when not due): one at
 * start, then one an interval after the last drop, catching up one per missed interval. Anchored on
 * the last drop for the same reason as {@link intervalDrawsDue} — retuning the interval mid-event
 * must not freeze the track behind a start-anchored target.
 */
export function missionDrawsDue(
  event: { startDate?: string | null },
  rules: EventRules,
  tiles: RevealStateTile[],
  nowMs: number,
): number {
  const cfg = rules.mission;
  if (!cfg || cfg.announceMode !== 'interval') return 0;
  const missionTiles = tiles.filter(isMissionTile);
  const hidden = missionTiles.filter((t) => t.revealedAt == null).length;
  return Math.min(hidden, batchesDue(drawClock(event.startDate, cfg.intervalMinutes, missionTiles), nowMs));
}

/**
 * Points actually earned by a completion, or null when nothing rule-driven applies (classic
 * points/tiles events stay on live tile weights). Frozen into completions.awardedPoints.
 */
export function completionAward(args: {
  scoringMode: string | null | undefined;
  rules: EventRules;
  tilePoints: number | null | undefined;
  tileRevealedAt: string | null | undefined;
  isFirst: boolean;
  /**
   * A mission's placement ladder, when this completion is landing on one. With it, `place` says
   * where in the order this claim came (1 = first) and `funded` whether that place's gp prize was
   * actually covered by the coffer — the two facts that decide which of the ladder's numbers apply.
   */
  reward?: MissionReward | null;
  place?: number;
  funded?: boolean;
  /**
   * The mission's stamped value multiplier (a double-points weekend). 1, or absent, is normal.
   * Applied LAST, over whatever the ladder or the tile decided — doubling a weekend should double
   * what the board already said the task was worth, not replace the reasoning behind it.
   */
  multiplier?: number;
  nowMs?: number;
}): number | null {
  if (args.scoringMode !== 'points') return null;
  const { rules, reward } = args;
  const mult = args.multiplier && args.multiplier > 0 ? args.multiplier : 1;
  const base = decayedPoints(args.tilePoints, args.tileRevealedAt, rules.decay, args.nowMs);
  // A ladder is the whole answer for this completion: it names what every place is worth, so a
  // first-clear bonus on top would pay the same "you were first" twice.
  if (reward) {
    const pts = missionPlacePoints({ reward, place: args.place ?? 1, funded: args.funded !== false, baseValue: base });
    return Math.round(pts * mult);
  }
  if (rules.firstBonus <= 0 && rules.decay == null && mult === 1) return null;
  let pts = base;
  if (args.isFirst && rules.firstBonus > 0) pts += rules.firstBonus;
  return Math.round(pts * mult);
}

/**
 * What a tile is worth RIGHT NOW under a decay/growth ramp — linear from 100% at reveal to
 * `targetPct%` after `hours`, then held.
 *
 * Split out of {@link completionAward} because the board shows this number live, ticking, while a
 * task is open. Anything that displays a value has to compute it the same way the award does, or
 * the site advertises a number it won't pay out.
 */
export function decayedPoints(
  points: number | null | undefined,
  revealedAt: string | null | undefined,
  decay: EventRules['decay'],
  nowMs?: number,
): number {
  const base = points ?? 0;
  if (!decay || !revealedAt) return base;
  const revealedMs = Date.parse(revealedAt);
  const now = nowMs ?? Date.now();
  if (!Number.isFinite(revealedMs) || now <= revealedMs) return base;
  const frac = Math.min(1, (now - revealedMs) / (decay.hours * 3_600_000));
  const target = decay.targetPct / 100; // < 1 decays toward it, > 1 grows toward it
  return Math.max(0, Math.round(base * (1 - (1 - target) * frac)));
}

/** How far through its decay/growth ramp a tile is, 0–1. 0 when nothing ramps. */
export function decayProgress(
  revealedAt: string | null | undefined,
  decay: EventRules['decay'],
  nowMs?: number,
): number {
  if (!decay || !revealedAt) return 0;
  const revealedMs = Date.parse(revealedAt);
  const now = nowMs ?? Date.now();
  if (!Number.isFinite(revealedMs) || now <= revealedMs) return 0;
  return Math.min(1, (now - revealedMs) / (decay.hours * 3_600_000));
}

// ---- Per-mission scoring (tiles.rules) --------------------------------------------------------
// Each mission tile carries its own lockout / first-clear bonus / decay-or-grow / auto-expiry. These
// are the SAME modifiers as the event-level rules, but scoped to one mission and merged over the event
// rules in the completion gate. Decay + firstBonus only bite in a points-scoring event (completionAward
// gates on scoringMode); lockout works anywhere. `expiryHours` auto-closes an unclaimed mission.
export interface MissionRules {
  lockout: boolean;
  firstBonus: number;
  decay: { targetPct: number; hours: number } | null;
  /** Hours after announce a mission auto-closes if unclaimed. Null = never (open till claimed/end). */
  expiryHours: number | null;
  /** The placement ladder — what 1st, 2nd, 3rd… actually win. Null = flat: everyone gets tile value. */
  reward: MissionReward | null;
  /**
   * Points multiplier, STAMPED ONTO THE TILE WHEN IT DROPS. 1 = normal.
   *
   * A double-points weekend is a property of the moment a mission was announced, not of the moment
   * somebody finishes it: a Saturday mission claimed on Monday is still a Saturday mission. So the
   * schedule writes the day's multiplier here at announce and nothing recomputes it afterwards —
   * the same trick `revealedAt` plays for the decay ramp.
   */
  multiplier: number;
  /** The same, for the gp prize. Separate because doubling points is free and doubling gp is not. */
  prizeMultiplier: number;
  /**
   * Show this mission as "Locked" (its name only) before it drops. Off — the default, and every
   * mission stored before this existed — it is hidden until its drop: no tile, name, icon, rules or
   * count anywhere a viewer can reach.
   */
  showLocked: boolean;
}

// ---- The placement ladder ----------------------------------------------------------------------
//
// What finishing a mission is WORTH, by the order you finished it in. The shape exists because
// "first to clear it wins the gp" is only one of the arrangements clans actually run, and the ones
// next to it are just as ordinary: a podium that pays three places, a race where first takes the
// money and everybody else still banks points, a drop where the points shrink down the order. All of
// those are the same object with different numbers in it.
//
// Two currencies, side by side, because they are not the same thing and clans mix them freely:
//   points — the leaderboard. Frozen into completions.awardedPoints at claim time like every other
//            scoring modifier, so a later edit never rewrites somebody's finished month.
//   gp     — real money out of the clan coffer (lib/coffer). Reserved at claim, sent by a treasurer.
//
// The case that forced the third field: a prize the coffer cannot pay. Anvil will not quietly hand
// someone 0 for winning, so a place that offers gp also says what it is worth when the pot is dry —
// `unfundedPoints`, which is where "no reward except the points" lives. That decision is made ONCE,
// when the claim settles, against the balance then; nothing about it is recomputed later.
export interface MissionPlace {
  /** Points for this place. Null = the tile's own value (decay-adjusted), which is the usual default. */
  points: number | null;
  /** Coffer prize in gp. 0 = this place is points-only. */
  gp: number;
  /**
   * Points awarded INSTEAD when `gp` could not be funded. Null = the tile's own value.
   * Ignored when `gp` is 0 — there is nothing to fail to fund.
   */
  unfundedPoints: number | null;
}

export interface MissionReward {
  /** Ranked places, index 0 = the first claim. Empty = no ladder at all. */
  places: MissionPlace[];
  /**
   * What a claim past the last listed place earns. Null = the tile's own value (so a two-place
   * podium still lets everyone else score normally); 0 = the places are the only thing worth points.
   */
  restPoints: number | null;
  /**
   * Close the mission after this many claims. Null = it stays open until it expires or the event
   * ends. The generalisation of `lockout`, which is exactly maxClaims = 1.
   */
  maxClaims: number | null;
}

export const DEFAULT_MISSION_RULES: MissionRules = {
  lockout: false,
  firstBonus: 0,
  decay: null,
  expiryHours: null,
  reward: null,
  multiplier: 1,
  prizeMultiplier: 1,
  showLocked: false,
};

/** Tolerant parse of a tile's `rules` JSON. Anything missing/malformed → the no-modifier default. */
export function parseTileMissionRules(raw: string | null | undefined): MissionRules {
  if (!raw) return DEFAULT_MISSION_RULES;
  let o: Record<string, unknown>;
  try {
    const parsed = JSON.parse(raw);
    if (!parsed || typeof parsed !== 'object' || Array.isArray(parsed)) return DEFAULT_MISSION_RULES;
    o = parsed as Record<string, unknown>;
  } catch {
    return DEFAULT_MISSION_RULES;
  }
  let decay: MissionRules['decay'] = null;
  const d = o.decay as { targetPct?: unknown; floorPct?: unknown; hours?: unknown } | null | undefined;
  if (d && typeof d === 'object') {
    decay = { targetPct: clampInt(d.targetPct ?? d.floorPct, 0, 1000, 50), hours: clampInt(d.hours, 1, 720, 24) };
  }
  return {
    lockout: o.lockout === true,
    firstBonus: clampInt(o.firstBonus, 0, 100000, 0),
    decay,
    expiryHours: o.expiryHours == null ? null : clampInt(o.expiryHours, 1, 8760, 24),
    reward: parseMissionReward(o.reward),
    multiplier: clampMultiplier(o.multiplier),
    prizeMultiplier: clampMultiplier(o.prizeMultiplier),
    showLocked: o.showLocked === true,
  };
}

/**
 * Tolerant parse of a daily drop schedule. A malformed one returns null, which reads downstream as
 * "no schedule" rather than as a schedule that fires at unpredictable times.
 */
export function parseMissionDaily(raw: unknown): MissionDaily | null {
  if (!raw || typeof raw !== 'object' || Array.isArray(raw)) return null;
  const o = raw as { timezone?: unknown; times?: unknown; window?: unknown; perDay?: unknown };
  const timezone = typeof o.timezone === 'string' && o.timezone.trim() ? o.timezone.trim() : 'UTC';
  const times = Array.isArray(o.times)
    ? o.times.filter((t): t is string => typeof t === 'string' && HHMM.test(t.trim())).map((t) => t.trim()).slice(0, 12)
    : [];
  let window: MissionDaily['window'] = null;
  const w = o.window as { from?: unknown; to?: unknown } | null | undefined;
  if (w && typeof w === 'object' && typeof w.from === 'string' && typeof w.to === 'string') {
    if (HHMM.test(w.from.trim()) && HHMM.test(w.to.trim())) {
      window = { from: w.from.trim(), to: w.to.trim() };
    }
  }
  // Seven numbers, Sunday first. A short or junk array reads as "one a day", which is the schedule
  // somebody who half-filled the form was plainly reaching for.
  const raw7 = Array.isArray(o.perDay) ? o.perDay : [];
  const perDay = Array.from({ length: 7 }, (_, i) => clampInt(raw7[i], 0, 12, 1));
  const rawMult = Array.isArray((o as { multiplier?: unknown }).multiplier)
    ? ((o as { multiplier: unknown[] }).multiplier)
    : [];
  const multiplier = Array.from({ length: 7 }, (_, i) => clampMultiplier(rawMult[i]));
  const multiplyPrizes = (o as { multiplyPrizes?: unknown }).multiplyPrizes === true;
  if (times.length === 0 && !window) return null;
  return { timezone, times, window, perDay, multiplier, multiplyPrizes };
}

const HHMM = /^\d{1,2}:\d{2}$/;

/** Tolerant parse of the placement ladder. Anything unusable → null, i.e. flat tile-value scoring. */
export function parseMissionReward(raw: unknown): MissionReward | null {
  if (!raw || typeof raw !== 'object' || Array.isArray(raw)) return null;
  const o = raw as { places?: unknown; restPoints?: unknown; maxClaims?: unknown };
  const places: MissionPlace[] = Array.isArray(o.places)
    ? o.places.slice(0, MAX_MISSION_PLACES).map((p) => {
        const v = (p ?? {}) as { points?: unknown; gp?: unknown; unfundedPoints?: unknown };
        return {
          points: v.points == null ? null : clampInt(v.points, 0, 1_000_000, 0),
          gp: clampInt(v.gp, 0, MAX_MISSION_GP, 0),
          unfundedPoints: v.unfundedPoints == null ? null : clampInt(v.unfundedPoints, 0, 1_000_000, 0),
        };
      })
    : [];
  const restPoints = o.restPoints == null ? null : clampInt(o.restPoints, 0, 1_000_000, 0);
  const maxClaims = o.maxClaims == null ? null : clampInt(o.maxClaims, 1, 1000, 1);
  // A ladder with no places, no tail rule and no cap says nothing — store null rather than an object
  // that reads as configured but changes no outcome.
  if (places.length === 0 && restPoints == null && maxClaims == null) return null;
  return { places, restPoints, maxClaims };
}

/**
 * The prizes a mission is advertising, for the surfaces that show one before anybody has claimed it
 * (the Discord drop post, the in-game board, the tile a player opens). Places with no gp are left
 * out — the point is to say "there is money on this", not to print a table of zeroes.
 */
export function missionPrizeSummary(rules: Pick<MissionRules, 'reward'>): { place: number; gp: number }[] {
  return (rules.reward?.places ?? [])
    .map((p, i) => ({ place: i + 1, gp: p.gp }))
    .filter((p) => p.gp > 0);
}

/** "1st", "2nd", "11th" — one spelling of a finishing position, shared by every surface. */
export function placeLabel(place: number): string {
  const mod100 = place % 100;
  if (mod100 >= 11 && mod100 <= 13) return `${place}th`;
  const suffix = ['th', 'st', 'nd', 'rd'][place % 10] ?? 'th';
  return `${place}${suffix}`;
}

/**
 * A value multiplier: 1–10, in halves, defaulting to 1 (normal).
 *
 * Halves rather than integers because "1.5x on Sundays" is a real thing clans run, and capped at 10
 * because a typo in a multiplier field is how a board pays somebody 400,000 points for a chicken.
 */
function clampMultiplier(v: unknown): number {
  const n = typeof v === 'number' ? v : Number(v);
  if (!Number.isFinite(n) || n <= 0) return 1;
  return Math.min(10, Math.max(0.5, Math.round(n * 2) / 2));
}

/** Ten places is already a stretch for one mission; the cap is here so a paste can't author 10,000. */
export const MAX_MISSION_PLACES = 10;
/** 2^53-safe and far past any real prize: a place can't be worth more than 100b gp. */
export const MAX_MISSION_GP = 100_000_000_000;

/** Does this mission promise gp to anybody? Cheap check before touching the coffer at all. */
export function missionOffersGp(rules: Pick<MissionRules, 'reward'>): boolean {
  return (rules.reward?.places ?? []).some((p) => p.gp > 0);
}

/**
 * What a tile promises out of the coffer as a mission, as one comparable value; '' = nothing. Coffer
 * money is a treasurer's to promise, so every way of writing a tile compares this before and after and
 * asks for one when it differs (as coin prizes by place do, lib/challengePrizes).
 */
export function missionGpTerms(tile: { mission?: number | boolean | null; rules?: string | null }): string {
  if (!tile.mission) return '';
  const rules = parseTileMissionRules(tile.rules ?? null);
  if (!missionOffersGp(rules)) return '';
  return JSON.stringify([rules.reward!.places.map((_, i) => missionPlaceGp(rules, i + 1)), missionClaimCap(rules)]);
}

/** A mission's rules with the coin prizes taken off: what a copy of the tile keeps. */
export function withoutMissionGp(json: string | null): string | null {
  const rules = parseTileMissionRules(json);
  if (!rules.reward || !missionOffersGp(rules)) return json;
  return serializeTileMissionRules({ ...rules, reward: { ...rules.reward, places: rules.reward.places.map((p) => ({ ...p, gp: 0 })) } });
}

/** Said to a tile editor who isn't a treasurer when a save would change what a mission pays. */
export const MISSION_GP_TREASURER_ERROR = 'Coin prizes on a mission are set by an admin or treasurer.';

/**
 * The gp a given finishing place is owed, 0 when that place wins no money.
 *
 * Takes the whole rules object rather than the ladder alone so the mission's stamped prize
 * multiplier lands here, in the ONE place that answers "how much is owed" — the gate and the settle
 * pass both call it, and a doubled prize that only one of them knew about would be a promise the
 * coffer never reserved.
 */
export function missionPlaceGp(
  rules: Pick<MissionRules, 'reward' | 'prizeMultiplier'> | MissionReward | null | undefined,
  place: number,
): number {
  if (!rules || place < 1) return 0;
  // Accept a bare ladder too: plenty of callers only have that, and they mean multiplier 1.
  const isRules = 'reward' in rules;
  const reward = isRules ? rules.reward : rules;
  const mult = isRules && rules.prizeMultiplier > 0 ? rules.prizeMultiplier : 1;
  const gp = reward?.places[place - 1]?.gp ?? 0;
  return Math.round(gp * mult);
}

/**
 * How many claims a mission accepts before it closes. `maxClaims` is the explicit answer; `lockout`
 * is the old boolean that meant exactly one. Null = unlimited.
 */
export function missionClaimCap(rules: Pick<MissionRules, 'reward' | 'lockout'>): number | null {
  if (rules.reward?.maxClaims != null) return rules.reward.maxClaims;
  return rules.lockout ? 1 : null;
}

/**
 * Points for finishing in `place`, given whether that place's gp was actually funded.
 *
 * `baseValue` is what the tile is worth right now (decayed/grown), which is what every "null" in the
 * ladder falls back to — so a place that only sets a gp prize keeps the tile's own points behaviour
 * instead of quietly zeroing it.
 */
export function missionPlacePoints(args: {
  reward: MissionReward | null | undefined;
  place: number;
  funded: boolean;
  baseValue: number;
}): number {
  const { reward, place, funded, baseValue } = args;
  if (!reward) return baseValue;
  const p = reward.places[place - 1];
  if (!p) return reward.restPoints ?? baseValue;
  // Unfunded only means something where money was promised. A points-only place is never "unfunded".
  const chosen = p.gp > 0 && !funded ? p.unfundedPoints : p.points;
  return chosen ?? baseValue;
}

/**
 * Canonical JSON for a tile's mission rules, or null when everything is at its default (store NULL so
 * a non-mission tile keeps a NULL `rules` column). Used by the tile-edit API + CSV import.
 */
export function serializeTileMissionRules(input: Partial<MissionRules> | null | undefined): string | null {
  if (!input) return null;
  const m = parseTileMissionRules(JSON.stringify(input));
  const isDefault =
    !m.lockout &&
    m.firstBonus === 0 &&
    m.decay === null &&
    m.expiryHours === null &&
    m.reward === null &&
    m.multiplier === 1 &&
    m.prizeMultiplier === 1 &&
    !m.showLocked;
  return isDefault ? null : JSON.stringify(m);
}
