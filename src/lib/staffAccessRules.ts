// Platform staff views, the pure half (lib/staffAccess does the reads and writes).
//
// Staff can read any clan's roster and any person's page. That is the job, and it is also exactly
// the access someone would abuse, so every such view is written down (who looked, at what, when) and
// shown on /staff/audit. Pure: no database import, so the rules are testable without Postgres.

export const STAFF_ACCESS_KINDS = ['clan_roster', 'person', 'rsn_search', 'clan_board', 'board_to_lab', 'lab_timing', 'lab_board', 'clan_board_edit', 'goal_board_edit', 'live_end', 'live_hide', 'live_suspend', 'live_report'] as const;
export type StaffAccessKind = (typeof STAFF_ACCESS_KINDS)[number];

export const STAFF_ACCESS_LABEL: Record<StaffAccessKind, string> = {
  clan_roster: 'Viewed a clan roster',
  person: 'Viewed a person',
  rsn_search: 'Searched a name',
  clan_board: 'Viewed a clan board',
  board_to_lab: 'Copied a board into the lab',
  lab_timing: 'Changed a lab session’s times',
  lab_board: 'Viewed a lab session’s board and proofs',
  clan_board_edit: 'Changed a clan board',
  goal_board_edit: 'Made or changed a goal board',
  live_end: 'Ended a live stream',
  live_hide: 'Hid or listed a live stream',
  live_suspend: 'Suspended or restored live',
  live_report: 'Handled a live report',
};

/**
 * Kinds that record a CHANGE rather than a look (lib/staffBoardEdit). Every one is written, never
 * folded into an earlier row by the look de-duplication, and its term is the change in words
 * ("Team Red, Zulrah drops: amount 3 → 1"), kept as written rather than lower-cased like a search.
 */
export const STAFF_WRITE_KINDS: readonly StaffAccessKind[] = ['clan_board_edit', 'goal_board_edit', 'live_end', 'live_hide', 'live_suspend', 'live_report'];

export function isStaffWriteKind(kind: StaffAccessKind): boolean {
  return STAFF_WRITE_KINDS.includes(kind);
}

/** The longest change description kept on a write row. */
export const WRITE_TERM_MAX = 500;

/** The term as stored for this kind: a search normalised (normalTerm), a change kept as written. */
export function storedTerm(kind: StaffAccessKind, term: string | null | undefined): string | null {
  if (!isStaffWriteKind(kind)) return normalTerm(term);
  const t = (term ?? '').trim().replace(/\s+/g, ' ').slice(0, WRITE_TERM_MAX);
  return t ? t : null;
}

/** One row per staff member and target in this window: a page reload isn't a second look. */
export const ACCESS_DEDUPE_MS = 10 * 60_000;

export interface AccessTarget {
  kind: StaffAccessKind;
  clanId?: number | null;
  playerId?: number | null;
  term?: string | null;
}

/** A search term as stored and compared: trimmed, lower case, at most 64 characters. */
export function normalTerm(term: string | null | undefined): string | null {
  const t = (term ?? '').trim().toLowerCase().slice(0, 64);
  return t ? t : null;
}

/** The identity of a view for de-duplication: the same kind and target is the same look. */
export function accessKey(t: AccessTarget): string {
  return `${t.kind}|${t.clanId ?? ''}|${t.playerId ?? ''}|${normalTerm(t.term) ?? ''}`;
}

/** Should this view be written, given when the same look was last written (ms, or null)? */
export function shouldLogAccess(lastAtMs: number | null, nowMs: number): boolean {
  return lastAtMs == null || nowMs - lastAtMs >= ACCESS_DEDUPE_MS;
}

/** `%`, `_` and `\` taken literally inside a LIKE pattern (Postgres' default escape is backslash). */
export function escapeLike(s: string): string {
  return s.replace(/[\\%_]/g, (c) => `\\${c}`);
}

/** A name as the roster stores it for matching: lower case, spaces/underscores/hyphens as one space. */
export function normalRsn(s: string): string {
  return s.trim().toLowerCase().replace(/[\s_-]+/g, ' ');
}

/** Does a stored previous-names list (JSON array or comma/newline separated) hold this name? */
export function pastNamesMatch(previous: string | null | undefined, query: string): string[] {
  if (!previous) return [];
  let names: string[] = [];
  try {
    const parsed = JSON.parse(previous) as unknown;
    if (Array.isArray(parsed)) names = parsed.map((n) => (typeof n === 'string' ? n : typeof n === 'object' && n && 'rsn' in n ? String((n as { rsn: unknown }).rsn) : '')).filter(Boolean);
  } catch {
    names = previous.split(/[,\n]/);
  }
  const q = normalRsn(query);
  return q ? names.map((n) => n.trim()).filter((n) => n && normalRsn(n).includes(q)) : [];
}

// ── Roster filters ────────────────────────────────────────────────────────────────────────────

export const ROSTER_FILTERS = ['current', 'members', 'guests', 'left', 'all'] as const;
export type RosterFilter = (typeof ROSTER_FILTERS)[number];

export const ROSTER_FILTER_LABEL: Record<RosterFilter, string> = {
  current: 'Everyone current',
  members: 'Members',
  guests: 'Guests',
  left: 'Left',
  all: 'Everyone, left included',
};

export function parseRosterFilter(v: string | null | undefined): RosterFilter {
  return (ROSTER_FILTERS as readonly string[]).includes(v ?? '') ? (v as RosterFilter) : 'current';
}

/** Does one seat show under the filter? */
export function rosterFilterAllows(f: RosterFilter, seat: { kind: string; left: boolean }): boolean {
  switch (f) {
    case 'all':
      return true;
    case 'left':
      return seat.left;
    case 'members':
      return !seat.left && seat.kind === 'member';
    case 'guests':
      return !seat.left && seat.kind !== 'member';
    default:
      return !seat.left;
  }
}

export const ROSTER_PAGE_SIZE = 50;
