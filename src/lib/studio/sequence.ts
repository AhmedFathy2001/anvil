/**
 * Stitching: a sequence is a run of segments, each a trimmed and edited stretch of one of your
 * replays, played back to back and exported as one video. Between segments a transition: a straight
 * cut, a dip through black, or a white flash. Pure timing and validation; the drawing is compose.ts.
 */
import { buildTimeMap, parseEdit, type ClipEdit } from './effects';

export const TRANSITIONS = ['cut', 'fade', 'flash'] as const;
export type Transition = (typeof TRANSITIONS)[number];
export const TRANSITION_LABELS: Record<Transition, string> = { cut: 'Cut', fade: 'Fade', flash: 'Flash' };

/** Camera presets a segment may name (lib/replay3d/camera/types PRESETS, plus the player's own camera). */
export const SEGMENT_CAMERAS = ['game', 'follow', 'pullOut', 'wide', 'pushIn', 'orbit'] as const;
export type SegmentCamera = (typeof SEGMENT_CAMERAS)[number];

export interface Segment extends ClipEdit {
  /** The clip whose replay this comes from (clip_replays.clip_id). */
  replayId: number;
  /** How this segment comes in from the one before (ignored on the first). */
  transition: Transition;
  camera: SegmentCamera;
  /** The interface drawn over it. */
  hud: boolean;
  /** Your own words for it in the list. */
  label: string;
}

export const ASPECT_IDS = ['16:9', '9:16', '1:1'] as const;
export type AspectId = (typeof ASPECT_IDS)[number];

export interface SequenceDraft {
  title: string;
  aspect: AspectId;
  segments: Segment[];
}

export const MAX_SEGMENTS = 12;
/** Different replays one sequence may draw from (each is a whole 3D scene loaded at once). */
export const MAX_SOURCES = 4;
export const TITLE_MAX = 80;
/** Half of a fade or flash: out over the end of one segment, in over the start of the next. */
export const TRANSITION_HALF_MS = 350;

/** Output length of each segment's body (its own slow motion and freezes counted). */
export function segmentLengths(segments: readonly ClipEdit[]): number[] {
  return segments.map((s) => buildTimeMap(s).length);
}

export interface SequenceMoment {
  /** Segment index. */
  index: number;
  /** Output ms into that segment. */
  local: number;
  /** 0..1: how far the picture has dipped to black. */
  black: number;
  /** 0..1: how far it has gone to white. */
  white: number;
}

/** Where output ms `t` of the whole sequence falls, and the transition's veil there. */
export function sequenceAt(lengths: readonly number[], transitions: readonly Transition[], t: number): SequenceMoment {
  if (!lengths.length) return { index: 0, local: 0, black: 0, white: 0 };
  let start = 0;
  let index = lengths.length - 1;
  for (let i = 0; i < lengths.length; i++) {
    if (t < start + lengths[i] || i === lengths.length - 1) {
      index = i;
      break;
    }
    start += lengths[i];
  }
  const local = Math.min(lengths[index], Math.max(0, t - start));
  const half = (len: number) => Math.min(TRANSITION_HALF_MS, len / 2);
  let veil = 0;
  let kind: Transition = 'cut';
  // Coming in from the segment before.
  const inKind = index > 0 ? transitions[index] : 'cut';
  if (inKind !== 'cut') {
    const h = half(lengths[index]);
    if (local < h) {
      veil = 1 - local / h;
      kind = inKind;
    }
  }
  // Going out to the next.
  const outKind = index + 1 < lengths.length ? transitions[index + 1] : 'cut';
  if (outKind !== 'cut') {
    const h = half(lengths[index]);
    const left = lengths[index] - local;
    if (left < h && 1 - left / h > veil) {
      veil = 1 - left / h;
      kind = outKind;
    }
  }
  return { index, local, black: kind === 'fade' ? veil : 0, white: kind === 'flash' ? veil : 0 };
}

export function sequenceLength(lengths: readonly number[]): number {
  return lengths.reduce((a, b) => a + b, 0);
}

/** The replays a sequence draws from, in the order they first appear. */
export function sourcesOf(segments: readonly Pick<Segment, 'replayId'>[]): number[] {
  const out: number[] = [];
  for (const s of segments) if (!out.includes(s.replayId)) out.push(s.replayId);
  return out;
}

/** One segment from untrusted JSON, or null. */
export function parseSegment(v: unknown): Segment | null {
  const edit = parseEdit(v);
  if (!edit) return null;
  const o = v as Record<string, unknown>;
  const replayId = typeof o.replayId === 'number' && Number.isInteger(o.replayId) && o.replayId > 0 ? o.replayId : null;
  if (replayId == null) return null;
  const transition = (TRANSITIONS as readonly string[]).includes(o.transition as string) ? (o.transition as Transition) : 'cut';
  const camera = (SEGMENT_CAMERAS as readonly string[]).includes(o.camera as string) ? (o.camera as SegmentCamera) : 'game';
  const label = typeof o.label === 'string' ? o.label.replace(/[\u0000-\u001f\u007f]/g, ' ').trim().slice(0, 60) : '';
  return { ...edit, replayId, transition, camera, hud: o.hud !== false, label };
}

export type SequenceParse = { ok: true; draft: SequenceDraft } | { ok: false; error: string };

/** A sequence as a person saves it (untrusted): title, shape and 1 to MAX_SEGMENTS segments. */
export function parseSequence(v: unknown): SequenceParse {
  if (!v || typeof v !== 'object') return { ok: false, error: 'Not a sequence' };
  const o = v as Record<string, unknown>;
  const title = typeof o.title === 'string' ? o.title.replace(/[\u0000-\u001f\u007f]/g, ' ').trim().slice(0, TITLE_MAX) : '';
  const aspect = (ASPECT_IDS as readonly string[]).includes(o.aspect as string) ? (o.aspect as AspectId) : '16:9';
  if (!Array.isArray(o.segments) || !o.segments.length) return { ok: false, error: 'A sequence needs at least one segment' };
  if (o.segments.length > MAX_SEGMENTS) return { ok: false, error: `At most ${MAX_SEGMENTS} segments` };
  const segments: Segment[] = [];
  for (const s of o.segments) {
    const seg = parseSegment(s);
    if (!seg) return { ok: false, error: 'A segment is broken' };
    segments.push(seg);
  }
  if (sourcesOf(segments).length > MAX_SOURCES) return { ok: false, error: `At most ${MAX_SOURCES} different replays in one sequence` };
  return { ok: true, draft: { title, aspect, segments } };
}

/**
 * Segments trimmed to the replays they come from. A segment added from another replay guesses its
 * length from the tick count; when that runs past the replay's real end, the scene would sit on its
 * last frame for the rest of the segment (a held, dimming frame that reads as an ending before the
 * next segment starts). `durationOf` gives a loaded replay's length in ms (undefined: unknown, left as is).
 */
export function fitSegments<S extends Pick<Segment, 'replayId' | 'inMs' | 'outMs'>>(segments: readonly S[], durationOf: (replayId: number) => number | undefined): S[] {
  return segments.map((s) => {
    const d = durationOf(s.replayId);
    if (d == null || !(d > 0) || s.outMs <= d) return s;
    const outMs = Math.max(1, Math.floor(d));
    const inMs = Math.min(s.inMs, Math.max(0, outMs - 600));
    return { ...s, inMs, outMs };
  });
}

