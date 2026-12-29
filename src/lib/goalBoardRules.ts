// Goals boards: the pure rules (the database half is lib/goalBoards).
//
// A goals board is one RS character's own list of goals: "1500 total", "Infernal cape", "Elite CAs",
// kept forever or finished by a date. Each is an ordinary points-scored event, so every tile kind,
// world-mode filter and tracker works on it unchanged, hosted by a HIDDEN hosts row of kind 'goals'
// that belongs to the CHARACTER (goals_hosts.account_id), not to a login. Whoever has the character
// verified owns its boards; that is what lets staff prepare a board for a creator and have it become
// theirs the moment they verify, with no claim link anyone else could use first.
//
// Pure: tests run it without a database.

import type { FeatureKey } from '@/lib/features';
import { FRIENDS_FEATURES_OFF } from '@/lib/friendEventRules';

export const GOALS_KIND = 'goals';

export function isGoalsHost(clan: { kind?: string | null } | null | undefined): boolean {
  return clan?.kind === GOALS_KIND;
}

/** How many goals boards one character may keep. Generous: they cost one event row each. */
export const MAX_GOAL_BOARDS = 20;
/** How many goals one board may hold. */
export const MAX_GOALS_PER_BOARD = 60;

export const GOAL_BOARD_NAME_MAX = 60;

/** A board's name as typed: trimmed, one line, not empty, within the cap. */
export function checkGoalBoardName(raw: unknown): { ok: true; value: string } | { ok: false; error: string } {
  if (typeof raw !== 'string') return { ok: false, error: 'Give the board a name.' };
  const value = raw.replace(/\s+/g, ' ').trim();
  if (!value) return { ok: false, error: 'Give the board a name.' };
  if (value.length > GOAL_BOARD_NAME_MAX) return { ok: false, error: `Keep the name under ${GOAL_BOARD_NAME_MAX} characters.` };
  return { ok: true, value };
}

/**
 * A deadline as typed ('YYYY-MM-DD', the end of that day UTC), or null for none. Must be in the
 * future: a goals board can't be made already over.
 */
export function checkGoalDeadline(raw: unknown, nowMs = Date.now()): { ok: true; value: string | null } | { ok: false; error: string } {
  if (raw == null || raw === '') return { ok: true, value: null };
  if (typeof raw !== 'string' || !/^\d{4}-\d{2}-\d{2}$/.test(raw)) return { ok: false, error: 'Pick a date for the deadline.' };
  const end = Date.parse(`${raw}T23:59:59.000Z`);
  if (!Number.isFinite(end)) return { ok: false, error: 'Pick a date for the deadline.' };
  if (end <= nowMs) return { ok: false, error: 'The deadline has to be in the future.' };
  return { ok: true, value: new Date(end).toISOString() };
}

/** The slug of a character's goals host: never shown, only unique. */
export function goalsHostSlug(rand: string): string {
  return `g-${rand}`;
}

/** A goals host's name, for the few places a clan name still shows (audit lines, the admin header). */
export function goalsHostName(rsn: string): string {
  return `${rsn}’s goals`.slice(0, 60);
}

/** The board's own page, on the apex. */
export function goalBoardPath(eventId: number): string {
  return `/goals/${eventId}`;
}

/** Everything a goals host has off: friends hosts' list, plus sign-up machinery a one-player board never uses. */
export const GOALS_FEATURES_OFF: readonly FeatureKey[] = [...FRIENDS_FEATURES_OFF];

export interface GoalOwnerFacts {
  /** The character's player id (accounts.player_id). */
  accountPlayerId: number;
  /** Set once someone proved the character is theirs. */
  claimedAt: string | null;
}

/** May this person manage the character's goals boards? The verified owner, or platform staff. */
export function mayManageGoals(viewer: { playerId: number | null; isPlatformStaff: boolean } | null, owner: GoalOwnerFacts): boolean {
  if (!viewer) return false;
  if (viewer.isPlatformStaff) return true;
  return owner.claimedAt != null && viewer.playerId != null && viewer.playerId === owner.accountPlayerId;
}

/**
 * May this person show the board on Anvil, or stop showing it (lib/goalListing)? Putting somebody's
 * board in front of everyone is their call alone, so staff can't for a claimed character; they can
 * for one nobody has claimed (a creator's prepared board). Anyone who manages it may take it down.
 */
export function mayListBoard(on: boolean, viewer: { playerId: number | null; isPlatformStaff: boolean } | null, owner: GoalOwnerFacts): boolean {
  if (!on) return mayManageGoals(viewer, owner);
  if (!viewer) return false;
  return owner.claimedAt != null ? viewer.playerId != null && viewer.playerId === owner.accountPlayerId : viewer.isPlatformStaff;
}

// ── One goal's line on the page ──────────────────────────────────────────────────────────────────

export interface GoalLineInput {
  tileType: string | null;
  /** The stat tile's unit (lib/tileKinds statUnit): 'XP', 'KC', or '' for a level goal. Null for other kinds. */
  statUnit: string | null;
  current: number;
  goal: number;
  done: boolean;
}

/** How far along a goal is, 0–100, whole numbers; 100 only when it is done. */
export function goalPercent(g: Pick<GoalLineInput, 'current' | 'goal' | 'done'>): number {
  if (g.done) return 100;
  if (g.goal <= 0) return 0;
  return Math.min(99, Math.floor((Math.max(0, g.current) / g.goal) * 100));
}

function gp(n: number): string {
  if (n >= 1_000_000_000) return `${+(n / 1_000_000_000).toFixed(n >= 10_000_000_000 ? 0 : 1)}b`;
  if (n >= 1_000_000) return `${+(n / 1_000_000).toFixed(n >= 10_000_000 ? 0 : 1)}m`;
  if (n >= 1_000) return `${Math.round(n / 1_000)}k`;
  return String(Math.round(n));
}

/**
 * The words beside a goal's bar: "1,382 / 1,500", "4.2m / 10m gp", "Done", or "" for a one-off goal
 * not reached yet (an Infernal cape is had or not; "0 / 1" says nothing).
 */
export function goalProgressText(g: GoalLineInput): string {
  if (g.done) return 'Done';
  if (g.goal <= 1) return '';
  const value = g.tileType === 'value' || g.tileType === 'valuetotal';
  if (value) return `${gp(g.current)} / ${gp(g.goal)} gp`;
  const unit = g.statUnit ? ` ${g.statUnit}` : '';
  return `${Math.max(0, g.current).toLocaleString('en-US')} / ${g.goal.toLocaleString('en-US')}${unit}`;
}

/**
 * The date under a finished goal: '3 Dec' this year, '3 Dec 2025' before it. Takes the database's
 * 'YYYY-MM-DD HH:MM:SS' (UTC) or an ISO string; null when it has none.
 */
export function goalDoneOn(at: string | null | undefined, nowMs = Date.now()): string | null {
  if (!at) return null;
  const ms = Date.parse(/^\d{4}-\d{2}-\d{2} /.test(at) ? at.replace(' ', 'T') + 'Z' : at);
  if (!Number.isFinite(ms)) return null;
  const sameYear = new Date(ms).getUTCFullYear() === new Date(nowMs).getUTCFullYear();
  return new Date(ms).toLocaleDateString('en-GB', { day: 'numeric', month: 'short', ...(sameYear ? {} : { year: 'numeric' }), timeZone: 'UTC' });
}

/** A goal's own date under its tile: 'By 20 Dec', 'Was due 20 Dec' once passed; null without one. */
export function goalDueText(due: string | null | undefined, nowMs = Date.now()): string | null {
  if (!due || !/^\d{4}-\d{2}-\d{2}$/.test(due)) return null;
  const ms = Date.parse(`${due}T00:00:00Z`);
  if (!Number.isFinite(ms)) return null;
  const sameYear = new Date(ms).getUTCFullYear() === new Date(nowMs).getUTCFullYear();
  const day = new Date(ms).toLocaleDateString('en-GB', { day: 'numeric', month: 'short', ...(sameYear ? {} : { year: 'numeric' }), timeZone: 'UTC' });
  // Due through the whole of that day.
  return ms + 86_400_000 <= nowMs ? `Was due ${day}` : `By ${day}`;
}

/** In words, what counts toward a goal: the line the edit form shows above its fields. */
export function goalTracksText(
  t: { tileType: string | null; trackedStat: string | null; statType?: string | null },
  items: { name: string }[] | null,
  match: 'any' | 'all' = 'any',
): string {
  const kind = t.tileType ?? 'standard';
  if (kind === 'standard') {
    if (!t.trackedStat) return 'You tick this one off yourself: nothing in the game tracks it.';
    if (t.trackedStat.startsWith('level:')) {
      const skill = t.trackedStat.slice(6);
      return skill === 'overall' ? 'Tracked from the game: your total level.' : `Tracked from the game: your ${skill.charAt(0).toUpperCase()}${skill.slice(1)} level.`;
    }
    return t.statType === 'boss' ? 'Tracked from the game: your kill count.' : 'Tracked from the game.';
  }
  if (kind === 'drop') {
    const names = (items ?? []).map((i) => i.name);
    if (names.length === 0) return 'Tracked from the game: counts the items you picked.';
    const joiner = match === 'all' ? 'and' : 'or';
    const list = names.length === 1 ? names[0] : `${names.slice(0, -1).join(', ')} ${joiner} ${names[names.length - 1]}`;
    return match === 'all' && names.length > 1 ? `Tracked from the game: done once you have every one of ${list}.` : `Tracked from the game: counts when you get ${list}.`;
  }
  const words: Record<string, string> = {
    ca: 'your combat achievements',
    clog: 'your collection log',
    raid: 'your raid completions',
    pvp: 'your PvP kills',
    valuetotal: 'the loot from your PKs',
    value: 'your bank value',
  };
  return words[kind] ? `Tracked from the game: ${words[kind]}.` : 'Tracked from the game.';
}

/** "No end date", "Ends 12 Mar 2027", "Ended 12 Mar 2027". */
export function goalDeadlineText(endDate: string | null, forceEndedAt: string | null, nowMs = Date.now()): string {
  const fmt = (iso: string) => new Date(iso).toLocaleDateString('en-GB', { day: 'numeric', month: 'short', year: 'numeric', timeZone: 'UTC' });
  if (forceEndedAt) return `Ended ${fmt(forceEndedAt)}`;
  if (!endDate) return 'No end date';
  return Date.parse(endDate) <= nowMs ? `Ended ${fmt(endDate)}` : `Ends ${fmt(endDate)}`;
}
