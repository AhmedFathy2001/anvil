// Lab-session rules the browser needs too (lib/lab is server-only).

/** How long an ended session is kept for a look back before the sweep deletes it. */
export const LAB_KEEP_DAYS = 7;

/** The lab clan's address. Reserved in lib/clanNames so nobody can found a clan there. Lives here,
 * not in lib/lab, so light readers (the clan switcher) can name it without importing the lab. */
export const LAB_CLAN_SLUG = 'anvil-lab';

/**
 * The Supporter lab's test clanmates (lib/labSupporter) have logins whose Discord id starts with
 * this, which no real Discord id can. Anything counting real people leaves them out by it.
 */
export const LAB_DUMMY_LOGIN = 'lab-dummy-';

/**
 * On a lab board `frozenAt` is NOT a sub-out. The lab pins each participant's stat readings with the
 * bench mechanism (lib/labStats, lib/labTileControls: frozenAt + frozenStats) so the hiscores sweep
 * leaves them alone — so the participant who is actually playing (pushing stats) is exactly the one
 * who gets frozen. Display surfaces read frozenAt as "Subbed out", so strip it from rows before they
 * reach a page on a lab board. Scoring code keeps reading the raw rows; this is for display only.
 * Off a lab board the rows come back untouched (there frozenAt is only ever a real bench/sub-out).
 */
export function withoutLabPins<T extends { frozenAt?: string | null }>(rows: T[], isLab: boolean): T[] {
  if (!isLab) return rows;
  return rows.map((r) => (r.frozenAt ? { ...r, frozenAt: null } : r));
}

// ---- Session times ---------------------------------------------------------------------------
// Pure, so the create form, the session controls and the server share one set of rules.

/** The longest a session runs: a week. Capped so a forgotten session cannot hold the plugin's active board for long. */
export const MAX_LAB_HOURS = 7 * 24;
/** How far ahead a session may be set to start. */
export const MAX_LAB_START_AHEAD_HOURS = 7 * 24;
/** "Start now" stamps the start a minute back, so the plugin's "has it started" never races the first poll. */
export const LAB_START_LEAD_MS = 60_000;

const HOUR_MS = 3_600_000;

export type LabStartChoice = 'now' | '30m' | '1h' | 'custom';

export const LAB_START_CHOICES: { value: LabStartChoice; label: string }[] = [
  { value: 'now', label: 'Now' },
  { value: '30m', label: 'In 30 minutes' },
  { value: '1h', label: 'In 1 hour' },
  { value: 'custom', label: 'At a set time' },
];

/**
 * When a new session starts and ends. `hours` is clamped to 15 minutes .. MAX_LAB_HOURS. A start in
 * the past counts as now; a custom start must parse and be at most MAX_LAB_START_AHEAD_HOURS away.
 */
export function labCreateWindow(input: {
  hours: number;
  start?: LabStartChoice;
  customStart?: string | null;
  nowMs: number;
}): { startMs: number; endMs: number } | { error: string } {
  const hours = Math.min(Math.max(Number.isFinite(input.hours) ? input.hours : 2, 0.25), MAX_LAB_HOURS);
  const now = input.nowMs;
  let startMs: number;
  switch (input.start ?? 'now') {
    case '30m':
      startMs = now + 30 * 60_000;
      break;
    case '1h':
      startMs = now + HOUR_MS;
      break;
    case 'custom': {
      const t = Date.parse(input.customStart ?? '');
      if (!Number.isFinite(t)) return { error: 'Pick a start time.' };
      if (t > now + MAX_LAB_START_AHEAD_HOURS * HOUR_MS) return { error: `A session can start at most ${MAX_LAB_START_AHEAD_HOURS / 24} days ahead.` };
      startMs = Math.max(t, now - LAB_START_LEAD_MS);
      break;
    }
    default:
      startMs = now - LAB_START_LEAD_MS;
  }
  // A start that is due within the lead counts as now: stamped a minute back like "Now".
  if (startMs <= now) startMs = now - LAB_START_LEAD_MS;
  return { startMs, endMs: Math.max(startMs, now) + hours * HOUR_MS };
}

/** The session-page time controls. */
export type LabTimingAction = 'end-in-hour' | 'extend-day' | 'start-now';

export const LAB_TIMING_HELP: Record<LabTimingAction, string> = {
  'end-in-hour': 'Sets the end to one hour from now. Starts the session now if it has not started, and reopens it if it has ended.',
  'extend-day': `Moves the end 24 hours later (from now if it has already ended). A session runs at most ${MAX_LAB_HOURS / 24} days from its start or from now.`,
  'start-now': 'Starts the session now instead of at its set time. The end time stays.',
};

type LabTimes = { startDate: string | null; endDate: string | null; forceEndedAt: string | null };

/** Has this session started at `nowMs`? (A session with no start date counts as started.) */
export function labStarted(e: { startDate: string | null }, nowMs: number): boolean {
  const start = Date.parse(e.startDate ?? '');
  return !Number.isFinite(start) || start <= nowMs;
}

/**
 * The new start and end for a time control, as ISO strings, or an error. The end never passes
 * MAX_LAB_HOURS from the later of the start and now. Every action clears a hand-ended session
 * (the caller clears forceEndedAt).
 */
export function labRetime(
  action: LabTimingAction,
  e: LabTimes,
  nowMs: number,
): { startDate: string; endDate: string } | { error: string } {
  const start = Date.parse(e.startDate ?? '');
  const end = Date.parse(e.endDate ?? '');
  const started = labStarted(e, nowMs);
  const nowStart = nowMs - LAB_START_LEAD_MS;
  const iso = (ms: number) => new Date(ms).toISOString();
  const keepStart = Number.isFinite(start) ? start : nowStart;
  if (action === 'start-now') {
    if (started) return { error: 'This session has already started.' };
    const cap = nowMs + MAX_LAB_HOURS * HOUR_MS;
    const nextEnd = Number.isFinite(end) && end > nowMs ? Math.min(end, cap) : nowMs + 2 * HOUR_MS;
    return { startDate: iso(nowStart), endDate: iso(nextEnd) };
  }
  if (action === 'end-in-hour') {
    return { startDate: iso(started ? keepStart : nowStart), endDate: iso(nowMs + HOUR_MS) };
  }
  // extend-day: 24 hours past the current end, or past now when it has ended (or never had one).
  const running = !e.forceEndedAt && Number.isFinite(end) && end > nowMs;
  const base = running ? end : nowMs;
  const cap = Math.max(keepStart, nowMs) + MAX_LAB_HOURS * HOUR_MS;
  return { startDate: iso(keepStart), endDate: iso(Math.min(base + 24 * HOUR_MS, cap)) };
}
