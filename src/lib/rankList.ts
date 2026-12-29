// One row per in-game rank, for Admin → Ranks & points: what the rank gets (lib/rankRules) and what it
// takes to earn it (the clan's in-game ladder, lib/rankLadders). The two are stored apart; this joins
// them for the page, and writes a rank's needs back into the ladder in the game's own order.
//
// Pure (no database).

import { reqWords, type Ladder, type Needs, type Rank } from './rankLadders.ts';
import { applyRankRules, normalizeRank, type RankRule } from './rankRules.ts';

export interface RankRow {
  /** Normalised title: what rules and the order use. */
  key: string;
  /** As the roster (or the ladder) writes it. */
  name: string;
  count: number;
  /** This rank's own rules. */
  rules: RankRule[];
  /** Its place on the in-game ladder, when it has one. */
  rank: Rank | null;
  /** A rank the clan doesn't have any more (renamed in game), still here because something is set on it. */
  gone: boolean;
}

const keyOf = (name: string) => normalizeRank(name) ?? name;

/** The ladder that follows the in-game ranks: the first one. Any other is a list of its own. */
export const mainLadder = (ladders: Ladder[]): Ladder | null => ladders.find((l) => l.kind === 'ingame') ?? null;

/** Highest first: the clan's ranks, with ladder ranks the clan no longer has slotted beside their old neighbours. */
export function rankKeys(order: string[], ladder: Ladder | null): string[] {
  const out = [...order];
  const ranks = ladder?.ranks ?? []; // lowest first
  ranks.forEach((r, i) => {
    const k = keyOf(r.name);
    if (out.includes(k)) return;
    const below = i > 0 ? out.indexOf(keyOf(ranks[i - 1].name)) : out.length;
    out.splice(below, 0, k);
  });
  return out;
}

/** `game`: every rank the clan has, when the game has sent them all. */
export function rankRows(order: string[], roster: { name: string; count: number }[], rules: RankRule[], ladder: Ladder | null, title: (key: string) => string, game?: string[]): RankRow[] {
  const held = new Map(roster.map((r) => [keyOf(r.name), r]));
  const placed = new Map((ladder?.ranks ?? []).map((r) => [keyOf(r.name), r]));
  const keys = rankKeys(order, ladder);
  // A rule on a rank no list knows any more still counts, so it still shows.
  for (const r of rules) if (!keys.includes(r.rank)) keys.push(r.rank);
  return keys.map((key) => ({
    key,
    name: held.get(key)?.name ?? placed.get(key)?.name ?? title(key),
    count: held.get(key)?.count ?? 0,
    rules: rules.filter((r) => r.rank === key),
    rank: placed.get(key) ?? null,
    gone: !order.includes(key) || (!!game && !game.includes(key) && !held.has(key)),
  }));
}

export const noNeeds = (n: Needs) => n.all.length === 0 && n.any.length === 0;

/** Does anything on this ladder ask for something? A ladder that doesn't has nobody to list. */
export const asksAnything = (l: Ladder) => l.ranks.some((r) => (!r.staffOnly && !noNeeds(r.needs)) || r.keep.length > 0);

/** Nobody holds it and nothing is set on it. */
export const isUnused = (r: RankRow) => r.count === 0 && r.rules.length === 0 && !(r.rank && (!noNeeds(r.rank.needs) || r.rank.keep.length > 0));

/**
 * The in-game ladder with one rank changed (null: taken off it). Every rank somebody holds goes on it
 * too, given by staff until it asks for something, because the review never moves a member whose rank the
 * ladder doesn't list. Lowest first, in the game's order.
 */
export function withRank(ladder: Ladder | null, rows: RankRow[], key: string, change: Pick<Rank, 'needs' | 'keep' | 'staffOnly'> | null, newId: () => string): Ladder {
  const base: Ladder = ladder ?? { id: newId(), name: 'Clan ranks', kind: 'ingame', ranks: [], reviewDay: 0, reviewHour: 18, auto: false, dropAfter: 2 };
  const ranks: Rank[] = [];
  for (const row of rows) {
    if (row.key === key) {
      if (change) ranks.push({ id: row.rank?.id ?? newId(), name: row.name, roleId: row.rank?.roleId ?? null, ...change });
    } else if (row.rank) ranks.push(row.rank);
    else if (row.count > 0) ranks.push({ id: newId(), name: row.name, roleId: null, staffOnly: true, needs: { all: [], any: [] }, keep: [] });
  }
  return { ...base, ranks: ranks.reverse() };
}

type Labels = Parameters<typeof reqWords>[1];

/** What a rank asks for, in words: "1500 total level", "any 2 of: …". Empty when it asks for nothing. */
export function needWords(needs: Needs, labels?: Labels): string[] {
  return [
    ...needs.all.map((r) => reqWords(r, labels)),
    ...needs.any.map((g) => (g.of.length === 1 ? reqWords(g.of[0], labels) : `any ${g.need} of these: ${g.of.map((r) => reqWords(r, labels)).join(', ')}`)),
  ];
}

/** Does this rank end up with something from the ranks below it? */
export function getsFromBelow(rules: RankRule[], order: string[], key: string): boolean {
  const got = applyRankRules(rules.filter((r) => r.rank !== key), order, key);
  return got.give.size > 0 || got.staff !== 'none';
}
