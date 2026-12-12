import { TRIP_REGIONS } from '@/lib/tripContent';

/**
 * The session page's player (components/studio/SessionBrowser): a whole recorded session on one
 * timeline, played a window at a time (the server hands out at most SESSION_WINDOW_MAX_MS of it per
 * request). Pure: which window holds a moment, and the two clocks, the session's (ms from its start,
 * by the recorded wall clock) and a window's playback (ms by game cycles, lib/replay3d), mapped tick
 * by tick so a playhead never drifts from the picture.
 */

/** How much of a session one player loads: short enough to build fast, long enough to hand off rarely. */
export const PLAY_WINDOW_MS = 120_000;
/**
 * Past this share of the window, the next one is loaded behind the picture (early: a raid's stretch
 * takes seconds to fetch and build, and crossing into one not ready yet stops the picture).
 */
export const PREFETCH_AT = 0.1;
/** Stretches kept built at once: the one on screen, the next, and the one before (scrubbing back). */
export const BUILT_MAX = 3;
/** The longest in/out stretch the cut and the studio take (lib/replaySessionRules SESSION_WINDOW_MAX_MS). */
export const CUT_MAX_MS = 5 * 60_000;
/** Arrow keys move the playhead this far. */
export const STEP_MS = 5_000;
/** Comma and full stop move a paused playhead one game tick. */
export const TICK_STEP_MS = 600;
/**
 * A seek to a stretch not built yet starts building it only once the seeks have stopped this long
 * (rapid clicks, a held key): only the last target is built, never each one passed.
 */
export const SEEK_SETTLE_MS = 120;
/** Stretches whose game data is fetched ahead (lib/studio warm), at most, for one playhead. */
export const WARM_MAX = 8;

export interface PlayWindow {
  k: number;
  from: number;
  to: number;
}

/** Window `k` of a session `durationMs` long (the last one is cut short), or null past the end. */
export function playWindow(k: number, durationMs: number): PlayWindow | null {
  if (!Number.isInteger(k) || k < 0) return null;
  const from = k * PLAY_WINDOW_MS;
  if (from >= Math.max(1, durationMs)) return null;
  return { k, from, to: Math.min(Math.max(1, durationMs), from + PLAY_WINDOW_MS) };
}

/** The window that holds session time `ms` (the last one for the very end). */
export function windowIndexAt(ms: number, durationMs: number): number {
  const last = Math.max(0, Math.ceil(Math.max(1, durationMs) / PLAY_WINDOW_MS) - 1);
  return Math.max(0, Math.min(last, Math.floor(Math.max(0, ms) / PLAY_WINDOW_MS)));
}

/** Whether to load the window after `w` now that the playhead is at `ms`. */
export function wantsNext(w: PlayWindow, ms: number): boolean {
  return ms >= w.from + (w.to - w.from) * PREFETCH_AT;
}

/** Which slot is (or would be) the one holding window `w`. */
export function slotOf(slots: readonly (PlayWindow | null)[], w: PlayWindow): number {
  return slots.findIndex((s) => !!s && s.from === w.from && s.to === w.to);
}

/**
 * The slot to build window `w` in: never one in `keep` (the one on screen, others still wanted), an
 * empty one first, else the one holding the window farthest from `w` (the least likely wanted soon).
 * -1 when every slot is kept.
 */
export function slotFor(slots: readonly (PlayWindow | null)[], keep: readonly number[], w: PlayWindow): number {
  let best = -1;
  let far = -1;
  for (let i = 0; i < slots.length; i++) {
    if (keep.includes(i)) continue;
    const s = slots[i];
    const d = s ? Math.abs(s.k - w.k) : Infinity;
    if (d > far) {
      far = d;
      best = i;
    }
  }
  return best;
}

/**
 * The windows to have built behind window `w` at session time `ms`, most wanted first: the next one
 * once the playhead is a little way in, and after a seek backwards the one before too.
 */
export function windowsAhead(w: PlayWindow, ms: number, durationMs: number, backward: boolean): PlayWindow[] {
  const out: PlayWindow[] = [];
  const next = playWindow(w.k + 1, durationMs);
  if (next && wantsNext(w, ms)) out.push(next);
  const prev = backward ? playWindow(w.k - 1, durationMs) : null;
  if (prev) out.push(prev);
  return out;
}

/** Where tick `i` begins in the session: its recorded wall-clock ms less the session's start. */
const sessionMsOf = (frameMs: readonly number[], i: number, startMs: number) => frameMs[Math.max(0, Math.min(frameMs.length - 1, i))] - startMs;

function tickAt(times: readonly number[], ms: number): number {
  let lo = 0;
  let hi = times.length - 1;
  while (lo < hi) {
    const mid = (lo + hi + 1) >> 1;
    if (times[mid] <= ms) lo = mid;
    else hi = mid - 1;
  }
  return lo;
}

/**
 * A window's playback time `pbMs` as session time. `times` are the playback's tick starts
 * (Playback.tickTime), `frameMs` the same ticks' recorded ms; between two ticks it moves evenly.
 */
export function toSessionMs(times: readonly number[], frameMs: readonly number[], startMs: number, pbMs: number, tickMs = 600): number {
  if (!times.length || times.length !== frameMs.length) return 0;
  const i = tickAt(times, pbMs);
  const t0 = times[i];
  const t1 = i + 1 < times.length ? times[i + 1] : t0 + tickMs;
  const s0 = sessionMsOf(frameMs, i, startMs);
  const s1 = i + 1 < frameMs.length ? sessionMsOf(frameMs, i + 1, startMs) : s0 + tickMs;
  const f = t1 > t0 ? Math.min(1, Math.max(0, (pbMs - t0) / (t1 - t0))) : 0;
  return s0 + (s1 - s0) * f;
}

/** Session time `ms` as the window's playback time (the inverse of toSessionMs), clamped to the window's ticks. */
export function toPlaybackMs(times: readonly number[], frameMs: readonly number[], startMs: number, ms: number, tickMs = 600): number {
  if (!times.length || times.length !== frameMs.length) return 0;
  const rel = frameMs.map((x) => x - startMs);
  const i = tickAt(rel, ms);
  const s0 = rel[i];
  const s1 = i + 1 < rel.length ? rel[i + 1] : s0 + tickMs;
  const t0 = times[i];
  const t1 = i + 1 < times.length ? times[i + 1] : t0 + tickMs;
  const f = s1 > s0 ? Math.min(1, Math.max(0, (ms - s0) / (s1 - s0))) : 0;
  return t0 + (t1 - t0) * f;
}

/**
 * An in/out pair kept in order, inside the session and at most CUT_MAX_MS long (the end that moved
 * last wins: `moved` says which, and the other follows it).
 */
export function clampInOut(inMs: number, outMs: number, durationMs: number, moved: 'in' | 'out'): { inMs: number; outMs: number } {
  const d = Math.max(0, durationMs);
  let a = Math.max(0, Math.min(d, Math.round(inMs)));
  let b = Math.max(0, Math.min(d, Math.round(outMs)));
  if (b < a) [a, b] = moved === 'in' ? [a, a] : [b, b];
  if (b - a > CUT_MAX_MS) {
    if (moved === 'in') b = a + CUT_MAX_MS;
    else a = b - CUT_MAX_MS;
  }
  return { inMs: a, outMs: b };
}

/** "16:12:05": the time of day a place in the session was played, in the viewer's own clock. */
export function wallClock(startedAtMs: number, ms: number): string {
  return new Date(startedAtMs + ms).toLocaleTimeString(undefined, { hour: '2-digit', minute: '2-digit', second: '2-digit' });
}

/** Places a chapter can name, by map region (lib/tripContent has the trip areas; a few common ones added). */
const PLACES: Record<number, string> = {
  12850: 'Lumbridge',
  12342: 'Edgeville',
  12598: 'the Grand Exchange',
  ...Object.fromEntries(Object.entries(TRIP_REGIONS).map(([k, v]) => [Number(k), v.name])),
};

const capital = (s: string) => s.charAt(0).toUpperCase() + s.slice(1);

/** A region's name for a chapter: a known place, else the raid the session recorded, else "Elsewhere". */
export function placeName(region: number, raidName: string | null): string {
  const known = PLACES[region];
  if (known) return capital(known);
  return raidName ?? 'Elsewhere';
}

export interface Chapter {
  from: number;
  to: number;
  label: string;
}

/**
 * The session's chapters: one per stretch in a named place, from where the player stood
 * (SessionOverview areas). Unknown spots (-1: no player that tick) join the chapter they sit in,
 * and two stretches with the same name in a row are one.
 */
export function chapters(areas: readonly { at: number; region: number }[], durationMs: number, raidName: string | null): Chapter[] {
  const out: Chapter[] = [];
  for (const a of areas) {
    if (a.region < 0) continue;
    const label = placeName(a.region, raidName);
    const at = Math.max(0, Math.min(durationMs, a.at));
    const prev = out[out.length - 1];
    if (prev && prev.label === label) continue;
    if (prev) prev.to = at;
    out.push({ from: out.length ? at : 0, to: durationMs, label });
  }
  return out.filter((c) => c.to > c.from || out.length === 1);
}

/** The chapter at `ms`, if any. */
export const chapterAt = (list: readonly Chapter[], ms: number): Chapter | null => list.find((c) => ms >= c.from && ms < c.to) ?? list[list.length - 1] ?? null;

/**
 * The stretches whose game data to fetch ahead of any view built for them, most wanted first: the
 * next one and the one before (playing on, scrubbing back), then the stretches holding the likely seek
 * targets (`targets`: chapters, moments, as session ms), nearest the playhead first; each once, never
 * window `k` itself (it is built already or being built), at most `max`; with `everyWindow`, then
 * every other stretch of the session, nearest first.
 */
export function warmOrder(k: number, targets: readonly number[], durationMs: number, max = WARM_MAX, everyWindow = false): number[] {
  const out: number[] = [];
  const add = (j: number) => {
    if (j !== k && j >= 0 && !out.includes(j) && playWindow(j, durationMs)) out.push(j);
  };
  add(k + 1);
  add(k - 1);
  const ks = targets.map((ms) => windowIndexAt(ms, durationMs));
  for (const j of [...new Set(ks)].sort((a, b) => Math.abs(a - k) - Math.abs(b - k) || a - b)) add(j);
  const head = out.slice(0, max);
  if (!everyWindow) return head;
  // Then every other stretch of the session, nearest the playhead first (idle time warms it all).
  const rest: number[] = [];
  for (let j = 0; playWindow(j, durationMs); j++) if (j !== k && !head.includes(j)) rest.push(j);
  return [...head, ...rest.sort((a, b) => Math.abs(a - k) - Math.abs(b - k) || a - b)];
}
