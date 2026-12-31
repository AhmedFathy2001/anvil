// What the board generator draws from and what it draws. Types only, shared by the server that prices
// the pool (./pool) and the browser that deals it (./board, ./ladders).

import type { ContentLevel } from '@/lib/contentLevels';
import type { TileCsvRow } from '@/lib/csvTiles';

/** The switches a host turns up or down. */
export const MIXES = ['bosses', 'slayer', 'raids', 'skilling', 'clues', 'wild', 'other'] as const;
export type Mix = (typeof MIXES)[number];
export const MIX_NAMES: Record<Mix, string> = { bosses: 'Bosses', slayer: 'Slayer', raids: 'Raids', skilling: 'Skilling', clues: 'Clues', wild: 'Wilderness', other: 'Tasks and log' };

/** count: any amount of it (kills, clues). xp: any amount, in thousands. feat: done once. drop: an item. own: a clan's library task. */
export type TaskKind = 'count' | 'xp' | 'feat' | 'drop' | 'own';

/** What kind of tile it feels like, so a board isn't twenty-five kill counts. */
export type TaskStyle = 'kills' | 'xp' | 'clues' | 'drop' | 'set' | 'pet' | 'each' | 'clean' | 'speed' | 'together' | 'laps' | 'tasks' | 'log' | 'loot' | 'pvp' | 'fun' | 'feat';
export const STYLE_NAMES: Record<TaskStyle, string> = {
  kills: 'Kills', xp: 'XP', clues: 'Clues', drop: 'Drops', set: 'Sets', pet: 'Pets', each: 'Every one of them', clean: 'Clean runs', speed: 'Speed', together: 'Together', laps: 'Laps',
  tasks: 'Tasks and diaries', log: 'Collection log', loot: 'Loot', pvp: 'Against players', fun: 'Something different', feat: 'Challenges',
};

/** Where a count's amount goes in the row: a hiscores goal, the plugin's count, every part's own goal, or millions of gp. */
export type AmountIn = 'stat' | 'required' | 'parts' | 'gp';

/** One piece of a set scored piece by piece (./sets): its own grind, its own points. */
export interface SetPiece {
  label: string;
  /** Average hours, a sweaty clan's and a casual one's. */
  hours: number;
  strong: number;
  casual: number;
  level: ContentLevel;
  skill?: number;
  row: TileCsvRow;
}

export interface PoolTask {
  id: string;
  kind: TaskKind;
  mix: Mix;
  /** Belongs there as well: a Slayer boss is a boss too, so either switch deals it. */
  also?: Mix;
  style: TaskStyle;
  /** count only; a hiscores goal when absent. */
  amountIn?: AmountIn;
  /** Where it comes from. A Point Hunt groups by it. */
  group: string;
  groupName: string;
  /** One of a family on a board: Jad challenges, or an awakened boss and the set of four. */
  family: string;
  level: ContentLevel;
  /** Points for being good enough, on top of the time (lib/contentLevels skillPoints). */
  skill?: number;
  /** A set for a Point Hunt: each piece pays on its own and the last one brings a bonus (./sets). */
  pieces?: SetPiece[];
  /** Pool ids never dealt beside this set: they ask for one of its pieces. */
  covers?: string[];
  /** Pool ids a Point Hunt leaves out because this set does them better. */
  replaces?: string[];
  /** Average player-hours for one (count), for 1,000 XP (xp), or for the whole thing. */
  hours: number;
  /** The same in a sweaty clan: good gear, few deaths, no dawdling. */
  strong: number;
  /** And in a casual one. */
  casual: number;
  /** Average hours, on a copy whose `hours` were set to another pace. */
  ordinary?: number;
  /** Players it takes at once, for a tile a small team can't do. */
  crew?: number;
  /** Tiles where the harder one fills the easier one too (a 500 is also a 400): one of these to a board. */
  oneOf?: string;
  /** Raids: the most players in one, each of whose clears counts. A tile counted once per raid has none. */
  party?: number;
  /** Fighting other players: only dealt when the host asks for lots of the Wilderness. */
  pvp?: boolean;
  /** XP in a skill any fighting trains, whatever is being fought. */
  combatXp?: boolean;
  icon: string | null;
  /** Region name as shown ("Kandarin", "Anywhere"). */
  region: string;
  /** count: what follows the number ("Zulrah kills"). xp: the skill. Otherwise the whole title. */
  label: string;
  /** count, for an amount of one ("Zulrah kill"). */
  labelOne?: string;
  /** How it gets counted. */
  track: 'hiscores' | 'plugin' | 'screenshot';
  /** Good enough for a bingo square. The rest only fill long lists and searches. */
  star: boolean;
  /** The plain clear or kill count over again (ideas.ts): never dealt, only found by searching. */
  again?: boolean;
  row: TileCsvRow;
}

/** One tile the generator dealt: a pool task at an amount. */
export interface DealtTile {
  task: PoolTask;
  /** Amount for count (n) and xp (thousands); 1 for the rest. */
  n: number;
  /** At the pace of the clan the board is for. */
  hours: number;
}

/** A square already on the board, as far as the generator needs to know it. */
export interface BoardSquare {
  id: number;
  label: string;
  icon: string | null;
  blank: boolean;
  /** Average hours, null when Anvil has no estimate. */
  hours: number | null;
  points: number;
  /** Pool families this square already covers. */
  families: string[];
}

/** How sweaty a clan is. Sets how long everything takes. */
export type Pace = 'casual' | 'regular' | 'sweaty';

export interface ClanHabits {
  pace: Pace;
  much: 'light' | 'steady' | 'grindy' | 'massive';
  /** Members it was read from. */
  players: number;
}

export interface GeneratorData {
  pool: PoolTask[];
  /** The board's own squares in order. Missions are not squares. */
  squares: BoardSquare[];
  /** Families covered by something that is not a square, such as a mission. */
  alsoTaken: string[];
  /** 'ladders' = a Point Hunt; 'grid' balances lines; 'track' runs easy to hard; 'list' is a plain set. */
  shape: 'grid' | 'track' | 'list' | 'ladders';
  /** Grid shape for a bingo; null on lists and races. */
  grid: { rows: number; cols: number } | null;
  pointsMode: boolean;
  /** The clan's difficulty tiers. */
  tiers: { key: string; min: number }[];
  /** Most tiles that can still be added: the blanks, plus room to grow where the board can. */
  room: number;
  /** Tiles a new list can take the place of, on a Point Hunt that hasn't started; and the room there is then. */
  replace: { tiles: number; room: number } | null;
  /** Length in days; null when the event has no dates yet. */
  days: number | null;
  /** Players per team once the line-up is settled; null while people can still join. */
  teamSize: number | null;
  /** Where the "Players on a team" question starts while it isn't settled. */
  teamGuess: number;
  /** How the clan has been playing lately; null when too few members are tracked to tell. */
  habits: ClanHabits | null;
  /** The clan's library tasks Anvil has no time for, so it can't deal them. */
  ownWithoutTime: number;
}
