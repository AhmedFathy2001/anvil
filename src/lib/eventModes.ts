import { parseEventRules, type EventRules, type RevealPolicy } from '@/lib/eventRules';
import { SNAKES_MAX_STEPS } from '@/lib/gameModes/rules';
import { MAX_BOARD_TILES } from '@/lib/gridDims';

// The event "base types" offered at create / change-type. Each is a (format, scoringMode)
// pairing plus an optional rules preset (lib/eventRules — the reveal-policy third axis), with
// its own boardSize semantics. Shared by the create form (EventForm) and the admin Overview
// "Change Type" editor so both offer identical choices and validation bounds.
//   • classic   — bingo grid, cols × rows (boardSize = rows, events.board_cols = cols or null when
//                 square, tiles = cols × rows; lib/gridDims)
//   • leagues   — points-scored task list (boardSize = tile count)
//   • race      — ordered linear track   (boardSize = tile count)
//   • showdown  — points list, tiles revealed on a per-tile schedule (Tiles tab sets times)
//   • luckydraw — points list, a random draw reveals tiles on an interval
//   • bounty    — points list, ONE open tile at a time; first team to finish claims it
// 'ladder' = points-scored task list rendered as an INDIVIDUAL leaderboard (teams optional); tasks
// rotate via a reveal policy sub-choice (progressive/one-at-a-time/rotating). DMM All-Stars feel.
// 'battleship' / 'territory' / 'elimination' are GAME MODES (lib/gameModes): a preset plus one rules key.
export type EventMode = 'classic' | 'leagues' | 'race' | 'showdown' | 'luckydraw' | 'bounty' | 'ladder' | 'challenge' | 'battleship' | 'territory' | 'elimination' | 'snakes';

/** The game modes, grouped on their own in the create form. */
export const GAME_MODES: EventMode[] = ['battleship', 'territory', 'elimination', 'snakes'];

export interface EventModeMeta {
  key: EventMode;
  label: string;
  blurb: string;
  format: 'bingo' | 'tilerace' | 'ladder';
  scoringMode: 'tiles' | 'points';
  /** Rules preset this mode ships with (undefined = classic behaviour, rules column stays NULL). */
  revealPolicy?: RevealPolicy;
  sizeLabel: string;
  sizeHelp: (n: number) => string;
  min: number;
  max: number;
  default: number;
  square: boolean;
  /** Attribute chips for the create-form picker: who competes / how it scores / how tiles open. */
  chips: [string, string, string];
  /** "How it plays" bullets shown once the format is selected. Keep to three, plainly worded. */
  how: [string, string, string];
}

/** "5×7 = 35 tiles": a classic grid's size line, columns first. */
export function gridSizeHelp(cols: number, rows: number): string {
  return `${cols}×${rows} = ${cols * rows} tiles`;
}

export const EVENT_MODES: EventModeMeta[] = [
  {
    key: 'classic',
    label: 'Classic bingo',
    blurb: 'A grid of tiles, square or any other shape. Teams complete tiles in any order, each worth 1.',
    format: 'bingo',
    scoringMode: 'tiles',
    // The size here is the ROW count; the columns are set beside it and match it unless changed
    // (events.board_cols, lib/gridDims). Each side is held so the board stays within 1000 tiles.
    sizeLabel: 'Rows',
    sizeHelp: (n) => `${n}×${n} = ${n * n} tiles`,
    min: 2,
    max: 500,
    default: 5,
    square: true,
    chips: ['teams', 'tile-scored', 'all visible'],
    how: [
      'Every tile is open from the start — teams pick their own order.',
      'Each tile is worth 1; the most tiles wins, lines and blackout are yours to reward.',
      'Set the columns and rows you want, up to 1000 tiles. Diagonals count as lines only on a square board.',
    ],
  },
  {
    key: 'leagues',
    label: 'Point Hunt',
    blurb: 'A task list where each tile carries a point value — any number of tiles.',
    format: 'bingo',
    scoringMode: 'points',
    sizeLabel: 'Number of tiles',
    sizeHelp: (n) => `${n} point-scored task${n !== 1 ? 's' : ''}`,
    min: 1,
    max: MAX_BOARD_TILES,
    default: 20,
    square: false,
    chips: ['teams', 'points', 'all visible'],
    how: [
      'A flat task list rather than a grid — any number of tiles.',
      'Each tile carries its own point value, so hard tasks can be worth more.',
      'Highest total points wins; no lines, no order.',
    ],
  },
  {
    key: 'race',
    label: 'Tile race',
    blurb: 'An ordered track — teams reach tiles in sequence; furthest reached wins.',
    format: 'tilerace',
    scoringMode: 'tiles',
    sizeLabel: 'Number of tiles',
    sizeHelp: (n) => `${n} tiles in sequence`,
    min: 3,
    max: 100,
    default: 10,
    square: false,
    chips: ['teams', 'tile-scored', 'in sequence'],
    how: [
      'Tiles unlock in order — a team must finish tile 3 before tile 4 counts.',
      'Whoever gets furthest down the track wins.',
      'Put the tiles in the order you want them chased on the Board, in Edit.',
    ],
  },
  {
    key: 'showdown',
    label: 'Showdown',
    blurb: 'Tiles stay hidden until their scheduled moment — set each reveal time on the Board, in Edit. Points-scored, DMM All Stars style.',
    format: 'bingo',
    scoringMode: 'points',
    revealPolicy: 'scheduled',
    sizeLabel: 'Number of tiles',
    sizeHelp: (n) => `${n} scheduled reveal${n !== 1 ? 's' : ''}`,
    min: 1,
    max: MAX_BOARD_TILES,
    default: 12,
    square: false,
    chips: ['teams', 'points', 'timed reveal'],
    how: [
      'Tiles stay hidden until the moment you schedule for each one.',
      'Points-scored, so a late reveal can still swing the standings.',
      'Set each reveal time on the Board, in Edit, once the event exists.',
    ],
  },
  {
    key: 'luckydraw',
    label: 'Lucky draw',
    blurb: 'A bingo caller: hidden tiles go live in random draws on a fixed interval. Points-scored.',
    format: 'bingo',
    scoringMode: 'points',
    revealPolicy: 'interval',
    sizeLabel: 'Number of tiles',
    sizeHelp: (n) => `${n} tile${n !== 1 ? 's' : ''} in the draw pool`,
    min: 2,
    max: MAX_BOARD_TILES,
    default: 24,
    square: false,
    chips: ['teams', 'points', 'random draws'],
    how: [
      'Hidden tiles go live in random draws on a fixed interval.',
      'Everything drawn stays open, so the board grows through the event.',
      'The first draw fires the moment the event starts.',
    ],
  },
  {
    key: 'bounty',
    label: 'Bounty hunt',
    blurb: 'One open tile at a time — the first team to finish it claims the points and the next bounty is drawn.',
    format: 'bingo',
    scoringMode: 'points',
    revealPolicy: 'bounty',
    sizeLabel: 'Number of tiles',
    sizeHelp: (n) => `${n} bount${n !== 1 ? 'ies' : 'y'} in the rotation`,
    min: 2,
    max: MAX_BOARD_TILES,
    default: 15,
    square: false,
    chips: ['teams', 'points', 'one at a time'],
    how: [
      'Exactly one tile is open at any moment.',
      'The first team to finish it claims the points and the next bounty is drawn instantly.',
      'Nobody else can score that tile — it is a straight race, every time.',
    ],
  },
  {
    key: 'challenge',
    label: 'Challenge',
    blurb: 'A few hard challenges over hours or days: fastest, cheapest gear or a custom score. The best result holds each one, anyone can take it, and the placings score when it ends.',
    format: 'bingo',
    scoringMode: 'points',
    sizeLabel: 'Number of challenges',
    sizeHelp: (n) => `${n} challenge${n !== 1 ? 's' : ''}`,
    min: 1,
    max: 20,
    default: 3,
    square: false,
    chips: ['teams', 'placings', 'best result'],
    how: [
      'Each challenge is a competitive tile: fastest, cheapest gear, most, or a score you weigh.',
      'The best result holds it until the end; beat it to take it.',
      'When it ends each challenge pays its places (5, 3, 1 by default).',
    ],
  },
  {
    key: 'battleship',
    label: 'Battleship',
    blurb: 'A bingo grid with every team\'s fleet hidden under it. Your team calls squares, and finishing a called square fires at every rival.',
    format: 'bingo',
    scoringMode: 'points',
    sizeLabel: 'Grid size (N)',
    sizeHelp: (n) => `${n}×${n} = ${n * n} squares`,
    min: 5,
    max: 10,
    default: 7,
    square: true,
    chips: ['2 to 4 teams', 'points', 'hidden fleets'],
    how: [
      'Each team hides a fleet under the board. The captain places it, or one tap places it at random.',
      'Anyone suggests a square, the captain calls it, and finishing a called tile fires at every rival.',
      'Tiles score as usual; hits and sinks add bonus points. Last fleet afloat ends it early.',
    ],
  },
  {
    key: 'territory',
    label: 'Territory war',
    blurb: 'Gielinor split into regions, each decided by one challenge. Beat the best result to take a region; every region held earns points each hour.',
    format: 'bingo',
    scoringMode: 'points',
    sizeLabel: 'Regions',
    sizeHelp: (n) => `${n} region${n !== 1 ? 's' : ''}`,
    min: 11,
    max: 11,
    default: 11,
    square: false,
    chips: ['clan v clan', 'points an hour', 'hold the map'],
    how: [
      'Every region of the map is a challenge: fastest, most, or cheapest. The best result holds it.',
      'Teams start from a home region and take the regions next to what they hold.',
      'Each region held earns points every hour, and a whole area earns a bonus.',
    ],
  },
  {
    key: 'elimination',
    label: 'Elimination',
    blurb: 'Short rounds of a few tiles each. At the end of every round the bottom teams go out, and their players join the teams still in.',
    format: 'bingo',
    scoringMode: 'points',
    revealPolicy: 'scheduled',
    sizeLabel: 'Tiles in the pool',
    sizeHelp: (n) => `${n} tile${n !== 1 ? 's' : ''}, a few opening each round`,
    min: 5,
    max: MAX_BOARD_TILES,
    default: 30,
    square: false,
    chips: ['4+ teams', 'rounds', 'knockouts'],
    how: [
      'Each round opens a few tiles. Score the most in the round to stay above the cut line.',
      'The bottom teams go out when the round ends; the plan is worked out from your team count.',
      'Knocked-out players join the lowest teams still in, so nobody stops playing.',
    ],
  },
  {
    key: 'snakes',
    label: 'Shortcuts and skulls',
    blurb: 'Your tiles laid out as a road. Finish the tile you stand on, roll the die, walk on. Roll onto a shortcut to jump ahead, onto a skull and you are knocked back.',
    format: 'bingo',
    scoringMode: 'points',
    sizeLabel: 'Steps on the road',
    sizeHelp: (n) => `${n} steps, one tile each`,
    min: 20,
    max: SNAKES_MAX_STEPS,
    default: 60,
    square: false,
    chips: ['teams', 'dice', 'first to the end'],
    how: [
      'Every step of the road is a tile. Finish yours and the die rolls you on.',
      'Shortcuts (fairy rings, spirit trees, gliders) jump you ahead; skulls (PKers, Jad, Zuk) knock you back.',
      'First team over the line wins. Placed for you from the length; shuffle it if you like.',
    ],
  },
  {
    key: 'ladder',
    label: 'Ladder',
    blurb: 'A points-scored task list ranked as an individual leaderboard (teams optional). Tasks rotate — progressive, one-at-a-time or a rotating window — and can decay in value. Monthly-ladder style.',
    format: 'ladder',
    scoringMode: 'points',
    // Default rotation; the reveal-policy config lets the admin switch to bounty / rotating.
    revealPolicy: 'interval',
    sizeLabel: 'Number of tasks',
    sizeHelp: (n) => `${n} task${n !== 1 ? 's' : ''} in the pool`,
    min: 2,
    max: MAX_BOARD_TILES,
    default: 30,
    square: false,
    chips: ['individual', 'points', 'rotating'],
    how: [
      'Ranked as a personal leaderboard; teams are optional.',
      'Tasks rotate — progressive, one-at-a-time, or a window that expires the oldest.',
      'Point values can decay or grow with age, so timing matters.',
    ],
  },
];

/**
 * Resolve a stored (format, scoringMode, rules) triple back to its mode key. `rules` accepts the
 * raw JSON column or an already-parsed EventRules; omitting it keeps the legacy pair resolution.
 */
export function modeKeyFor(
  format: string | null | undefined,
  scoringMode: string | null | undefined,
  rules?: string | EventRules | null,
): EventMode {
  const parsed = typeof rules === 'string' || rules == null ? parseEventRules(rules ?? null) : rules;
  // Ladder is a FORMAT, and a ladder can use any rotation policy — so it wins over the reveal-policy
  // resolution below (which maps bingo+policy to showdown/luckydraw/bounty).
  if (format === 'ladder') return 'ladder';
  if (parsed.challenge) return 'challenge';
  if (parsed.battleship) return 'battleship';
  if (parsed.territory) return 'territory';
  if (parsed.elimination) return 'elimination';
  if (parsed.snakes) return 'snakes';
  if (parsed.revealPolicy === 'scheduled') return 'showdown';
  if (parsed.revealPolicy === 'interval') return 'luckydraw';
  if (parsed.revealPolicy === 'bounty') return 'bounty';
  if (format === 'tilerace') return 'race';
  if (scoringMode === 'points') return 'leagues';
  return 'classic';
}

/** Rules keys that mark a mode (game modes, challenge). Switching type clears the ones not chosen. */
const MODE_RULE_KEYS = ['challenge', 'battleship', 'territory', 'elimination', 'snakes'] as const;

/**
 * The stored rules a type starts with when a board is switched to it (change-mode replaces the
 * rules column): the reveal policy and, for a game mode or challenge, its key with every default.
 * null means classic behaviour (no rules row). Mirrors what EventForm sends on create.
 */
export function rulesForMode(mode: EventMode): Record<string, unknown> | null {
  const meta = EVENT_MODES.find((m) => m.key === mode);
  if (mode === 'challenge') return { challenge: true };
  if (mode === 'elimination') return { revealPolicy: 'scheduled', elimination: {} };
  if (mode === 'battleship' || mode === 'territory' || mode === 'snakes') return { [mode]: {} };
  return meta?.revealPolicy ? { revealPolicy: meta.revealPolicy } : null;
}

/**
 * The rules PATCH that turns a board into `mode` without rebuilding its tiles (same format, scoring
 * and size): the reveal policy, the chosen mode's key, and null for every other mode key so the
 * merge (lib/eventRules mergeEventRulesPatch) drops it. A key already set keeps its settings.
 */
export function rulesPatchForMode(mode: EventMode, current: Record<string, unknown> | null): Record<string, unknown> {
  const base = rulesForMode(mode) ?? {};
  const patch: Record<string, unknown> = { revealPolicy: (base.revealPolicy as string | undefined) ?? 'all' };
  for (const k of MODE_RULE_KEYS) {
    if (k in base) patch[k] = current && current[k] != null ? current[k] : base[k];
    else patch[k] = null;
  }
  return patch;
}

/** An event's stored rules JSON as a plain object, or null (unparseable or empty). */
export function rawRules(stored: string | null | undefined): Record<string, unknown> | null {
  if (!stored) return null;
  try {
    const v = JSON.parse(stored);
    return v && typeof v === 'object' && !Array.isArray(v) ? (v as Record<string, unknown>) : null;
  } catch {
    return null;
  }
}
