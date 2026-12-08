/**
 * Actor positions at any clip time, from the replay's ticks: linear between ticks (positions and
 * facing), so the camera moves smoothly even while the drawn actors still step tick by tick.
 * Pure: give it the replay and a world→scene mapping (ReplayRenderer.worldToScene).
 */
import type { ReplayActor } from '../planner';
import type { ActorPoint, ActorsAt, Vec3 } from './types';

/** One game tick. */
export const TICK_MS = 600;
const ANGLE_UNITS = 2048;

/** The frame fields the camera reads: [epochMs, plane, actors]. */
export type TrackFrame = readonly [number, number, readonly ReplayActor[], ...unknown[]];

/** World position (1/128 tile) and plane → scene position. */
export type ToScene = (x: number, y: number, plane: number) => Vec3;

/** Clip length in ms: first tick to the end of the last one. */
export function clipDuration(frames: readonly TrackFrame[]): number {
  if (!frames.length) return 0;
  return frames[frames.length - 1][0] - frames[0][0] + TICK_MS;
}

/** Index of the last tick at or before clip time `t` (clamped to the frames). */
export function tickAt(frames: readonly TrackFrame[], t: number): number {
  if (!frames.length) return -1;
  const at = frames[0][0] + t;
  let lo = 0;
  let hi = frames.length - 1;
  while (lo < hi) {
    const mid = (lo + hi + 1) >> 1;
    if (frames[mid][0] <= at) lo = mid;
    else hi = mid - 1;
  }
  return lo;
}

/** Facing (client units, 0 south, 512 west, 1024 north, 1536 east) → unit vector on the scene ground. */
export function facingVector(orientation: number): { x: number; z: number } {
  const a = (orientation / ANGLE_UNITS) * Math.PI * 2;
  // World direction (east, north) = (-sin a, -cos a); scene z points south, so z = -north.
  return { x: -Math.sin(a), z: Math.cos(a) };
}

function lerpAngle(a: number, b: number, f: number): number {
  let d = (((b - a) % ANGLE_UNITS) + ANGLE_UNITS) % ANGLE_UNITS;
  if (d > ANGLE_UNITS / 2) d -= ANGLE_UNITS;
  return a + d * f;
}

/** Builds the `actorsAt` the presets read. */
export function actorTrack(frames: readonly TrackFrame[], toScene: ToScene): ActorsAt {
  return (t: number): ActorPoint[] => {
    const i = tickAt(frames, t);
    if (i < 0) return [];
    const cur = frames[i];
    const next = frames[i + 1];
    const f = next ? Math.min(1, Math.max(0, (frames[0][0] + t - cur[0]) / (next[0] - cur[0] || 1))) : 0;
    const nextByKey = new Map<string, ReplayActor>();
    if (next && next[1] === cur[1]) for (const a of next[2]) nextByKey.set(a[0], a);
    return cur[2].map((a) => {
      const b = nextByKey.get(a[0]);
      // A jump of more than two tiles in one tick is a teleport: don't glide across it.
      const glide = b && Math.abs(b[2] - a[2]) <= 256 && Math.abs(b[3] - a[3]) <= 256 ? f : 0;
      const x = b ? a[2] + (b[2] - a[2]) * glide : a[2];
      const y = b ? a[3] + (b[3] - a[3]) * glide : a[3];
      const o = b ? lerpAngle(a[4], b[4], glide) : a[4];
      return { key: a[0], pos: toScene(x, y, cur[1]), facing: facingVector(o) };
    });
  };
}
