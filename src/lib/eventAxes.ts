// Relative and extension-qualified, not '@/': this file is run directly by the node test runner
// (like eventRules and eventReadiness), which resolves neither the tsconfig path alias nor a bare
// extensionless specifier. tsconfig has allowImportingTsExtensions, so the bundler is happy too.
import { gameModeOf, type GameModeKey } from './gameModes/rules.ts';
import { parseEventRules, type EventRules, type RevealPolicy } from './eventRules.ts';

/**
 * What an event actually IS, as five independent answers.
 *
 * The named modes — Classic, Leagues, Showdown, Lucky draw, Bounty hunt, Ladder, Tile race — are
 * not seven different systems. They are seven presets over the same engine, and the code already
 * stored them that way: a `(format, scoringMode, rules.revealPolicy)` triple. Showdown and Lucky
 * draw differ by one field. Bounty differs by one field again. Ladder is Leagues scored per player
 * that usually never ends.
 *
 * The trouble is that `format` conflates two unrelated questions. `'bingo'` and `'tilerace'` describe
 * the SHAPE of a board, but `'ladder'` describes WHO COMPETES — so `isLadderFormat()` ended up
 * scattered across a dozen files, each call site silently deciding for itself whether "ladder" meant
 * "render as a list", "rank individuals", "hide team fields" or "no missions here". Those are four
 * different questions with four different right answers, and answering them with one boolean is why
 * team-only fields showed up on individual boards.
 *
 * This is the read-side answer: storage is untouched (`format` is part of the plugin wire contract —
 * see docs/PLUGIN_WIRE.md — so changing its meaning would break every deployed plugin), and every
 * surface asks for the axis it actually cares about instead.
 *
 * Pure and dependency-free, like lib/eventRules and lib/eventReadiness, so it is directly testable.
 */

/** How the board is laid out and authored. */
export type BoardShape =
  /** A true N×N square — classic bingo, where the grid IS the format. */
  | 'grid'
  /** An ordered track completed in sequence — tile race. */
  | 'track'
  /** A flat pool of tasks in no fixed geometry — Leagues and every live-drop mode. */
  | 'list';

/** Who the standings rank. */
export type Competitors = 'teams' | 'individuals';

/** Whether the event has a finish line. */
export type RunLength =
  /** Has an end date; the whole run is the competition. */
  | 'bounded'
  /** No end date — runs until someone ends it, so it cycles (monthly boards). */
  | 'rolling';

export interface EventAxes {
  shape: BoardShape;
  scoring: 'tiles' | 'points';
  /** How tasks become playable. `'all'` = everything visible at once. */
  opening: RevealPolicy;
  competitors: Competitors;
  runLength: RunLength;
  /** Tasks open and close while you watch — anything but `'all'`. The live-board test. */
  live: boolean;
  /** A game mode drawn over the board (battleship, territory…), or null. */
  gameMode: GameModeKey | null;
}

export interface AxesInput {
  format?: string | null;
  scoringMode?: string | null;
  rules?: string | EventRules | null;
  endDate?: string | null;
}

/** Derive an event's axes from its stored columns. */
export function eventAxes(event: AxesInput): EventAxes {
  const rules =
    typeof event.rules === 'string' || event.rules == null
      ? parseEventRules(event.rules ?? null)
      : event.rules;

  // A ladder ranks individuals but has no geometry of its own — it's a pool, like Leagues.
  const shape: BoardShape =
    event.format === 'tilerace'
      ? 'track'
      : event.format === 'ladder' || event.scoringMode === 'points'
        ? 'list'
        : 'grid';

  return {
    shape,
    scoring: event.scoringMode === 'points' ? 'points' : 'tiles',
    opening: rules.revealPolicy,
    competitors: event.format === 'ladder' ? 'individuals' : 'teams',
    runLength: event.endDate ? 'bounded' : 'rolling',
    live: rules.revealPolicy !== 'all',
    gameMode: gameModeOf(rules),
  };
}

/**
 * Can this board carry missions?
 *
 * Missions exist to give a board something it doesn't otherwise have: objectives that appear
 * mid-event, announced, on their own clock. A board whose tiles ALREADY open that way — showdown,
 * lucky draw, bounty, and the ladder's rotation — has that behaviour built in, so offering to
 * "enable mission drops" there is offering a thing it already is.
 *
 * So: team boards where every tile is visible from the start (classic bingo, leagues, tile race).
 * Not a territory war or Shortcuts and skulls: one is scored by the regions held and the other by who
 * crosses the line first, so a mission's points would show up in neither.
 *
 * This is about what a board can TAKE. A board has missions when it holds mission tiles; there is no
 * switch, and one that already holds some keeps them whatever this says.
 */
export function supportsMissions(axes: EventAxes): boolean {
  return axes.competitors === 'teams' && !axes.live && axes.gameMode !== 'snakes' && axes.gameMode !== 'territory';
}

/**
 * Can a tile already on the board be turned into a mission (or back)? Only on a loose list: taking one
 * out of a grid, a battleship sea or a territory map leaves a hole. Those add a mission beside the board.
 */
export function canTurnIntoMission(axes: EventAxes): boolean {
  return supportsMissions(axes) && axes.shape !== 'grid' && axes.gameMode === null;
}

/**
 * Can the host change how tasks open without rebuilding the board?
 *
 * Points boards only. The reveal policies were built for point-scored pools — decay, first-finisher
 * bonuses and per-task values are what make a staggered reveal interesting — and a tile-scored
 * classic grid has none of that to work with.
 */
export function supportsRevealPolicy(axes: EventAxes): boolean {
  return axes.scoring === 'points';
}

/**
 * Can a tile here be a contest (lib/competeRules)? A contest has no winner until the event ends, so a
 * board that needs tiles finished to move on would wait on it for good: a shot (battleship), a round's
 * score (elimination), the next step (shortcuts, tile race). One already on such a board is left alone.
 */
export function supportsContests(axes: EventAxes): boolean {
  return axes.shape !== 'track' && axes.gameMode !== 'battleship' && axes.gameMode !== 'elimination' && axes.gameMode !== 'snakes';
}

/**
 * Can a tile here go to the first team that finishes it? Not on Shortcuts and skulls: every team that
 * lands on a step has to finish its tile to roll again, so one team taking it would strand the rest.
 */
export function supportsFirstOnly(axes: EventAxes): boolean {
  return axes.gameMode !== 'snakes';
}

/** Why a contest is refused here, in the words the tile editor and the importer show. */
export const NO_CONTESTS_ERROR = 'A contest is only decided when the event ends, and this board needs tiles finished while it runs. Use “Just do it” or “First to finish”.';

/** Which of the "how tiles open" settings do something on this board. */
export interface OpeningSettings {
  /** Choosing when tiles open. A game mode or a challenge event settles that itself. */
  policy: boolean;
  firstBonus: boolean;
  decay: boolean;
  lockout: boolean;
}

/**
 * What the opening panel offers. A setting shows where it works, and wherever it has already been
 * changed, so nothing in effect is ever out of reach.
 *  - Points that change while a tile is open need an opening time: nothing has one when every tile is
 *    open from the start (`policy` is the one being picked, which may not be saved yet).
 *  - A challenge event and a territory war are decided by contests at the end, so nobody is ever first
 *    to finish a tile. Shortcuts and skulls is won by crossing the line, and a locked tile would strand
 *    every other team that lands on its step.
 */
export function openingSettings(event: AxesInput, policy?: RevealPolicy): OpeningSettings {
  const axes = eventAxes(event);
  const rules = typeof event.rules === 'string' || event.rules == null ? parseEventRules(event.rules ?? null) : event.rules;
  const points = axes.scoring === 'points';
  const atTheEnd = !!rules.challenge || axes.gameMode === 'territory' || axes.gameMode === 'snakes';
  return {
    policy: rules.revealPolicy !== 'all' || (supportsRevealPolicy(axes) && axes.gameMode === null && !rules.challenge),
    firstBonus: points && (!atTheEnd || rules.firstBonus > 0),
    decay: points && ((policy ?? rules.revealPolicy) !== 'all' || rules.decay != null),
    // It works on a board that counts tiles too, so one already set there stays in reach.
    lockout: (points && !atTheEnd) || rules.lockout,
  };
}

/**
 * Tier bonuses move places on a board ranked by points. Elimination and Shortcuts and skulls rank by the
 * rounds and the road, so they show there only when some are already set.
 */
export function tierBonusShows(rules: EventRules): boolean {
  return (!rules.elimination && !rules.snakes) || Object.keys(rules.tierBonus ?? {}).length > 0;
}

/**
 * The Extra scoring fold: which of its parts this board shows, and what is set, in a few words each
 * (what the closed fold says). On a one-at-a-time board the first finisher always takes the tile, so
 * there is no lock to choose.
 */
export function extraScoring(event: AxesInput): { firstBonus: boolean; decay: boolean; lockout: boolean; tierBonus: boolean; set: string[] } {
  const rules = typeof event.rules === 'string' || event.rules == null ? parseEventRules(event.rules ?? null) : event.rules;
  const o = openingSettings(event);
  const lockout = o.lockout && rules.revealPolicy !== 'bounty';
  const tierBonus = event.scoringMode === 'points' && tierBonusShows(rules);
  return {
    firstBonus: o.firstBonus,
    decay: o.decay,
    lockout,
    tierBonus,
    set: [
      ...(o.firstBonus && rules.firstBonus > 0 ? [`+${rules.firstBonus} for finishing first`] : []),
      ...(o.decay && rules.decay ? ['points change over time'] : []),
      ...(lockout && rules.lockout ? ['first finisher locks the tile'] : []),
      ...(tierBonus && Object.keys(rules.tierBonus ?? {}).length > 0 ? ['tier bonuses'] : []),
    ],
  };
}

/** What to call one entry on this board, in a sentence. */
export function taskNoun(axes: EventAxes): 'tile' | 'task' {
  return axes.competitors === 'individuals' ? 'task' : 'tile';
}

/** A Point Hunt: a plain list of tiles scored in points, with no shape or mode of its own to keep. */
export function isPointHunt(axes: EventAxes): boolean {
  return axes.shape !== 'grid' && axes.shape !== 'track' && axes.scoring === 'points' && axes.gameMode === null && !axes.live;
}
