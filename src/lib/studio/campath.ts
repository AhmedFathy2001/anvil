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
import type { ActorPoint, CameraPose, Vec3 } from '@/lib/replay3d/camera/types';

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
  /** Slower, for fine moves (alt). */
  slow?: boolean;
  /** The flying speed picked with the wheel (1: FLY_SPEED). */
  speed?: number;
  /**
   * How fast the replay plays meanwhile (0.25 records at a quarter speed). Flying is measured in
   * clip time, so a move flown at 0.25x plays back at the speed it would have had at 1x, only done
   * with four times longer to get it right.
   */
  rate?: number;
}

/** Flying speed, tiles a second of clip time (shift: three times, alt: a third). */
export const FLY_SPEED = 4;
/** The wheel's flying speed steps. */
export const FLY_SPEEDS = [0.25, 0.35, 0.5, 0.7, 1, 1.4, 2, 2.8, 4] as const;
/** The wheel's speed one notch up (+1) or down (-1). */
export function nextFlySpeed(speed: number, dir: 1 | -1): number {
  let i = FLY_SPEEDS.findIndex((s) => s >= speed - 1e-9);
  if (i < 0) i = FLY_SPEEDS.length - 1;
  return FLY_SPEEDS[clamp(i + dir, 0, FLY_SPEEDS.length - 1)];
}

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
    const speed = FLY_SPEED * (input.fast ? 3 : input.slow ? 1 / 3 : 1) * (input.speed ?? 1) * (input.rate ?? 1) * dt;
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

const KEY_FIELDS = ['x', 'y', 'z', 'yaw', 'pitch', 'fov'] as const;
type KeyField = (typeof KEY_FIELDS)[number];

/**
 * A local linear fit: the value at `t` of the straight line that best fits the samples near it,
 * each weighted by a bell of width `sigma` ms round `t`. It smooths wobble away like an average does,
 * but keeps a steady move steady and does not drag the ends of a path in towards the middle.
 */
function localLinear(ts: readonly number[], vs: readonly number[], t: number, sigma: number, from = 0, to = ts.length - 1): number {
  let s0 = 0;
  let s1 = 0;
  let s2 = 0;
  let v0 = 0;
  let v1 = 0;
  const reach = sigma * 3;
  for (let j = from; j <= to; j++) {
    const d = ts[j] - t;
    if (d < -reach) continue;
    if (d > reach) break;
    const w = Math.exp((-d * d) / (2 * sigma * sigma));
    s0 += w;
    s1 += w * d;
    s2 += w * d * d;
    v0 += w * vs[j];
    v1 += w * d * vs[j];
  }
  if (s0 <= 0) return NaN;
  const det = s0 * s2 - s1 * s1;
  // One sample in reach (or all at one moment): its value; else the fitted line's.
  return det > 1e-9 * s0 * s0 ? (s2 * v0 - s1 * v1) / det : v0 / s0;
}

/** Each field of `keys` fitted over its neighbours (sigma ms; turning and moving each their own). */
function fitKeys(keys: readonly CamKey[], at: readonly number[], sigmaPos: number, sigmaTurn: number): CamKey[] {
  const ts = keys.map((k) => k.t);
  const out = at.map((t) => ({ t }) as CamKey);
  for (const f of KEY_FIELDS) {
    const vs = keys.map((k) => k[f]);
    const sigma = f === 'yaw' || f === 'pitch' ? sigmaTurn : sigmaPos;
    // Find the window start once per output time (keys are in time order).
    let lo = 0;
    for (let i = 0; i < at.length; i++) {
      while (lo < ts.length - 1 && ts[lo] < at[i] - sigma * 3) lo++;
      const v = sigma > 0 ? localLinear(ts, vs, at[i], sigma, lo) : NaN;
      out[i][f] = Number.isFinite(v) ? v : (keys.find((k) => k.t === at[i])?.[f] ?? vs[Math.min(lo, vs.length - 1)]);
    }
  }
  for (const k of out) {
    k.pitch = clamp(k.pitch, -PITCH_LIMIT, PITCH_LIMIT);
    k.fov = clamp(k.fov, FOV_MIN, FOV_MAX);
  }
  return out;
}

/**
 * Samples thinned to keys at least `gap` ms apart (the first and last always kept), yaw unwrapped.
 * Each key is the samples round it fitted (a bell half a gap wide), not the one sample that landed
 * there: a tremble faster than the keys can hold is averaged out instead of frozen into them.
 */
export function thinPath(samples: readonly CamKey[], gap = PATH_KEY_GAP_MS): CamKey[] {
  const sorted = [...samples].filter((k) => KEY_FIELDS.every((f) => Number.isFinite(k[f])) && Number.isFinite(k.t)).sort((a, b) => a.t - b.t);
  // One sample per moment, yaw unwrapped along the way (so the fit never averages across a wrap).
  const raw: CamKey[] = [];
  for (const k of sorted) {
    const last = raw[raw.length - 1];
    if (last && k.t === last.t) continue;
    raw.push({ ...k, yaw: last ? unwrapNear(last.yaw, k.yaw) : k.yaw });
  }
  const at: number[] = [];
  for (const k of raw) if (!at.length || k.t - at[at.length - 1] >= gap) at.push(k.t);
  const end = raw[raw.length - 1];
  if (end && at[at.length - 1] !== end.t) {
    if (at.length > 1 && end.t - at[at.length - 1] < gap / 2) at[at.length - 1] = end.t;
    else at.push(end.t);
  }
  const out = raw.length > 2 ? fitKeys(raw, at, gap / 2, gap / 2) : raw.map((k) => ({ ...k }));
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

/** Key `i` gone (null when it is the last one: the path goes with it). */
export function deleteKey(keys: readonly CamKey[], i: number): CamKey[] | null {
  if (keys.length <= 1 || !keys[i]) return null;
  return keys.filter((_, j) => j !== i);
}

const r = (v: number, d: number) => Math.round(v * d) / d;
const fin = (v: unknown): v is number => typeof v === 'number' && Number.isFinite(v);

/** A path from untrusted JSON (null when there isn't a usable one: no keys). */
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
  return out.length >= 1 ? out : null;
}

/** A key rounded for saving (the same rounding parsePath applies). */
export const roundKey = (k: CamKey): CamKey => ({ t: Math.round(k.t), x: r(k.x, 1000), y: r(k.y, 1000), z: r(k.z, 1000), yaw: r(k.yaw, 10000), pitch: r(k.pitch, 10000), fov: r(k.fov, 100) });

/** Old keys this long after a re-flown stretch give way too, so the curve bends back onto the old path instead of snapping to it. */
export const BRIDGE_MS = 400;

/**
 * A fresh recording laid into a path: the old keys inside the recording's time span give way to
 * the new ones, those outside it stay (so you can re-fly one stretch of a clip). Just after the
 * stretch a short gap is left for the curve to carry the new move back onto the old one.
 */
export function mergeRecording(existing: readonly CamKey[] | undefined, recorded: readonly CamKey[]): CamKey[] {
  const fresh = thinPath(recorded);
  if (!fresh.length) return existing ? [...existing] : [];
  const a = fresh[0].t;
  const b = fresh[fresh.length - 1].t;
  const kept = (existing ?? []).filter((k) => k.t < a - PATH_KEY_GAP_MS / 2 || k.t > b + BRIDGE_MS);
  const all = [...kept, ...fresh].sort((x, y) => x.t - y.t).map(roundKey);
  for (let i = 1; i < all.length; i++) all[i].yaw = unwrapNear(all[i - 1].yaw, all[i].yaw);
  return all.slice(0, MAX_PATH_KEYS);
}

/** Two keys closer than this are one moment: adding a key there replaces the one that was. */
export const KEY_SNAP_MS = 60;

/** A keyframe added to a path (its yaw turned the near way from its neighbour's); one too near an old key replaces it. */
export function addKey(keys: readonly CamKey[] | undefined, key: CamKey): CamKey[] {
  const k = roundKey(key);
  const rest = (keys ?? []).filter((x) => Math.abs(x.t - k.t) >= KEY_SNAP_MS);
  if (rest.length >= MAX_PATH_KEYS) return [...(keys ?? [])];
  const all = [...rest, k].sort((x, y) => x.t - y.t);
  const i = all.indexOf(k);
  const near = all[i - 1] ?? all[i + 1];
  if (near) k.yaw = r(unwrapNear(near.yaw, k.yaw), 10000);
  // Later keys stay the near way round from the new one.
  for (let j = i + 1; j < all.length; j++) all[j] = { ...all[j], yaw: unwrapNear(all[j - 1].yaw, all[j].yaw) };
  return all;
}

// ── Shaping: what makes a shaky hand look like a camera operator ──────────────────────────────

/**
 * How a path plays. smooth: 0 plays the keys as flown, 1 irons out every wobble (the Smoothing
 * slider); ease: starts and ends at rest; even: the camera keeps one speed along the whole path
 * (the keys' times only set where it starts and ends); lookAt: the camera turns to keep the clip's
 * subject in the middle and the path only moves it.
 */
export interface PathStyle {
  smooth: number;
  ease: boolean;
  even: boolean;
  lookAt: boolean;
}

/** A path saved before it had a style: played exactly as its keys say. */
export const RAW_STYLE: PathStyle = { smooth: 0, ease: false, even: false, lookAt: false };

/** A path's style from untrusted JSON (undefined: none saved). */
export function parsePathStyle(v: unknown): PathStyle | undefined {
  if (!v || typeof v !== 'object') return undefined;
  const o = v as Record<string, unknown>;
  return { smooth: fin(o.smooth) ? r(clamp(o.smooth, 0, 1), 100) : 0, ease: o.ease === true, even: o.even === true, lookAt: o.lookAt === true };
}

/** At full smoothing, the bell (sigma, ms) a move is fitted over; turning gets a little more (hands shake most in the look). */
const SMOOTH_POS_MS = 900;
const SMOOTH_TURN_MS = 1100;
/** How long the camera takes to get going and to come to rest with ease on (at most this share of a short path). */
export const EASE_MS = 800;
const EASE_MAX_SHARE = 0.35;
/** For even speed, a radian of turn counts as this many tiles of travel (so a pan in place keeps one pace too). */
const TURN_TILES = 3;

/**
 * The ease-in-out time warp over a path's span, 0..1 to 0..1: the camera's speed rises from rest
 * over the first `a` of it on a smooth curve, holds, and falls back to rest over the last `a`
 * (a trapezoid with rounded corners, so nothing lurches).
 */
export function easeWarp(x: number, a: number): number {
  const u = clamp(x, 0, 1);
  if (a <= 0) return u;
  const vmax = 1 / (1 - a);
  // The integral of smoothstep, u^3 - u^4/2 (0.5 at u = 1).
  const F = (q: number) => q * q * q - (q * q * q * q) / 2;
  if (u < a) return vmax * a * F(u / a);
  if (u > 1 - a) return 1 - vmax * a * F((1 - u) / a);
  return vmax * (a / 2 + (u - a));
}

interface Shaped {
  keys: CamKey[];
  t0: number;
  t1: number;
  ease: number;
  /** For even speed: base-curve times and the distance travelled by each (null: off or no travel). */
  table: { ts: Float64Array; ds: Float64Array } | null;
}

const shapedMemo = new WeakMap<readonly CamKey[], Map<string, Shaped>>();

function shape(keys: readonly CamKey[], style: PathStyle): Shaped {
  const key = `${style.smooth}|${style.ease}|${style.even}`;
  let byStyle = shapedMemo.get(keys);
  if (!byStyle) shapedMemo.set(keys, (byStyle = new Map()));
  const had = byStyle.get(key);
  if (had) return had;
  const t0 = keys[0].t;
  const t1 = keys[keys.length - 1].t;
  const span = t1 - t0;
  const smooth = clamp(style.smooth, 0, 1);
  const fitted =
    smooth > 0 && keys.length > 2
      ? fitKeys(
          keys,
          keys.map((k) => k.t),
          SMOOTH_POS_MS * smooth,
          SMOOTH_TURN_MS * smooth,
        )
      : keys.map((k) => ({ ...k }));
  const ease = style.ease && span > 0 ? Math.min(EASE_MAX_SHARE, EASE_MS / span) : 0;
  let table: Shaped['table'] = null;
  if (style.even && span > 0 && fitted.length > 1) {
    const n = Math.round(clamp(span / 20, 16, 3000));
    const ts = new Float64Array(n + 1);
    const ds = new Float64Array(n + 1);
    let prev = pathAt(fitted, t0)!;
    for (let i = 1; i <= n; i++) {
      const t = t0 + (span * i) / n;
      const p = pathAt(fitted, t)!;
      ts[i] = t;
      ds[i] = ds[i - 1] + Math.hypot(p.x - prev.x, p.y - prev.y, p.z - prev.z, TURN_TILES * (p.yaw - prev.yaw), TURN_TILES * (p.pitch - prev.pitch));
      prev = p;
    }
    ts[0] = t0;
    if (ds[n] > 1e-6) table = { ts, ds };
  }
  const out: Shaped = { keys: fitted, t0, t1, ease, table };
  if (byStyle.size > 16) byStyle.clear();
  byStyle.set(key, out);
  return out;
}

/** The base-curve time at fraction `f` of the distance along it (binary search in the table). */
function timeAtDistance(table: NonNullable<Shaped['table']>, f: number): number {
  const { ts, ds } = table;
  const want = clamp(f, 0, 1) * ds[ds.length - 1];
  let lo = 0;
  let hi = ds.length - 1;
  while (hi - lo > 1) {
    const mid = (lo + hi) >> 1;
    if (ds[mid] < want) lo = mid;
    else hi = mid;
  }
  const seg = ds[hi] - ds[lo];
  return seg > 0 ? ts[lo] + ((want - ds[lo]) / seg) * (ts[hi] - ts[lo]) : ts[lo];
}

/** Where the camera points at the subject: their position at a clip time (null when not in the scene). */
export type AimAt = (ms: number) => Vec3 | null;

/**
 * The camera on a styled path at scene ms `t`, a pure function of `t` (what makes the viewport and
 * the export agree frame for frame): fitted keys, then the ease and even-speed time warps, then the
 * subject lock. Held at the ends.
 */
export function shapedAt(keys: readonly CamKey[], t: number, style: PathStyle = RAW_STYLE, aim?: AimAt | null): Omit<CamKey, 't'> | null {
  if (!keys.length) return null;
  const sh = shape(keys, style);
  let u = t;
  const span = sh.t1 - sh.t0;
  if (span > 0 && (sh.ease > 0 || sh.table)) {
    const x = clamp((t - sh.t0) / span, 0, 1);
    const f = sh.ease > 0 ? easeWarp(x, sh.ease) : x;
    u = sh.table ? timeAtDistance(sh.table, f) : sh.t0 + f * span;
  }
  const p = pathAt(sh.keys, u);
  if (!p) return null;
  if (style.lookAt && aim) {
    const at = aim(t);
    if (at) {
      const d = { x: at.x - p.x, y: at.y - p.y, z: at.z - p.z };
      if (Math.hypot(d.x, d.y, d.z) > 0.5) {
        const a = anglesOf(d);
        return { ...p, yaw: unwrapNear(p.yaw, a.yaw), pitch: clamp(a.pitch, -PITCH_LIMIT, PITCH_LIMIT) };
      }
    }
  }
  return p;
}

/** A segment's camera on its path at scene ms `t` (null: no path). The one function the viewport and the export both call. */
export function segmentPathPose(seg: { path?: readonly CamKey[]; pathStyle?: PathStyle }, t: number, aim?: AimAt | null): CameraPose | null {
  if (!seg.path?.length) return null;
  const k = shapedAt(seg.path, t, seg.pathStyle ?? RAW_STYLE, aim);
  return k ? keyPose(k) : null;
}

/** How high on the subject the camera aims (tiles above their feet: about the chest). */
const AIM_HEIGHT = 1;
/** The subject's position is averaged over a bell this wide (ms), read on a fixed grid of clip times. */
const AIM_SIGMA_MS = 220;
const AIM_GRID_MS = 50;
/** Further than this from where they are now (tiles) is a teleport: left out of the average. */
const AIM_TELEPORT = 6;

/**
 * Where to aim at a subject over time, from actor positions (`find(ms)`: their feet then, or null).
 * The positions are read on a fixed grid of clip times and averaged with weights that slide with `t`,
 * so the aim glides through tile-to-tile steps and is the same whatever order frames are drawn in.
 */
export function subjectAim(find: (ms: number) => Vec3 | null): AimAt {
  const memo = new Map<number, Vec3 | null>();
  const at = (g: number) => {
    let v = memo.get(g);
    if (v === undefined) {
      if (memo.size > 4000) memo.clear();
      v = find(g);
      memo.set(g, v);
    }
    return v;
  };
  return (t) => {
    const here = at(Math.round(t / AIM_GRID_MS) * AIM_GRID_MS);
    if (!here) return null;
    let w = 0;
    let x = 0;
    let y = 0;
    let z = 0;
    const g0 = Math.floor((t - AIM_SIGMA_MS * 2.5) / AIM_GRID_MS);
    const g1 = Math.ceil((t + AIM_SIGMA_MS * 2.5) / AIM_GRID_MS);
    for (let g = g0; g <= g1; g++) {
      const p = at(g * AIM_GRID_MS);
      if (!p || Math.hypot(p.x - here.x, p.z - here.z) > AIM_TELEPORT) continue;
      const d = g * AIM_GRID_MS - t;
      const k = Math.exp((-d * d) / (2 * AIM_SIGMA_MS * AIM_SIGMA_MS));
      w += k;
      x += p.x * k;
      y += p.y * k;
      z += p.z * k;
    }
    return w > 0 ? { x: x / w, y: y / w + AIM_HEIGHT, z: z / w } : null;
  };
}

const aims = new WeakMap<object, Map<string, AimAt>>();

/**
 * The aim at a subject (an actor's key; "me" falls back as the shots do) for one loaded replay,
 * kept per replay (`memo`: its playback) so its readings are shared by every frame.
 */
export function actorAim(memo: object, actorsAt: (ms: number) => readonly ActorPoint[], subject: string): AimAt {
  let bySubject = aims.get(memo);
  if (!bySubject) aims.set(memo, (bySubject = new Map()));
  let a = bySubject.get(subject);
  if (!a) {
    a = subjectAim((ms) => {
      const actors = actorsAt(ms);
      const who = actors.find((x) => x.key === subject) ?? actors.find((x) => x.key === 'me');
      return who ? who.pos : null;
    });
    bySubject.set(subject, a);
  }
  return a;
}
