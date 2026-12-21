// Which real events the signed-out landing shows, and what it may say about them.
//
// PURE: no database. lib/landingShowcase reads the rows and hands them here, so the privacy filter
// and the picking order are tested without a connection (tests/landing-showcase-rules.test.ts).
//
// THE LANDING IS A PUBLIC SURFACE BY NAME. It points strangers at a clan's board, so every consent
// has to be there: the clan is listed (lib/clanListing, applied in the query), the board is one a
// signed-out visitor could open anyway, and nothing on it is hidden from that visitor right now. A
// board that fails any of these is not "shown with bits blanked": it is not shown.

import type { EventMode } from '@/lib/eventModes';
import { parseStamp } from '@/lib/dbTime';

export interface ShowcaseCandidate {
  eventId: number;
  name: string;
  clanSlug: string;
  clanKind: string;
  clanName: string;
  clanLogoUrl: string | null;
  mode: EventMode;
  format: string | null;
  startDate: string | null;
  endDate: string | null;
  forceEndedAt: string | null;
  /** events.visibility: only 'public' and 'clan' (on a listed, so public, clan) are readable signed out. */
  visibility: string;
  practice: boolean;
  /** A friends board's private link (events.invite_token). */
  hasInviteToken: boolean;
  /** events.tiles_revealed: the board is out at all. */
  tilesRevealed: boolean;
  /** The standings curtain is down right now (lib/standingsVisibility standingsHidden). */
  standingsHidden: boolean;
  /** A race hiding tiles ahead of the teams (lib/raceHideAheadDb raceHideOn). */
  raceHidden: boolean;
  /** Every player is their own team, so the team names ARE character names. */
  solo: boolean;
  /** Tiles a signed-out visitor sees (after the reveal policy). */
  tiles: number;
  /** Completions on those tiles. */
  completions: number;
  teams: number;
}

/** May a stranger be pointed at this board? Every condition, or none of it. */
export function showcaseEligible(c: ShowcaseCandidate, nowMs: number): boolean {
  if (c.visibility !== 'public' && c.visibility !== 'clan') return false;
  if (c.practice || c.hasInviteToken) return false;
  if (c.clanKind !== 'clan' && c.clanKind !== 'creator') return false;
  if (!c.tilesRevealed || c.standingsHidden || c.raceHidden || c.solo) return false;
  const start = parseStamp(c.startDate);
  if (start == null || start > nowMs) return false;
  if (c.tiles <= 0 || c.teams <= 0) return false;
  return c.completions >= aliveMin(c.tiles);
}

/**
 * Enough done that the board looks played: a fifth of the tiles, at least three. A board with one
 * tick on it advertises an event nobody turned up to.
 */
export function aliveMin(tiles: number): number {
  return Math.max(3, Math.ceil(tiles * 0.2));
}

/** Running now: started, and no end, or an end still ahead. */
export function isRunning(c: Pick<ShowcaseCandidate, 'startDate' | 'endDate' | 'forceEndedAt'>, nowMs: number): boolean {
  const start = parseStamp(c.startDate);
  if (start == null || start > nowMs) return false;
  const end = parseStamp(c.forceEndedAt) ?? parseStamp(c.endDate);
  return end == null || end > nowMs;
}

/** Running first; then the most recently finished; then the busiest; then the newest board. */
export function compareShowcase(a: ShowcaseCandidate, b: ShowcaseCandidate, nowMs: number): number {
  const ra = isRunning(a, nowMs);
  const rb = isRunning(b, nowMs);
  if (ra !== rb) return ra ? -1 : 1;
  if (!ra) {
    const ea = parseStamp(a.forceEndedAt) ?? parseStamp(a.endDate) ?? 0;
    const eb = parseStamp(b.forceEndedAt) ?? parseStamp(b.endDate) ?? 0;
    if (ea !== eb) return eb - ea;
  }
  const fa = a.completions / Math.max(1, a.tiles);
  const fb = b.completions / Math.max(1, b.tiles);
  if (fa !== fb) return fb - fa;
  return b.eventId - a.eventId;
}

/** The one board per format the landing shows, by the order above. Formats with none are absent. */
export function pickShowcase(cands: ShowcaseCandidate[], nowMs: number): Map<EventMode, ShowcaseCandidate> {
  const out = new Map<EventMode, ShowcaseCandidate>();
  const sorted = cands.filter((c) => showcaseEligible(c, nowMs)).sort((a, b) => compareShowcase(a, b, nowMs));
  for (const c of sorted) if (!out.has(c.mode)) out.set(c.mode, c);
  return out;
}

/**
 * Formats the hero draws as a whole board, in the order its tabs go. A race is left to its card: its
 * road map wants the width of the event page and reads as a crop in the hero's half.
 */
export const HERO_MODES: readonly EventMode[] = ['classic', 'leagues', 'challenge'];

/** The team with the most completions (ties: the lower id), whose view of a grid the landing shows. */
export function leadTeam(completions: readonly { teamId: number }[]): number | null {
  const n = new Map<number, number>();
  for (const c of completions) n.set(c.teamId, (n.get(c.teamId) ?? 0) + 1);
  let best: number | null = null;
  for (const [id, k] of n) if (best == null || k > n.get(best)! || (k === n.get(best)! && id < best)) best = id;
  return best;
}

/** The hero's tabs: the real boards it has, in HERO_MODES order. Never more than four. */
export function heroModes(picked: ReadonlyMap<EventMode, unknown>): EventMode[] {
  return HERO_MODES.filter((m) => picked.has(m)).slice(0, 4);
}

/**
 * The name a completion may carry on the landing: the character's, only when it is ON Anvil
 * (claimed), not erased and its owner is not banned. A roster name read off the hiscores is the
 * clan's to see, never a stranger's (lib/clanInsider hiddenNamesForViewer), so it shows no name.
 */
export function publicCreditName(row: { rsn: string | null; claimed: boolean; erased: boolean; banned: boolean }): string | null {
  if (!row.rsn || !row.claimed || row.erased || row.banned) return null;
  return row.rsn;
}

/**
 * The top-left corner of a grid board, re-positioned to fit a card: at most `cols` columns and
 * `rows` rows of the original layout. Positions are reading order on a `boardCols`-wide grid.
 */
export function cropGrid<T extends { position: number }>(tiles: T[], boardCols: number, cols: number, rows: number): T[] {
  const w = Math.max(1, boardCols);
  const keep = Math.min(cols, w);
  return [...tiles]
    .sort((a, b) => a.position - b.position)
    .filter((t) => t.position % w < keep && Math.floor(t.position / w) < rows)
    .map((t) => ({ ...t, position: Math.floor(t.position / w) * keep + (t.position % w) }));
}

/** "Running now", "Finished 3 days ago": the board's state in the words the card shows. */
export function showcaseStatus(c: Pick<ShowcaseCandidate, 'startDate' | 'endDate' | 'forceEndedAt'>, nowMs: number): string {
  if (isRunning(c, nowMs)) return 'Running now';
  const end = parseStamp(c.forceEndedAt) ?? parseStamp(c.endDate);
  if (end == null) return 'Finished';
  const days = Math.floor((nowMs - end) / 86_400_000);
  if (days <= 0) return 'Finished today';
  if (days === 1) return 'Finished yesterday';
  if (days < 14) return `Finished ${days} days ago`;
  const weeks = Math.round(days / 7);
  if (weeks < 9) return `Finished ${weeks} weeks ago`;
  return 'Finished';
}

/** "4m ago" for the latest completions. */
export function agoWords(iso: string | null, nowMs: number): string {
  const t = parseStamp(iso);
  if (t == null) return '';
  const m = Math.max(0, Math.round((nowMs - t) / 60_000));
  if (m < 1) return 'just now';
  if (m < 60) return `${m}m ago`;
  const h = Math.round(m / 60);
  if (h < 48) return `${h}h ago`;
  return `${Math.round(h / 24)}d ago`;
}
