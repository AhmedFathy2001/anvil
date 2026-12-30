import { parseStamp } from '@/lib/dbTime';
import { parseEventRules, type EventRules } from '@/lib/eventRules';
import { gameModeOf } from '@/lib/gameModes/rules';

/**
 * WHAT "CAN CHANGE EVENT SETTINGS" COVERS. Given for every event (clan_staff.can_edit_settings), for
 * one (event_editors 'settings') or to a co-host's staff (event_cohosts.staff_can_edit_settings); who
 * holds it on an event is lib/auth verifyEventSettings. Admins are not narrowed by any of this.
 *
 * Theirs: the name and look, dates, sign-ups, teams, rules, chat and how the board plays.
 * An admin's still: fees and prizes, co-hosts, staff jobs, the event's type and size, starting, ending
 * or deleting it. An allowlist, so a field added to the event later stays an admin's until listed.
 */
const LOOK_FIELDS = ['name', 'iconUrl', 'bannerUrl', 'bannerPosition'];
const FIELDS: ReadonlySet<string> = new Set([
  ...LOOK_FIELDS,
  'startDate', 'endDate', 'tilesRevealed', 'tilesRevealAt', 'rules',
  'signupsEnabled', 'signupsAutoApprove', 'signupOpensAt', 'signupDeadline', 'captainSelectionDeadline',
  'teamPlacement', 'teamCount', 'teamCap', 'maxAccountsPerPerson', 'accountSlotMode',
]);

const RACE_RULES: readonly (keyof EventRules)[] = ['raceBank', 'raceRoad', 'raceHideAhead', 'raceEase', 'raceLifelines'];
/** Not here: missions (planned beside the tiles), the month-end award (hands out a Discord role), and `challenge` (the type). */
const RULES: ReadonlySet<string> = new Set<keyof EventRules>([
  'revealPolicy', 'revealIntervalMinutes', 'revealBatchSize', 'revealWindowSize', 'revealOrder',
  'firstBonus', 'decay', 'lockout', 'tierBonus', 'tierBonusOff', 'standings', 'worldModes', 'mainGameOff',
  'battleship', 'territory', 'elimination', 'snakes', 'regionUnlocks',
  'balanceMode', 'balanceSpreadCapPct', 'pickSeconds', 'teamChoice', 'captainInvites', 'signupFields',
  'startProof', 'rulesAtStart', 'sharingChecks', 'chatTag', 'teamChatsPrivate',
  ...RACE_RULES,
]);

const DATES = ['startDate', 'endDate', 'tilesRevealAt', 'signupOpensAt', 'signupDeadline', 'captainSelectionDeadline'] as const;

export interface SettingsTarget {
  startDate: string | null;
  endDate: string | null;
  forceEndedAt: string | null;
  rules: string | null;
}

/** Over: from then on the settings are an admin's, bar the look. */
export function settingsClosed(event: Pick<SettingsTarget, 'endDate' | 'forceEndedAt'>, nowMs: number): boolean {
  return !!event.forceEndedAt || (parseStamp(event.endDate) ?? Infinity) <= nowMs;
}

export type SettingsVerdict = { ok: true; body: Record<string, unknown> } | { ok: false; error: string };

const no = (error: string): SettingsVerdict => ({ ok: false, error });

/**
 * A change to an event (PATCH api/events/[eventId]) from somebody who holds the settings and is not an
 * admin: the change to make, or why not. Dates sent back unchanged are dropped, since the form sends both.
 */
export function settingsChangeFor(raw: unknown, event: SettingsTarget, nowMs: number): SettingsVerdict {
  if (!raw || typeof raw !== 'object' || Array.isArray(raw)) return no('Nothing to change.');
  const body = { ...(raw as Record<string, unknown>) };
  // Start, end, resume, unlock, change type, resize.
  if ('action' in body) return no('Only an admin can start or end an event, or change its type or size.');
  // Only ever skips the checks before a start, which is not theirs to make.
  delete body.force;
  for (const key of Object.keys(body)) if (!FIELDS.has(key)) return no('Only an admin can change that.');

  const at = (v: unknown) => (typeof v === 'string' ? parseStamp(v) : null);
  const past = (v: unknown) => (at(v) ?? Infinity) <= nowMs;
  // What is saved is the very instant checked below: a date this can't read is refused, never passed on.
  for (const key of DATES) {
    if (!(key in body) || body[key] === null) continue;
    const ms = at(body[key]);
    const iso = ms === null ? '' : new Date(ms).toISOString();
    // Stored dates are compared as text, and a year past 9999 ("+010000-…") sorts before every other.
    if (!/^\d{4}-/.test(iso)) return no('That date is not valid.');
    body[key] = iso;
  }
  for (const key of ['startDate', 'endDate'] as const) {
    if (key in body && at(body[key]) === at(event[key]) && (body[key] === null) === (event[key] === null)) delete body[key];
  }

  const started = past(event.startDate);
  if (settingsClosed(event, nowMs)) {
    if (Object.keys(body).some((k) => !LOOK_FIELDS.includes(k))) return no('This event is over. Only an admin can change how it was set up.');
  }
  if ('startDate' in body) {
    if (started) return no('It has started. Only an admin can move the start now.');
    if (past(body.startDate)) return no('That start is already here, and only an admin can start the event. Pick a later time.');
  }
  if (past(body.endDate)) return no('That end is already past, and only an admin can end the event. Pick a later time.');
  if ('tilesRevealed' in body && !body.tilesRevealed && started) return no('It has started, so the tiles stay visible.');

  if ('rules' in body) {
    const patch = body.rules;
    if (!patch || typeof patch !== 'object' || Array.isArray(patch)) return no('Only an admin can change that.');
    const keys = Object.keys(patch);
    if (keys.some((k) => !RULES.has(k))) return no('Only an admin can change that.');
    if (started && keys.some((k) => (RACE_RULES as readonly string[]).includes(k))) return no('Only an admin can change the race rules once it has started.');
    // A game mode is the event's type: its rules are theirs to set, turning one on or off is not.
    const mode = gameModeOf(parseEventRules(event.rules));
    for (const key of ['battleship', 'territory', 'elimination', 'snakes'] as const) {
      if (!(key in patch)) continue;
      const value = (patch as Record<string, unknown>)[key];
      if (value === undefined) continue;
      if (key !== mode || value === null || typeof value !== 'object') return no('Only an admin can change the type of an event.');
    }
  }
  return { ok: true, body };
}
