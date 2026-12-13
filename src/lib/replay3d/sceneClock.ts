import type { Playback, Replay3D } from '@/lib/replay3d';

/**
 * Game time (epoch ms, as the plugin stamped its ticks) against a scene's playback time, for a live stream's
 * scene (components/live/LivePlayer) and anything playing a stretch of one (components/live/InstantReplay).
 * A live scene's playback time is rebased as old ticks drop off the front; game time never is.
 */
export interface ClockScene {
  playback: Playback;
  replay: Replay3D;
}

const msAt = (frames: readonly unknown[][], i: number) => frames[Math.max(0, Math.min(frames.length - 1, i))]?.[0] as number;

/** The game time on screen now. */
export function playheadOf(s: ClockScene): number {
  const pb = s.playback;
  const t = pb.time();
  const i = pb.tickAt(t);
  const t0 = pb.tickTime(i);
  const t1 = i + 1 < pb.ticks ? pb.tickTime(i + 1) : t0 + 600;
  const m0 = msAt(s.replay.frames, i);
  const m1 = i + 1 < s.replay.frames.length ? msAt(s.replay.frames, i + 1) : m0 + 600;
  return m0 + (m1 - m0) * (t1 > t0 ? Math.min(1, Math.max(0, (t - t0) / (t1 - t0))) : 0);
}

/** The playback time showing game time `ms` (clamped to what the scene holds). */
export function timeOf(s: ClockScene, ms: number): number {
  const f = s.replay.frames;
  if (!f.length) return 0;
  let lo = 0;
  let hi = f.length - 1;
  while (lo < hi) {
    const mid = (lo + hi + 1) >> 1;
    if ((f[mid][0] as number) <= ms) lo = mid;
    else hi = mid - 1;
  }
  const pb = s.playback;
  const m0 = msAt(f, lo);
  const t0 = pb.tickTime(lo);
  if (lo + 1 >= f.length) return Math.max(0, Math.min(pb.duration - 1, t0 + Math.max(0, ms - m0)));
  const m1 = msAt(f, lo + 1);
  const t1 = pb.tickTime(lo + 1);
  return t0 + (m1 > m0 ? ((Math.max(m0, ms) - m0) / (m1 - m0)) * (t1 - t0) : 0);
}
