/**
 * Camera presets, directed like a game broadcast: each shot sets a goal for a camera rig (what it
 * looks at, the bearing it looks from, how high and how far), and the rig follows that goal on
 * critically damped springs, so the camera never steps with the tick-by-tick movement, never snaps
 * when the subject turns, and eases into every change. It cuts only when the subject teleports (a
 * raid's next room). A shot frames its subject a little below the middle, with whoever they fight
 * in shot too, and rises or pulls in when the map (a wall, a big rock) would hide them.
 *
 * Still a pure function of time: the rig is worked out step by step from the shot's start, so the
 * same moment comes out the same in the preview and the export. Given `memo` (one per loaded replay),
 * the steps are kept and a playing clip costs one or two steps a frame; without it, each moment is
 * worked out from a few seconds before it (the springs have settled by then).
 */
import type { ActorPoint, CameraPose, PresetId, ShotContext, Vec3 } from './types';

export const DEFAULT_FOV = 45;
/** Roughly chest height of a player, in tiles: where the camera aims. */
const AIM_HEIGHT = 1;

const v = (x: number, y: number, z: number): Vec3 => ({ x, y, z });
const add = (a: Vec3, b: Vec3): Vec3 => v(a.x + b.x, a.y + b.y, a.z + b.z);
const lerpV = (a: Vec3, b: Vec3, f: number): Vec3 => v(a.x + (b.x - a.x) * f, a.y + (b.y - a.y) * f, a.z + (b.z - a.z) * f);
const flat = (a: Vec3, b: Vec3) => Math.hypot(a.x - b.x, a.z - b.z);
const DEG = Math.PI / 180;
/** The angle a turned toward b the short way, radians. */
const angleTo = (a: number, b: number) => {
  let d = (b - a) % (Math.PI * 2);
  if (d > Math.PI) d -= Math.PI * 2;
  if (d < -Math.PI) d += Math.PI * 2;
  return d;
};

function subjectOf(actors: ActorPoint[], key: string): ActorPoint | undefined {
  return actors.find((a) => a.key === key) ?? actors.find((a) => a.key === 'me') ?? actors[0];
}

// ── The rig ──────────────────────────────────────────────────────────────────────────────────

/** Where the camera looks (`target`), the ground bearing it looks from (radians: 0 east, π/2 south), how high (radians above level) and how far (tiles). */
interface Rig {
  target: Vec3;
  yaw: number;
  pitch: number;
  dist: number;
}

/** A rig as a pose. */
function rigPose(r: Rig): CameraPose {
  const c = Math.cos(r.pitch);
  return { position: v(r.target.x + Math.cos(r.yaw) * c * r.dist, r.target.y + Math.sin(r.pitch) * r.dist, r.target.z + Math.sin(r.yaw) * c * r.dist), target: r.target, fov: DEFAULT_FOV };
}

/** What a shot sees at one step: its subject, who they fight (if anyone near), and everyone around. */
interface Seen {
  me: ActorPoint;
  other: ActorPoint | null;
  group: { centre: Vec3; radius: number };
  /** Big NPCs about (3 tiles across or more): what may stand between the camera and the subject. */
  big: { pos: Vec3; size: number }[];
}

/** NPCs this many tiles across or more count as able to hide the subject (Olm's head, Verzik, Nex...). */
const BIG_NPC = 3;

/** Whether a big NPC stands across the line from `a` to `b`: within its footprint, below its height. */
function bulkBetween(big: Seen['big'], a: Vec3, b: Vec3): boolean {
  const dx = b.x - a.x;
  const dz = b.z - a.z;
  const l2 = dx * dx + dz * dz;
  for (const n of big) {
    const u = l2 > 1e-9 ? ((n.pos.x - a.x) * dx + (n.pos.z - a.z) * dz) / l2 : 0;
    if (u <= 0.05 || u >= 1) continue;
    const px = a.x + dx * u;
    const pz = a.z + dz * u;
    const r = n.size * 0.45;
    if (Math.hypot(n.pos.x - px, n.pos.z - pz) > r) continue;
    // The line's height there against the model's (about as tall as it is wide).
    if (a.y + (b.y - a.y) * u < n.pos.y + n.size * 0.9) return true;
  }
  return false;
}

/** Who the subject fights: the one given (the player's last hit), else the nearest NPC within reach facing them. */
const FIGHT_REACH = 12;
/** How near an NPC must be to count as who someone fights, when no one says. */
const NEAR_FIGHT = 6;
function seenAt(ctx: ShotContext, ms: number): Seen | null {
  const actors = ctx.actorsAt(ms);
  const me = subjectOf(actors, ctx.subject);
  if (!me) return null;
  const named = ctx.opponentAt?.(ms);
  let other = named ? (actors.find((a) => a.key === named) ?? null) : null;
  // Not told: the nearest NPC close by (who someone else is most likely fighting).
  if (!ctx.opponentAt && !other) {
    let best = NEAR_FIGHT;
    for (const a of actors) {
      if (a === me || a.key[0] !== 'n') continue;
      const d = flat(a.pos, me.pos);
      if (d < best) {
        best = d;
        other = a;
      }
    }
  }
  if (other && flat(other.pos, me.pos) > FIGHT_REACH) other = null;
  const big: Seen['big'] = [];
  if (ctx.bulkOf)
    for (const a of actors) {
      if (a === me || a.key[0] !== 'n') continue;
      const size = ctx.bulkOf(a.key);
      if (size >= BIG_NPC && flat(a.pos, me.pos) < 25) big.push({ pos: a.pos, size });
    }
  return { me, other, group: nearGroup(actors, me), big };
}

/**
 * Who a wide shot holds: the subject and the actors near it, each counted fully within NEAR_FULL
 * tiles of the subject and fading out by NEAR_MAX (one far NPC must not pull the camera over the void).
 */
const NEAR_FULL = 9;
const NEAR_MAX = 14;
function nearGroup(actors: ActorPoint[], me: ActorPoint): { centre: Vec3; radius: number } {
  const weighted = actors.map((a) => ({ a, w: a === me ? 1 : Math.min(1, Math.max(0, (NEAR_MAX - flat(a.pos, me.pos)) / (NEAR_MAX - NEAR_FULL))) })).filter((x) => x.w > 0);
  let wsum = 0;
  let c = v(0, 0, 0);
  for (const { a, w } of weighted) {
    c = add(c, v(a.pos.x * w, a.pos.y * w, a.pos.z * w));
    wsum += w;
  }
  const centre = v(c.x / wsum, c.y / wsum, c.z / wsum);
  const radius = Math.max(0, ...weighted.map(({ a, w }) => flat(a.pos, centre) * w));
  return { centre, radius };
}

/** Half the view's narrower angle (radians) at this output shape. */
function halfAngle(aspect: number): number {
  const halfV = (DEFAULT_FOV / 2) * DEG;
  return Math.min(halfV, Math.atan(Math.tan(halfV) * Math.max(0.2, aspect)));
}

/** How far to stand to hold `radius` tiles round the target, with a margin, at this shape. */
const holdDist = (radius: number, aspect: number) => (radius + 2) / Math.tan(halfAngle(aspect));

/** Aims a little above the subject so they sit below the middle of the frame (the lower third, not the edge). */
const lowerThird = (at: Vec3, dist: number, pitch: number) => v(at.x, at.y + AIM_HEIGHT + dist * Math.tan((DEFAULT_FOV / 2) * DEG) * 0.3 * Math.cos(pitch), at.z);

/**
 * Frames the subject and who they fight: the centre leans `lean` of the way to them, and the camera
 * backs off to hold both. Looking along the line between them (from behind) the gap runs up the frame,
 * so the frame's height counts; from the side it runs across, so its width does.
 */
function pair(s: Seen, lean: number, aspect: number, dist: number, side = false): { at: Vec3; dist: number } {
  if (!s.other) return { at: s.me.pos, dist };
  const gap = flat(s.me.pos, s.other.pos) * Math.max(lean, 1 - lean);
  const need = side ? holdDist(gap, aspect) : (gap * 0.6 + 2) / Math.tan((DEFAULT_FOV / 2) * DEG);
  return { at: lerpV(s.me.pos, s.other.pos, lean), dist: Math.min(dist * 2.2, Math.max(dist, need)) };
}

/** A wide shot's centre: the group's, drawn halfway back to the subject (who must stay well in frame). */
const groupAt = (s: Seen): Vec3 => lerpV(s.me.pos, s.group.centre, 0.5);

// ── The shots ────────────────────────────────────────────────────────────────────────────────

/**
 * The bearing behind the subject: away from who they fight, else away from where they head, else
 * from where they face. It changes only for a real change of way (over 35 degrees) that lasts half a
 * second: a step aside, a glance or a tick facing the wrong way does not move the camera.
 */
interface Steer {
  heading: number;
  pending: number;
  since: number;
}
const TURN_MIN = 35 * DEG;
const TURN_HOLD_MS = 500;
function wantBehind(s: Seen, moved: Vec3 | null): number {
  const from = s.other ? v(s.me.pos.x - s.other.pos.x, 0, s.me.pos.z - s.other.pos.z) : moved && Math.hypot(moved.x, moved.z) > 0.0005 ? v(-moved.x, 0, -moved.z) : v(-s.me.facing.x, 0, -s.me.facing.z);
  return Math.hypot(from.x, from.z) < 1e-6 ? Number.NaN : Math.atan2(from.z, from.x);
}
function steerOn(prev: Steer, want: number, ms: number): Steer {
  if (Number.isNaN(want)) return prev;
  if (Number.isNaN(prev.heading)) return { heading: want, pending: Number.NaN, since: ms };
  if (Math.abs(angleTo(prev.heading, want)) <= TURN_MIN) return { ...prev, pending: Number.NaN };
  if (Number.isNaN(prev.pending) || Math.abs(angleTo(prev.pending, want)) > 20 * DEG) return { ...prev, pending: want, since: ms };
  return ms - prev.since >= TURN_HOLD_MS ? { heading: want, pending: Number.NaN, since: ms } : prev;
}

/** Behind the way the subject mostly faces over the next HEADING_MS (NaN when they never face anywhere). */
const HEADING_MS = 2400;
function settledBehind(ctx: ShotContext, ms: number): number {
  let x = 0;
  let z = 0;
  for (let i = 0; i < 9; i++) {
    const a = subjectOf(ctx.actorsAt(ms + (HEADING_MS * i) / 8), ctx.subject);
    if (!a) continue;
    x += a.facing.x * (9 - i);
    z += a.facing.z * (9 - i);
  }
  return Math.hypot(x, z) > 1e-6 ? Math.atan2(-z, -x) : Number.NaN;
}

/** A shot's goal for the rig at one step. */
type Goal = (s: Seen, ctx: ShotContext, steer: Steer, sec: number) => Rig;

const GOALS: Record<Exclude<PresetId, 'free' | 'yourView'>, Goal> = {
  // Behind and above at a medium distance, about 35 degrees down: the subject and their fight ahead.
  follow: (s, ctx, st) => {
    const pitch = 35 * DEG;
    const p = pair(s, 0.35, ctx.aspect, 11);
    return { target: lowerThird(p.at, p.dist, pitch), yaw: st.heading, pitch, dist: p.dist };
  },
  // Close over the shoulder, looking past them at who they fight (else where they go).
  shoulder: (s, ctx, st) => {
    const pitch = 20 * DEG;
    const p = pair(s, 0.55, ctx.aspect, 6);
    return { target: v(p.at.x, p.at.y + AIM_HEIGHT * 1.4, p.at.z), yaw: st.heading + 18 * DEG, pitch, dist: p.dist };
  },
  // The whole fight from high, behind and to one side: everyone round the subject.
  wide: (s, ctx, st) => {
    const pitch = 50 * DEG;
    const dist = Math.min(30, Math.max(14, holdDist(s.group.radius, ctx.aspect) * 0.8));
    const c = groupAt(s);
    return { target: v(c.x, c.y + AIM_HEIGHT, c.z), yaw: st.heading + 45 * DEG, pitch, dist };
  },
  // Straight down, north up: where everyone stands.
  topDown: (s, ctx) => {
    const dist = Math.min(30, Math.max(16, holdDist(s.group.radius, ctx.aspect) * 0.8));
    return { target: groupAt(s), yaw: Math.PI / 2, pitch: 84 * DEG, dist };
  },
  // A slow circle round the subject (a turn in 30 s).
  orbit: (s, ctx, st, sec) => {
    const pitch = 36 * DEG;
    const p = pair(s, 0.3, ctx.aspect, 11, true);
    return { target: lowerThird(p.at, p.dist, pitch), yaw: st.heading + (sec * Math.PI * 2) / 30, pitch, dist: p.dist };
  },
  // From the side of the fight: the subject on one side, the boss on the other, both whole.
  boss: (s, ctx, st) => {
    const pitch = 26 * DEG;
    if (!s.other) return GOALS.follow(s, ctx, st, 0);
    const across = Math.atan2(s.other.pos.z - s.me.pos.z, s.other.pos.x - s.me.pos.x) + Math.PI / 2;
    // Of the two sides, the one nearer where the camera is behind the subject.
    const side = Math.abs(angleTo(st.heading, across)) < Math.PI / 2 ? across : across + Math.PI;
    const p = pair(s, 0.5, ctx.aspect, 12, true);
    return { target: v(p.at.x, p.at.y + AIM_HEIGHT * 2, p.at.z), yaw: side, pitch, dist: p.dist + 3 };
  },
  // Low and close, looking up at the subject: a dramatic angle.
  low: (s, ctx, st) => {
    // Close on the subject alone (who they fight looms behind, part in frame).
    const at = s.other ? lerpV(s.me.pos, s.other.pos, 0.15) : s.me.pos;
    return { target: v(at.x, at.y + AIM_HEIGHT * 1.6, at.z), yaw: st.heading - 25 * DEG, pitch: 8 * DEG, dist: 6 };
  },
  // Starts close behind and rises away over the shot.
  pullOut: (s, ctx, st, sec) => {
    const k = 1 - Math.exp(-sec / 6);
    const pitch = (25 + 30 * k) * DEG;
    const dist = 6 + 20 * k;
    return { target: lowerThird(s.me.pos, dist, pitch), yaw: st.heading, pitch, dist };
  },
  // From far out, creeps in on the subject.
  pushIn: (s, ctx, st, sec) => {
    const k = Math.exp(-sec / 3.5);
    const pitch = (30 + 25 * k) * DEG;
    const dist = 6 + 18 * k;
    return { target: lowerThird(s.me.pos, dist, pitch), yaw: st.heading, pitch, dist };
  },
};

// ── Following the goal ───────────────────────────────────────────────────────────────────────

/** The rig works out at this step (ms). */
const STEP_MS = 25;
/** Spring speeds (radians a second): where it looks, its bearing, its height and distance. */
const W_TARGET = 3.5;
const W_YAW = 1.8;
const W_PITCH = 2.5;
const W_DIST = 2.5;
/** A subject moving further than this in one step teleported: the camera cuts there. */
const CUT_TILES = 2.5;
/** Without a memo, how far back the rig starts (the springs settle well within it). */
const WARM_MS = 4000;
/** How often the line to the subject is checked for the map in the way (ms), and the most it rises for it. */
const LOOK_EVERY_MS = 100;
const RISE_MAX = 40 * DEG;

interface State {
  rig: Rig;
  vel: { target: Vec3; yaw: number; pitch: number; dist: number };
  steer: Steer;
  at: Vec3;
  /** How much it has risen (radians) and pulled in (share) to see past the map. */
  rise: number;
  pull: number;
}

const zero = () => ({ target: v(0, 0, 0), yaw: 0, pitch: 0, dist: 0 });

/** The fastest the camera sweeps round or up (tiles a second along its arc), and the fastest its aim and distance move. */
const ARC_MAX = 7;
const MOVE_MAX = 7;

/** A spring step's [x, vel] with the speed held to `max` (from x0). */
function capped(x0: number, x: number, vel: number, max: number, dt: number): [number, number] {
  if (Math.abs(vel) <= max) return [x, vel];
  const v1 = Math.sign(vel) * max;
  return [x0 + v1 * dt, v1];
}

/** One critically damped spring step of x toward goal (velocity vel): returns [x, vel]. */
function spring(x: number, vel: number, goal: number, w: number, dt: number): [number, number] {
  const a = w * w * (goal - x) - 2 * w * vel;
  const nv = vel + a * dt;
  return [x + nv * dt, nv];
}

/** Rises (then pulls in) while the map blocks the line from the subject to the camera; settles back when clear. */
function clearView(ctx: ShotContext, s: Seen, g: Rig, aim: Vec3, st: State): void {
  if (!ctx.blocked && !s.big.length) return;
  const blocked = (a: Vec3, b: Vec3) => bulkBetween(s.big, a, b) || !!ctx.blocked?.(a, b);
  const pose = rigPose({ ...g, pitch: Math.min(85 * DEG, g.pitch + st.rise), dist: g.dist * (1 - st.pull) });
  const hit = blocked(aim, pose.position);
  if (hit) {
    if (st.rise < RISE_MAX) st.rise = Math.min(RISE_MAX, st.rise + 10 * DEG);
    else st.pull = Math.min(0.6, st.pull + 0.15);
  } else {
    // Back down only when the lower view is clear too.
    const lower = rigPose({ ...g, pitch: Math.min(85 * DEG, g.pitch + Math.max(0, st.rise - 10 * DEG)), dist: g.dist * (1 - Math.max(0, st.pull - 0.15)) });
    if (!blocked(aim, lower.position)) {
      if (st.pull > 0) st.pull = Math.max(0, st.pull - 0.15);
      else st.rise = Math.max(0, st.rise - 10 * DEG);
    }
  }
}

function step(preset: keyof typeof GOALS, ctx: ShotContext, ms: number, prev: State | null, i: number): State | null {
  const s = seenAt(ctx, ms);
  if (!s) return prev;
  const at = s.me.pos;
  const cut = !prev || flat(at, prev.at) > CUT_TILES || Math.abs(at.y - prev.at.y) > CUT_TILES;
  const moved = prev && !cut ? v((at.x - prev.at.x) / STEP_MS, 0, (at.z - prev.at.z) / STEP_MS) : null;
  // A shot opening on someone standing still looks from behind the way they settle to face over the
  // next seconds (a recording's first tick often has them facing south, then turning at once).
  const want = wantBehind(s, moved);
  const opening = s.other ? want : settledBehind(ctx, ms);
  const steer = cut || !prev ? { heading: Number.isNaN(opening) ? want : opening, pending: Number.NaN, since: ms } : steerOn(prev.steer, want, ms);
  const sec = Math.max(0, ms - ctx.start) / 1000;
  const g = GOALS[preset](s, ctx, steer, sec);
  if (Number.isNaN(g.yaw)) g.yaw = prev?.rig.yaw ?? 0;
  const st: State = cut || !prev ? { rig: g, vel: zero(), steer, at, rise: 0, pull: 0 } : { ...prev, steer, at };
  if (i % Math.round(LOOK_EVERY_MS / STEP_MS) === 0 || cut) clearView(ctx, s, g, v(at.x, at.y + AIM_HEIGHT, at.z), st);
  const goal: Rig = { ...g, pitch: Math.min(85 * DEG, g.pitch + st.rise), dist: g.dist * (1 - st.pull) };
  if (cut || !prev) return { ...st, rig: goal };
  const dt = STEP_MS / 1000;
  const r = prev.rig;
  const vl = prev.vel;
  const [tx, vx] = spring(r.target.x, vl.target.x, goal.target.x, W_TARGET, dt);
  const [ty, vy] = spring(r.target.y, vl.target.y, goal.target.y, W_TARGET, dt);
  const [tz, vz] = spring(r.target.z, vl.target.z, goal.target.z, W_TARGET, dt);
  // The bearing the short way round.
  // Turning and tilting are held to an arc speed: a far camera (Wide, Boss) would otherwise sweep tiles a frame.
  const arc = ARC_MAX / Math.max(1, r.dist);
  const [yaw, vyaw] = capped(r.yaw, ...spring(r.yaw, vl.yaw, r.yaw + angleTo(r.yaw, goal.yaw), W_YAW, dt), arc, dt);
  const [pitch, vp] = capped(r.pitch, ...spring(r.pitch, vl.pitch, goal.pitch, W_PITCH, dt), arc, dt);
  const [dist, vd] = capped(r.dist, ...spring(r.dist, vl.dist, goal.dist, W_DIST, dt), MOVE_MAX, dt);
  // The aim point too (cuts aside: a teleport cuts above).
  const tv = Math.hypot(vx, vy, vz);
  const k = tv > MOVE_MAX ? MOVE_MAX / tv : 1;
  const target = k < 1 ? v(r.target.x + vx * k * dt, r.target.y + vy * k * dt, r.target.z + vz * k * dt) : v(tx, ty, tz);
  return { ...st, rig: { target, yaw, pitch, dist }, vel: { target: v(vx * k, vy * k, vz * k), yaw: vyaw, pitch: vp, dist: vd } };
}

const memos = new WeakMap<object, Map<string, (State | null)[]>>();

/** The rig of `preset` at ctx.t, followed from the shot's start (ctx.start). */
function rigAt(preset: keyof typeof GOALS, ctx: ShotContext): Rig | null {
  const t = Math.max(ctx.t, ctx.start);
  let states: (State | null)[];
  let from: number;
  if (ctx.memo) {
    let m = memos.get(ctx.memo);
    if (!m) memos.set(ctx.memo, (m = new Map()));
    const key = `${preset}|${ctx.start}|${ctx.subject}|${ctx.aspect.toFixed(3)}`;
    let s = m.get(key);
    if (!s) {
      if (m.size > 48) m.clear();
      m.set(key, (s = []));
    }
    states = s;
    from = ctx.start;
  } else {
    states = [];
    from = Math.max(ctx.start, t - WARM_MS);
    from = ctx.start + Math.floor((from - ctx.start) / STEP_MS) * STEP_MS;
  }
  const f = (t - from) / STEP_MS;
  const n = Math.floor(f);
  for (let i = states.length; i <= n + 1; i++) states[i] = step(preset, ctx, from + i * STEP_MS, states[i - 1] ?? null, Math.round((from - ctx.start) / STEP_MS) + i);
  const a = states[n];
  const b = states[n + 1];
  if (!a) return b?.rig ?? null;
  if (!b) return a.rig;
  // Between two steps: straight, unless it cut there.
  const k = flat(a.at, b.at) > CUT_TILES ? (f - n >= 0.5 ? 1 : 0) : f - n;
  return { target: lerpV(a.rig.target, b.rig.target, k), yaw: a.rig.yaw + angleTo(a.rig.yaw, b.rig.yaw) * k, pitch: a.rig.pitch + (b.rig.pitch - a.rig.pitch) * k, dist: a.rig.dist + (b.rig.dist - a.rig.dist) * k };
}

/** Used when there is nothing to look at: a fixed view of the scene origin. */
export const FALLBACK_POSE: CameraPose = { position: v(10, 12, 14), target: v(0, 0, 0), fov: DEFAULT_FOV };

/** The pose of one preset at ctx.t. Never undefined: falls back to follow, then a fixed view. */
export function presetPose(preset: PresetId, ctx: ShotContext): CameraPose {
  if (preset === 'free' && ctx.freePose) return ctx.freePose;
  // Your view: exactly the player's own camera, as recorded.
  const eye = preset === 'yourView' ? ctx.eyeAt?.(ctx.t) : null;
  if (eye) return eye;
  const id = preset === 'free' || preset === 'yourView' ? 'follow' : preset;
  const rig = rigAt(id, ctx);
  return rig ? rigPose(rig) : (ctx.freePose ?? FALLBACK_POSE);
}

/** Smoothed centre of the subject's group and the radius (tiles) that holds them (at ctx.t). */
export function smoothedGroup(ctx: ShotContext, at = ctx.t): { centre: Vec3; radius: number } | undefined {
  return seenAt(ctx, at)?.group;
}

/** The subject's position and facing at clip time `at`. */
export function smoothedSubject(ctx: ShotContext, at = ctx.t): { pos: Vec3; facing: { x: number; z: number } } | undefined {
  const s = seenAt(ctx, at);
  return s ? { pos: s.me.pos, facing: s.me.facing } : undefined;
}
