// The Manage members table (app/admin/people): who is listed, in what order, what a row and a tick may
// do, and what to say afterwards. Pure: no database, no clock of its own, so it is tested without either.
//
// ONE ROW PER CHARACTER. A rank, a guest seat and leaving belong to a character in this clan, so an alt
// has its own row, marked with whose it is.

import type { JoinPath } from '@/lib/characterState';
import type { ClanReportView } from '@/lib/characterReports';
import { normalizeRank } from '@/lib/rankRules';
import {
  ACTIVE_DAYS,
  daysSince,
  joinedMs,
  matchesInactivity,
  seenSortKey,
  stampMs,
  type InactivityKey,
  type MemberActivity,
} from '@/lib/rosterActivity';

/** Staff roles that can be pre-assigned to a roster row (applied when they verify). */
export type PendingRole = 'admin' | 'moderator' | 'editor' | 'treasurer';

/** One row of GET /api/admin/clan. */
export interface RosterMember {
  id: number;
  rsn: string;
  discordId: string | null;
  rank: string | null;
  isGuest: number;
  source: 'roster' | 'admin' | 'application';
  joinedAt: string;
  leftAt: string | null;
  /** Written only by the plugin's stat push, so it really means "played". */
  liveStatsAt: string | null;
  notes: string | null;
  /** The login behind the character, null until somebody has signed in and linked it. */
  userId: number | null;
  /** 1 = the person's main. */
  isPrimary: number;
  userBanned?: boolean;
  /** The login's role in this clan, 'member' without one. */
  userRole?: string | null;
  /** The login's Discord id beats the one stored on the character. */
  effectiveDiscordId?: string | null;
  provisional: number;
  pendingRole: PendingRole | null;
  /** The newest report this clan sent Anvil about the character, and where it stands. */
  anvilReport?: ClanReportView | null;
  /** How the character came in (lib/characterState pathOf). */
  path?: JoinPath | null;
  /** When the hiscores sweep last saw their stats move: play the plugin may not have seen. */
  statsChangedAt?: string | null;
  /** When the sweep last saw gains the plugin had not pushed: mobile, another client, plugin off. */
  unseenPlayAt?: string | null;
  /** A guest whose owner also has a member character here. */
  memberAlt?: boolean;
  /** The person who owns the character. */
  playerId?: number | null;
  /** When they joined the clan in game ('YYYY-MM-DD'), from the roster sync. */
  ingameJoinedOn?: string | null;
}

// ── Alts ────────────────────────────────────────────────────────────────────────────────────────

type AltRow = Pick<RosterMember, 'id' | 'rsn' | 'playerId' | 'isPrimary' | 'isGuest' | 'leftAt' | 'joinedAt'>;

/**
 * Row id to the name of the main it is an alt of, for every person with more than one character here.
 * The main is the one they picked; if that one is not in this clan, their member character that joined
 * first. A character that left can be marked as an alt, but is never the main of one still here.
 */
export function altsOf(rows: AltRow[]): Map<number, string> {
  const people = new Map<number, AltRow[]>();
  for (const r of rows) {
    if (r.playerId == null) continue;
    const list = people.get(r.playerId);
    if (list) list.push(r);
    else people.set(r.playerId, [r]);
  }
  const out = new Map<number, string>();
  for (const list of people.values()) {
    const here = list.filter((r) => !r.leftAt);
    if (list.length < 2 || here.length === 0) continue;
    const main = [...here].sort(
      (a, b) => b.isPrimary - a.isPrimary || a.isGuest - b.isGuest || (stampMs(a.joinedAt) ?? 0) - (stampMs(b.joinedAt) ?? 0) || a.id - b.id,
    )[0];
    for (const r of list) if (r.id !== main.id) out.set(r.id, main.rsn);
  }
  return out;
}

// ── Plugin use ──────────────────────────────────────────────────────────────────────────────────

/** How they have been playing lately (14 days): with the plugin, without it, or both. Null = no evidence. */
export type PluginUse = 'plugin' | 'both' | 'without' | 'stopped' | null;
const RECENT_MS = 14 * 86_400_000;

export function pluginUse(m: Pick<RosterMember, 'liveStatsAt' | 'statsChangedAt' | 'unseenPlayAt'>, now: number): PluginUse {
  const push = stampMs(m.liveStatsAt);
  const away = Math.max(...[m.unseenPlayAt, m.liveStatsAt ? null : m.statsChangedAt].map((a) => stampMs(a) ?? -Infinity));
  const pushedLately = push != null && now - push < RECENT_MS;
  const awayLately = Number.isFinite(away) && now - away < RECENT_MS;
  if (pushedLately) return awayLately ? 'both' : 'plugin';
  if (awayLately) return push != null ? 'stopped' : 'without';
  return null;
}

export const PLUGIN_USE_LABEL: Record<Exclude<PluginUse, null>, string> = {
  plugin: 'Plays with the plugin',
  both: 'Plugin + elsewhere (mobile?)',
  without: 'Plays, never had the plugin',
  stopped: 'Stopped using the plugin',
};

/** What the "On Anvil" column says. */
export function onAnvil(m: Pick<RosterMember, 'userId' | 'path' | 'liveStatsAt'>): 'none' | 'account' | 'plugin' {
  if (!m.userId) return 'none';
  return m.path === 'plugin' || m.liveStatsAt ? 'plugin' : 'account';
}

// ── Filters ─────────────────────────────────────────────────────────────────────────────────────

/** Who the table lists. `unlinked` cuts across members and guests. */
export type RosterView = 'active' | 'vouch' | 'guests' | 'alts' | 'unlinked' | 'left' | 'all';
/** Inside Guests: who has an account, and who is a member's alt (kept when the rest go). */
export type GuestSub = 'all' | 'account' | 'noaccount' | 'alt' | 'notalt';

export const ROLE_FILTERS = [
  { value: 'staff', label: 'Any staff' },
  { value: 'admin', label: 'Admin' },
  { value: 'treasurer', label: 'Treasurer' },
  { value: 'moderator', label: 'Moderator' },
  { value: 'editor', label: 'Editor' },
  { value: 'member', label: 'Member (no staff role)' },
  { value: 'none', label: 'No site account' },
] as const;
export type RoleFilter = (typeof ROLE_FILTERS)[number]['value'] | 'any';

// Owner included: without it the clan's owner fell out of the staff filter and landed under members.
export const STAFF_ROLES: ReadonlySet<string> = new Set(['owner', 'admin', 'treasurer', 'moderator', 'editor']);

/** Matches on the role they hold OR the one saved for them: a pre-assigned admin is who "Admin" is asking for. */
export function matchesRole(m: Pick<RosterMember, 'userId' | 'userRole' | 'pendingRole'>, filter: RoleFilter): boolean {
  if (filter === 'any') return true;
  const live = m.userRole ?? '';
  const pending = m.pendingRole ?? '';
  if (filter === 'none') return !m.userId;
  if (filter === 'staff') return STAFF_ROLES.has(live) || STAFF_ROLES.has(pending);
  if (filter === 'member') return !!m.userId && !STAFF_ROLES.has(live) && !pending;
  return live === filter || pending === filter;
}

export function inView(m: RosterMember, view: RosterView, alts: Map<number, string>): boolean {
  switch (view) {
    case 'active':
      return !m.leftAt && !m.isGuest;
    case 'vouch':
      return !m.leftAt && m.path === 'manual';
    case 'guests':
      return !m.leftAt && !!m.isGuest;
    case 'alts':
      return !m.leftAt && alts.has(m.id);
    case 'unlinked':
      return !m.leftAt && !m.userId;
    case 'left':
      return !!m.leftAt;
    case 'all':
      return true;
  }
}

export function inGuestSub(m: Pick<RosterMember, 'userId' | 'memberAlt'>, sub: GuestSub): boolean {
  switch (sub) {
    case 'all':
      return true;
    case 'account':
      return !!m.userId;
    case 'noaccount':
      return !m.userId;
    case 'alt':
      return !!m.memberAlt;
    case 'notalt':
      return !m.memberAlt;
  }
}

export interface RosterFilters {
  view: RosterView;
  guestSub: GuestSub;
  search: string;
  /** A rank title, 'any' or 'none'. */
  rank: string;
  role: RoleFilter;
  use: 'any' | 'none' | Exclude<PluginUse, null>;
}

/** Everything but the last-played filter, so each of its options can count what it would show. */
export function filterRoster(rows: RosterMember[], f: RosterFilters, alts: Map<number, string>, now: number): RosterMember[] {
  const q = f.search.trim().toLowerCase();
  const rank = f.rank.toLowerCase();
  return rows.filter((m) => {
    if (!inView(m, f.view, alts)) return false;
    if (f.view === 'guests' && !inGuestSub(m, f.guestSub)) return false;
    // An alt is found by its main's name too: that is the name staff know.
    if (q && !m.rsn.toLowerCase().includes(q) && !(m.rank ?? '').toLowerCase().includes(q) && !(alts.get(m.id) ?? '').toLowerCase().includes(q)) return false;
    if (f.rank !== 'any') {
      const own = (m.rank ?? '').trim().toLowerCase();
      if (f.rank === 'none' ? !!own : own !== rank) return false;
    }
    if (!matchesRole(m, f.role)) return false;
    if (f.use !== 'any') {
      const use = pluginUse(m, now);
      if (f.use === 'none' ? use !== null : use !== f.use) return false;
    }
    return true;
  });
}

/**
 * Guests (and members who already left) are not on the clan list, so a cleanup never lists them: every
 * last-played option but "Anyone" counts and shows members only.
 */
export const inCleanup = (m: Pick<RosterMember, 'isGuest' | 'leftAt'>) => !m.isGuest && !m.leftAt;

export function filterInactive(rows: RosterMember[], key: InactivityKey, activity: Map<number, MemberActivity>, now: number): RosterMember[] {
  if (key === 'any') return rows;
  return rows.filter((m) => inCleanup(m) && matchesInactivity(daysSince(activity.get(m.id)?.lastPlayed.at ?? null, now), key));
}

// ── Sorting ─────────────────────────────────────────────────────────────────────────────────────

/** How each row got here. */
export const SOURCE_LABEL: Record<string, string> = {
  admin: 'Added manually',
  application: 'Applied or self-reported',
  roster: 'Clan sync',
};

export type RosterSortKey = 'rsn' | 'rank' | 'status' | 'source' | 'played' | 'plugin' | 'joined' | 'left';
export interface RosterSort {
  key: RosterSortKey;
  dir: 1 | -1;
}
export const DEFAULT_SORT: RosterSort = { key: 'rsn', dir: 1 };

/** Each sort: its name, and what each direction is called. */
export const SORTS: Record<RosterSortKey, { label: string; up: string; down: string; first: 1 | -1 }> = {
  rsn: { label: 'Name', up: 'A to Z', down: 'Z to A', first: 1 },
  rank: { label: 'Rank', up: 'Highest first', down: 'Lowest first', first: 1 },
  // Oldest first on the first click: that is the cleanup.
  played: { label: 'Last played', up: 'Longest ago first', down: 'Latest first', first: 1 },
  plugin: { label: 'Last on plugin', up: 'Longest ago first', down: 'Latest first', first: 1 },
  joined: { label: 'Joined', up: 'Oldest first', down: 'Newest first', first: -1 },
  left: { label: 'Left', up: 'Oldest first', down: 'Newest first', first: -1 },
  status: { label: 'Member or guest', up: 'Members first', down: 'Members last', first: 1 },
  source: { label: 'How they got here', up: 'A to Z', down: 'Z to A', first: 1 },
};

/** A click on a column head: that sort, then the other way round, then back to by name. */
export function nextSort(cur: RosterSort | null, key: RosterSortKey): RosterSort | null {
  const first = SORTS[key].first;
  const now = cur ?? DEFAULT_SORT;
  if (now.key !== key) return { key, dir: first };
  return now.dir === first ? { key, dir: first === 1 ? -1 : 1 } : null;
}

/**
 * Sorted copy. A row with nothing to sort by (no rank, no date) goes last both ways, except in the
 * played and plugin sorts, where never seen counts as the longest ago (lib/rosterActivity seenSortKey).
 */
export function sortRoster(rows: RosterMember[], sort: RosterSort, activity: Map<number, MemberActivity>, rankOrder: string[]): RosterMember[] {
  const seniority = new Map(rankOrder.map((r, i) => [r, i]));
  const value = (m: RosterMember): string | number | null => {
    switch (sort.key) {
      case 'rsn':
        return m.rsn.toLowerCase();
      case 'rank': {
        const k = normalizeRank(m.rank);
        // A title the ladder does not hold sits under every one it does.
        return k ? seniority.get(k) ?? rankOrder.length : null;
      }
      case 'status':
        return m.leftAt ? 3 : m.isGuest ? 2 : m.provisional ? 1 : 0;
      case 'source':
        return SOURCE_LABEL[m.source] ?? m.source;
      case 'played':
        return seenSortKey(activity.get(m.id)?.lastPlayed.at ?? null);
      case 'plugin':
        return seenSortKey(activity.get(m.id)?.lastPlugin.at ?? null);
      case 'joined':
        return joinedMs(m.joinedAt, m.ingameJoinedOn);
      case 'left':
        return stampMs(m.leftAt);
    }
  };
  return rows
    .map((m) => ({ m, v: value(m) }))
    .sort((a, b) => {
      if (a.v !== b.v) {
        if (a.v === null) return 1;
        if (b.v === null) return -1;
        return (a.v < b.v ? -1 : 1) * sort.dir;
      }
      return a.m.rsn.localeCompare(b.m.rsn);
    })
    .map((x) => x.m);
}

// ── Pages ───────────────────────────────────────────────────────────────────────────────────────

export const ROSTER_PAGE = 25;

/** The page buttons: first, last and the ones around the current page, 0 where some are left out. */
export function pageButtons(page: number, pages: number): number[] {
  const out: number[] = [];
  for (let p = 1; p <= pages; p++) {
    if (p === 1 || p === pages || Math.abs(p - page) <= 1) out.push(p);
    else if (out[out.length - 1] !== 0) out.push(0);
  }
  return out;
}

// ── The line above the table ────────────────────────────────────────────────────────────────────

/**
 * What is true of nearly every row, said once, so a row only carries what sets it apart. `rows` is
 * everyone in the view, before search and the other filters: the line must not change on each letter.
 */
export function rosterNote(rows: RosterMember[], view: RosterView, activity: Map<number, MemberActivity>, now: number): string[] {
  if (rows.length === 0) return [];
  const out: string[] = [];
  const n = rows.length;
  if (view !== 'unlinked' && view !== 'left') {
    const linked = rows.filter((m) => m.userId).length;
    out.push(linked === 0 ? 'Nobody here has an Anvil account yet.' : linked === n ? 'Everyone here has an Anvil account.' : `${linked} of ${n} ${linked === 1 ? 'has' : 'have'} an Anvil account.`);
  }
  if (view !== 'left') {
    const days = rows.map((m) => daysSince(activity.get(m.id)?.lastPlayed.at ?? null, now));
    const never = days.filter((d) => d === null).length;
    const quiet = days.filter((d) => d !== null && d >= ACTIVE_DAYS).length;
    if (never === n) out.push('Nobody has been seen playing yet, so there is no last played column.');
    else {
      if (quiet > 0) out.push(`${quiet} ${quiet === 1 ? 'has' : 'have'} not played for ${ACTIVE_DAYS} days or more.`);
      if (never > 0) out.push(`${never} ${never === 1 ? 'has' : 'have'} never been seen playing: last played is blank.`);
    }
  }
  const synced = rows.filter((m) => m.source === 'roster').length;
  if (synced === n) out.push(n === 1 ? 'They came from the clan sync.' : 'All of them came from the clan sync.');
  else if (synced > 0) out.push('They came from the clan sync unless the row says otherwise.');
  return out;
}

/** Has anybody in the view been seen playing? Without one, a last played column is a column of blanks. */
export function anySeen(rows: RosterMember[], activity: Map<number, MemberActivity>): boolean {
  return rows.some((m) => activity.get(m.id)?.lastPlayed.at != null);
}

// ── What a row may do ───────────────────────────────────────────────────────────────────────────

export type RowAction =
  | 'rename'
  | 'role'
  | 'promote'
  | 'demote'
  | 'remove'
  | 'rejoin'
  | 'report-owner'
  | 'report-rename'
  | 'report-merge'
  | 'report-other'
  | 'ban'
  | 'unban';

/**
 * The actions on one row, in menu order. The routes check all of this again; this only decides what is
 * worth offering. Moderators (and the clan's treasurer) do roster work; roles and bans are an admin's.
 */
export function rowActions(m: Pick<RosterMember, 'userId' | 'isGuest' | 'leftAt' | 'userBanned'>, isAdmin: boolean): RowAction[] {
  if (m.leftAt) return ['rejoin', ...(isAdmin && m.userId && m.userBanned ? (['unban'] as const) : [])];
  return [
    // A character somebody has linked is theirs in every clan, so renaming it is Anvil's.
    ...(m.userId ? [] : (['rename'] as const)),
    ...(isAdmin ? (['role'] as const) : []),
    m.isGuest ? 'promote' : 'demote',
    'remove',
    // Only a linked character can have a wrong owner, and only a linked one needs Anvil to rename it.
    ...(m.userId ? (['report-owner', 'report-rename'] as const) : []),
    'report-merge',
    'report-other',
    ...(isAdmin && m.userId ? ([m.userBanned ? 'unban' : 'ban'] as const) : []),
  ];
}

// ── Several rows at once (POST /api/admin/clan/bulk) ────────────────────────────────────────────

export type BulkAction = 'demote' | 'promote' | 'remove' | 'ban' | 'set-role' | 'rejoin' | 'unban';

/**
 * What the ticked rows can have done to them: an action is offered when it would change at least one.
 * A moderator gets the two the route allows a moderator (its MODERATOR_ACTIONS).
 */
export function bulkActions(rows: Pick<RosterMember, 'isGuest' | 'leftAt' | 'userBanned' | 'playerId'>[], isAdmin: boolean): BulkAction[] {
  const here = rows.filter((m) => !m.leftAt);
  const out: BulkAction[] = [];
  if (isAdmin && here.some((m) => !m.isGuest)) out.push('demote');
  if (isAdmin && here.some((m) => m.isGuest)) out.push('promote');
  if (here.length > 0) out.push('remove');
  if (isAdmin && rows.some((m) => m.playerId != null && !m.userBanned)) out.push('ban');
  if (isAdmin && rows.length > 0) out.push('set-role');
  if (rows.some((m) => m.leftAt)) out.push('rejoin');
  if (isAdmin && rows.some((m) => m.userBanned)) out.push('unban');
  return out;
}

/** The most the route takes at once (its MAX_IDS). */
export const BULK_MAX = 500;

export function batches<T>(list: T[], size = BULK_MAX): T[][] {
  const out: T[][] = [];
  for (let i = 0; i < list.length; i += size) out.push(list.slice(i, i + size));
  return out;
}

export interface BulkRow {
  id: number;
  rsn: string;
}
export interface BulkResult {
  applied: number;
  /** Roles given at once, rather than saved until the person verifies. */
  appliedNow: number;
  /** Rows the route refused, each with why. */
  skipped: { id: number; rsn: string; reason: string }[];
}

/**
 * One result for everything that was ticked. `sent` pairs each batch with its answer; an answer of a
 * string is a batch that failed whole, so every row in it is reported with that reason. A row the route
 * neither found nor answered for shows up as such, never as done.
 */
export function mergeBulk(sent: { rows: BulkRow[]; answer: (Partial<BulkResult> & { applied: number }) | string }[]): BulkResult {
  const out: BulkResult = { applied: 0, appliedNow: 0, skipped: [] };
  for (const { rows, answer } of sent) {
    if (typeof answer === 'string') {
      out.skipped.push(...rows.map((r) => ({ id: r.id, rsn: r.rsn, reason: answer })));
      continue;
    }
    const skipped = answer.skipped ?? [];
    out.applied += answer.applied;
    out.appliedNow += answer.appliedNow ?? 0;
    out.skipped.push(...skipped);
  }
  return out;
}

const DONE: Record<BulkAction, string> = {
  demote: 'made guests',
  promote: 'made members',
  remove: 'removed from the roster',
  ban: 'banned from this clan',
  'set-role': 'saved',
  rejoin: 're-added to the roster',
  unban: 'unbanned',
};
const DONE_ONE: Partial<Record<BulkAction, string>> = { demote: 'made a guest', promote: 'made a member' };

/** "3 removed from the roster. 2 were not changed:" (the rows and reasons are listed under it). */
export function bulkResultText(action: BulkAction, r: BulkResult, total: number, role: PendingRole | null = null): string {
  const n = r.applied;
  if (n === 0 && r.skipped.length === total) return 'Nothing was changed:';
  let text: string;
  if (action === 'set-role') {
    if (role === null) text = `Saved role cleared for ${n}.`;
    else {
      const later = n - r.appliedNow;
      text = n === 0 ? 'No roles were set.' : [r.appliedNow ? `${r.appliedNow} got the role now.` : '', later ? `${later} will get it once they sign in and are checked, unless they hold a higher one.` : ''].filter(Boolean).join(' ');
    }
  } else text = n === 0 ? 'Nobody was changed.' : `${n} ${n === 1 ? DONE_ONE[action] ?? DONE[action] : DONE[action]}.`;
  const refused = r.skipped.length;
  if (refused) text += ` ${refused} of ${total} ${refused === 1 ? 'was' : 'were'} not changed:`;
  // Ticked rows the route no longer found: said, not swallowed.
  const lost = total - n - refused;
  if (lost > 0) text += `${refused ? ' Also,' : ''} ${lost} ${lost === 1 ? 'is' : 'are'} no longer on this list.`;
  return text;
}
