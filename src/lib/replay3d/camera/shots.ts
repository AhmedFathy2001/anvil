/**
 * Saved shots over the timeline: which preset (or free pose) is live at a clip time, with an eased
 * blend from the shot before so cuts between presets glide instead of jump. Pure.
 */
import { presetPose } from './presets';
import type { CameraPose, PresetId, Shot, ShotContext, Vec3 } from './types';

/** How long a change of shot takes to blend in. */
export const TRANSITION_MS = 900;

/** Smoothstep: eases in and out on 0..1. */
export function ease(f: number): number {
  const x = Math.min(1, Math.max(0, f));
  return x * x * (3 - 2 * x);
}

const lerp = (a: number, b: number, f: number) => a + (b - a) * f;
const lerpV = (a: Vec3, b: Vec3, f: number): Vec3 => ({ x: lerp(a.x, b.x, f), y: lerp(a.y, b.y, f), z: lerp(a.z, b.z, f) });

export function blendPose(a: CameraPose, b: CameraPose, f: number): CameraPose {
  return { position: lerpV(a.position, b.position, f), target: lerpV(a.target, b.target, f), fov: lerp(a.fov, b.fov, f) };
}

/** Shots by time (stable for equal times). */
export function sortShots(shots: readonly Shot[]): Shot[] {
  return [...shots].sort((a, b) => a.at - b.at);
}

/** Base context without the per-shot fields. */
export type DirectorContext = Omit<ShotContext, 't' | 'start' | 'freePose'>;

function shotPose(shot: Shot, base: DirectorContext, t: number, start = shot.at): CameraPose {
  return presetPose(shot.preset, { ...base, t, start, freePose: shot.pose });
}

/**
 * The camera at clip time `t` for a list of shots. Before the first shot, the first shot holds.
 * Two free shots in a row glide from one pose to the next across the gap between them.
 */
export function poseAtTime(shots: readonly Shot[], base: DirectorContext, t: number, fallback: PresetId = 'follow'): CameraPose {
  const list = sortShots(shots);
  if (!list.length) return presetPose(fallback, { ...base, t, start: 0 });
  let k = 0;
  for (let i = 0; i < list.length; i++) if (list[i].at <= t) k = i;
  const cur = list[k];
  const next = list[k + 1];
  // Before the first shot, it holds from the start.
  const start = t < cur.at ? 0 : cur.at;
  if (cur.preset === 'free' && cur.pose && next?.preset === 'free' && next.pose && t >= cur.at) {
    return blendPose(cur.pose, next.pose, ease((t - cur.at) / (next.at - cur.at || 1)));
  }
  const pose = shotPose(cur, base, t, start);
  const prev = list[k - 1];
  if (!prev || t < cur.at || t - cur.at >= TRANSITION_MS) return pose;
  if (prev.preset === 'free' && cur.preset === 'free') return pose;
  return blendPose(shotPose(prev, base, t), pose, ease((t - cur.at) / TRANSITION_MS));
}
