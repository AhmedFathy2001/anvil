// Standings for a board with many entrants — a solo board of 170 players, each its own team — cut
// to what a person reads: the top few, a gap, then their own line with a couple of entrants either
// side; the rest is a paged list with a name search. Used by the site's scoreboard and the plugin
// panel (lib/eventRoster), so both cut the same list the same way.
//
// SOLO-LIKE: a board reads as PLAYERS rather than teams when the host chose solo placement and
// every entry still has one person, or when it has at least SOLO_MIN_TEAMS teams and none holds
// more than one person. A solo board can deliberately gain a shared entry through a team invite;
// once that happens its actual entries win over the setting and it reads as compact teams.
//
// MANY TEAMS: any other board with at least MANY_TEAMS_MIN teams (30 teams of 2–3, say) gets the
// same cut, worded as teams: the top five, the viewer's team(s) with two either side, the rest paged
// and searchable by team name or member name. Boards of 2–11 teams keep a card per team.
//
// Ranks are competition ranks (ties share a rank, the next skips: 1, 2, 2, 4) and are worked out
// ONCE, by the caller, before anything here cuts the list; within a tie the order is the caller's
// (best first, then name, the order lib/eventRoster uses).
//
// Pure, no `@/` import: tested directly (tests/standings-window.test.ts).

export const SOLO_MIN_TEAMS = 12;
/** Longer lists than this are cut, wherever a board lists its teams (components/eventFrame/CrowdList). */
export const CROWD_MIN = SOLO_MIN_TEAMS;
export const WINDOW_TOP = 5;
export const WINDOW_AROUND = 2;
/** A person with several accounts on the board has several lines; this many are drawn, then "+N more". */
export const WINDOW_MAX_MINE = 3;
export const STANDINGS_PAGE_SIZE = 25;

/** Solo placement, or a big board of one-person teams. `teamSizes` = members per team. */
export function isSoloLike(placement: string | null | undefined, teamSizes: number[]): boolean {
  if (placement === 'solo') return teamSizes.every((n) => n <= 1);
  return teamSizes.length >= SOLO_MIN_TEAMS && teamSizes.every((n) => n <= 1);
}

export const MANY_TEAMS_MIN = SOLO_MIN_TEAMS;

/** Not a players board, but too many teams for a card each. */
export function isManyTeams(placement: string | null | undefined, teamSizes: number[]): boolean {
  // A mixed solo board must not expand into one card per entry just because it has fewer than the
  // usual large-board threshold. It keeps the compact standings, now truthfully worded as teams.
  if (placement === 'solo') return teamSizes.some((n) => n > 1);
  return !isSoloLike(placement, teamSizes) && teamSizes.length >= MANY_TEAMS_MIN;
}

/** How a board's standings are drawn: a card per team, or the cut list worded as players or teams. */
export type StandingsLayout = 'cards' | 'players' | 'teams';
export function standingsLayout(placement: string | null | undefined, teamSizes: number[]): StandingsLayout {
  return isSoloLike(placement, teamSizes) ? 'players' : isManyTeams(placement, teamSizes) ? 'teams' : 'cards';
}

/** Competition ranking over rows already sorted best first: ties share a rank. Null scores rank nothing. */
export function competitionRanks<T>(rows: T[], score: (r: T) => number | null): Map<T, number> {
  const out = new Map<T, number>();
  const scored = rows.filter((r) => score(r) != null).sort((a, b) => score(b)! - score(a)!);
  scored.forEach((r, i) => {
    const prev = scored[i - 1];
    out.set(r, prev && score(prev) === score(r) ? out.get(prev)! : i + 1);
  });
  return out;
}

export type WindowPart<T> = { kind: 'rows'; rows: T[] } | { kind: 'gap'; skipped: number };

export interface StandingsWindow<T> {
  parts: WindowPart<T>[];
  total: number;
  /** The viewer's own lines past the cap, not drawn: "+N more of yours". */
  mineMore: number;
  /** Every row is drawn: no gaps, nothing to page through. */
  complete: boolean;
}

export interface WindowOpts {
  top?: number;
  around?: number;
  maxMine?: number;
  /** Rows drawn whatever else is, by index (either side of a cut line). */
  keep?: number[];
}

/**
 * The top `top`, then each of the viewer's lines (at most `maxMine`) with `around` either side,
 * merged where they touch or overlap, with a gap between runs. A gap of a single row is drawn
 * instead ("…1 more…" is longer than the row it hides). A trailing gap counts what's below.
 */
export function standingsWindow<T>(rows: T[], isMine: (r: T) => boolean, opts: WindowOpts = {}): StandingsWindow<T> {
  const top = opts.top ?? WINDOW_TOP;
  const around = opts.around ?? WINDOW_AROUND;
  const maxMine = opts.maxMine ?? WINDOW_MAX_MINE;
  const total = rows.length;

  const show = new Set<number>();
  for (let i = 0; i < Math.min(top, total); i++) show.add(i);
  const mine = rows.flatMap((r, i) => (isMine(r) ? [i] : []));
  for (const i of mine.slice(0, maxMine)) {
    for (let j = Math.max(0, i - around); j <= Math.min(total - 1, i + around); j++) show.add(j);
  }
  for (const i of opts.keep ?? []) if (i >= 0 && i < total) show.add(i);
  // Fill one-row holes, so a gap always hides at least two.
  for (let i = 1; i < total - 1; i++) if (!show.has(i) && show.has(i - 1) && show.has(i + 1)) show.add(i);
  // A single hidden row at the very end is drawn too.
  if (total >= 2 && !show.has(total - 1) && show.has(total - 2)) show.add(total - 1);

  const parts: WindowPart<T>[] = [];
  let run: T[] = [];
  let skipped = 0;
  for (let i = 0; i < total; i++) {
    if (show.has(i)) {
      if (skipped) parts.push({ kind: 'gap', skipped });
      skipped = 0;
      run.push(rows[i]);
    } else {
      if (run.length) parts.push({ kind: 'rows', rows: run });
      run = [];
      skipped++;
    }
  }
  if (run.length) parts.push({ kind: 'rows', rows: run });
  if (skipped) parts.push({ kind: 'gap', skipped });

  const drawn = new Set(parts.flatMap((p) => (p.kind === 'rows' ? p.rows : [])));
  return {
    parts,
    total,
    mineMore: mine.filter((i) => !drawn.has(rows[i])).length,
    complete: drawn.size === total,
  };
}

/** Names compared loosely: case, spaces, underscores and dashes don't matter (OSRS treats them alike). */
export const looseName = (s: string) => s.toLowerCase().replace(/[\s_-]+/g, ' ').trim();

export interface StandingsPage<T> {
  rows: T[];
  page: number;
  pages: number;
  /** Rows matching the search (all rows without one). */
  matched: number;
}

/**
 * One page of the full list, in standing order, narrowed to rows with a name containing `query`.
 * `nameOf` may give several names (a team's own and its members'): any of them matching counts.
 */
export function standingsPage<T>(
  rows: T[],
  nameOf: (r: T) => string | string[],
  opts: { page?: number; pageSize?: number; query?: string } = {},
): StandingsPage<T> {
  const size = Math.max(1, opts.pageSize ?? STANDINGS_PAGE_SIZE);
  const q = looseName(opts.query ?? '');
  const names = (r: T) => {
    const n = nameOf(r);
    return typeof n === 'string' ? [n] : n;
  };
  const hits = q ? rows.filter((r) => names(r).some((n) => looseName(n).includes(q))) : rows;
  const pages = Math.max(1, Math.ceil(hits.length / size));
  const page = Math.min(Math.max(1, Math.floor(opts.page ?? 1) || 1), pages);
  return { rows: hits.slice((page - 1) * size, page * size), page, pages, matched: hits.length };
}

// ---- Rank movement since the day began (lib/rankMoves reads the baselines) ----------------------

/** Places climbed since the baseline (positive up, negative down); null when unchanged or unknown. */
export function rankMove(before: number | null | undefined, now: number | null | undefined): number | null {
  if (before == null || now == null || before <= 0 || now <= 0 || before === now) return null;
  return before - now;
}

/**
 * A weekly's "▲3 today", counted in PEOPLE PASSED rather than places: a place only counts when the
 * person it was taken from has scored (gained > 0). On a fresh board most of the clan sits on 0 in
 * name order, so a first kill would otherwise read as "▲40" for stepping over forty idle names.
 *
 * `rows` is the board in rank order; `before` is each key's rank as the day began. Net of the
 * scorers who passed you the other way; null when that is 0 or there is no baseline for you.
 */
export function scoredMoves(rows: readonly { key: string; gained: number }[], before: ReadonlyMap<string, number> | null | undefined): Map<string, number | null> {
  const out = new Map<string, number | null>();
  rows.forEach((me, i) => {
    const was = before?.get(me.key);
    if (was == null || was <= 0) return void out.set(me.key, null);
    let net = 0;
    rows.forEach((other, j) => {
      const otherWas = before?.get(other.key);
      if (j === i || otherWas == null || other.gained <= 0) return;
      if (j > i && otherWas < was) net++; // was ahead of you, now behind: passed
      else if (j < i && otherWas > was) net--; // was behind you, now ahead: passed you
    });
    out.set(me.key, net === 0 ? null : net);
  });
  return out;
}

/** A day snapshot's teams ranked as the standings rank them (ties share a rank). */
export function teamRanksFromDay(data: unknown): Map<number, number> {
  const teams = (data as { teams?: Record<string, { score?: number }> } | null)?.teams ?? {};
  const rows = Object.entries(teams).map(([id, t]) => ({ id: Number(id), score: Number(t?.score ?? 0) }));
  const ranked = competitionRanks(rows, (r) => r.score);
  return new Map(rows.map((r) => [r.id, ranked.get(r) ?? 0]));
}

// ---- Gap to the place above ------------------------------------------------------------------------

/**
 * How far the viewer's best line is from passing the place above it: the nearest row ranked higher
 * (a worse rank number than every row ahead is the one directly above), and the score that beats it
 * (one past it, since a tie shares the rank). Null at the top, with no rows of the viewer's own, or
 * when the order is not decided by score (a tile race passes its own ranks and never calls this).
 */
export function gapToPlaceAbove<T extends { id: number; rank: number }>(
  rows: readonly T[],
  isMine: (row: T) => boolean,
  scoreOf: (row: T) => number,
): { toPass: number; aboveRank: number } | null {
  let me: T | null = null;
  for (const r of rows) if (isMine(r) && (!me || r.rank < me.rank)) me = r;
  if (!me || me.rank <= 1) return null;
  let above: T | null = null;
  for (const r of rows) if (r.rank < me.rank && (!above || r.rank > above.rank)) above = r;
  if (!above) return null;
  const toPass = scoreOf(above) - scoreOf(me) + 1;
  return toPass > 0 ? { toPass, aboveRank: above.rank } : null;
}
