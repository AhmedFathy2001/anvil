// Game mode rules: battleship, territory war and elimination. Each is ONE key on events.rules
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
  /** Holding every region of an area (lib/gameModes/territoryMap AREAS) adds this per hour. 0 = off. */
  areaBonus: number;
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
  areaBonus: 1,
};

export const DEFAULT_ELIMINATION: EliminationRules = {
  roundHours: 8,
  tilesPerRound: 5,
  cuts: [],
  knockedOut: 'join-lowest',
  draftMinutes: 30,
  undoMinutes: 15,
};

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
  return {
    regions,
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

/** Validate an API-supplied game mode key: an error string, or null when it is fine. */
export function gameModeRulesError(o: Record<string, unknown>): string | null {
  const modes = ['battleship', 'territory', 'elimination'].filter((k) => o[k] != null);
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
  const e = obj(o.elimination);
  if (e?.knockedOut !== undefined && !['join-lowest', 'draft', 'sit-out'].includes(e.knockedOut as string)) {
    return 'rules.elimination.knockedOut must be one of join-lowest, draft, sit-out';
  }
  if (e?.roundHours !== undefined && (typeof e.roundHours !== 'number' || e.roundHours < 1 || e.roundHours > 72)) {
    return 'rules.elimination.roundHours must be between 1 and 72';
  }
  return null;
}

export type GameModeKey = 'battleship' | 'territory' | 'elimination';

/** Which game mode an event's rules make it, if any. */
export function gameModeOf(rules: { battleship?: BattleshipRules | null; territory?: TerritoryRules | null; elimination?: EliminationRules | null }): GameModeKey | null {
  if (rules.battleship) return 'battleship';
  if (rules.territory) return 'territory';
  if (rules.elimination) return 'elimination';
  return null;
}
