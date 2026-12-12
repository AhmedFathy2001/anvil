/**
 * Vertical (and square) videos of a replay recorded in a wide game window: a CROP of the player's own
 * view. The camera is the player's recorded camera exactly (where it stood, its turn, tilt and zoom);
 * only the part of its picture that the tall frame shows is chosen. Nothing in the 3D view moves on its
 * own: no cuts, pans or zooms of a "director" camera.
 *
 * The crop is a box on the recorded view's picture, measured in half its height (so a crop of the
 * player's whole height has half-height 1). It centres on the player's character; when they fight
 * someone (or what they killed has just dropped its loot) it shifts, and widens when it must, to keep
 * that in too. It holds still while everything that matters stays well inside it, and when it does
 * move it eases there on a damped spring. Pure: the same segment crops the same way in the preview and
 * in the export.
 *
 * Older versions moved a camera of their own here (a spring-followed centre, its own distance and a
 * lean towards the opponent); that "director" is gone. Saved zoom and placement still apply, to the crop.
 */
import type { MarkCorner } from '@/lib/replay3d/overlay';
import type { Vec3 } from '@/lib/replay3d/camera';

/** A segment's framing in a tall or square video: fit (the whole client, black round it) or a crop of the player's view, zoomed and with the character placed. */
export interface Reframe {
  /** Show the whole recorded client, black round it, instead of filling the frame. */
  fit?: boolean;
  /** How close: 1 is the player's own zoom (the crop as tall as their view), less is wider (absent: REEL_ZOOM). */
  zoom?: number;
  /** Where the character sits across and down the frame, as a share of its width and height from the centre (absent: 0). */
  focusX?: number;
  focusY?: number;
  /** With the game interface on but the player's own view not shown: the compact interface (orbs, the boss's bar) laid out for the frame. */
  compact?: boolean;
}

/** The default zoom: the player's own (the crop is exactly as tall as what they saw). */
export const REEL_ZOOM = 1;
export const REEL_ZOOM_MIN = 0.4;
export const REEL_ZOOM_MAX = 2.5;
/** How far off centre the character may be placed (share of the frame). */
export const REEL_FOCUS_MAX = 0.35;

/**
 * Whether a segment crops the player's view into a frame of shape `aspect` (width / height): a tall or
 * square one, unless set to fit. `recorded`: the recording's own shape, when known; a frame about as
 * wide as it ("As recorded") shows the whole client instead.
 */
export function reelFills(seg: Reframe, aspect: number, recorded?: number): boolean {
  if (seg.fit || !(aspect < 1.3)) return false;
  return !(recorded && recorded > 0) || aspect < recorded * 0.9;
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

/** The player's camera at a moment, in scene units: where it stood, its unit view direction, and its vertical field of view (degrees). */
export interface RecordedLook {
  position: Vec3;
  forward: Vec3;
  fov: number;
}

/** A point on the recorded view's picture, in half its height from the middle: x right, y up. */
export interface ScreenPoint {
  x: number;
  y: number;
}

/** A crop of the recorded view: its middle (cx, cy) and half its height (s), in half the view's height. */
export interface Crop {
  cx: number;
  cy: number;
  s: number;
}

const sub = (a: Vec3, b: Vec3): Vec3 => ({ x: a.x - b.x, y: a.y - b.y, z: a.z - b.z });
const len = (a: Vec3) => Math.hypot(a.x, a.y, a.z);
const dot = (a: Vec3, b: Vec3) => a.x * b.x + a.y * b.y + a.z * b.z;
const cross = (a: Vec3, b: Vec3): Vec3 => ({ x: a.y * b.z - a.z * b.y, y: a.z * b.x - a.x * b.z, z: a.x * b.y - a.y * b.x });
const unit = (a: Vec3): Vec3 => {
  const l = len(a) || 1;
  return { x: a.x / l, y: a.y / l, z: a.z / l };
};
const clamp = (v: number, lo: number, hi: number) => Math.min(hi, Math.max(lo, v));

/** Where scene point `p` lands on the recorded view's picture (null: behind the camera). The game's camera never rolls. */
export function onScreen(look: RecordedLook, p: Vec3): ScreenPoint | null {
  const fwd = unit(look.forward);
  const rel = sub(p, look.position);
  const z = dot(rel, fwd);
  if (!(z > 1e-3)) return null;
  let right = cross(fwd, { x: 0, y: 1, z: 0 });
  right = len(right) < 1e-6 ? { x: 1, y: 0, z: 0 } : unit(right);
  const up = unit(cross(right, fwd));
  const t = Math.tan((look.fov * Math.PI) / 360) * z;
  return { x: dot(rel, right) / t, y: dot(rel, up) / t };
}

/** Widest a crop grows on its own to keep two in (1.6 times as tall as the player's view). */
export const CROP_WIDEN_MAX = 1.6;
/** Room kept round the character and the one they fight, in half the view's height (about a character's width). */
const PAD = 0.3;

/**
 * The crop that frames `player` (and `other`, the one they fight or their loot, when there is one) in
 * a frame of shape `aspect`, from a recorded view of shape `viewAspect`: centred on the player (placed
 * by focusX/Y), shifted to the middle of the two, and widened (up to CROP_WIDEN_MAX) when both don't
 * fit. Kept across the recorded picture where it can be.
 */
export function cropGoal(viewAspect: number, aspect: number, player: ScreenPoint, other: ScreenPoint | null, r: Reframe): Crop {
  const base = 1 / clamp(r.zoom ?? REEL_ZOOM, REEL_ZOOM_MIN, REEL_ZOOM_MAX);
  const fx = clamp(r.focusX ?? 0, -REEL_FOCUS_MAX, REEL_FOCUS_MAX);
  const fy = clamp(r.focusY ?? 0, -REEL_FOCUS_MAX, REEL_FOCUS_MAX);
  let s = base;
  let cx = player.x - fx * 2 * s * aspect;
  if (other) {
    const need = (Math.abs(other.x - player.x) / 2 + PAD) / aspect;
    s = Math.max(base, Math.min(Math.max(base, CROP_WIDEN_MAX), need));
    const lo = Math.min(player.x, other.x);
    const hi = Math.max(player.x, other.x);
    const half = s * aspect;
    // The middle of the two, unless that leaves the player out (the other one too far even widened): the player wins.
    cx = clamp((lo + hi) / 2, player.x - half + PAD, player.x + half - PAD);
  }
  const half = s * aspect;
  const room = Math.max(0, viewAspect - half);
  // Across: inside the recorded picture when the crop is narrower than it, but never at the cost of the player.
  cx = clamp(cx, -room, room);
  if (Math.abs(player.x - cx) > half - PAD / 2) cx = player.x - Math.sign(player.x - cx) * (half - PAD / 2);
  // Down: a crop shorter than the view follows the player; a taller one stays level.
  const roomY = Math.abs(1 - s);
  const cy = clamp(player.y + fy * 2 * s, -roomY, roomY) + 0;
  return { cx: cx + 0, cy, s };
}

/**
 * Whether crop `c` (in a frame of shape `aspect`) still frames the player and the other one well, so
 * it need not move: where it would go (`goal`) is within the middle part of the frame from it, both
 * are inside it clear of the edges, and it is about as wide as it needs to be.
 */
export function cropHolds(c: Crop, aspect: number, player: ScreenPoint, other: ScreenPoint | null, goal: Crop): boolean {
  const half = c.s * aspect;
  if (Math.abs(goal.cx - c.cx) > Math.max(PAD / 2, half * CROP_HOLD)) return false;
  if (Math.abs(goal.cy - c.cy) > Math.max(PAD / 2, c.s * CROP_HOLD)) return false;
  if (Math.abs(player.x - c.cx) > half - PAD / 2 || Math.abs(player.y - c.cy) > c.s - PAD / 2) return false;
  if (other && Math.abs(other.x - c.cx) > half - PAD / 2) return false;
  // Much wider than needed (whoever it widened for is gone) or not as wide as needed: move.
  return c.s <= goal.s * 1.15 && c.s >= goal.s * 0.97;
}

/** The share of the frame's half-width the player may wander from its middle before the crop moves. */
const CROP_HOLD = 0.4;
/** The crop is worked out at this pace (ms) from the segment's start. */
const STEP_MS = 20;
/** The spring's natural frequency (radians a second): settles in about a second and a half, without overshoot. */
const SPRING = 3.5;

interface CropState extends Crop {
  vx: number;
  vy: number;
  vs: number;
  /** Where it is heading: changed only when the crop no longer frames what matters. */
  target: Crop;
}

/**
 * The crop over a segment from `from` (ms): `subjects(ms)` gives the player and the other one on the
 * recorded picture then (null: no player to frame), `goalOf` the crop that frames them. Worked out
 * step by step from the start and kept, so any moment comes out the same however it is reached.
 */
export function cropTrack(from: number, aspect: number, subjects: (ms: number) => { player: ScreenPoint; other: ScreenPoint | null } | null, goalOf: (player: ScreenPoint, other: ScreenPoint | null) => Crop): (ms: number) => Crop | null {
  const states: (CropState | null)[] = [];
  const step = (i: number) => {
    const sj = subjects(from + i * STEP_MS);
    const prev = states[i - 1] ?? null;
    if (!sj) {
      states[i] = prev;
      return;
    }
    const goal = goalOf(sj.player, sj.other);
    // A goal clear of where the crop is (the camera snapped round, a new room): cut straight to it.
    if (!prev || Math.abs(goal.cx - prev.cx) > 2 * prev.s * aspect || Math.abs(goal.s - prev.s) > 1) {
      states[i] = { ...goal, vx: 0, vy: 0, vs: 0, target: goal };
      return;
    }
    const target = cropHolds(prev.target, aspect, sj.player, sj.other, goal) ? prev.target : goal;
    const dt = STEP_MS / 1000;
    const k = SPRING * SPRING;
    const c = 2 * SPRING;
    const vx = prev.vx + ((target.cx - prev.cx) * k - prev.vx * c) * dt;
    const vy = prev.vy + ((target.cy - prev.cy) * k - prev.vy * c) * dt;
    const vs = prev.vs + ((target.s - prev.s) * k - prev.vs * c) * dt;
    states[i] = { cx: prev.cx + vx * dt, cy: prev.cy + vy * dt, s: Math.max(0.05, prev.s + vs * dt), vx, vy, vs, target };
  };
  return (ms) => {
    if (ms < from) {
      const sj = subjects(ms);
      return sj ? goalOf(sj.player, sj.other) : null;
    }
    const f = (ms - from) / STEP_MS;
    const i = Math.floor(f);
    for (let j = states.length; j <= i + 1; j++) step(j);
    const a = states[i];
    const b = states[i + 1];
    if (!a || !b) return a ? { cx: a.cx, cy: a.cy, s: a.s } : null;
    // A cut between the two steps lands on the later one; otherwise straight between them.
    const cut = b.vx === 0 && b.vy === 0 && b.vs === 0 && (a.cx !== b.cx || a.s !== b.s);
    const k = cut ? (f - i > 0.5 ? 1 : 0) : f - i;
    return { cx: a.cx + (b.cx - a.cx) * k, cy: a.cy + (b.cy - a.cy) * k, s: a.s + (b.s - a.s) * k };
  };
}

/**
 * The crop as a camera's view offset (three.js setViewOffset): a full picture `fullW` x `fullH` of
 * shape `aspect` through the recorded camera's field of view, and the window of it to draw. The window
 * may run past the full picture (a crop wider than the view's own height).
 */
export function cropViewOffset(c: Crop, aspect: number): { fullW: number; fullH: number; x: number; y: number; w: number; h: number } {
  const H = 1000;
  const W = H * aspect;
  return { fullW: W, fullH: H, x: W / 2 + (c.cx - c.s * aspect) * (H / 2), y: H / 2 - (c.cy + c.s) * (H / 2), w: W * c.s, h: H * c.s };
}

/**
 * Where the "Made with Anvil" mark sits for a segment: bottom right; with the player's whole interface
 * drawn, 'view': the game view's own bottom right corner (above the chatbox, left of the side panel), and in a cropped reel the corner farthest from the character (where
 * they are placed), never along the top under the compact interface. Ties keep bottom right.
 */
export function markCorner(seg: Reframe & { camera: string; hud?: boolean }, aspect: number, recorded?: number): MarkCorner | 'view' {
  if (!reelFills(seg, aspect, recorded)) return seg.camera === 'game' && seg.hud ? 'view' : 'br';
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
