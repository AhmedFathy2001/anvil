// What the board generator draws from and what it draws. Types only, shared by the server that prices
// the pool (./pool) and the browser that deals it (./board, ./ladders).

import type { ContentLevel } from '@/lib/contentLevels';
import type { TileCsvRow } from '@/lib/csvTiles';

/** The switches a host turns up or down. */
export const MIXES = ['bosses', 'slayer', 'raids', 'skilling', 'clues'] as const;
export type Mix = (typeof MIXES)[number];
export const MIX_NAMES: Record<Mix, string> = { bosses: 'Bosses', slayer: 'Slayer', raids: 'Raids', skilling: 'Skilling', clues: 'Clues' };

/** count: any amount of it (kills, clues). xp: any amount, in thousands. feat: done once. drop: an item. own: a clan's library task. */
export type TaskKind = 'count' | 'xp' | 'feat' | 'drop' | 'own';

export interface PoolTask {
  id: string;
  kind: TaskKind;
  mix: Mix;
  /** Where it comes from. A Point Hunt groups by it. */
  group: string;
  groupName: string;
  /** One of a family on a board: Jad challenges, or an awakened boss and the set of four. */
  family: string;
  level: ContentLevel;
  /** Average player-hours for one (count), for 1,000 XP (xp), or for the whole thing. */
  hours: number;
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
  row: TileCsvRow;
}

/** One tile the generator dealt: a pool task at an amount. */
export interface DealtTile {
  task: PoolTask;
  /** Amount for count (n) and xp (thousands); 1 for the rest. */
  n: number;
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
  /** Most tiles that can still be added: the blanks, plus room to grow where the board can. */
  room: number;
  /** Length in days; null when the event has no dates yet. */
  days: number | null;
  /** Players per team, once teams have players. */
  teamSize: number | null;
  /** The clan's library tasks Anvil has no time for, so it can't deal them. */
  ownWithoutTime: number;
}
