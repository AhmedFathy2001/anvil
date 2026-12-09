/**
 * The studio's edit of one clip: the trim, the effects laid on the replay's timeline (slow motion,
 * freeze frames, punch-in zooms, captions) and the look over the whole thing (colour grade,
 * letterbox, vignette). Pure maths and validation; the drawing lives in compose.ts and the live
 * preview reads the same functions, so what plays in the studio is what the export renders.
 *
 * Two clocks: scene time (the replay's ms, where effects are placed) and output time (the video's ms
 * from the clip's first frame, title and end cards excluded). Slow motion stretches scene time over
 * more output time; a freeze holds one scene moment for a while. buildTimeMap joins the two.
 */

/** Saved sequences hold these strings: add new ones at the end, never rename. */
export const EFFECT_KINDS = ['slow', 'freeze', 'zoom', 'caption', 'ramp', 'shake', 'tilt', 'dolly', 'pan', 'flash', 'focus', 'bars'] as const;
export type EffectKind = (typeof EFFECT_KINDS)[number];

export const EFFECT_LABELS: Record<EffectKind, string> = {
  slow: 'Slow motion',
  freeze: 'Freeze frame',
  zoom: 'Punch-in',
  caption: 'Caption',
  ramp: 'Speed ramp',
  shake: 'Camera shake',
  tilt: 'Dutch tilt',
  dolly: 'Push in or out',
  pan: 'Pan across',
  flash: 'Impact flash',
  focus: 'Focus blur',
  bars: 'Letterbox slide',
};

export const SLOW_RATES = [0.25, 0.5, 0.75] as const;
export const CAPTION_STYLES = ['lower', 'top', 'center', 'impact'] as const;
export type CaptionStyle = (typeof CAPTION_STYLES)[number];
export const CAPTION_STYLE_LABELS: Record<CaptionStyle, string> = { lower: 'Lower third', top: 'Top line', center: 'Centre', impact: 'Big and bold' };
export const CAPTION_ANIMS = ['fade', 'slide', 'type'] as const;
export type CaptionAnim = (typeof CAPTION_ANIMS)[number];
export const CAPTION_ANIM_LABELS: Record<CaptionAnim, string> = { fade: 'Fade', slide: 'Slide up', type: 'Typewriter' };

/** How an effect comes and goes (and how a moving one moves). */
export const EASES = ['smooth', 'gentle', 'snappy', 'linear'] as const;
export type EaseId = (typeof EASES)[number];
export const EASE_LABELS: Record<EaseId, string> = { smooth: 'Smooth', gentle: 'Gentle', snappy: 'Snappy', linear: 'Linear' };

export const PAN_DIRS = ['left', 'right', 'up', 'down'] as const;
export type PanDir = (typeof PAN_DIRS)[number];
export const FLASH_COLOURS = ['white', 'gold', 'red', 'blue'] as const;
export type FlashColour = (typeof FLASH_COLOURS)[number];
export const FLASH_HEX: Record<FlashColour, string> = { white: '#fff8e8', gold: '#ffc95a', red: '#ff3b2f', blue: '#5aa8ff' };

/**
 * What every effect with a span may carry (all optional: sequences saved before them read as the
 * defaults, see shapeOf): how long it takes to come in and go, the curve it does that on, and how
 * strong it is (0..1, scales whatever the effect does).
 */
export interface Shaping {
  ease?: EaseId;
  rampIn?: number;
  rampOut?: number;
  strength?: number;
}

type Span = { id: string; from: number; to: number } & Shaping;

export type Effect =
  | (Span & { kind: 'slow'; rate: number })
  | { id: string; kind: 'freeze'; at: number; holdMs: number }
  /** A punch-in towards (x, y); with (x2, y2) its aim drifts there over its span. */
  | (Span & { kind: 'zoom'; scale: number; x: number; y: number; x2?: number; y2?: number })
  | (Span & { kind: 'caption'; text: string; style: CaptionStyle; anim?: CaptionAnim })
  | (Span & { kind: 'ramp'; rate: number })
  /** `amount` 0..1 (how far it throws the frame), `freq` shakes a second. */
  | (Span & { kind: 'shake'; amount: number; freq: number })
  /** Degrees, + clockwise. */
  | (Span & { kind: 'tilt'; angle: number })
  | (Span & { kind: 'dolly'; dir: 'in' | 'out'; scale: number; x: number; y: number })
  | (Span & { kind: 'pan'; dir: PanDir })
  | (Span & { kind: 'flash'; colour: FlashColour })
  /** Sharp round (x, y), `radius` 0..1 of the frame's short side; everything else blurred. */
  | (Span & { kind: 'focus'; x: number; y: number; radius: number })
  | (Span & { kind: 'bars'; ratio: number });

export type SpanEffect = Exclude<Effect, { kind: 'freeze' }>;

/** Ramps an effect of each kind gets unless told otherwise (scene ms). */
export const DEFAULT_RAMPS: Record<EffectKind, { rampIn: number; rampOut: number }> = {
  slow: { rampIn: 0, rampOut: 0 },
  freeze: { rampIn: 0, rampOut: 0 },
  zoom: { rampIn: 700, rampOut: 700 },
  caption: { rampIn: 400, rampOut: 400 },
  ramp: { rampIn: 700, rampOut: 700 },
  shake: { rampIn: 120, rampOut: 600 },
  tilt: { rampIn: 700, rampOut: 700 },
  dolly: { rampIn: 0, rampOut: 0 },
  pan: { rampIn: 500, rampOut: 500 },
  flash: { rampIn: 40, rampOut: 600 },
  focus: { rampIn: 500, rampOut: 500 },
  bars: { rampIn: 700, rampOut: 700 },
};

/** An effect's shaping with its defaults filled in. */
export function shapeOf(e: Effect): Required<Shaping> {
  if (e.kind === 'freeze') return { ease: 'smooth', rampIn: 0, rampOut: 0, strength: 1 };
  const d = DEFAULT_RAMPS[e.kind];
  return {
    ease: e.ease && (EASES as readonly string[]).includes(e.ease) ? e.ease : 'smooth',
    rampIn: typeof e.rampIn === 'number' && e.rampIn >= 0 ? e.rampIn : d.rampIn,
    rampOut: typeof e.rampOut === 'number' && e.rampOut >= 0 ? e.rampOut : d.rampOut,
    strength: typeof e.strength === 'number' ? clamp(e.strength, 0, 1) : 1,
  };
}

/** The easing curves, 0..1 → 0..1. */
export function easeBy(id: EaseId, f: number): number {
  const x = clamp(f, 0, 1);
  switch (id) {
    case 'linear':
      return x;
    case 'gentle':
      return 0.5 - 0.5 * Math.cos(Math.PI * x);
    case 'snappy':
      return 1 - (1 - x) ** 3;
    default:
      return x * x * x * (x * (x * 6 - 15) + 10);
  }
}

export const GRADES = ['none', 'warm', 'cool', 'noir', 'vivid', 'dusk', 'faded'] as const;
export type GradeId = (typeof GRADES)[number];

export interface Grade {
  label: string;
  /** A CSS / canvas filter. */
  filter: string;
  /** A tint laid on top with a blend mode, for the browsers without canvas filters (and to finish the look). */
  wash: { colour: string; mode: GlobalCompositeOperation; alpha: number } | null;
}

export const GRADE_PRESETS: Record<GradeId, Grade> = {
  none: { label: 'Natural', filter: 'none', wash: null },
  warm: { label: 'Forge', filter: 'saturate(1.12) contrast(1.05) sepia(0.18)', wash: { colour: '#ff9a3c', mode: 'soft-light', alpha: 0.18 } },
  cool: { label: 'Frost', filter: 'saturate(0.9) contrast(1.06) hue-rotate(-8deg)', wash: { colour: '#3c8dff', mode: 'soft-light', alpha: 0.2 } },
  noir: { label: 'Noir', filter: 'grayscale(1) contrast(1.25) brightness(0.95)', wash: null },
  vivid: { label: 'Vivid', filter: 'saturate(1.45) contrast(1.12)', wash: null },
  dusk: { label: 'Dusk', filter: 'saturate(1.05) contrast(1.08) brightness(0.92)', wash: { colour: '#7a3cff', mode: 'soft-light', alpha: 0.22 } },
  faded: { label: 'Faded', filter: 'saturate(0.7) contrast(0.88) brightness(1.06)', wash: { colour: '#f0e7d6', mode: 'soft-light', alpha: 0.15 } },
};

export const LETTERBOXES = [0, 2.39, 1.85] as const;
export type Letterbox = (typeof LETTERBOXES)[number];
export const LETTERBOX_LABELS: Record<string, string> = { '0': 'Off', '2.39': 'Cinema 2.39', '1.85': 'Film 1.85' };

export interface Look {
  grade: GradeId;
  letterbox: Letterbox;
  vignette: boolean;
}

export const DEFAULT_LOOK: Look = { grade: 'none', letterbox: 0, vignette: false };

export interface ClipEdit {
  inMs: number;
  outMs: number;
  effects: Effect[];
  look: Look;
}

/** Longest replay a clip may come from (scene time), and the longest freeze. */
export const MAX_SCENE_MS = 10 * 60_000;
export const MAX_FREEZE_MS = 5000;
export const MAX_EFFECTS = 200;
export const CAPTION_MAX = 80;
/** Longest ramp in or out (scene ms). */
export const MAX_RAMP_MS = 5000;

const clamp = (x: number, a: number, b: number) => Math.min(b, Math.max(a, x));
const lerp = (a: number, b: number, t: number) => a + (b - a) * t;

// ── Time map ────────────────────────────────────────────────────────────────────────────────────

export interface TimePiece {
  /** Output ms where the piece starts. */
  out: number;
  /** Output length of the piece. */
  len: number;
  /** Scene ms at its start. */
  scene: number;
  /** Scene ms per output ms (0: a freeze). */
  rate: number;
}

export interface TimeMap {
  pieces: TimePiece[];
  /** Output length of the clip body. */
  length: number;
}

/** A ramped slow-down is cut into steps this long (scene ms), each at its own steady rate. */
export const RAMP_STEP_MS = 20;

type Slowing = Extract<Effect, { kind: 'slow' | 'ramp' }>;
const isSlowing = (e: Effect): e is Slowing => (e.kind === 'slow' || e.kind === 'ramp') && e.to > e.from;

/** The output timeline of a clip: its trim, stretched where slowed and held where frozen. */
export function buildTimeMap(edit: Pick<ClipEdit, 'inMs' | 'outMs' | 'effects'>): TimeMap {
  const a = Math.max(0, edit.inMs);
  const b = Math.max(a, edit.outMs);
  const slows = edit.effects.filter(isSlowing);
  const freezes = edit.effects.filter((e): e is Extract<Effect, { kind: 'freeze' }> => e.kind === 'freeze' && e.at >= a && e.at <= b && e.holdMs > 0);
  const cuts = new Set<number>([a, b]);
  const add = (x: number) => {
    if (x > a && x < b) cuts.add(x);
  };
  for (const s of slows) {
    add(s.from);
    add(s.to);
    // Its ramps in steps, so the rate eases rather than switches.
    const sh = shapeOf(s);
    const { rin, rout } = ramps(s.from, s.to, sh.rampIn, sh.rampOut);
    for (let x = s.from + RAMP_STEP_MS; x < s.from + rin; x += RAMP_STEP_MS) add(Math.round(x));
    if (rin > 0) add(Math.round(s.from + rin));
    if (rout > 0) add(Math.round(s.to - rout));
    for (let x = s.to - rout + RAMP_STEP_MS; x < s.to; x += RAMP_STEP_MS) add(Math.round(x));
  }
  for (const f of freezes) cuts.add(f.at);
  const points = [...cuts].sort((x, y) => x - y);
  const pieces: TimePiece[] = [];
  let out = 0;
  const frozen = new Set<number>();
  for (let i = 0; i < points.length; i++) {
    const p = points[i];
    for (const f of freezes) {
      if (f.at === p && !frozen.has(f.at)) {
        frozen.add(f.at);
        const len = clamp(f.holdMs, 0, MAX_FREEZE_MS);
        pieces.push({ out, len, scene: p, rate: 0 });
        out += len;
      }
    }
    const q = points[i + 1];
    if (q === undefined || q <= p) continue;
    const rate = rateAt(slows, (p + q) / 2);
    const len = (q - p) / rate;
    pieces.push({ out, len, scene: p, rate });
    out += len;
  }
  return { pieces, length: out };
}

/** Scene ms at output ms `t` (clamped to the clip), and whether that moment is a freeze. */
export function sceneAt(map: TimeMap, t: number): { sceneMs: number; frozen: boolean } {
  if (!map.pieces.length) return { sceneMs: 0, frozen: false };
  const x = clamp(t, 0, map.length);
  for (const p of map.pieces) {
    if (x < p.out + p.len || p === map.pieces[map.pieces.length - 1]) {
      const into = clamp(x - p.out, 0, p.len);
      return { sceneMs: p.scene + into * p.rate, frozen: p.rate === 0 };
    }
  }
  return { sceneMs: map.pieces[0].scene, frozen: false };
}

/** Output ms where scene ms `s` is first shown (after any freeze at it), clamped to the clip. */
export function outAt(map: TimeMap, s: number): number {
  for (const p of map.pieces) {
    if (p.rate === 0) continue;
    const end = p.scene + p.len * p.rate;
    if (s <= end) return p.out + Math.max(0, s - p.scene) / p.rate;
  }
  return map.length;
}

// ── Effects at a moment ─────────────────────────────────────────────────────────────────────────

/** Ramps that fit inside a span (shrunk together when they'd overlap). */
function ramps(from: number, to: number, rampIn: number, rampOut: number): { rin: number; rout: number } {
  const len = Math.max(0, to - from);
  const sum = rampIn + rampOut;
  if (sum <= len || sum <= 0) return { rin: rampIn, rout: rampOut };
  return { rin: (rampIn * len) / sum, rout: (rampOut * len) / sum };
}

/**
 * How far an effect is in at scene ms `s`: 0 outside its span, rising over its ramp-in on its curve,
 * 1 through the middle, falling over its ramp-out. Not scaled by strength.
 */
export function weightAt(e: Effect, s: number): number {
  if (e.kind === 'freeze') return 0;
  if (s < e.from || s >= e.to) return 0;
  const sh = shapeOf(e);
  const { rin, rout } = ramps(e.from, e.to, sh.rampIn, sh.rampOut);
  const up = rin > 0 ? easeBy(sh.ease, (s - e.from) / rin) : 1;
  const down = rout > 0 ? easeBy(sh.ease, (e.to - s) / rout) : 1;
  return Math.min(up, down);
}

/** How far through its span an effect is at `s`, on its curve (0 at its start, 1 at its end). */
export function progressAt(e: SpanEffect, s: number): number {
  const len = e.to - e.from;
  if (len <= 0) return 1;
  return easeBy(shapeOf(e).ease, (s - e.from) / len);
}

/** Playback rate the live preview uses at scene ms `s` (slow motion, eased by its ramps), 1 elsewhere. */
export function rateAt(effects: readonly Effect[], s: number): number {
  let r = 1;
  for (const e of effects) {
    if (e.kind !== 'slow' && e.kind !== 'ramp') continue;
    const k = weightAt(e, s) * shapeOf(e).strength;
    if (k <= 0) continue;
    r = Math.min(r, 1 - (1 - clamp(e.rate, 0.1, 1)) * k);
  }
  return r;
}

/** A freeze the live preview crosses going from `prev` to `now` (scene ms), if any. */
export function freezeCrossed(effects: readonly Effect[], prev: number, now: number): Extract<Effect, { kind: 'freeze' }> | null {
  if (now <= prev) return null;
  for (const e of effects) if (e.kind === 'freeze' && e.at > prev && e.at <= now) return e;
  return null;
}

/** The punch-in's default ramp (kept for callers that read it). */
export const ZOOM_EASE_MS = DEFAULT_RAMPS.zoom.rampIn;
/** Captions' default fade. */
export const EASE_MS = DEFAULT_RAMPS.caption.rampIn;

export interface ZoomState {
  /** 1 = no zoom. */
  scale: number;
  /** Point of the frame zoomed towards, 0..1. */
  x: number;
  y: number;
}

/** The punch-ins and push-ins at scene ms `s`: the strongest sets the scale, the aim is weighted between them. */
export function zoomAt(effects: readonly Effect[], s: number): ZoomState {
  // Overlapping punch-ins: the strongest sets the scale, and the focus moves between them weighted
  // by how far in each one is, so handing over from one to the next glides instead of jumping.
  let scale = 1;
  let wx = 0;
  let wy = 0;
  let w = 0;
  for (const e of effects) {
    if (e.kind !== 'zoom' && e.kind !== 'dolly') continue;
    const k = weightAt(e, s) * shapeOf(e).strength;
    if (k <= 0) continue;
    const top = clamp(e.scale, 1, 4) - 1;
    let sc: number;
    let fx = clamp(e.x, 0, 1);
    let fy = clamp(e.y, 0, 1);
    if (e.kind === 'zoom') {
      sc = 1 + top * k;
      if (e.x2 != null && e.y2 != null) {
        const p = progressAt(e, s);
        fx = lerp(fx, clamp(e.x2, 0, 1), p);
        fy = lerp(fy, clamp(e.y2, 0, 1), p);
      }
    } else {
      const p = progressAt(e, s);
      sc = 1 + top * k * (e.dir === 'in' ? p : 1 - p);
    }
    if (sc > scale) scale = sc;
    const weight = top * k + 1e-9;
    wx += fx * weight;
    wy += fy * weight;
    w += weight;
  }
  if (w <= 0 || scale <= 1) return { scale: 1, x: 0.5, y: 0.5 };
  return { scale, x: wx / w, y: wy / w };
}

/**
 * The source rectangle (in 0..1 of the frame) a zoom shows: `scale` times smaller, centred as near
 * the focus point as the frame's edges allow.
 */
export function zoomRect(z: ZoomState): { x: number; y: number; w: number; h: number } {
  const w = 1 / Math.max(1, z.scale);
  return { x: clamp(z.x - w / 2, 0, 1 - w), y: clamp(z.y - w / 2, 0, 1 - w), w, h: w };
}

/** Deterministic wobble in -1..1 from time (seconds) and a seed: a few sines that never line up. */
function wobble(t: number, seed: number): number {
  return 0.6 * Math.sin(t * 2 * Math.PI + seed * 1.7) + 0.3 * Math.sin(t * 2 * Math.PI * 2.13 + seed * 3.1) + 0.1 * Math.sin(t * 2 * Math.PI * 3.71 + seed * 5.3);
}

/** How the whole frame is moved at a moment: zoom and aim, a roll and a sideways throw. */
export interface FrameMove {
  /** ≥ 1. */
  scale: number;
  /** The frame point that lands in the middle, 0..1. */
  x: number;
  y: number;
  /** Roll, radians (+ clockwise). */
  rot: number;
  /** Shift of the picture, fractions of the frame's width and height. */
  dx: number;
  dy: number;
}

export const NO_MOVE: FrameMove = { scale: 1, x: 0.5, y: 0.5, rot: 0, dx: 0, dy: 0 };
/** Strongest shake throw (fraction of the frame) and roll (radians) at amount 1. */
export const SHAKE_THROW = 0.03;
export const SHAKE_ROLL = (1.2 * Math.PI) / 180;
/** How far in a pan zooms to have room to travel. */
export const PAN_SCALE = 1.3;

/**
 * Everything that moves the frame at scene ms `s` (punch-ins, push-ins, pans, tilts and shakes) as
 * one move, already zoomed in enough that no edge of the picture ever shows. `aspect` = width/height
 * of the output.
 */
export function frameAt(effects: readonly Effect[], s: number, aspect: number): FrameMove {
  const z = zoomAt(effects, s);
  let scale = z.scale;
  let x = z.x;
  let y = z.y;
  let rot = 0;
  let dx = 0;
  let dy = 0;
  let panX = 0;
  let panY = 0;
  const sec = s / 1000;
  for (const e of effects) {
    if (e.kind !== 'pan' && e.kind !== 'tilt' && e.kind !== 'shake') continue;
    const k = weightAt(e, s) * shapeOf(e).strength;
    if (k <= 0) continue;
    if (e.kind === 'tilt') rot += ((clamp(e.angle, -30, 30) * Math.PI) / 180) * k;
    else if (e.kind === 'shake') {
      const f = clamp(e.freq, 1, 30);
      const amt = clamp(e.amount, 0, 1) * k;
      const seed = e.from % 97;
      dx += wobble(sec * f, seed) * SHAKE_THROW * amt;
      dy += wobble(sec * f * 1.07, seed + 11) * SHAKE_THROW * amt;
      rot += wobble(sec * f * 0.83, seed + 23) * SHAKE_ROLL * amt;
    } else {
      // A pan: zoom in enough to travel, then slide the aim from one side to the other.
      const ps = 1 + (PAN_SCALE - 1) * k;
      if (ps > scale) scale = ps;
      const t = progressAt(e, s) * 2 - 1;
      const sx = e.dir === 'left' ? -1 : e.dir === 'right' ? 1 : 0;
      const sy = e.dir === 'up' ? -1 : e.dir === 'down' ? 1 : 0;
      panX += sx * t * k;
      panY += sy * t * k;
    }
  }
  if (rot === 0 && dx === 0 && dy === 0 && panX === 0 && panY === 0 && scale <= 1) return NO_MOVE;
  // Cover: big enough that the rolled, shifted frame still lies inside the picture.
  const c = Math.abs(Math.cos(rot));
  const si = Math.abs(Math.sin(rot));
  const a = Math.max(0.01, aspect);
  // Half-extents of the output, shifted, in frame fractions (the shift turns with the roll too).
  const hx = 0.5 + Math.abs(dx);
  const hy = 0.5 + Math.abs(dy);
  const needX = 2 * (c * hx + (si * hy) / a);
  const needY = 2 * (si * hx * a + c * hy);
  scale = Math.max(scale, needX, needY);
  // Room each way for the aim, then the pan uses it.
  const ex = needX / 2 / scale;
  const ey = needY / 2 / scale;
  x += panX * Math.max(0, 0.5 - ex);
  y += panY * Math.max(0, 0.5 - ey);
  x = clamp(x, ex, 1 - ex);
  y = clamp(y, ey, 1 - ey);
  return { scale, x, y, rot, dx, dy };
}

/**
 * The 2D matrix [a, b, c, d, e, f] (canvas setTransform order) that lays a w×h frame through a move:
 * frame point (x, y) in pixels lands at a·x + c·y + e, b·x + d·y + f.
 */
export function frameMatrix(m: FrameMove, w: number, h: number): [number, number, number, number, number, number] {
  const cs = Math.cos(m.rot) * m.scale;
  const sn = Math.sin(m.rot) * m.scale;
  const fx = m.x * w;
  const fy = m.y * h;
  const e = w / 2 + m.dx * w - (cs * fx - sn * fy);
  const f = h / 2 + m.dy * h - (sn * fx + cs * fy);
  return [cs, sn, -sn, cs, e, f];
}

/** A flash of colour over the frame at `s` (null: none). */
export function flashAt(effects: readonly Effect[], s: number): { colour: string; alpha: number } | null {
  let best: { colour: string; alpha: number } | null = null;
  for (const e of effects) {
    if (e.kind !== 'flash') continue;
    const a = weightAt(e, s) * shapeOf(e).strength * 0.85;
    if (a > 0 && (!best || a > best.alpha)) best = { colour: FLASH_HEX[e.colour] ?? FLASH_HEX.white, alpha: a };
  }
  return best;
}

/** The focus blur at `s` (null: none): sharp round (x, y), the rest blurred by `blur` (fraction of the frame's width). */
export function focusAt(effects: readonly Effect[], s: number): { x: number; y: number; radius: number; blur: number; alpha: number } | null {
  for (const e of effects) {
    if (e.kind !== 'focus') continue;
    const k = weightAt(e, s);
    if (k <= 0) continue;
    return { x: clamp(e.x, 0, 1), y: clamp(e.y, 0, 1), radius: clamp(e.radius, 0.05, 0.8), blur: 0.004 + 0.012 * shapeOf(e).strength, alpha: k };
  }
  return null;
}

/** The letterbox ratio sliding in at `s`, and how far in it is (0: none). */
export function barsAt(effects: readonly Effect[], s: number): { ratio: number; amount: number } {
  let out = { ratio: 0, amount: 0 };
  for (const e of effects) {
    if (e.kind !== 'bars') continue;
    const k = weightAt(e, s) * shapeOf(e).strength;
    if (k > out.amount) out = { ratio: clamp(e.ratio, 1.2, 3), amount: k };
  }
  return out;
}

export interface CaptionShown {
  text: string;
  style: CaptionStyle;
  alpha: number;
  /** How far it still has to slide into place, 0..1 (0: in place). */
  slide?: number;
  /** Characters typed so far (absent: all of them). */
  chars?: number;
}

/** Captions up at scene ms `s`, with their fade, slide or typing. */
export function captionsAt(effects: readonly Effect[], s: number): CaptionShown[] {
  const out: CaptionShown[] = [];
  for (const e of effects) {
    if (e.kind !== 'caption' || !e.text.trim()) continue;
    const k = weightAt(e, s);
    if (k <= 0) continue;
    const strength = shapeOf(e).strength;
    const c: CaptionShown = { text: e.text, style: e.style, alpha: k * strength };
    if (e.anim === 'slide') c.slide = 1 - k;
    else if (e.anim === 'type') {
      // Types at a steady pace over the first part of its span, then fades out as usual.
      const typeMs = Math.min((e.to - e.from) * 0.6, Math.max(300, e.text.length * 45));
      const into = s - e.from;
      c.chars = Math.min(e.text.length, Math.floor((into / typeMs) * e.text.length) + 1);
      c.alpha = (s > e.to - shapeOf(e).rampOut ? k : 1) * strength;
    }
    out.push(c);
  }
  return out;
}

/** The scene span an effect covers (a freeze: its single moment). */
export function effectSpan(e: Effect): { from: number; to: number } {
  return e.kind === 'freeze' ? { from: e.at, to: e.at } : { from: e.from, to: e.to };
}

/** Effects in time order. */
export function sortEffects(list: readonly Effect[]): Effect[] {
  return [...list].sort((a, b) => effectSpan(a).from - effectSpan(b).from);
}

// ── Validation (saved sequences are user input) ─────────────────────────────────────────────────

const finite = (v: unknown): v is number => typeof v === 'number' && Number.isFinite(v);
const ms = (v: unknown) => (finite(v) ? Math.round(clamp(v, 0, MAX_SCENE_MS)) : null);
let idSeq = 0;
/** A fresh effect id (unique in this page). */
export const newEffectId = () => `fx${Date.now().toString(36)}${(++idSeq).toString(36)}`;

/** The shaping fields from untrusted JSON (only those present: older sequences stay as they were). */
function parseShaping(o: Record<string, unknown>): Shaping {
  const out: Shaping = {};
  if ((EASES as readonly string[]).includes(o.ease as string)) out.ease = o.ease as EaseId;
  if (finite(o.rampIn)) out.rampIn = Math.round(clamp(o.rampIn, 0, MAX_RAMP_MS));
  if (finite(o.rampOut)) out.rampOut = Math.round(clamp(o.rampOut, 0, MAX_RAMP_MS));
  if (finite(o.strength)) out.strength = Math.round(clamp(o.strength, 0, 1) * 100) / 100;
  return out;
}
const unit = (v: unknown, d: number) => (finite(v) ? clamp(v, 0, 1) : d);
const oneOf = <T extends string>(list: readonly T[], v: unknown, d: T): T => ((list as readonly string[]).includes(v as string) ? (v as T) : d);

/** One effect from untrusted JSON, or null. */
export function parseEffect(v: unknown): Effect | null {
  if (!v || typeof v !== 'object') return null;
  const o = v as Record<string, unknown>;
  const id = typeof o.id === 'string' && /^[\w-]{1,32}$/.test(o.id) ? o.id : newEffectId();
  if (o.kind === 'freeze') {
    const at = ms(o.at);
    if (at == null || !finite(o.holdMs)) return null;
    return { id, kind: 'freeze', at, holdMs: Math.round(clamp(o.holdMs, 200, MAX_FREEZE_MS)) };
  }
  const from = ms(o.from);
  const to = ms(o.to);
  if (from == null || to == null || to <= from) return null;
  const base = { id, from, to, ...parseShaping(o) };
  switch (o.kind) {
    case 'slow':
    case 'ramp':
      return { ...base, kind: o.kind, rate: finite(o.rate) ? clamp(o.rate, 0.1, 1) : 0.5 };
    case 'zoom': {
      const z: Effect = { ...base, kind: 'zoom', scale: finite(o.scale) ? clamp(o.scale, 1, 4) : 1.6, x: unit(o.x, 0.5), y: unit(o.y, 0.5) };
      if (finite(o.x2) && finite(o.y2)) {
        z.x2 = clamp(o.x2, 0, 1);
        z.y2 = clamp(o.y2, 0, 1);
      }
      return z;
    }
    case 'caption': {
      const text = typeof o.text === 'string' ? o.text.replace(/[\u0000-\u001f\u007f]/g, ' ').trim().slice(0, CAPTION_MAX) : '';
      if (!text) return null;
      const c: Effect = { ...base, kind: 'caption', text, style: oneOf(CAPTION_STYLES, o.style, 'lower') };
      if ((CAPTION_ANIMS as readonly string[]).includes(o.anim as string)) c.anim = o.anim as CaptionAnim;
      return c;
    }
    case 'shake':
      return { ...base, kind: 'shake', amount: unit(o.amount, 0.5), freq: finite(o.freq) ? clamp(o.freq, 1, 30) : 8 };
    case 'tilt':
      return { ...base, kind: 'tilt', angle: finite(o.angle) ? clamp(o.angle, -30, 30) : 8 };
    case 'dolly':
      return { ...base, kind: 'dolly', dir: o.dir === 'out' ? 'out' : 'in', scale: finite(o.scale) ? clamp(o.scale, 1, 4) : 1.35, x: unit(o.x, 0.5), y: unit(o.y, 0.5) };
    case 'pan':
      return { ...base, kind: 'pan', dir: oneOf(PAN_DIRS, o.dir, 'right') };
    case 'flash':
      return { ...base, kind: 'flash', colour: oneOf(FLASH_COLOURS, o.colour, 'white') };
    case 'focus':
      return { ...base, kind: 'focus', x: unit(o.x, 0.5), y: unit(o.y, 0.5), radius: finite(o.radius) ? clamp(o.radius, 0.05, 0.8) : 0.3 };
    case 'bars':
      return { ...base, kind: 'bars', ratio: finite(o.ratio) ? clamp(o.ratio, 1.2, 3) : 2.39 };
  }
  return null;
}

export function parseLook(v: unknown): Look {
  const o = (v && typeof v === 'object' ? v : {}) as Record<string, unknown>;
  const grade = (GRADES as readonly string[]).includes(o.grade as string) ? (o.grade as GradeId) : 'none';
  const letterbox = (LETTERBOXES as readonly number[]).includes(o.letterbox as number) ? (o.letterbox as Letterbox) : 0;
  return { grade, letterbox, vignette: o.vignette === true };
}

/** A clip edit from untrusted JSON, or null when its trim is unusable. */
export function parseEdit(v: unknown): ClipEdit | null {
  if (!v || typeof v !== 'object') return null;
  const o = v as Record<string, unknown>;
  const inMs = ms(o.inMs);
  const outMs = ms(o.outMs);
  if (inMs == null || outMs == null || outMs - inMs < 100) return null;
  const effects = (Array.isArray(o.effects) ? o.effects : []).slice(0, MAX_EFFECTS).map(parseEffect).filter((e): e is Effect => e !== null);
  return { inMs, outMs, effects: sortEffects(effects), look: parseLook(o.look) };
}

/** How long a new effect of each kind lasts (scene ms). */
const NEW_LENGTH: Partial<Record<EffectKind, number>> = { caption: 3000, flash: 700, shake: 1200, ramp: 3000, dolly: 3000, pan: 3000 };

/** A fresh effect of `kind` at scene ms `at` (kept inside a clip ending at `outMs`), with its default settings. */
export function newEffect(kind: EffectKind, at: number, outMs: number, id = newEffectId()): Effect {
  const t = Math.round(Math.max(0, Math.min(outMs - 200, at)));
  const to = Math.round(Math.min(outMs, t + (NEW_LENGTH[kind] ?? 2400)));
  const base = { id, from: t, to, ease: 'smooth' as EaseId, ...DEFAULT_RAMPS[kind], strength: 1 };
  switch (kind) {
    case 'freeze':
      return { id, kind, at: t, holdMs: 1500 };
    case 'slow':
      return { ...base, kind, rate: 0.5 };
    case 'ramp':
      return { ...base, kind, rate: 0.25 };
    case 'zoom':
      return { ...base, kind, scale: 1.6, x: 0.5, y: 0.5 };
    case 'caption':
      return { ...base, kind, text: 'Your words here', style: 'lower', anim: 'fade' };
    case 'shake':
      return { ...base, kind, amount: 0.5, freq: 8 };
    case 'tilt':
      return { ...base, kind, angle: 8 };
    case 'dolly':
      return { ...base, kind, dir: 'in', scale: 1.35, x: 0.5, y: 0.5, ease: 'gentle' };
    case 'pan':
      return { ...base, kind, dir: 'right', ease: 'gentle' };
    case 'flash':
      return { ...base, kind, colour: 'white' };
    case 'focus':
      return { ...base, kind, x: 0.5, y: 0.5, radius: 0.28 };
    case 'bars':
      return { ...base, kind, ratio: 2.39 };
  }
}
