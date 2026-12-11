/**
 * Reel framing: a tall or square video (9:16, 1:1) of a replay recorded in a wide game window.
 * Instead of the whole client shrunk into the middle of the frame with black above and below
 * ("fit"), the 3D scene is drawn at the video's own shape ("fill"), through the player's own camera
 * (its recorded turn, tilt and zoom) but centred on their character, so the picture is real scene
 * edge to edge. Pure: the same segment draws the same way in the preview and in the export.
 *
 * The centre follows the character gently: it stays put while they shuffle about inside a small dead
 * zone, then catches up on a damped spring (no jitter from the tick-by-tick steps), and cuts on a
 * teleport (a raid's next room). When the player is fighting, the one they fight pulls the centre a
 * little their way and the shot widens enough to keep both in.
 */
import type { MarkCorner } from '@/lib/replay3d/overlay';
import type { CameraPose, Vec3 } from '@/lib/replay3d/camera';

/** A segment's framing in a reel: fit (the whole client, black round it) or fill, zoomed and with the character placed. */
export interface Reframe {
  /** Show the whole recorded client, black round it, instead of filling the frame. */
  fit?: boolean;
  /** How close: 1 is the player's own zoom, less is wider (absent: REEL_ZOOM). */
  zoom?: number;
  /** Where the character sits across and down the frame, as a share of its width and height from the centre (absent: 0). */
  focusX?: number;
  focusY?: number;
  /** With the game interface on but the player's own view not shown: the compact interface (orbs, the boss's bar) laid out for the frame. */
  compact?: boolean;
}

/** The default zoom: a little wider than the player's own, so what is around them is in. */
export const REEL_ZOOM = 0.8;
export const REEL_ZOOM_MIN = 0.4;
export const REEL_ZOOM_MAX = 2.5;
/** How far off centre the character may be placed (share of the frame). */
/** The most and least ground (tiles, half the frame's height) the reel's own distance holds before zoom. */
const REEL_HOLD_MAX = 5;
const REEL_HOLD_MIN = 2;
export const REEL_FOCUS_MAX = 0.35;

/** Whether a segment fills a frame of this shape (width / height): a tall or square one, unless set to fit. */
export function reelFills(seg: Reframe, aspect: number): boolean {
  return aspect < 1.3 && !seg.fit;
}

/** A reframe from untrusted JSON: only the fields set, each clamped. */
export function parseReframe(o: Record<string, unknown>): Reframe {
  const out: Reframe = {};
  if (o.fit === true) out.fit = true;
  if (o.compact === true) out.compact = true;
  const num = (v: unknown, lo: number, hi: number) => (typeof v === 'number' && Number.isFinite(v) ? Math.min(hi, Math.max(lo, v)) : undefined);
  const zoom = num(o.zoom, REEL_ZOOM_MIN, REEL_ZOOM_MAX);
  if (zoom !== undefined) out.zoom = zoom;
  const fx = num(o.focusX, -REEL_FOCUS_MAX, REEL_FOCUS_MAX);
  if (fx) out.focusX = fx;
  const fy = num(o.focusY, -REEL_FOCUS_MAX, REEL_FOCUS_MAX);
  if (fy) out.focusY = fy;
  return out;
}

/** The player's camera at a moment, in scene units: where it stood, its unit view direction, and its vertical field of view (degrees) at its own shape. */
export interface RecordedLook {
  position: Vec3;
  forward: Vec3;
  fov: number;
}

/** Where the followed centre is, and how far apart the player and who they fight are (tiles, 0 when not fighting). */
export interface FollowState {
  centre: Vec3;
  spread: number;
}

/** The follow's step (ms): the track is worked out at this pace from the segment's start. */
const STEP_MS = 20;
/** The character may wander this far (tiles) from the centre before it moves. */
const DEAD_ZONE = 0.6;
/** The spring's natural frequency (radians a second): catches up in about a second, without overshoot. */
const SPRING = 5;
/** A move of more than this (tiles) in one step, or a centre this far behind, is a teleport: cut. */
const CUT_STEP = 2.5;
const CUT_BEHIND = 10;
/** How far (tiles) the one they fight may be and still be framed with them; and the share of the way the centre leans to them. */
const PAIR_REACH = 12;
const PAIR_LEAN = 0.3;

const sub = (a: Vec3, b: Vec3): Vec3 => ({ x: a.x - b.x, y: a.y - b.y, z: a.z - b.z });
const addS = (a: Vec3, b: Vec3, k: number): Vec3 => ({ x: a.x + b.x * k, y: a.y + b.y * k, z: a.z + b.z * k });
const len = (a: Vec3) => Math.hypot(a.x, a.y, a.z);
const dot = (a: Vec3, b: Vec3) => a.x * b.x + a.y * b.y + a.z * b.z;
const cross = (a: Vec3, b: Vec3): Vec3 => ({ x: a.y * b.z - a.z * b.y, y: a.z * b.x - a.x * b.z, z: a.x * b.y - a.y * b.x });
const unit = (a: Vec3): Vec3 => {
  const l = len(a) || 1;
  return { x: a.x / l, y: a.y / l, z: a.z / l };
};

/**
 * The followed centre over a segment from `from` (ms): `player` and `opponent` give where the
 * character (the point the camera aims at) and who they fight stand at a moment. Worked out step by
 * step from the start and kept, so any moment comes out the same however it is reached.
 */
export function followTrack(from: number, player: (ms: number) => Vec3 | null, opponent: (ms: number) => Vec3 | null): (ms: number) => FollowState | null {
  const states: (FollowState & { v: Vec3; vs: number; at: Vec3 })[] = [];
  const goalAt = (ms: number): { goal: Vec3; at: Vec3; spread: number } | null => {
    const at = player(ms);
    if (!at) return null;
    const o = opponent(ms);
    const d = o ? Math.hypot(o.x - at.x, o.z - at.z) : Infinity;
    if (!o || d > PAIR_REACH) return { goal: at, at, spread: 0 };
    return { goal: addS(at, sub(o, at), PAIR_LEAN), at, spread: d };
  };
  const step = (i: number) => {
    const g = goalAt(from + i * STEP_MS);
    const prev = states[i - 1];
    if (!g) {
      states[i] = prev ?? { centre: { x: 0, y: 0, z: 0 }, spread: 0, v: { x: 0, y: 0, z: 0 }, vs: 0, at: { x: 0, y: 0, z: 0 } };
      return;
    }
    if (!prev || len(sub(g.at, prev.at)) > CUT_STEP || len(sub(g.goal, prev.centre)) > CUT_BEHIND) {
      states[i] = { centre: g.goal, spread: g.spread, v: { x: 0, y: 0, z: 0 }, vs: 0, at: g.at };
      return;
    }
    const dt = STEP_MS / 1000;
    const k = SPRING * SPRING;
    const c = 2 * SPRING;
    // Pulled only by how far the goal is past the dead zone; inside it the centre just settles.
    const off = sub(g.goal, prev.centre);
    const d = len(off);
    const pull = d > DEAD_ZONE ? addS({ x: 0, y: 0, z: 0 }, off, (d - DEAD_ZONE) / d) : { x: 0, y: 0, z: 0 };
    const v = addS(prev.v, addS({ x: pull.x * k, y: pull.y * k, z: pull.z * k }, prev.v, -c), dt);
    const vs = prev.vs + ((g.spread - prev.spread) * k - prev.vs * c) * dt;
    states[i] = { centre: addS(prev.centre, v, dt), spread: Math.max(0, prev.spread + vs * dt), v, vs, at: g.at };
  };
  return (ms) => {
    if (ms < from) {
      const g = goalAt(ms);
      return g ? { centre: g.goal, spread: g.spread } : null;
    }
    const f = (ms - from) / STEP_MS;
    const i = Math.floor(f);
    for (let j = states.length; j <= i + 1; j++) step(j);
    const a = states[i];
    const b = states[i + 1];
    if (!a || !b) return a ? { centre: a.centre, spread: a.spread } : null;
    // A cut between the two steps lands on the later one; otherwise straight between them.
    const k = len(sub(b.at, a.at)) > CUT_STEP ? (f - i > 0.5 ? 1 : 0) : f - i;
    return { centre: addS(a.centre, sub(b.centre, a.centre), k), spread: a.spread + (b.spread - a.spread) * k };
  };
}

/**
 * The camera for a filled reel frame of shape `aspect`: the player's own view direction and field of
 * view, its distance to the character divided by the zoom, aimed at the followed centre (the character
 * placed by focusX/Y), and back far enough to keep the one they fight in too (at most 1.8 times).
 */
export function reelPose(look: RecordedLook, aim: Vec3, follow: FollowState, aspect: number, r: Reframe): CameraPose {
  const fwd = unit(look.forward);
  const along = dot(sub(aim, look.position), fwd);
  const tanH = Math.tan((look.fov * Math.PI) / 360);
  // As far as the player had it, but kept between a close and a far framing of the character (a
  // camera scrolled right out in game would leave them a speck in a tall frame).
  const base = Math.min(REEL_HOLD_MAX / tanH, Math.max(REEL_HOLD_MIN / tanH, along > 1 ? along : 8));
  const zoom = Math.min(REEL_ZOOM_MAX, Math.max(REEL_ZOOM_MIN, r.zoom ?? REEL_ZOOM));
  let dist = base / zoom;
  if (follow.spread > 0) {
    // Both within 80% of the half-width (the centre sits PAIR_LEAN of the way to them).
    const need = (follow.spread * (1 - PAIR_LEAN) + 1) / (0.8 * tanH * Math.max(0.2, aspect));
    dist = Math.min(dist * 1.8, Math.max(dist, need));
  }
  let right = cross(fwd, { x: 0, y: 1, z: 0 });
  right = len(right) < 1e-6 ? { x: 1, y: 0, z: 0 } : unit(right);
  const up = unit(cross(right, fwd));
  const halfH = tanH * dist;
  const halfW = halfH * aspect;
  // The character at (focusX, focusY) of the frame: the aim point moves the other way.
  const fx = Math.max(-REEL_FOCUS_MAX, Math.min(REEL_FOCUS_MAX, r.focusX ?? 0));
  const fy = Math.max(-REEL_FOCUS_MAX, Math.min(REEL_FOCUS_MAX, r.focusY ?? 0));
  const target = addS(addS(follow.centre, right, -fx * 2 * halfW), up, fy * 2 * halfH);
  return { position: addS(target, fwd, -dist), target, fov: look.fov };
}

/**
 * Where the "Made with Anvil" mark sits for a segment: bottom right; with the player's whole interface
 * drawn, 'view': the game view's own bottom right corner (above the chatbox, left of the side panel), and in a filled reel the corner farthest from the character (where
 * they are placed), never along the top under the compact interface. Ties keep bottom right.
 */
export function markCorner(seg: Reframe & { camera: string; hud?: boolean }, aspect: number): MarkCorner | 'view' {
  if (!reelFills(seg, aspect)) return seg.camera === 'game' && seg.hud ? 'view' : 'br';
  const fx = Math.max(-REEL_FOCUS_MAX, Math.min(REEL_FOCUS_MAX, seg.focusX ?? 0));
  const fy = Math.max(-REEL_FOCUS_MAX, Math.min(REEL_FOCUS_MAX, seg.focusY ?? 0));
  const at = { x: 0.5 + fx, y: 0.5 + fy };
  const corners: [MarkCorner, number, number][] = [
    ['br', 1, 1],
    ['bl', 0, 1],
    ['tr', 1, 0],
    ['tl', 0, 0],
  ];
  let best: MarkCorner = 'br';
  let far = -1;
  for (const [c, x, y] of corners) {
    if ((c === 'tl' || c === 'tr') && seg.compact) continue;
    const d = Math.hypot((x - at.x) * aspect, y - at.y);
    if (d > far + 1e-9) {
      far = d;
      best = c;
    }
  }
  return best;
}

/** The game view's box to put the mark in (its bottom right), or null to leave the mark to the end card (the view is the whole client window, `client`, the interface over it). */
export function markViewBox(view: { x: number; y: number; w: number; h: number }, client: { x: number; y: number; w: number; h: number }, out?: { w: number; h: number }): { x: number; y: number; w: number; h: number } | 'corner' | null {
  // Black bars below the client (a tall video showing it whole): the frame's own corner, clear of it.
  if (out && out.h - (client.y + client.h) > out.h * 0.08) return 'corner';
  return view.w * view.h < client.w * client.h * 0.8 ? view : null;
}
