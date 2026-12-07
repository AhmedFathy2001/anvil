// The start line at the start: the pure half of lib/startLine.
//
// A bingo player's start line (event_participants.stats_snapshot) used to be taken by the first sweep
// to reach them AFTER the start: median 21s, worst 5m32s on a real event. It was max(a hiscores read
// taken then, the plugin's live overlay as it stood then), so
//   (a) XP the plugin pushed between the start and that capture went into the line and never counted;
//   (b) the read itself was taken after the start, and could already carry play after it.
//
// Now, for everybody on a team at the start:
//   - a hiscores read is taken in the minutes BEFORE the start (or an existing one reused), so it can
//     never hold play after it;
//   - the plugin overlay is taken AS IT STOOD AT THE START, off the per-key "last rose" times the
//     ingest stamps (liveStatKeyTimes) — not as it stands whenever a tick gets round to it;
//   - start line = per key max(that read, that overlay).
// Somebody with no usable pre-start read (hiscores down, private, a 404) starts from the plugin's
// numbers at the start when it has any (a partial line, its gaps filled by the first read), and is
// otherwise left to the sweep, exactly as before. Late joiners are lib/startingStats' and are never touched here.
//
// No database here, so the rules are tested directly (tests/start-line.test.ts).

import type { HiscoresSnapshot } from '@/lib/hiscores';
import { baselineWithOverlay, completePartialBaseline, needsBaselineRecapture } from '@/lib/statTracking';
import { parseStamp } from '@/lib/dbTime';
import { startBaselineFromLiveStats } from '@/lib/liveSnapshot';

/** Pre-start reads begin this long before the start. */
export const PRESTART_LEAD_MS = 10 * 60_000;
/**
 * A read older than this at the start is not used. Somebody without the plugin who logs out between
 * an old read and the whistle would have that session counted; the plugin overlay covers everybody
 * else. Wider than the lead so a read the sweep took anyway just before the window is reused.
 */
export const PRESTART_MAX_AGE_MS = 15 * 60_000;
/** Pre-start reads aim to be done this long before the start, so the last tick isn't racing it. */
export const PRESTART_FINISH_MS = 60_000;
/**
 * The freeze runs this long after the start, at most. It runs every minute (and at the top of every
 * sweep), so in practice it lands within a minute; past this window the sweep has long since taken
 * whoever was left, and an event already running is never touched.
 */
export const FREEZE_WINDOW_MS = 15 * 60_000;
/** Same window as the sweep's (lib/statsSweep STALE_OVERLAY_MS). */
export const STALE_OVERLAY_MS = 6.5 * 60 * 60 * 1000;

export interface StartLineEvent {
  startDate: string | null;
  endDate: string | null;
  forceEndedAt?: string | null;
}

export interface StartLineParticipant {
  teamId: number | null;
  frozenAt: string | null;
  statsSnapshot: string | null;
  snapshotAt: string | null;
  pickedAt: string | null;
}

/** A hiscores read and when it was taken (the moment it came back: never earlier than Jagex served it). */
export interface TimedRead {
  snapshot: HiscoresSnapshot;
  at: string;
}

const overallXp = (s: HiscoresSnapshot | null | undefined) => Math.max(0, s?.skills?.overall?.xp ?? 0);

/** Inside the lead before the start: the window pre-start reads are taken in. */
export function preStartWindowOpen(event: StartLineEvent, nowMs: number): boolean {
  if (event.forceEndedAt) return false;
  const start = parseStamp(event.startDate);
  if (start == null) return false;
  return start > nowMs && start - nowMs <= PRESTART_LEAD_MS;
}

/** Started, not over, and still within the freeze window. */
export function freezeWindowOpen(event: StartLineEvent, nowMs: number): boolean {
  if (event.forceEndedAt) return false;
  const start = parseStamp(event.startDate);
  if (start == null || start > nowMs || nowMs - start > FREEZE_WINDOW_MS) return false;
  const end = parseStamp(event.endDate);
  return end == null || end >= nowMs;
}

/** Placed on their team after the start: lib/startingStats takes their line when they join. */
export function placedAfterStart(event: StartLineEvent, p: Pick<StartLineParticipant, 'pickedAt'>): boolean {
  const start = parseStamp(event.startDate);
  const picked = parseStamp(p.pickedAt);
  return start != null && picked != null && picked > start;
}

/** Wants a pre-start read: on a team, not benched. (Who is still missing one is the caller's.) */
export function wantsPreStartRead(p: Pick<StartLineParticipant, 'teamId' | 'frozenAt'>): boolean {
  return p.teamId != null && !p.frozenAt;
}

/**
 * Whose start line the freeze may write: on a team at the start, not benched, and with no usable line
 * yet (none, one from before the start, or a partial starting-shot one still unfilled). Never a late
 * joiner, and never anybody who already has a full line from at or after the start.
 */
export function freezeEligible(event: StartLineEvent, p: StartLineParticipant): boolean {
  if (p.teamId == null || p.frozenAt) return false;
  if (placedAfterStart(event, p)) return false;
  return needsBaselineRecapture(p.statsSnapshot, p.snapshotAt, event.startDate) || isPartial(p.statsSnapshot);
}

function isPartial(json: string | null): boolean {
  if (!json) return false;
  try {
    return (JSON.parse(json) as HiscoresSnapshot).partial === true;
  } catch {
    return false;
  }
}

/** A read counts as pre-start when it came back before the start and no longer ago than the max age. */
export function isPreStartRead(atIso: string | null | undefined, startMs: number): boolean {
  const at = parseStamp(atIso);
  return at != null && at < startMs && startMs - at <= PRESTART_MAX_AGE_MS;
}

/**
 * The best pre-start read among the candidates: the latest one taken before the start and inside the
 * max age. A candidate with LESS overall XP than a reading of the account taken no later than it is
 * somebody else's name (overall XP never goes down; lib/statsSweep applyFetch) and is refused.
 */
export function pickPreStartRead(
  candidates: Array<TimedRead | null | undefined>,
  startMs: number,
  known?: { snapshot: HiscoresSnapshot | null; at: string | null } | null,
): TimedRead | null {
  const knownAt = parseStamp(known?.at);
  const knownXp = overallXp(known?.snapshot);
  let best: TimedRead | null = null;
  let bestAt = -Infinity;
  for (const c of candidates) {
    if (!c?.snapshot || !isPreStartRead(c.at, startMs)) continue;
    const at = parseStamp(c.at)!;
    const xp = overallXp(c.snapshot);
    if (knownAt != null && knownAt <= at && knownXp > 0 && xp > 0 && xp < knownXp) continue;
    if (at > bestAt) {
      best = c;
      bestAt = at;
    }
  }
  return best;
}

/**
 * The plugin overlay as it stood at the start.
 *
 * Each key carries the time its value last rose (the ingest stamps it on every increase). A key whose
 * last rise was at or before the start still holds exactly its value at the start. A key that rose
 * after it has lost that value; all we know is that it lay between the pre-start read and what it
 * holds now. Its value now is used: the line then absorbs only the play between the start and this
 * freeze on that one key (seconds, on a tick that runs every minute), where the read's value would
 * count every bit of a session already running at the start that the hiscores hadn't seen yet.
 * Those keys are returned so the caller can log how often it happens.
 *
 * Keys not refreshed in ~6h before the start are dropped first, as the sweep drops them (a bogus push
 * stuck above the hiscores; OSRS logs everybody out within 6h).
 */
export function overlayAtStart(
  live: Record<string, number>,
  keyTimes: Record<string, string> | null | undefined,
  startMs: number,
): { overlay: Record<string, number>; roseAfterStart: string[] } {
  const overlay: Record<string, number> = {};
  const roseAfterStart: string[] = [];
  for (const [k, v] of Object.entries(live)) {
    if (typeof v !== 'number' || !Number.isFinite(v)) continue;
    const at = keyTimes?.[k] ? Date.parse(keyTimes[k]) : NaN;
    if (!Number.isFinite(at) || startMs - at >= STALE_OVERLAY_MS) continue;
    overlay[k] = v;
    if (at > startMs) roseAfterStart.push(k);
  }
  return { overlay, roseAfterStart };
}

export type StartLineDecision =
  | { kind: 'line'; statsSnapshot: string; roseAfterStart: string[] }
  | { kind: 'fill-partial'; statsSnapshot: string }
  | { kind: 'fallback' };

/**
 * What the freeze writes for one participant (who is freezeEligible).
 *
 *   line         — no usable line: per key max(pre-start read, overlay at the start).
 *   fill-partial — a starting-shot line (lib/liveSnapshot) taken at or after the start: the keys it
 *                  never saw are filled from the pre-start read rather than waiting for a read after
 *                  the start (lib/statTracking completePartialBaseline).
 *   fallback     — no usable pre-start read: leave them to the sweep, as before.
 */
export function decideStartLine(
  event: StartLineEvent,
  p: StartLineParticipant,
  read: TimedRead | null,
  live: Record<string, number>,
  keyTimes: Record<string, string> | null | undefined,
  /** The account's last hiscores reading we took ourselves: a floor for a line from the plugin alone. */
  lastRead?: HiscoresSnapshot | null,
): StartLineDecision {
  const startMs = parseStamp(event.startDate);
  if (startMs == null) return { kind: 'fallback' };
  if (!read || !isPreStartRead(read.at, startMs)) {
    // No hiscores read (a 404, a new name, hiscores down): the plugin's numbers at the start are a
    // starting line on their own for every skill, since it sends them all at login. Kill counts it
    // hasn't seen are left out (`partial`) and filled by the first read (lib/statTracking).
    // The numbers come from the player's own client, so only with a reading of ours to hold them up to
    // (no start below it: XP and kills never go down). With none, the sweep takes them, as before.
    if (!lastRead || !needsBaselineRecapture(p.statsSnapshot, p.snapshotAt, event.startDate)) return { kind: 'fallback' };
    const { overlay, roseAfterStart } = overlayAtStart(live, keyTimes, startMs);
    const fromPlugin = startBaselineFromLiveStats(JSON.stringify(overlay), [lastRead]);
    return fromPlugin ? { kind: 'line', statsSnapshot: JSON.stringify(fromPlugin), roseAfterStart } : { kind: 'fallback' };
  }
  if (needsBaselineRecapture(p.statsSnapshot, p.snapshotAt, event.startDate)) {
    const { overlay, roseAfterStart } = overlayAtStart(live, keyTimes, startMs);
    return { kind: 'line', statsSnapshot: baselineWithOverlay(JSON.stringify(read.snapshot), overlay), roseAfterStart };
  }
  let partial: HiscoresSnapshot | null = null;
  try {
    partial = p.statsSnapshot ? (JSON.parse(p.statsSnapshot) as HiscoresSnapshot) : null;
  } catch {
    partial = null;
  }
  if (!partial?.partial) return { kind: 'fallback' };
  return { kind: 'fill-partial', statsSnapshot: JSON.stringify(completePartialBaseline(partial, read.snapshot)) };
}

/**
 * How many of `due` to read this tick: spread evenly over the minutes left before PRESTART_FINISH_MS
 * ahead of the start, so a big board is not one burst at the hiscores. Never more than `cap`.
 */
export function preStartBatchSize(due: number, startMs: number, nowMs: number, cap: number): number {
  if (due <= 0) return 0;
  const ticksLeft = Math.max(1, Math.floor((startMs - nowMs - PRESTART_FINISH_MS) / 60_000));
  return Math.min(cap, Math.ceil(due / ticksLeft));
}
