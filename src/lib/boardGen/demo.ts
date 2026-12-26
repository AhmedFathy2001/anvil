// Example play on a visitor's own board: made-up teams part way through it, for the public generator's
// "See it being played". Seeded, so it stays put while they look around. Pure.

import { pointsOf, seeded } from './deal';
import { KINDS, type BoardKind } from './kinds';
import type { Slot } from './board';

export const DEMO_TEAMS = [
  { name: 'Dragon Claws', color: '#c8452f', pace: 0.45 },
  { name: 'Rune Pures', color: '#3fa3b5', pace: 0.38 },
  { name: 'Bandos Bros', color: '#8a9a3a', pace: 0.31 },
  { name: 'Zammy Wines', color: '#a85fb0', pace: 0.22 },
] as const;
const PLAYERS = ['Brave Bucket', 'Mossy Goblin', 'Grim Kebab', 'Salty Chisel', 'Tiny Hammer', 'Odd Cabbage', 'Lazy Anvil', 'Rusty Bucket'];

export interface DemoSquare {
  done: boolean;
  /** 0 to 1 on a count that has started. */
  part: number;
  who: string;
  /** Lucky draw: not opened yet, so nobody knows what it is. */
  hidden?: boolean;
}

/** Tiles a Lucky draw has opened so far. */
const openedOf = (n: number) => Math.ceil(n * 0.6);

export function demoPlay(slots: readonly Slot[], team: number, seed: number, kind: BoardKind = 'classic'): DemoSquare[] {
  const rand = seeded(seed * 7 + team * 131 + 5);
  const { pace } = DEMO_TEAMS[team];
  // A race goes in order: so many finished, and the next one under way.
  const reached = Math.round(slots.length * (pace + 0.08 * rand()));
  return slots.map((s, i) => {
    const [x, y, z] = [rand(), rand(), rand()];
    const who = PLAYERS[Math.floor(z * 4) + (team % 2) * 4];
    if (s.kind !== 'dealt') return { done: false, part: 0, who };
    const counts = s.tile.task.kind === 'count' || s.tile.task.kind === 'xp';
    if (kind === 'race') return { done: i < reached, part: i === reached && counts ? 0.15 + 0.7 * y : 0, who };
    if (kind === 'luckydraw' && i >= openedOf(slots.length)) return { done: false, part: 0, who, hidden: true };
    // Long tiles are finished later.
    const reach = pace * (s.tile.hours > 8 ? 0.45 : 1.12);
    return { done: x < reach, part: x >= reach && x < reach + 0.25 && counts ? 0.15 + 0.7 * y : 0, who };
  });
}

/** Teams, best first. `score` is points where tiles pay them, otherwise tiles. */
export function demoStandings(slots: readonly Slot[], seed: number, kind: BoardKind = 'classic'): { team: number; tiles: number; score: number }[] {
  return DEMO_TEAMS.map((_, team) => {
    const done = demoPlay(slots, team, seed, kind).flatMap((p, i) => { const s = slots[i]; return p.done && s.kind === 'dealt' ? [s.tile] : []; });
    return { team, tiles: done.length, score: KINDS[kind].points ? done.reduce((a, t) => a + pointsOf(t), 0) : done.length };
  }).sort((a, b) => b.score - a.score);
}

/** Four finished squares, no square twice. */
export function demoFeed(slots: readonly Slot[], seed: number, kind: BoardKind = 'classic'): { team: number; square: number; who: string }[] {
  const out: { team: number; square: number; who: string }[] = [];
  DEMO_TEAMS.forEach((_, team) => {
    const play = demoPlay(slots, team, seed, kind);
    const square = play.findIndex((s, i) => s.done && !out.some((o) => o.square === i));
    if (square >= 0) out.push({ team, square, who: play[square].who });
  });
  return out;
}
