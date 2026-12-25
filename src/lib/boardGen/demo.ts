// Example play on a visitor's own board: made-up teams part way through it, for the public generator's
// "See it being played". Seeded, so it stays put while they look around. Pure.

import { seeded } from './deal';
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
}

export function demoPlay(slots: readonly Slot[], team: number, seed: number): DemoSquare[] {
  const rand = seeded(seed * 7 + team * 131 + 5);
  return slots.map((s) => {
    const [x, y, z] = [rand(), rand(), rand()];
    const who = PLAYERS[Math.floor(z * 4) + (team % 2) * 4];
    if (s.kind !== 'dealt') return { done: false, part: 0, who };
    // Long tiles are finished later.
    const reach = DEMO_TEAMS[team].pace * (s.tile.hours > 8 ? 0.45 : 1.12);
    const counts = s.tile.task.kind === 'count' || s.tile.task.kind === 'xp';
    return { done: x < reach, part: x >= reach && x < reach + 0.25 && counts ? 0.15 + 0.7 * y : 0, who };
  });
}

/** Teams, most tiles first. */
export function demoStandings(slots: readonly Slot[], seed: number): { team: number; tiles: number }[] {
  return DEMO_TEAMS.map((_, team) => ({ team, tiles: demoPlay(slots, team, seed).filter((s) => s.done).length })).sort((a, b) => b.tiles - a.tiles);
}

/** Four finished squares, no square twice. */
export function demoFeed(slots: readonly Slot[], seed: number): { team: number; square: number; who: string }[] {
  const out: { team: number; square: number; who: string }[] = [];
  DEMO_TEAMS.forEach((_, team) => {
    const play = demoPlay(slots, team, seed);
    const square = play.findIndex((s, i) => s.done && !out.some((o) => o.square === i));
    if (square >= 0) out.push({ team, square, who: play[square].who });
  });
  return out;
}
