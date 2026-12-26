// The kinds of event the public generator makes a board for. Pure.

import type { EventMode } from '@/lib/eventModes';
import type { DealtTile, Mix } from './types';
import { MIXES } from './types';
import type { Slot } from './board';

export const BOARD_KINDS = ['classic', 'leagues', 'race', 'luckydraw'] as const satisfies readonly EventMode[];
export type BoardKind = (typeof BOARD_KINDS)[number];

export interface KindMeta {
  name: string;
  /** How it is played, in one line under the choices. */
  how: string;
  /** What a list starts with in the link: "h20", "r15". A bingo starts with its size. */
  letter: string;
  shape: 'grid' | 'track' | 'list';
  /** How many tiles to offer; the first look uses `start`. A bingo picks a size instead. */
  counts: readonly number[];
  start: number;
  /** Tiles are worth different points. */
  points: boolean;
}
export const KINDS: Record<BoardKind, KindMeta> = {
  classic: { name: 'Bingo', how: 'Finish tiles in any order. Most tiles wins, and lines are yours to reward.', letter: '', shape: 'grid', counts: [], start: 25, points: false },
  leagues: { name: 'Point Hunt', how: 'A list where harder tiles pay more points. Highest total wins.', letter: 'h', shape: 'list', counts: [20, 40, 60], start: 20, points: true },
  race: { name: 'Tile race', how: 'Tiles in order, short ones first. Finish one to open the next.', letter: 'r', shape: 'track', counts: [10, 15, 20, 30], start: 15, points: false },
  luckydraw: { name: 'Lucky draw', how: 'One of these opens every few hours, at random. Nobody sees what comes next.', letter: 'd', shape: 'list', counts: [12, 20, 30], start: 12, points: true },
};
export const MIN_LIST = 3;
export const MAX_LIST = 60;

type Grid = { rows: number; cols: number };

/** Rows and columns to draw a board in. A list has none of its own, so it gets a tidy block. */
export function drawnGrid(board: { grid: Grid | null; slots: readonly unknown[] }): Grid {
  if (board.grid) return board.grid;
  const cols = Math.min(10, Math.max(3, Math.ceil(Math.sqrt(board.slots.length * 1.2))));
  return { cols, rows: Math.ceil(board.slots.length / cols) };
}

/** "5x5 bingo board", "Point Hunt of 20 tiles". */
export const boardName = (b: { kind: BoardKind; grid: Grid | null; slots: readonly unknown[] }) => (b.grid ? `${b.grid.cols}x${b.grid.rows} bingo board` : `${KINDS[b.kind].name} of ${b.slots.length} tiles`);

/** The middle square of an odd grid. */
export const middleOf = (grid: Grid | null) => (grid && grid.rows % 2 && grid.cols % 2 ? (grid.rows * grid.cols - 1) / 2 : null);

/** The middle square, when what is on it is the big one: well over the length of a usual tile here. */
export function bigOne(slots: readonly Slot[], grid: Grid | null): number | null {
  const mid = middleOf(grid);
  const at = mid == null ? undefined : slots[mid];
  if (mid == null || at?.kind !== 'dealt') return null;
  const rest = slots.flatMap((s, i) => (s.kind === 'dealt' && i !== mid ? [s.tile.hours] : [])).sort((a, b) => a - b);
  return rest.length && at.tile.hours >= 1.4 * rest[rest.length >> 1] ? mid : null;
}

/** A list by kind of content, biggest group first and short to long inside it. Every slot's index, once. */
export function listGroups(slots: readonly Slot[]): { mix: Mix; at: number[] }[] {
  const tiles = slots.flatMap((s, i): { t: DealtTile; i: number }[] => (s.kind === 'dealt' ? [{ t: s.tile, i }] : []));
  return MIXES.map((mix) => ({ mix, at: tiles.filter((x) => x.t.task.mix === mix).sort((a, b) => a.t.hours - b.t.hours).map((x) => x.i) }))
    .filter((g) => g.at.length)
    .sort((a, b) => b.at.length - a.at.length);
}
