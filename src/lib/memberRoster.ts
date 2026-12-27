// The Members page's roster (app/members): who counts as one player, how they group by rank, and how
// the table sorts and pages. Pure, so it runs in the browser on the list the page already sent, and is
// tested without one (tests/member-roster.test.ts).

import type { RosterType } from '@/lib/accountType';
import type { RosterMovement } from '@/lib/memberProfile';
import { type MemberSortKey, sortMembers } from '@/lib/memberSort';
import { normalizeRank } from '@/lib/rankRules';

/** One character as the page sends it to the browser: only what a player is shown. */
export interface RosterPlayer {
  /** The seat (clan_roster.id). */
  id: number;
  accountId: number;
  rsn: string;
  rank: string | null;
  isGuest: boolean;
  overallXp: number | null;
  ehp: number | null;
  ehb: number | null;
  /** Their picture (a still), when they have one. */
  face?: string | null;
  /** The seat of the player this character belongs to, when it is their second one. */
  altOf?: number;
  /** "Alt of Zezima". */
  altWords?: string;
  /** One of the viewer's own characters. */
  mine?: true;
  /** The clan's own people only: a roster name nobody has claimed yet (lib/hiscoresMembers). */
  notOnAnvil?: true;
  /** Their kind of account, or Hardcore Worlds, as the game itself reported it; missing when nothing has. */
  type?: RosterType;
  /** In game right now. The clan's own people only. */
  online?: true;
  /** Joined in the last 30 days. Members only. */
  isNew?: true;
  /** No longer on the hiscores: banned by Jagex or renamed (lib/offHiscores). */
  offHiscores?: true;
}

/** Hours this week (Monday on, lib/memberWeek), and places moved since last week. */
export type Movement = Pick<RosterMovement, 'week' | 'delta'>;

export interface RosterStats {
  movement: Record<number, Movement>;
  /** Weekly activity streak by name (lib/activityStreaks). */
  streaks: Record<string, number>;
}

// ── One player, several characters ──────────────────────────────────────────────────────────────

export interface CharacterOwner {
  id: number;
  rsn: string;
  playerId: number | null;
  isPrimary: boolean;
  isGuest: boolean;
  overallXp: number | null;
  /** May this viewer be told the characters belong together (lib/rosterVisibility personaCharacterVisible)? */
  mayLink: boolean;
}

/**
 * Which characters are somebody's second one, by seat. The player is listed as their main; when only
 * another of their characters is a clan member and the main is a guest, as that member, because the
 * list is the clan's.
 */
export function linkAlts(rows: CharacterOwner[]): Map<number, { of: number; words: string }> {
  const people = new Map<number, CharacterOwner[]>();
  for (const r of rows) {
    if (r.playerId == null || !r.mayLink) continue;
    people.set(r.playerId, [...(people.get(r.playerId) ?? []), r]);
  }
  const out = new Map<number, { of: number; words: string }>();
  for (const mine of people.values()) {
    if (mine.length < 2) continue;
    const [head, ...rest] = [...mine].sort(
      (a, b) =>
        Number(a.isGuest) - Number(b.isGuest) ||
        Number(b.isPrimary) - Number(a.isPrimary) ||
        (b.overallXp ?? -1) - (a.overallXp ?? -1) ||
        a.id - b.id,
    );
    for (const r of rest) out.set(r.id, { of: head.id, words: r.isPrimary && !head.isPrimary ? `Main of ${head.rsn}` : `Alt of ${head.rsn}` });
  }
  return out;
}

// ── Who to show ─────────────────────────────────────────────────────────────────────────────────

export const ROSTER_FILTERS = ['all', 'online', 'alike', 'rivals', 'new'] as const;
export type RosterFilter = (typeof ROSTER_FILTERS)[number];

export const FILTER_LABEL: Record<RosterFilter, string> = {
  all: 'Everyone',
  online: 'In game now',
  alike: 'Plays like you',
  rivals: 'Your rivals',
  new: 'New faces',
};

/** Who is looking: a member, a guest of the clan, or anybody else. */
export type Viewer = 'member' | 'guest' | 'outsider';

/** The filters each viewer is offered. A stranger is not told who is online. */
export const VIEWER_FILTERS: Record<Viewer, readonly RosterFilter[]> = {
  member: ROSTER_FILTERS,
  guest: ['all', 'online', 'alike'],
  outsider: ['all'],
};

/** Players on the roster, a player's characters counted once. */
export function headcounts(rows: Pick<RosterPlayer, 'altOf' | 'isGuest'>[]): { all: number; members: number; guests: number } {
  const heads = rows.filter((r) => r.altOf == null);
  const guests = heads.filter((r) => r.isGuest).length;
  return { all: heads.length, members: heads.length - guests, guests };
}

/** A player as the list draws them: one character, and their others under it. */
export interface RosterUnit {
  player: RosterPlayer;
  alts: RosterPlayer[];
}

/**
 * The players a filter and a search leave. `keep` is the filter, null for everyone. A player who
 * passes keeps the alts that pass too (all of them among everyone); an alt that passes when its player
 * does not stands alone.
 */
export function rosterUnits(rows: RosterPlayer[], keep: ((p: RosterPlayer) => boolean) | null, query: string): RosterUnit[] {
  const q = query.trim().toLowerCase();
  const hit = (p: RosterPlayer) => (!keep || keep(p)) && (!q || p.rsn.toLowerCase().includes(q));
  const altsOf = new Map<number, RosterPlayer[]>();
  for (const p of rows) if (p.altOf != null) altsOf.set(p.altOf, [...(altsOf.get(p.altOf) ?? []), p]);
  const out: RosterUnit[] = [];
  for (const p of rows) {
    if (p.altOf != null) continue;
    const alts = (altsOf.get(p.id) ?? []).filter(hit);
    if (hit(p)) out.push({ player: p, alts });
    else for (const a of alts) out.push({ player: a, alts: [] });
  }
  return out;
}

// ── The table ───────────────────────────────────────────────────────────────────────────────────

export const STAT_KEYS = ['week', 'streak', 'ehp', 'ehb', 'xp'] as const;
export type StatKey = (typeof STAT_KEYS)[number];

/** A figure to print, or null when they have none. Nothing yet and zero are the same to a reader. */
export function statOf(p: Pick<RosterPlayer, 'id' | 'rsn' | 'ehp' | 'ehb' | 'overallXp'>, key: StatKey, s: RosterStats): number | null {
  const v =
    key === 'week' ? s.movement[p.id]?.week : key === 'streak' ? s.streaks[p.rsn] : key === 'ehp' ? p.ehp : key === 'ehb' ? p.ehb : p.overallXp;
  // Hours print to one decimal, so less than that would print as 0.0.
  const least = key === 'week' || key === 'ehp' || key === 'ehb' ? 0.05 : 1;
  return v != null && v >= least ? v : null;
}

/** The columns worth drawing: those at least one of these players has a figure for. */
export function statColumns(rows: RosterPlayer[], s: RosterStats): StatKey[] {
  return STAT_KEYS.filter((k) => rows.some((p) => statOf(p, k, s) != null));
}

/** This week's hours first where anybody has some, then XP where the clan has readings, else by rank. */
export function defaultSort(rows: RosterPlayer[], s: RosterStats): MemberSortKey {
  if (rows.some((p) => statOf(p, 'week', s) != null)) return 'week';
  return rows.some((p) => (p.overallXp ?? 0) > 0) ? 'xp' : 'rank';
}

export function sortUnits(units: RosterUnit[], sort: { key: MemberSortKey; desc: boolean }, s: RosterStats, rankOrder: string[]): RosterUnit[] {
  const byId = new Map(units.map((u) => [u.player.id, u]));
  return sortMembers(units.map((u) => u.player), { ...sort, ...s, rankOrder }).map((p) => byId.get(p.id)!);
}

export const PAGE_SIZE = 30;

export interface Page<T> {
  rows: T[];
  page: number;
  pages: number;
  /** 1-based, 0 when there is nobody. */
  from: number;
  to: number;
  total: number;
}

export function pageOf<T>(rows: T[], wanted: number, size = PAGE_SIZE): Page<T> {
  const pages = Math.max(1, Math.ceil(rows.length / size));
  const page = Math.min(pages, Math.max(1, Math.trunc(wanted) || 1));
  const start = (page - 1) * size;
  const cut = rows.slice(start, start + size);
  return { rows: cut, page, pages, from: cut.length ? start + 1 : 0, to: start + cut.length, total: rows.length };
}

/** The page buttons: the ends, this page and its neighbours. Null is a gap. */
export function pageButtons(page: number, pages: number): (number | null)[] {
  const keep = [...new Set([1, page - 1, page, page + 1, pages])].filter((n) => n >= 1 && n <= pages).sort((a, b) => a - b);
  return keep.flatMap((n, i) => (i > 0 && n - keep[i - 1] > 1 ? [null, n] : [n]));
}

// ── By rank ─────────────────────────────────────────────────────────────────────────────────────

/** Players a rank shows before "Show all". */
export const RANK_CHUNK = 3;

/** Players the list opens with, and how many it takes before it is cut to that. */
export const FIRST_ROWS = 8;
export const CUT_FROM = 12;

export interface RankGroup {
  /** The normalised rank, or '' for no rank and '*' for guests. */
  key: string;
  kind: 'rank' | 'none' | 'guests';
  units: RosterUnit[];
}

/** Highest rank first, as the clan list in game; then members without a rank, then guests. Each keeps the order it was given. */
export function rankGroups(units: RosterUnit[], rankOrder: string[]): RankGroup[] {
  const by = new Map<string, RosterUnit[]>();
  for (const u of units) {
    const k = u.player.isGuest ? '*' : (normalizeRank(u.player.rank) ?? '');
    by.set(k, [...(by.get(k) ?? []), u]);
  }
  const at = (k: string) => {
    if (k === '*') return Number.MAX_SAFE_INTEGER;
    if (k === '') return Number.MAX_SAFE_INTEGER - 1;
    const i = rankOrder.indexOf(k);
    return i === -1 ? rankOrder.length : i;
  };
  return [...by]
    .sort(([a], [b]) => at(a) - at(b) || a.localeCompare(b))
    .map(([key, list]) => ({
      key,
      kind: key === '*' ? ('guests' as const) : key === '' ? ('none' as const) : ('rank' as const),
      units: list,
    }));
}

// ── Which ranks are folded, for the address ─────────────────────────────────────────────────────

export type Fold = 'open' | 'shut' | 'full';
const FOLD_LETTER: Record<Fold, string> = { open: 'o', shut: 's', full: 'f' };

/** `{captain: 'full'}` ↔ "f-captain", so coming back from a profile finds the same ranks open. */
export function foldsToParam(folds: Record<string, Fold>): string | null {
  return Object.entries(folds).map(([k, f]) => `${FOLD_LETTER[f]}-${k}`).join(',') || null;
}

export function foldsFromParam(raw: string | null): Record<string, Fold> {
  const out: Record<string, Fold> = {};
  for (const part of (raw ?? '').slice(0, 4000).split(',')) {
    const fold = (Object.keys(FOLD_LETTER) as Fold[]).find((f) => part.startsWith(`${FOLD_LETTER[f]}-`));
    if (fold) out[part.slice(2)] = fold;
  }
  return out;
}
