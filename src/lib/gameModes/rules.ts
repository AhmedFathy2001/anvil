// Game mode rules: battleship, territory war, elimination and shortcuts and skulls. Each is ONE key on events.rules
// (lib/eventRules parses and validates through here), so a mode is a preset plus its key, and lives
// in the tabs hosts already use. Pure: no db, so the create form, the settings panels and the tests
// read the same defaults.
//
// THE DEFAULTS ARE THE PRODUCT. "Stupid simple to create and be part of": a host who picks a mode
// and a date gets a board that plays well without opening a single settings card, and nothing ever
// waits on one person. The team suggests, the captain decides, and a fallback kicks in when nobody acts.

/** Who picks the battleship squares a team fires at. */
export type BattleshipTargeting = 'team' | 'captain' | 'every';
/** How fleets get onto the board. */
export type BattleshipPlacement = 'captain' | 'random';

export interface BattleshipRules {
  /** Ship lengths, longest first. Default 5, 4, 3, 2 (fits a 7×7 board with room to hide). */
  fleet: number[];
  /**
   * 'captain' (default): the captain places the fleet, teammates drag to suggest, and one tap lays it
   * out at random. 'random': the site places every fleet. Either way, a fleet not placed by the start
   * goes down at random.
   */
  placement: BattleshipPlacement;
  /**
   * 'team' (default): anyone suggests a square, the captain (or team staff) calls it, and an empty
   * call slot takes the most-backed suggestion after `autoCallMinutes`. 'captain': only the captain
   * calls, no suggestions. 'every': every finished tile fires, no calls at all.
   */
  targeting: BattleshipTargeting;
  /** How many calls a team holds open at once ('team' / 'captain'). */
  callsAtOnce: number;
  /** 'team': minutes an empty call slot waits before the most-backed suggestion fills it. 0 = never. */
  autoCallMinutes: number;
  /** Bonus points per hit on a rival ship. */
  hitPoints: number;
  /** Extra bonus points for the hit that sinks a ship. */
  sinkPoints: number;
  /** Finishing a square under your own damaged ship patches the hole. */
  repairs: boolean;
  /** Power-ups on chosen tiles: tile id → 'sonar' (reveal ships near) or 'strike' (hit the squares around). */
  powerUps: Record<string, 'sonar' | 'strike'>;
  /** The event ends the moment only one fleet is still afloat. */
  endWhenSunk: boolean;
}

/** How fast a territory region changes hands. */
export type TerritoryFlip = 'instant' | 'hourly';
/** How home regions are given out. */
export type TerritoryHomes = 'random' | 'captains' | 'host';
/** What a region does when its tile changes: the holder keeps it until beaten, or it opens up. */
export type TerritoryOnRotate = 'keep' | 'open';
/** How often every region moves to the next tile of its pool. 0 = never (one tile a region). */
export const TERRITORY_ROTATE_HOURS = [0, 12, 24, 48] as const;
/** What a new territory war rotates at (a board saved before rotation existed reads as 0, Off). */
export const TERRITORY_NEW_ROTATE_HOURS = 24;

export interface TerritoryRules {
  /** Region key (lib/gameModes/territoryMap) → the competitive tile that decides it. */
  regions: Record<string, number>;
  /** 'instant' (default): a region changes hands the moment its best result is beaten. 'hourly': on the hour. */
  flip: TerritoryFlip;
  /** 'random' (default): homes dealt at random, spread apart. 'captains': teammates back one, captain picks. 'host': staff assign. */
  homes: TerritoryHomes;
  /** 'adjacent' (default): a team can only take regions it holds or borders. 'any': anywhere. */
  attack: 'adjacent' | 'any';
  /** Points a team earns per region per hour held. */
  pointsPerHour: number;
  /**
   * Region key → what that region earns an hour instead of `pointsPerHour` (the starter board makes
   * the raid regions worth 2). Missing = `pointsPerHour`. Empty on boards made before it existed, so
   * their scores never move.
   */
  regionWorth: Record<string, number>;
  /** Holding every region of an area (lib/gameModes/territoryMap AREAS) adds this per hour. 0 = off. */
  areaBonus: number;
  /**
   * Region key → its POOL of tiles, in order (lib/gameModes/territory regionTilesAt). One is live at
   * a time; every `rotateHours` each region moves to the next, and a pool shorter than the war starts
   * over. A region missing here keeps its single tile from `regions`. Empty on boards made before
   * pools existed, so they play exactly as before.
   */
  pools: Record<string, number[]>;
  /** Hours between rotations, from the start: 0 (Off), 12, 24 or 48. Absent = 0, so live wars never change. */
  rotateHours: number;
  /**
   * When a region's tile changes. 'keep' (default): the holder keeps it until a team allowed to attack
   * beats them on the new tile. 'open': nobody holds it from the switch until a result on the new
   * tile takes it (it earns nobody points in between).
   */
  onRotate: TerritoryOnRotate;
}

/** What happens to a knocked-out team's players. */
export type EliminationKnockedOut = 'join-lowest' | 'draft' | 'sit-out';

export interface EliminationRules {
  /** Hours per round. */
  roundHours: number;
  /** Tiles that open each round, from the pool. */
  tilesPerRound: number;
  /**
   * Teams cut at the end of each round, in order. Empty = worked out from the team count when the
   * event starts (lib/gameModes/elimination cutPlan), which is what nearly everyone wants.
   */
  cuts: number[];
  /**
   * 'join-lowest' (default): a knocked-out team's players join the lowest surviving teams, so the
   * field evens out and nobody stops playing. 'draft': surviving captains pick them (teammates back
   * picks) for `draftMinutes`, anyone unpicked joins the lowest. 'sit-out': they're done.
   */
  knockedOut: EliminationKnockedOut;
  /** 'draft': minutes the pick window stays open. */
  draftMinutes: number;
  /** Minutes after a cut that staff can still undo it. */
  undoMinutes: number;
}

/** How often one shortcut or skull works: for everyone every time, once for each team, or once in all. */
export type SnakesUse = 'any' | 'team' | 'once';
/** Where Rings of life come from: none, some steps hand one out, or one for every team at the start. */
export type SnakesRing = 'off' | 'tiles' | 'start';
/** The art and name a jump square shows (lib/gameModes/snakes JUMP_KINDS). */
export type SnakesJumpKind = 'fairy_ring' | 'spirit_tree' | 'glider' | 'agility' | 'draynor' | 'pker' | 'dragons' | 'jad' | 'zuk';

/** One jump square: land on `from` and you go to `to` (up: a shortcut, down: a skull). */
export interface SnakesJump {
  from: number;
  to: number;
  kind: SnakesJumpKind;
}

export interface SnakesRules {
  /**
   * The jump squares, by step (1 = the first tile in board order). Empty (the default) = placed for
   * you from the tile count (lib/gameModes/snakes placeJumps). Every jump square still has a tile
   * under it, played once the jump is used up or no longer works for the team.
   */
  jumps: SnakesJump[];
  /** 'tiles': steps whose tile hands out a Ring of life. Empty = placed for you. */
  ringSteps: number[];
  /** Each shortcut can be taken: 'any' number of times, once per 'team', or 'once' then it closes. */
  shortUse: SnakesUse;
  /** Most shortcuts one team takes. 0 = no limit. Past it, a team walks over them. */
  shortCap: number;
  /** Each skull knocks back: every team every time ('any'), each team once ('team'), or 'once' then it is gone. */
  skullUse: SnakesUse;
  /** Most knock-backs one team takes. 0 = no limit. Past it, skulls leave that team alone. */
  skullCap: number;
  /** Rings of life: each one saves a team from one skull. */
  ring: SnakesRing;
  /** 'over' (default): walking past the last step finishes. 'exact': you must land exactly on the finish. */
  finish: 'over' | 'exact';
  /** 'auto' (default): a team rolls the moment its tile is done. 'captain': the captain presses Roll; it rolls itself after an hour. */
  roll: 'auto' | 'captain';
  /** Hours on one tile before the captain may swap it for the step behind (it swaps itself an hour later). 0 = never. */
  stuckHours: number;
  /** The event ends when the first team finishes (default). Off: the rest keep racing for places. */
  endOnFinish: boolean;
}

export const DEFAULT_BATTLESHIP: BattleshipRules = {
  fleet: [5, 4, 3, 2],
  placement: 'captain',
  targeting: 'team',
  callsAtOnce: 3,
  autoCallMinutes: 60,
  hitPoints: 2,
  sinkPoints: 5,
  repairs: true,
  powerUps: {},
  endWhenSunk: true,
};

export const DEFAULT_TERRITORY: TerritoryRules = {
  regions: {},
  flip: 'instant',
  homes: 'random',
  attack: 'adjacent',
  pointsPerHour: 1,
  regionWorth: {},
  areaBonus: 1,
  pools: {},
  rotateHours: 0,
  onRotate: 'keep',
};

export const DEFAULT_ELIMINATION: EliminationRules = {
  roundHours: 8,
  tilesPerRound: 5,
  cuts: [],
  knockedOut: 'join-lowest',
  draftMinutes: 30,
  undoMinutes: 15,
};

export const DEFAULT_SNAKES: SnakesRules = {
  jumps: [],
  ringSteps: [],
  shortUse: 'once',
  shortCap: 3,
  skullUse: 'once',
  skullCap: 3,
  ring: 'tiles',
  finish: 'over',
  roll: 'auto',
  stuckHours: 6,
  endOnFinish: true,
};

export const SNAKES_JUMP_KINDS: readonly SnakesJumpKind[] = ['fairy_ring', 'spirit_tree', 'glider', 'agility', 'draynor', 'pker', 'dragons', 'jad', 'zuk'];
/** The kinds that carry a team ahead; the rest knock it back. */
export const SNAKES_UP_KINDS: readonly SnakesJumpKind[] = ['fairy_ring', 'spirit_tree', 'glider', 'agility'];
/** The most steps a road can have (one tile each). */
export const SNAKES_MAX_STEPS = 200;

/** The most tiles one region's pool holds (60 days at 24h, 30 at 12h). */
export const TERRITORY_POOL_MAX = 60;

export const BATTLESHIP_SHIP_MIN = 2;
export const BATTLESHIP_SHIP_MAX = 6;
export const BATTLESHIP_FLEET_MAX = 6;

function obj(v: unknown): Record<string, unknown> | null {
  return v && typeof v === 'object' && !Array.isArray(v) ? (v as Record<string, unknown>) : null;
}

function int(v: unknown, min: number, max: number, dflt: number): number {
  if (typeof v !== 'number' || !Number.isFinite(v)) return dflt;
  return Math.max(min, Math.min(max, Math.round(v)));
}

function oneOf<T extends string>(v: unknown, options: readonly T[], dflt: T): T {
  return options.includes(v as T) ? (v as T) : dflt;
}

/** Parse a stored rules.battleship. Null when absent (not a battleship board). */
export function parseBattleship(raw: unknown): BattleshipRules | null {
  const o = obj(raw);
  if (!o) return raw === true ? DEFAULT_BATTLESHIP : null;
  const fleet = Array.isArray(o.fleet)
    ? o.fleet
        .filter((n): n is number => typeof n === 'number' && Number.isFinite(n))
        .map((n) => int(n, BATTLESHIP_SHIP_MIN, BATTLESHIP_SHIP_MAX, 3))
        .slice(0, BATTLESHIP_FLEET_MAX)
        .sort((a, b) => b - a)
    : [];
  const powerUps: Record<string, 'sonar' | 'strike'> = {};
  const p = obj(o.powerUps);
  if (p) for (const [k, v] of Object.entries(p)) if (/^\d+$/.test(k) && (v === 'sonar' || v === 'strike')) powerUps[k] = v;
  return {
    fleet: fleet.length ? fleet : DEFAULT_BATTLESHIP.fleet,
    placement: oneOf(o.placement, ['captain', 'random'] as const, DEFAULT_BATTLESHIP.placement),
    targeting: oneOf(o.targeting, ['team', 'captain', 'every'] as const, DEFAULT_BATTLESHIP.targeting),
    callsAtOnce: int(o.callsAtOnce, 1, 10, DEFAULT_BATTLESHIP.callsAtOnce),
    autoCallMinutes: int(o.autoCallMinutes, 0, 24 * 60, DEFAULT_BATTLESHIP.autoCallMinutes),
    hitPoints: int(o.hitPoints, 0, 1000, DEFAULT_BATTLESHIP.hitPoints),
    sinkPoints: int(o.sinkPoints, 0, 1000, DEFAULT_BATTLESHIP.sinkPoints),
    repairs: o.repairs !== false,
    powerUps,
    endWhenSunk: o.endWhenSunk !== false,
  };
}

/** Parse a stored rules.territory. Null when absent. */
export function parseTerritory(raw: unknown): TerritoryRules | null {
  const o = obj(raw);
  if (!o) return raw === true ? DEFAULT_TERRITORY : null;
  const regions: Record<string, number> = {};
  const r = obj(o.regions);
  if (r) for (const [k, v] of Object.entries(r)) if (/^[a-z_]{2,24}$/.test(k) && typeof v === 'number' && Number.isInteger(v) && v > 0) regions[k] = v;
  const regionWorth: Record<string, number> = {};
  const w = obj(o.regionWorth);
  if (w) for (const [k, v] of Object.entries(w)) if (/^[a-z_]{2,24}$/.test(k) && typeof v === 'number' && Number.isFinite(v)) regionWorth[k] = int(v, 0, 1000, 1);
  // Pools: region → tile ids in order, each tile in one pool at most (the first region to list it).
  const pools: Record<string, number[]> = {};
  const pooled = new Set<number>();
  const po = obj(o.pools);
  if (po) {
    for (const [k, v] of Object.entries(po)) {
      if (!/^[a-z_]{2,24}$/.test(k) || !Array.isArray(v)) continue;
      const ids = v.filter((n): n is number => typeof n === 'number' && Number.isInteger(n) && n > 0 && !pooled.has(n)).slice(0, TERRITORY_POOL_MAX);
      const unique = [...new Set(ids)];
      unique.forEach((n) => pooled.add(n));
      if (unique.length) pools[k] = unique;
    }
  }
  const rotateHours = (TERRITORY_ROTATE_HOURS as readonly number[]).includes(o.rotateHours as number) ? (o.rotateHours as number) : 0;
  return {
    regions,
    regionWorth,
    pools,
    rotateHours,
    onRotate: oneOf(o.onRotate, ['keep', 'open'] as const, DEFAULT_TERRITORY.onRotate),
    flip: oneOf(o.flip, ['instant', 'hourly'] as const, DEFAULT_TERRITORY.flip),
    homes: oneOf(o.homes, ['random', 'captains', 'host'] as const, DEFAULT_TERRITORY.homes),
    attack: oneOf(o.attack, ['adjacent', 'any'] as const, DEFAULT_TERRITORY.attack),
    pointsPerHour: int(o.pointsPerHour, 1, 1000, DEFAULT_TERRITORY.pointsPerHour),
    areaBonus: int(o.areaBonus, 0, 1000, DEFAULT_TERRITORY.areaBonus),
  };
}

/** Parse a stored rules.elimination. Null when absent. */
export function parseElimination(raw: unknown): EliminationRules | null {
  const o = obj(raw);
  if (!o) return raw === true ? DEFAULT_ELIMINATION : null;
  const cuts = Array.isArray(o.cuts)
    ? o.cuts.filter((n): n is number => typeof n === 'number' && Number.isFinite(n)).map((n) => int(n, 0, 50, 1)).slice(0, 20)
    : [];
  return {
    roundHours: int(o.roundHours, 1, 72, DEFAULT_ELIMINATION.roundHours),
    tilesPerRound: int(o.tilesPerRound, 1, 20, DEFAULT_ELIMINATION.tilesPerRound),
    cuts,
    knockedOut: oneOf(o.knockedOut, ['join-lowest', 'draft', 'sit-out'] as const, DEFAULT_ELIMINATION.knockedOut),
    draftMinutes: int(o.draftMinutes, 5, 240, DEFAULT_ELIMINATION.draftMinutes),
    undoMinutes: int(o.undoMinutes, 0, 120, DEFAULT_ELIMINATION.undoMinutes),
  };
}

/** Parse a stored rules.snakes. Null when absent. Jumps are only shape-checked here; the road's length checks the rest (lib/gameModes/snakes). */
export function parseSnakes(raw: unknown): SnakesRules | null {
  const o = obj(raw);
  if (!o) return raw === true ? DEFAULT_SNAKES : null;
  const jumps: SnakesJump[] = [];
  const seen = new Set<number>();
  if (Array.isArray(o.jumps)) {
    for (const j of o.jumps.slice(0, 60)) {
      const jo = obj(j);
      if (!jo) continue;
      const from = jo.from, to = jo.to;
      if (typeof from !== 'number' || typeof to !== 'number' || !Number.isInteger(from) || !Number.isInteger(to)) continue;
      if (from < 1 || to < 1 || from > SNAKES_MAX_STEPS || to > SNAKES_MAX_STEPS || from === to || seen.has(from)) continue;
      // A kind that points the other way (a fairy ring knocking back) falls back to one that fits.
      const named = SNAKES_JUMP_KINDS.includes(jo.kind as SnakesJumpKind) ? (jo.kind as SnakesJumpKind) : null;
      const kind = named && SNAKES_UP_KINDS.includes(named) === to > from ? named : to > from ? 'fairy_ring' : 'pker';
      seen.add(from);
      jumps.push({ from, to, kind });
    }
  }
  const ringSteps = Array.isArray(o.ringSteps)
    ? [...new Set(o.ringSteps.filter((n): n is number => typeof n === 'number' && Number.isInteger(n) && n >= 1 && n <= SNAKES_MAX_STEPS))].slice(0, 40)
    : [];
  return {
    jumps: jumps.sort((a, b) => a.from - b.from),
    ringSteps: ringSteps.sort((a, b) => a - b),
    shortUse: oneOf(o.shortUse, ['any', 'team', 'once'] as const, DEFAULT_SNAKES.shortUse),
    shortCap: int(o.shortCap, 0, 50, DEFAULT_SNAKES.shortCap),
    skullUse: oneOf(o.skullUse, ['any', 'team', 'once'] as const, DEFAULT_SNAKES.skullUse),
    skullCap: int(o.skullCap, 0, 50, DEFAULT_SNAKES.skullCap),
    ring: oneOf(o.ring, ['off', 'tiles', 'start'] as const, DEFAULT_SNAKES.ring),
    finish: oneOf(o.finish, ['over', 'exact'] as const, DEFAULT_SNAKES.finish),
    roll: oneOf(o.roll, ['auto', 'captain'] as const, DEFAULT_SNAKES.roll),
    stuckHours: int(o.stuckHours, 0, 168, DEFAULT_SNAKES.stuckHours),
    endOnFinish: o.endOnFinish !== false,
  };
}

/** Validate an API-supplied game mode key: an error string, or null when it is fine. */
export function gameModeRulesError(o: Record<string, unknown>): string | null {
  const modes = ['battleship', 'territory', 'elimination', 'snakes'].filter((k) => o[k] != null);
  if (modes.length > 1) return 'An event can be only one game mode';
  if (modes.length === 1 && (o.challenge === true || (o.revealPolicy != null && o.revealPolicy !== 'all' && modes[0] !== 'elimination'))) {
    return 'A game mode cannot be combined with another board type';
  }
  for (const key of modes) {
    const v = o[key];
    if (v !== true && !obj(v)) return `rules.${key} must be an object`;
  }
  const b = obj(o.battleship);
  if (b?.fleet !== undefined) {
    if (!Array.isArray(b.fleet) || b.fleet.length < 1 || b.fleet.length > BATTLESHIP_FLEET_MAX ||
      b.fleet.some((n) => typeof n !== 'number' || !Number.isInteger(n) || n < BATTLESHIP_SHIP_MIN || n > BATTLESHIP_SHIP_MAX)) {
      return `rules.battleship.fleet must be 1 to ${BATTLESHIP_FLEET_MAX} ships, each ${BATTLESHIP_SHIP_MIN} to ${BATTLESHIP_SHIP_MAX} squares long`;
    }
  }
  for (const [key, options] of [['placement', ['captain', 'random']], ['targeting', ['team', 'captain', 'every']]] as const) {
    if (b?.[key] !== undefined && !(options as readonly string[]).includes(b[key] as string)) {
      return `rules.battleship.${key} must be one of ${options.join(', ')}`;
    }
  }
  const t = obj(o.territory);
  for (const [key, options] of [['flip', ['instant', 'hourly']], ['homes', ['random', 'captains', 'host']], ['attack', ['adjacent', 'any']]] as const) {
    if (t?.[key] !== undefined && !(options as readonly string[]).includes(t[key] as string)) {
      return `rules.territory.${key} must be one of ${options.join(', ')}`;
    }
  }
  if (t?.onRotate !== undefined && t.onRotate !== 'keep' && t.onRotate !== 'open') return 'rules.territory.onRotate must be one of keep, open';
  if (t?.rotateHours !== undefined && !(TERRITORY_ROTATE_HOURS as readonly unknown[]).includes(t.rotateHours)) {
    return `rules.territory.rotateHours must be one of ${TERRITORY_ROTATE_HOURS.join(', ')}`;
  }
  if (t?.pools !== undefined && !obj(t.pools)) return 'rules.territory.pools must be an object';
  const e = obj(o.elimination);
  if (e?.knockedOut !== undefined && !['join-lowest', 'draft', 'sit-out'].includes(e.knockedOut as string)) {
    return 'rules.elimination.knockedOut must be one of join-lowest, draft, sit-out';
  }
  if (e?.roundHours !== undefined && (typeof e.roundHours !== 'number' || e.roundHours < 1 || e.roundHours > 72)) {
    return 'rules.elimination.roundHours must be between 1 and 72';
  }
  const sn = obj(o.snakes);
  for (const [key, options] of [['shortUse', ['any', 'team', 'once']], ['skullUse', ['any', 'team', 'once']], ['ring', ['off', 'tiles', 'start']], ['finish', ['over', 'exact']], ['roll', ['auto', 'captain']]] as const) {
    if (sn?.[key] !== undefined && !(options as readonly string[]).includes(sn[key] as string)) {
      return `rules.snakes.${key} must be one of ${options.join(', ')}`;
    }
  }
  if (sn?.jumps !== undefined && !Array.isArray(sn.jumps)) return 'rules.snakes.jumps must be a list';
  return null;
}

export type GameModeKey = 'battleship' | 'territory' | 'elimination' | 'snakes';

/** Which game mode an event's rules make it, if any. */
export function gameModeOf(rules: { battleship?: BattleshipRules | null; territory?: TerritoryRules | null; elimination?: EliminationRules | null; snakes?: SnakesRules | null }): GameModeKey | null {
  if (rules.battleship) return 'battleship';
  if (rules.territory) return 'territory';
  if (rules.elimination) return 'elimination';
  if (rules.snakes) return 'snakes';
  return null;
}
