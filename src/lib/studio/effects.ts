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

export const EFFECT_KINDS = ['slow', 'freeze', 'zoom', 'caption'] as const;
export type EffectKind = (typeof EFFECT_KINDS)[number];

export const EFFECT_LABELS: Record<EffectKind, string> = { slow: 'Slow motion', freeze: 'Freeze frame', zoom: 'Punch-in', caption: 'Caption' };

export const SLOW_RATES = [0.25, 0.5, 0.75] as const;
export const CAPTION_STYLES = ['lower', 'top', 'center', 'impact'] as const;
export type CaptionStyle = (typeof CAPTION_STYLES)[number];
export const CAPTION_STYLE_LABELS: Record<CaptionStyle, string> = { lower: 'Lower third', top: 'Top line', center: 'Centre', impact: 'Big and bold' };

export type Effect =
  | { id: string; kind: 'slow'; from: number; to: number; rate: number }
  | { id: string; kind: 'freeze'; at: number; holdMs: number }
  | { id: string; kind: 'zoom'; from: number; to: number; scale: number; x: number; y: number }
  | { id: string; kind: 'caption'; from: number; to: number; text: string; style: CaptionStyle };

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
/** How long zooms and captions take to come and go (scene ms). */
export const EASE_MS = 320;

const clamp = (x: number, a: number, b: number) => Math.min(b, Math.max(a, x));
const smooth = (f: number) => {
  const x = clamp(f, 0, 1);
  return x * x * (3 - 2 * x);
};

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

/** The output timeline of a clip: its trim, stretched where slowed and held where frozen. */
export function buildTimeMap(edit: Pick<ClipEdit, 'inMs' | 'outMs' | 'effects'>): TimeMap {
  const a = Math.max(0, edit.inMs);
  const b = Math.max(a, edit.outMs);
  const slows = edit.effects.filter((e): e is Extract<Effect, { kind: 'slow' }> => e.kind === 'slow' && e.to > e.from);
  const freezes = edit.effects.filter((e): e is Extract<Effect, { kind: 'freeze' }> => e.kind === 'freeze' && e.at >= a && e.at <= b && e.holdMs > 0);
  const cuts = new Set<number>([a, b]);
  for (const s of slows) {
    if (s.from > a && s.from < b) cuts.add(s.from);
    if (s.to > a && s.to < b) cuts.add(s.to);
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
    const mid = (p + q) / 2;
    let rate = 1;
    for (const s of slows) if (mid > s.from && mid < s.to) rate = Math.min(rate, clamp(s.rate, 0.1, 1));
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

/** Playback rate the live preview uses at scene ms `s` (slow motion), 1 elsewhere. */
export function rateAt(effects: readonly Effect[], s: number): number {
  let r = 1;
  for (const e of effects) if (e.kind === 'slow' && s >= e.from && s < e.to) r = Math.min(r, clamp(e.rate, 0.1, 1));
  return r;
}

/** A freeze the live preview crosses going from `prev` to `now` (scene ms), if any. */
export function freezeCrossed(effects: readonly Effect[], prev: number, now: number): Extract<Effect, { kind: 'freeze' }> | null {
  if (now <= prev) return null;
  for (const e of effects) if (e.kind === 'freeze' && e.at > prev && e.at <= now) return e;
  return null;
}

/** Ramps 0→1 over EASE_MS after `from` and back to 0 before `to`. */
function envelope(s: number, from: number, to: number, ease = EASE_MS): number {
  if (s < from || s > to) return 0;
  const ramp = Math.min(ease, (to - from) / 2);
  if (ramp <= 0) return 1;
  return Math.min(smooth((s - from) / ramp), smooth((to - s) / ramp));
}

/** A punch-in eases in and out over this long (scene ms), so the frame glides rather than jumps. */
export const ZOOM_EASE_MS = 520;

export interface ZoomState {
  /** 1 = no zoom. */
  scale: number;
  /** Point of the frame zoomed towards, 0..1. */
  x: number;
  y: number;
}

/** The punch-in at scene ms `s` (the strongest one when several overlap). */
export function zoomAt(effects: readonly Effect[], s: number): ZoomState {
  // Overlapping punch-ins: the strongest sets the scale, and the focus moves between them weighted
  // by how far in each one is, so handing over from one to the next glides instead of jumping.
  let scale = 1;
  let wx = 0;
  let wy = 0;
  let w = 0;
  for (const e of effects) {
    if (e.kind !== 'zoom') continue;
    const k = envelope(s, e.from, e.to, ZOOM_EASE_MS);
    if (k <= 0) continue;
    const sc = 1 + (clamp(e.scale, 1, 4) - 1) * k;
    if (sc > scale) scale = sc;
    const weight = (sc - 1) * k;
    wx += clamp(e.x, 0, 1) * weight;
    wy += clamp(e.y, 0, 1) * weight;
    w += weight;
  }
  if (w <= 0) return { scale: 1, x: 0.5, y: 0.5 };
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

export interface CaptionShown {
  text: string;
  style: CaptionStyle;
  alpha: number;
}

/** Captions up at scene ms `s`, with their fade. */
export function captionsAt(effects: readonly Effect[], s: number): CaptionShown[] {
  const out: CaptionShown[] = [];
  for (const e of effects) {
    if (e.kind !== 'caption' || !e.text.trim()) continue;
    const alpha = envelope(s, e.from, e.to);
    if (alpha > 0) out.push({ text: e.text, style: e.style, alpha });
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
  if (o.kind === 'slow') return { id, kind: 'slow', from, to, rate: finite(o.rate) ? clamp(o.rate, 0.1, 1) : 0.5 };
  if (o.kind === 'zoom') {
    return { id, kind: 'zoom', from, to, scale: finite(o.scale) ? clamp(o.scale, 1, 4) : 1.6, x: finite(o.x) ? clamp(o.x, 0, 1) : 0.5, y: finite(o.y) ? clamp(o.y, 0, 1) : 0.5 };
  }
  if (o.kind === 'caption') {
    const text = typeof o.text === 'string' ? o.text.replace(/[\u0000-\u001f\u007f]/g, ' ').trim().slice(0, CAPTION_MAX) : '';
    if (!text) return null;
    const style = (CAPTION_STYLES as readonly string[]).includes(o.style as string) ? (o.style as CaptionStyle) : 'lower';
    return { id, kind: 'caption', from, to, text, style };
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
