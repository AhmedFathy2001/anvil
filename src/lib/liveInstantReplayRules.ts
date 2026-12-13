/**
 * Instant replay on a live stream, the rules (components/live/InstantReplay plays it): the last kill or
 * death again, from another camera, at half speed, then back to live. It only ever plays what this
 * viewer's picture has already shown (the window ends at the playhead when the button was pressed),
 * from the buffer the page already holds, so it can't run ahead of the stream's delay and asks the
 * server for nothing. Pure: no `@/` imports.
 */

/** The moment's lead-in and what follows it, ms (a death: the hits before it, the fall after). */
export const INSTANT_REPLAY_LEAD_MS = 5_000;
export const INSTANT_REPLAY_TAIL_MS = 2_000;
/** No kill or death held: the last 10 s instead. */
export const INSTANT_REPLAY_FALLBACK_MS = 10_000;
/** Shortest window worth replaying. */
export const INSTANT_REPLAY_MIN_MS = 1_500;
/** The chip on the picture ("Killed by Vorkath, 12 s ago, Replay it") shows this long after the moment. */
export const INSTANT_REPLAY_CHIP_MS = 15_000;
/** "Clip that replay?" stays this long after coming back. */
export const INSTANT_REPLAY_CLIP_OFFER_MS = 8_000;

export const INSTANT_REPLAY_SPEEDS = [0.5, 0.25] as const;
export type InstantReplaySpeed = (typeof INSTANT_REPLAY_SPEEDS)[number];
export const speedLabel = (s: number): string => `${s}x`;

/**
 * The camera angles, each a replay studio preset (lib/replay3d/camera): Low orbit circles the player
 * low and slow, Top down looks straight down, Their camera is the streamer's own recorded view.
 */
export const INSTANT_REPLAY_ANGLES = [
  { id: 'lowOrbit', label: 'Low orbit', preset: 'orbit' },
  { id: 'topDown', label: 'Top down', preset: 'topDown' },
  { id: 'theirs', label: 'Their camera', preset: 'yourView' },
] as const;
export type InstantReplayAngle = (typeof INSTANT_REPLAY_ANGLES)[number]['id'];

/** The angles to offer: Their camera only when the stream recorded one. */
export function replayAngles(hasTheirs: boolean): (typeof INSTANT_REPLAY_ANGLES)[number][] {
  return INSTANT_REPLAY_ANGLES.filter((a) => hasTheirs || a.id !== 'theirs');
}

/** The moments this reads (lib/liveViewerRules LiveMoment, the fields used). */
export interface ReplayMomentLike {
  ms: number;
  kind: string;
  label: string;
}

export interface InstantReplayWindow {
  /** Game time (epoch ms) to play from and to. */
  fromMs: number;
  toMs: number;
  /** The kill or death replayed; null: the last 10 s. */
  moment: ReplayMomentLike | null;
}

const replayable = (m: ReplayMomentLike) => m.kind === 'kill' || m.kind === 'death';

/** The last kill or death the picture has shown (at or before `headMs`) and still held (at or after `firstMs`). */
export function lastReplayMoment<T extends ReplayMomentLike>(moments: readonly T[], headMs: number, firstMs: number): T | null {
  for (let i = moments.length - 1; i >= 0; i--) {
    const m = moments[i];
    if (m.ms <= headMs && m.ms >= firstMs && replayable(m)) return m;
  }
  return null;
}

/**
 * What the button replays: the last kill or death, its lead-in to just after it; else the last 10 s.
 * `headMs` is the game time on screen now and `firstMs` the oldest tick held: the window lies between
 * them, so nothing is shown that the picture hasn't already shown. Null when there is too little held.
 */
export function instantReplayWindow(moments: readonly ReplayMomentLike[], headMs: number, firstMs: number, pick?: ReplayMomentLike | null): InstantReplayWindow | null {
  if (!(headMs > firstMs)) return null;
  const m = pick && pick.ms <= headMs && pick.ms >= firstMs ? pick : lastReplayMoment(moments, headMs, firstMs);
  const fromMs = Math.max(firstMs, m ? m.ms - INSTANT_REPLAY_LEAD_MS : headMs - INSTANT_REPLAY_FALLBACK_MS);
  const toMs = Math.min(headMs, m ? m.ms + INSTANT_REPLAY_TAIL_MS : headMs);
  if (toMs - fromMs < INSTANT_REPLAY_MIN_MS) return null;
  return { fromMs, toMs, moment: m };
}

/** Seconds of wall time left in a replay window played at `speed`, from game time `atMs`. */
export function replayLeftS(w: { toMs: number }, atMs: number, speed: number): number {
  return Math.max(0, Math.ceil((w.toMs - atMs) / 1000 / speed));
}

/** "Death, 41:02" or "Kill, 41:02" (the time of day of the moment, the stream's clock); "The last 10 s" for a fallback. */
export function replayTitle(w: InstantReplayWindow, clock: (ms: number) => string): string {
  if (!w.moment) return 'The last 10 s';
  return `${w.moment.kind === 'death' ? 'Death' : 'Kill'}, ${clock(w.moment.ms)}`;
}

/** The newest kill or death worth the chip on the picture, and how long ago it was (s); null when none is fresh. */
export function replayChip<T extends ReplayMomentLike>(moments: readonly T[], headMs: number | null): { moment: T; agoS: number } | null {
  if (headMs == null) return null;
  const m = lastReplayMoment(moments, headMs, -Infinity);
  if (!m || headMs - m.ms > INSTANT_REPLAY_CHIP_MS) return null;
  return { moment: m, agoS: Math.max(0, Math.round((headMs - m.ms) / 1000)) };
}

/** Where the playhead jumped out of the window (the viewer seeked, or went to live): the replay is over. */
export function leftWindow(w: { fromMs: number; toMs: number }, atMs: number): boolean {
  return atMs < w.fromMs - 1_500 || atMs > w.toMs + 1_500;
}
