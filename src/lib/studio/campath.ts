/**
 * The cinematic camera: a camera you fly by hand that follows your input through a critically damped
 * spring (so it eases like a camera operator rather than snapping to the mouse), and recorded camera
 * paths: the smoothed camera sampled while the replay plays, thinned to keys, and played back through
 * smooth curves (Catmull-Rom through the keys, by scene time), the same in the viewport and the export.
 *
 * Pure maths, no three.js. Scene axes as lib/replay3d (x east, y up, z south); angles in radians;
 * yaw 0 looks north (-z), + turns west; pitch + looks up. No roll, so yaw and pitch carry the whole
 * orientation and interpolate cleanly (yaw unwrapped so it never spins the long way round).
 */
import type { CameraPose, Vec3 } from '@/lib/replay3d/camera/types';

/** One key of a recorded path: scene ms, where the camera stood, where it looked and its field of view. */
export interface CamKey {
  t: number;
  x: number;
  y: number;
  z: number;
  yaw: number;
  pitch: number;
  fov: number;
}

/** A path keeps at most this many keys (a minute at the default spacing, and more). */
export const MAX_PATH_KEYS = 400;
/** Recorded samples are thinned to one per this long (scene ms). */
export const PATH_KEY_GAP_MS = 200;
export const PITCH_LIMIT = (85 * Math.PI) / 180;
export const FOV_MIN = 15;
export const FOV_MAX = 90;

const clamp = (x: number, a: number, b: number) => Math.min(b, Math.max(a, x));

/** The way a camera at (yaw, pitch) looks, a unit vector. */
export function forwardOf(yaw: number, pitch: number): Vec3 {
  const c = Math.cos(pitch);
  return { x: -Math.sin(yaw) * c, y: Math.sin(pitch), z: -Math.cos(yaw) * c };
}

/** Yaw and pitch of a look direction (any length). */
export function anglesOf(f: Vec3): { yaw: number; pitch: number } {
  const len = Math.hypot(f.x, f.y, f.z) || 1;
  return { yaw: Math.atan2(-f.x, -f.z), pitch: Math.asin(clamp(f.y / len, -1, 1)) };
}

/** A key's camera pose (looking at a point a few tiles ahead). */
export function keyPose(k: Omit<CamKey, 't'>): CameraPose {
  const f = forwardOf(k.yaw, k.pitch);
  return { position: { x: k.x, y: k.y, z: k.z }, target: { x: k.x + f.x * 8, y: k.y + f.y * 8, z: k.z + f.z * 8 }, fov: k.fov };
}

/** Yaw `b` moved by whole turns to sit within half a turn of `a`. */
export const unwrapNear = (a: number, b: number) => b + Math.round((a - b) / (2 * Math.PI)) * 2 * Math.PI;

// ── Smoothing: a critically damped spring ─────────────────────────────────────────────────────

/**
 * One step of a critically damped spring pulling `x` (moving at `v`) towards `target` over `dt`
 * seconds, with stiffness `omega` (rad/s: higher follows tighter). Implicit, so it is stable at any
 * frame time and never overshoots.
 */
export function springStep(x: number, v: number, target: number, omega: number, dt: number): [number, number] {
  if (dt <= 0) return [x, v];
  const f = 1 + 2 * dt * omega;
  const oo = omega * omega;
  const hoo = dt * oo;
  const hhoo = dt * hoo;
  const det = 1 / (f + hhoo);
  return [(f * x + dt * v + hhoo * target) * det, (v + hoo * (target - x)) * det];
}

/** The smoothing slider (0: tight, 1: floaty) as spring stiffness. */
export const omegaOf = (smoothing: number) => 18 * Math.pow(1.6 / 18, clamp(smoothing, 0, 1));

export interface RigState {
  x: number;
  y: number;
  z: number;
  yaw: number;
  pitch: number;
  fov: number;
}

/** What the hands asked for this frame. */
export interface RigInput {
  /** Fly: forward, right, up, each -1..1 (keys held). */
  move: { f: number; r: number; u: number };
  /** Look: radians turned this frame (mouse drag). */
  dyaw: number;
  dpitch: number;
  /** Wheel: dolly forward (tiles this frame). */
  dolly: number;
  /** Faster (shift). */
  fast: boolean;
}

/** Flying speed, tiles a second (shift: three times). */
export const FLY_SPEED = 6;

/**
 * The cinematic rig: `aim` is where the hands put the camera, `cam` the camera you see, chasing it
 * through the spring. Step it once a frame.
 */
export class CineRig {
  aim: RigState;
  cam: RigState;
  private vel: RigState = { x: 0, y: 0, z: 0, yaw: 0, pitch: 0, fov: 0 };
  smoothing = 0.5;

  constructor(start: RigState) {
    this.aim = { ...start, pitch: clamp(start.pitch, -PITCH_LIMIT, PITCH_LIMIT) };
    this.cam = { ...this.aim };
  }

  /** Jump both to a pose (no glide). */
  reset(s: RigState): void {
    this.aim = { ...s, pitch: clamp(s.pitch, -PITCH_LIMIT, PITCH_LIMIT) };
    this.cam = { ...this.aim };
    this.vel = { x: 0, y: 0, z: 0, yaw: 0, pitch: 0, fov: 0 };
  }

  step(input: RigInput, dt: number): RigState {
    const a = this.aim;
    a.yaw += input.dyaw;
    a.pitch = clamp(a.pitch + input.dpitch, -PITCH_LIMIT, PITCH_LIMIT);
    const f = forwardOf(a.yaw, a.pitch);
    // Fly on the ground plane's axes (forward follows the look, up is straight up).
    const right = { x: Math.cos(a.yaw), z: -Math.sin(a.yaw) };
    const speed = FLY_SPEED * (input.fast ? 3 : 1) * dt;
    const m = input.move;
    a.x += (f.x * m.f + right.x * m.r) * speed + f.x * input.dolly;
    a.y += (f.y * m.f + m.u) * speed + f.y * input.dolly;
    a.z += (f.z * m.f + right.z * m.r) * speed + f.z * input.dolly;
    const w = omegaOf(this.smoothing);
    const c = this.cam;
    const v = this.vel;
    // Angles chase the near way round.
    c.yaw = unwrapNear(a.yaw, c.yaw);
    for (const k of ['x', 'y', 'z', 'yaw', 'pitch', 'fov'] as const) {
      // Turning gets a touch more weight than moving: a pan that lags reads as a heavier camera.
      [c[k], v[k]] = springStep(c[k], v[k], a[k], k === 'yaw' || k === 'pitch' ? w * 0.85 : w, dt);
    }
    return { ...c };
  }
}

// ── Recorded paths ────────────────────────────────────────────────────────────────────────────

/** Samples thinned to keys at least `gap` ms apart (the first and last always kept), yaw unwrapped. */
export function thinPath(samples: readonly CamKey[], gap = PATH_KEY_GAP_MS): CamKey[] {
  const sorted = [...samples].filter((k) => Number.isFinite(k.t)).sort((a, b) => a.t - b.t);
  const out: CamKey[] = [];
  for (const k of sorted) {
    const last = out[out.length - 1];
    if (!last || k.t - last.t >= gap) out.push({ ...k });
  }
  const end = sorted[sorted.length - 1];
  if (end && out[out.length - 1].t !== end.t) {
    if (out.length > 1 && end.t - out[out.length - 1].t < gap / 2) out[out.length - 1] = { ...end };
    else out.push({ ...end });
  }
  for (let i = 1; i < out.length; i++) out[i].yaw = unwrapNear(out[i - 1].yaw, out[i].yaw);
  return out.slice(0, MAX_PATH_KEYS);
}

/** Hermite between p1 and p2 at u, with Catmull-Rom tangents scaled for uneven key spacing. */
function hermite(p0: number, p1: number, p2: number, p3: number, t0: number, t1: number, t2: number, t3: number, u: number): number {
  const d = t2 - t1;
  const m1 = t2 - t0 > 0 ? ((p2 - p0) / (t2 - t0)) * d : 0;
  const m2 = t3 - t1 > 0 ? ((p3 - p1) / (t3 - t1)) * d : 0;
  const u2 = u * u;
  const u3 = u2 * u;
  return (2 * u3 - 3 * u2 + 1) * p1 + (u3 - 2 * u2 + u) * m1 + (-2 * u3 + 3 * u2) * p2 + (u3 - u2) * m2;
}

/** The camera on a path at scene ms `t` (held at the ends). Keys must be in time order (thinPath). */
export function pathAt(keys: readonly CamKey[], t: number): Omit<CamKey, 't'> | null {
  if (!keys.length) return null;
  if (keys.length === 1 || t <= keys[0].t) return strip(keys[0]);
  const last = keys[keys.length - 1];
  if (t >= last.t) return strip(last);
  let i = 0;
  while (i < keys.length - 2 && keys[i + 1].t <= t) i++;
  const k1 = keys[i];
  const k2 = keys[i + 1];
  const k0 = keys[i - 1] ?? k1;
  const k3 = keys[i + 2] ?? k2;
  const u = k2.t > k1.t ? (t - k1.t) / (k2.t - k1.t) : 0;
  const yaw1 = k1.yaw;
  const yaw0 = unwrapNear(yaw1, k0.yaw);
  const yaw2 = unwrapNear(yaw1, k2.yaw);
  const yaw3 = unwrapNear(yaw2, k3.yaw);
  const h = (a: number, b: number, c: number, d: number) => hermite(a, b, c, d, k0.t, k1.t, k2.t, k3.t, u);
  return {
    x: h(k0.x, k1.x, k2.x, k3.x),
    y: h(k0.y, k1.y, k2.y, k3.y),
    z: h(k0.z, k1.z, k2.z, k3.z),
    yaw: h(yaw0, yaw1, yaw2, yaw3),
    pitch: clamp(h(k0.pitch, k1.pitch, k2.pitch, k3.pitch), -PITCH_LIMIT, PITCH_LIMIT),
    fov: clamp(k1.fov + (k2.fov - k1.fov) * u, FOV_MIN, FOV_MAX),
  };
}

const strip = (k: CamKey): Omit<CamKey, 't'> => ({ x: k.x, y: k.y, z: k.z, yaw: k.yaw, pitch: k.pitch, fov: k.fov });

/** The path's pose at `t`, or null when it has no keys. */
export function pathPose(keys: readonly CamKey[], t: number): CameraPose | null {
  const k = pathAt(keys, t);
  return k ? keyPose(k) : null;
}

/** Key `i` moved to scene ms `t`, kept between its neighbours (at least 40 ms from each). */
export function moveKey(keys: readonly CamKey[], i: number, t: number): CamKey[] {
  if (!keys[i]) return [...keys];
  const lo = i > 0 ? keys[i - 1].t + 40 : -Infinity;
  const hi = i < keys.length - 1 ? keys[i + 1].t - 40 : Infinity;
  if (lo > hi) return [...keys];
  return keys.map((k, j) => (j === i ? { ...k, t: Math.round(clamp(t, lo, hi)) } : k));
}

/** Key `i` gone (a path keeps at least two keys: null when it would drop below). */
export function deleteKey(keys: readonly CamKey[], i: number): CamKey[] | null {
  if (keys.length <= 2 || !keys[i]) return null;
  return keys.filter((_, j) => j !== i);
}

const r = (v: number, d: number) => Math.round(v * d) / d;
const fin = (v: unknown): v is number => typeof v === 'number' && Number.isFinite(v);

/** A path from untrusted JSON (null when there isn't a usable one: under two keys). */
export function parsePath(v: unknown, maxMs: number): CamKey[] | null {
  if (!Array.isArray(v)) return null;
  const keys: CamKey[] = [];
  for (const o of v.slice(0, MAX_PATH_KEYS)) {
    if (!o || typeof o !== 'object') continue;
    const k = o as Record<string, unknown>;
    if (![k.t, k.x, k.y, k.z, k.yaw, k.pitch, k.fov].every(fin)) continue;
    const n = k as unknown as CamKey;
    if (Math.abs(n.x) > 1e5 || Math.abs(n.y) > 1e5 || Math.abs(n.z) > 1e5 || Math.abs(n.yaw) > 1e4) continue;
    keys.push({
      t: Math.round(clamp(n.t, 0, maxMs)),
      x: r(n.x, 1000),
      y: r(n.y, 1000),
      z: r(n.z, 1000),
      yaw: r(n.yaw, 10000),
      pitch: r(clamp(n.pitch, -PITCH_LIMIT, PITCH_LIMIT), 10000),
      fov: r(clamp(n.fov, FOV_MIN, FOV_MAX), 100),
    });
  }
  keys.sort((a, b) => a.t - b.t);
  const out = keys.filter((k, i) => i === 0 || k.t > keys[i - 1].t);
  return out.length >= 2 ? out : null;
}

/** A key rounded for saving (the same rounding parsePath applies). */
export const roundKey = (k: CamKey): CamKey => ({ t: Math.round(k.t), x: r(k.x, 1000), y: r(k.y, 1000), z: r(k.z, 1000), yaw: r(k.yaw, 10000), pitch: r(k.pitch, 10000), fov: r(k.fov, 100) });

/**
 * A fresh recording laid into a path: the old keys inside the recording's time span give way to
 * the new ones, those outside it stay (so you can re-fly one stretch of a clip).
 */
export function mergeRecording(existing: readonly CamKey[] | undefined, recorded: readonly CamKey[]): CamKey[] {
  const fresh = thinPath(recorded);
  if (!fresh.length) return existing ? [...existing] : [];
  const a = fresh[0].t;
  const b = fresh[fresh.length - 1].t;
  const kept = (existing ?? []).filter((k) => k.t < a - PATH_KEY_GAP_MS / 2 || k.t > b + PATH_KEY_GAP_MS / 2);
  const all = [...kept, ...fresh].sort((x, y) => x.t - y.t).map(roundKey);
  for (let i = 1; i < all.length; i++) all[i].yaw = unwrapNear(all[i - 1].yaw, all[i].yaw);
  return all.slice(0, MAX_PATH_KEYS);
}
