// Goals boards: the pure rules (the database half is lib/goalBoards).
//
// A goals board is one RS character's own list of goals: "1500 total", "Infernal cape", "Elite CAs",
// kept forever or finished by a date. Each is an ordinary points-scored event, so every tile kind,
// world-mode filter and tracker works on it unchanged, hosted by a HIDDEN clan row of kind 'goals'
// that belongs to the CHARACTER (clans.goals_account_id), not to a login. Whoever has the character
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

/**
 * Admin pages a goals host has: a board's tiles and settings. Everything else (dashboard, people,
 * Discord, plan, co-hosts) belongs to clans and goes to the board's own page instead.
 */
export function goalsAllowsAdminPath(pathname: string): boolean {
  const parts = pathname.split('/').filter(Boolean); // admin, events, <id>, <tab>
  if (parts[0] !== 'admin' || parts[1] !== 'events' || !/^\d+$/.test(parts[2] ?? '')) return false;
  // The advanced tile editor and the stream overlay; everything else is on the goals page itself.
  return parts[3] === 'tiles' || (parts[3] === 'settings' && parts[4] === 'stream');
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

/** "No end date", "Ends 12 Mar 2027", "Ended 12 Mar 2027". */
export function goalDeadlineText(endDate: string | null, forceEndedAt: string | null, nowMs = Date.now()): string {
  const fmt = (iso: string) => new Date(iso).toLocaleDateString('en-GB', { day: 'numeric', month: 'short', year: 'numeric', timeZone: 'UTC' });
  if (forceEndedAt) return `Ended ${fmt(forceEndedAt)}`;
  if (!endDate) return 'No end date';
  return Date.parse(endDate) <= nowMs ? `Ended ${fmt(endDate)}` : `Ends ${fmt(endDate)}`;
}
