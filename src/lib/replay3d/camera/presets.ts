/**
 * Camera presets: each one is a pure function of clip time and the actors' positions, so a clip
 * renders the same way every time it is exported, and seeking anywhere gives the right shot (no
 * per-frame state). Smoothing is a weighted look-back over the actors' recent positions.
 */
import type { ActorPoint, CameraPose, PresetId, ShotContext, Vec3 } from './types';

export const DEFAULT_FOV = 45;
/** Roughly chest height of a player, in tiles: where the camera aims. */
const AIM_HEIGHT = 1;
/** How far back the smoothing looks, and in how many samples. */
const SMOOTH_MS = 900;
const SMOOTH_SAMPLES = 7;

const v = (x: number, y: number, z: number): Vec3 => ({ x, y, z });
const add = (a: Vec3, b: Vec3): Vec3 => v(a.x + b.x, a.y + b.y, a.z + b.z);

function subjectOf(actors: ActorPoint[], key: string): ActorPoint | undefined {
  return actors.find((a) => a.key === key) ?? actors[0];
}

/** Weighted look-back (newest counts most) over `pick`, which may return undefined. */
function lookBack<T>(ctx: ShotContext, at: number, pick: (actors: ActorPoint[]) => T | undefined, sum: (acc: T | undefined, x: T, w: number) => T): T | undefined {
  let acc: T | undefined;
  for (let i = 0; i < SMOOTH_SAMPLES; i++) {
    const age = (SMOOTH_MS * i) / (SMOOTH_SAMPLES - 1);
    const x = pick(ctx.actorsAt(Math.max(0, at - age)));
    if (x !== undefined) acc = sum(acc, x, SMOOTH_SAMPLES - i);
  }
  return acc;
}

interface Smoothed {
  pos: Vec3;
  facing: { x: number; z: number };
}

/** The subject's smoothed position and facing at clip time `at`. */
export function smoothedSubject(ctx: ShotContext, at = ctx.t): Smoothed | undefined {
  const acc = lookBack<{ p: Vec3; f: { x: number; z: number }; w: number }>(
    ctx,
    at,
    (actors) => {
      const s = subjectOf(actors, ctx.subject);
      return s ? { p: s.pos, f: s.facing, w: 0 } : undefined;
    },
    (a, x, w) => ({
      p: v((a?.p.x ?? 0) + x.p.x * w, (a?.p.y ?? 0) + x.p.y * w, (a?.p.z ?? 0) + x.p.z * w),
      f: { x: (a?.f.x ?? 0) + x.f.x * w, z: (a?.f.z ?? 0) + x.f.z * w },
      w: (a?.w ?? 0) + w,
    }),
  );
  if (!acc || !acc.w) return undefined;
  const fl = Math.hypot(acc.f.x, acc.f.z) || 1;
  return { pos: v(acc.p.x / acc.w, acc.p.y / acc.w, acc.p.z / acc.w), facing: { x: acc.f.x / fl, z: acc.f.z / fl } };
}

/** How far the heading smoothing looks (longer than positions: in a fight the subject turns every tick). */
const HEADING_MS = 2400;
const HEADING_SAMPLES = 9;

/**
 * The direction the subject mostly faces around clip time `at`, as a unit vector: a weighted
 * look-back over HEADING_MS. Near the clip's start, where there is nothing to look back on, the
 * window is the clip's first HEADING_MS instead, so a shot that opens on the subject already faces
 * the way it settles (a recording's first tick often has it facing south, then turning at once)
 * rather than swinging round in the first second. Continuous at `at` = HEADING_MS.
 */
export function smoothedHeading(ctx: ShotContext, at = ctx.t): { x: number; z: number } | undefined {
  const end = Math.max(at, HEADING_MS);
  let x = 0;
  let z = 0;
  for (let i = 0; i < HEADING_SAMPLES; i++) {
    const s = subjectOf(ctx.actorsAt(end - (HEADING_MS * i) / (HEADING_SAMPLES - 1)), ctx.subject);
    if (!s) continue;
    const w = HEADING_SAMPLES - i;
    x += s.facing.x * w;
    z += s.facing.z * w;
  }
  const l = Math.hypot(x, z);
  return l > 1e-6 ? { x: x / l, z: z / l } : undefined;
}

/**
 * Who a wide shot holds: the subject and the actors near it, each counted fully within NEAR_FULL
 * tiles of the subject and fading out by NEAR_MAX. Taking every actor in the scene let one NPC at the
 * far edge of the loaded map pull the camera out over the void (blurry, the map's edge in shot), and
 * an actor stepping in or out of the scene made the framing jump; the fade lets them in and out smoothly.
 */
const NEAR_FULL = 9;
const NEAR_MAX = 14;

/** Weighted centre and holding radius of the actors around the subject at one moment. */
function nearGroup(actors: ActorPoint[], subject: string): { centre: Vec3; radius: number } | undefined {
  const me = subjectOf(actors, subject);
  if (!me) return undefined;
  const weighted = actors
    .map((a) => {
      const d = Math.hypot(a.pos.x - me.pos.x, a.pos.z - me.pos.z);
      const w = a === me ? 1 : Math.min(1, Math.max(0, (NEAR_MAX - d) / (NEAR_MAX - NEAR_FULL)));
      return { a, w };
    })
    .filter((x) => x.w > 0);
  let wsum = 0;
  let c = v(0, 0, 0);
  for (const { a, w } of weighted) {
    c = add(c, v(a.pos.x * w, a.pos.y * w, a.pos.z * w));
    wsum += w;
  }
  const centre = v(c.x / wsum, c.y / wsum, c.z / wsum);
  // A fading actor only stretches the frame by as much as it counts.
  const radius = Math.max(0, ...weighted.map(({ a, w }) => Math.hypot(a.pos.x - centre.x, a.pos.z - centre.z) * w));
  return { centre, radius };
}

/** Smoothed centre of the subject's group (the actors near it) and the radius (tiles) that holds them. */
export function smoothedGroup(ctx: ShotContext, at = ctx.t): { centre: Vec3; radius: number } | undefined {
  let cx = 0;
  let cy = 0;
  let cz = 0;
  let r = 0;
  let w = 0;
  for (let i = 0; i < SMOOTH_SAMPLES; i++) {
    const g = nearGroup(ctx.actorsAt(Math.max(0, at - (SMOOTH_MS * i) / (SMOOTH_SAMPLES - 1))), ctx.subject);
    if (!g) continue;
    const wt = SMOOTH_SAMPLES - i;
    cx += g.centre.x * wt;
    cy += g.centre.y * wt;
    cz += g.centre.z * wt;
    r += g.radius * wt;
    w += wt;
  }
  if (!w) return undefined;
  return { centre: v(cx / w, cy / w, cz / w), radius: r / w };
}

/** A camera `dist` tiles from `target` along ground bearing (bx, bz), `height` tiles above it. */
function offsetPose(target: Vec3, bx: number, bz: number, dist: number, height: number, fov = DEFAULT_FOV): CameraPose {
  const l = Math.hypot(bx, bz) || 1;
  return { position: v(target.x + (bx / l) * dist, target.y + height, target.z + (bz / l) * dist), target, fov };
}

const aimAt = (p: Vec3): Vec3 => v(p.x, p.y + AIM_HEIGHT, p.z);
const seconds = (ctx: ShotContext) => Math.max(0, ctx.t - ctx.start) / 1000;

/** Used when there is nothing to look at: a fixed view of the scene origin. */
export const FALLBACK_POSE: CameraPose = { position: v(10, 12, 14), target: v(0, 0, 0), fov: DEFAULT_FOV };

/** Behind and above the subject, looking where it faces. */
function follow(ctx: ShotContext): CameraPose | undefined {
  const s = smoothedSubject(ctx);
  if (!s) return undefined;
  const f = smoothedHeading(ctx) ?? s.facing;
  return offsetPose(aimAt(s.pos), -f.x, -f.z, 7, 4);
}

/** Starts close behind the subject and slowly dollies up and away (bearing fixed at the shot's start). */
function pullOut(ctx: ShotContext): CameraPose | undefined {
  const s = smoothedSubject(ctx);
  if (!s) return undefined;
  const f = smoothedHeading(ctx, ctx.start) ?? s.facing;
  const k = 1 - Math.exp(-seconds(ctx) / 6);
  return offsetPose(aimAt(s.pos), -f.x, -f.z, 5 + 19 * k, 2.5 + 11 * k);
}

/** The reverse: from far out, eases in close to the subject. */
function pushIn(ctx: ShotContext): CameraPose | undefined {
  const s = smoothedSubject(ctx);
  if (!s) return undefined;
  const f = smoothedHeading(ctx, ctx.start) ?? s.facing;
  const k = Math.exp(-seconds(ctx) / 3.5);
  return offsetPose(aimAt(s.pos), -f.x, -f.z, 4 + 18 * k, 2 + 12 * k);
}

/** How far out a wide shot may go, tiles. */
const WIDE_MAX_DIST = 30;

/** Frames the subject and the actors around it, from the south-east and well above, fitting the output's aspect. */
export function wide(ctx: ShotContext): CameraPose | undefined {
  const g = smoothedGroup(ctx);
  if (!g) return undefined;
  const halfV = (DEFAULT_FOV / 2) * (Math.PI / 180);
  const halfH = Math.atan(Math.tan(halfV) * ctx.aspect);
  const half = Math.min(halfV, halfH);
  // Never further than WIDE_MAX_DIST: beyond it the loaded map's edge comes into shot.
  const dist = Math.min(WIDE_MAX_DIST, Math.max(10, ((g.radius + 2.5) / Math.sin(half)) * 0.85));
  // 50° down: split the distance into ground run and height.
  const pitch = (50 * Math.PI) / 180;
  return offsetPose(aimAt(g.centre), 1, 1, dist * Math.cos(pitch), dist * Math.sin(pitch));
}

/** A slow circle around the subject (one turn in 24 s), starting from behind it. */
function orbit(ctx: ShotContext): CameraPose | undefined {
  const s = smoothedSubject(ctx);
  const at = smoothedSubject(ctx, ctx.start) ?? s;
  if (!s || !at) return undefined;
  const a0 = Math.atan2(-at.facing.z, -at.facing.x);
  const a = a0 + (seconds(ctx) * Math.PI * 2) / 24;
  return offsetPose(aimAt(s.pos), Math.cos(a), Math.sin(a), 9, 5);
}

/** The pose of one preset at ctx.t. Never undefined: falls back to follow, then a fixed view. */
export function presetPose(preset: PresetId, ctx: ShotContext): CameraPose {
  let p: CameraPose | undefined;
  switch (preset) {
    case 'pullOut':
      p = pullOut(ctx);
      break;
    case 'pushIn':
      p = pushIn(ctx);
      break;
    case 'wide':
      p = wide(ctx);
      break;
    case 'orbit':
      p = orbit(ctx);
      break;
    case 'free':
      p = ctx.freePose;
      break;
    case 'yourView':
      // Will use the camera the plugin recorded; until replays carry it, follow.
      p = follow(ctx);
      break;
    case 'follow':
      p = follow(ctx);
      break;
  }
  return p ?? follow(ctx) ?? ctx.freePose ?? FALLBACK_POSE;
}
