// A repeating Skill / Boss of the Week: what the next one is. Pure — tests/weekly-repeat.test.ts.
//
// A repeating competition starts its successor the moment it ends: same kind, same length, the next
// skill or boss in its rotation (or the same one when there is no rotation). If the cron was down
// across one or more whole weeks, the successor starts in the window that contains now, rather than
// in the past where it would be born already finished.

import { EFFICIENCY_METRICS, weeklyMetricParts } from '@/lib/constants';

export interface RepeatConfig {
  /** The metrics to cycle through, in order. Null or empty = repeat the same one every time. */
  rotation: string[] | null;
}

export function parseRepeat(raw: string | null | undefined): RepeatConfig | null {
  if (!raw) return null;
  try {
    const v = JSON.parse(raw);
    if (!v || typeof v !== 'object') return null;
    const rotation = Array.isArray(v.rotation) ? v.rotation.filter((m: unknown) => typeof m === 'string' && m) : null;
    return { rotation: rotation && rotation.length > 0 ? rotation : null };
  } catch {
    return null;
  }
}

/** How many skills or bosses a default title names before it says "+ N more". */
const TITLE_NAMES = 3;

/**
 * 'SOTW: Agility' — what a competition calls itself when nobody renamed it. Several added together
 * read 'BOTW: Vorkath + Zulrah'; past three the rest are counted, not listed, so the name still
 * fits a card and a Discord embed title.
 */
export function defaultWeeklyTitle(type: string, metric: string): string {
  // A hunt's metric is already its targets in words (lib/itemHunt huntTargetsLabel).
  if (type === 'hunt') return `Item hunt: ${metric}`;
  const parts = type === 'skill' || type === 'boss' ? weeklyMetricParts(type, metric) : [];
  const label =
    type === 'skill' || type === 'boss'
      ? parts.length > TITLE_NAMES
        ? `${parts.slice(0, TITLE_NAMES).join(' + ')} + ${parts.length - TITLE_NAMES} more`
        : parts.join(' + ') || metric
      : EFFICIENCY_METRICS.find((m) => m.key === metric)?.label ?? metric.toUpperCase();
  return `${type === 'boss' ? 'BOTW' : type === 'efficiency' ? 'Efficiency' : 'SOTW'}: ${label}`;
}

export function nextMetric(current: string, cfg: RepeatConfig): string {
  const r = cfg.rotation;
  if (!r || r.length === 0) return current;
  const i = r.indexOf(current);
  return r[(i + 1) % r.length];
}

export function nextWindow(prev: { startDate: string; endDate: string }, now: number): { startDate: string; endDate: string } {
  const start = Date.parse(prev.startDate);
  const end = Date.parse(prev.endDate);
  const length = Math.max(3_600_000, end - start); // never a zero-length competition
  let s = end;
  while (s + length <= now) s += length;
  return { startDate: new Date(s).toISOString(), endDate: new Date(s + length).toISOString() };
}

/** "every day", "every week", "every 3 days", "every 12 hours": how often a repeating run of this length comes round. */
export function repeatEvery(startDate: string, endDate: string): string {
  const hours = Math.max(1, Math.round((Date.parse(endDate) - Date.parse(startDate)) / 3_600_000));
  if (!Number.isFinite(hours)) return 'each time';
  const of = (n: number, word: string) => (n === 1 ? `every ${word}` : `every ${n} ${word}s`);
  // A clock change makes a week 167 or 169 hours.
  const days = Math.round(hours / 24);
  if (days >= 1 && Math.abs(hours - days * 24) <= 1) return days % 7 === 0 ? of(days / 7, 'week') : of(days, 'day');
  return of(hours, 'hour');
}

/** Runs in a row with nobody on the board before a repeating competition stops itself. */
export const QUIET_RUNS = 3;
export const REPEAT_STOPPED_NOTICE_KIND = 'weekly-repeat-stopped';

/** The dates of a copy made by hand: the same length and time of day, starting at least twelve hours from now. */
export function againWindow(prev: { startDate: string; endDate: string }, now: number): { startDate: string; endDate: string } {
  const start = Date.parse(prev.startDate);
  const length = Math.max(3_600_000, Date.parse(prev.endDate) - start);
  const DAY = 86_400_000;
  const days = Math.max(0, Math.ceil((now + DAY / 2 - start) / DAY));
  const s = start + days * DAY;
  return { startDate: new Date(s).toISOString(), endDate: new Date(s + length).toISOString() };
}

// ── The successor marker ─────────────────────────────────────────────────────────────────────
//
// `weekly_repeat_next:<id>` holds the successor's id once it exists. While the roll is making it,
// the row holds a CLAIM instead, written before the competition is inserted — so two overlapping
// cron ticks cannot both make one. A claim that never turned into an id (the process died in the
// few statements between) is taken over after CLAIM_STALE_MS rather than ending the series.

const CLAIM_PREFIX = 'claim:';
export const CLAIM_STALE_MS = 10 * 60 * 1000;

/** The marker value a roll writes to take the successor slot. */
export function successorClaim(now: number): string {
  return `${CLAIM_PREFIX}${now}`;
}

/**
 * What the marker says: 'free' (make the successor), 'taken' (it exists, or another roll is making
 * it right now), or 'stale' (a roll claimed it and never finished: take it over).
 */
export function successorMarkerState(value: string | null | undefined, now: number): 'free' | 'taken' | 'stale' {
  if (!value) return 'free';
  if (!value.startsWith(CLAIM_PREFIX)) return 'taken';
  const at = Number(value.slice(CLAIM_PREFIX.length));
  if (!Number.isFinite(at)) return 'stale';
  return now - at > CLAIM_STALE_MS ? 'stale' : 'taken';
}
