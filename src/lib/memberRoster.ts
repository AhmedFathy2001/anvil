// The Members page's roster (app/members): who counts as one player, how they group by rank, and how
// the table sorts and pages. Pure, so it runs in the browser on the list the page already sent, and is
// tested without one (tests/member-roster.test.ts).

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
}

export type Movement = Pick<RosterMovement, 'spark' | 'week' | 'delta'>;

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

export const ROSTER_FILTERS = ['all', 'members', 'guests', 'notOnAnvil', 'alts'] as const;
export type RosterFilter = (typeof ROSTER_FILTERS)[number];

export const FILTER_LABEL: Record<RosterFilter, string> = {
  all: 'Everyone',
  members: 'Members',
  guests: 'Guests',
  notOnAnvil: 'Not on Anvil',
  alts: 'Alts',
};

type Who = Pick<RosterPlayer, 'altOf' | 'isGuest' | 'notOnAnvil'>;

export function inFilter(p: Who, filter: RosterFilter): boolean {
  if (filter === 'alts') return p.altOf != null;
  if (p.altOf != null) return false;
  if (filter === 'members') return !p.isGuest;
  if (filter === 'guests') return p.isGuest;
  if (filter === 'notOnAnvil') return !!p.notOnAnvil;
  return true;
}

/** Players behind each filter. An alt is counted under Alts only. */
export function filterCounts(rows: Who[]): Record<RosterFilter, number> {
  return Object.fromEntries(ROSTER_FILTERS.map((f) => [f, rows.filter((r) => inFilter(r, f)).length])) as Record<RosterFilter, number>;
}

/** A player as the list draws them: one character, and their others under it. */
export interface RosterUnit {
  player: RosterPlayer;
  alts: RosterPlayer[];
}

/**
 * The players a filter and a search leave. Among Everyone the search reaches alts too: found together
 * with their player they stay under them, found alone they stand alone.
 */
export function rosterUnits(rows: RosterPlayer[], filter: RosterFilter, query: string): RosterUnit[] {
  const q = query.trim().toLowerCase();
  const hit = (p: RosterPlayer) => !q || p.rsn.toLowerCase().includes(q);
  if (filter === 'alts') return rows.filter((p) => inFilter(p, 'alts') && hit(p)).map((player) => ({ player, alts: [] }));
  const altsOf = new Map<number, RosterPlayer[]>();
  for (const p of rows) if (p.altOf != null) altsOf.set(p.altOf, [...(altsOf.get(p.altOf) ?? []), p]);
  const out: RosterUnit[] = [];
  for (const p of rows) {
    if (!inFilter(p, filter)) continue;
    const alts = (altsOf.get(p.id) ?? []).filter(hit);
    if (hit(p)) out.push({ player: p, alts });
    else for (const a of alts) out.push({ player: a, alts: [] });
  }
  return out;
}

/** The viewer's own entry, lifted out to go first. Not while searching: a search shows what it found. */
export function viewerFirst(units: RosterUnit[], query: string): { you: RosterUnit | null; rest: RosterUnit[] } {
  const you = query.trim() ? undefined : units.find((u) => u.player.mine);
  return you ? { you, rest: units.filter((u) => u !== you) } : { you: null, rest: units };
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

/** Most XP first where the clan has readings, else by rank. */
export function defaultSort(rows: RosterPlayer[]): MemberSortKey {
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
export const RANK_CHUNK = 12;

/** A clan past this many players opens as the list instead. */
export const LIST_FROM = 150;

export interface RankGroup {
  /** The normalised rank, or '' for no rank and '*' for guests. */
  key: string;
  kind: 'rank' | 'none' | 'guests';
  units: RosterUnit[];
}

/** Highest rank first, as the clan list in game; then members without a rank, then guests. Names A to Z. */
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
      units: list.sort((a, b) => a.player.rsn.localeCompare(b.player.rsn)),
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

// ── The week, in a line ─────────────────────────────────────────────────────────────────────────

export interface WeekFacts {
  /** The week's leader, when this viewer may be told who it is. */
  leader: { rsn: string; hours: number } | null;
  active: number;
  joined: number;
  left: number;
  /** The roster log was cut inside the week, so joined and left are at least this many. */
  atLeast: boolean;
}

/** Joins and leaves in the seven days before `now`, off the newest roster events. */
export function weekChanges(log: { type: string; at: string }[], cap: number, now = Date.now()): Pick<WeekFacts, 'joined' | 'left' | 'atLeast'> {
  const time = (iso: string) => new Date(iso.includes('T') ? iso : `${iso.replace(' ', 'T')}Z`).getTime();
  const recent = log.filter((e) => now - time(e.at) < 7 * 86_400_000);
  return {
    joined: recent.filter((e) => e.type === 'joined' || e.type === 'returned').length,
    left: recent.filter((e) => e.type === 'left').length,
    atLeast: log.length >= cap && recent.length === log.length,
  };
}

const people = (n: number) => `${n.toLocaleString('en-US')} ${n === 1 ? 'player' : 'players'}`;

export function weekLine(w: WeekFacts): { lead: string; rest: string } {
  const moves = [w.joined ? `${w.joined} joined` : null, w.left ? `${w.left} left` : null].filter(Boolean).join(' and ');
  const changes = moves ? `${w.atLeast ? 'At least ' : ''}${moves}.` : null;
  if (w.active === 0) {
    return changes
      ? { lead: 'Quiet week.', rest: `No hours gained in the last 7 days. ${changes}` }
      : { lead: 'Quiet week.', rest: 'No hours gained, joins or leaves in the last 7 days.' };
  }
  const active = `${people(w.active)} active in the last 7 days.`;
  return w.leader
    ? { lead: `${w.leader.rsn} leads the week with ${w.leader.hours.toFixed(1)} hours.`, rest: [active, changes].filter(Boolean).join(' ') }
    : { lead: active, rest: changes ?? '' };
}
