/**
 * Stitching: a sequence is a run of segments, each a trimmed and edited stretch of one of your
 * replays, played back to back and exported as one video. Between segments a transition. Two families:
 *
 *   - Dips (fade to black, white flash): out over the end of one segment, in over the start of the
 *     next, centred on the cut. Nothing but a veil over one picture.
 *   - Blends (crossfade, wipes, slide, zoom): over the first `transitionMs` of the incoming segment,
 *     the outgoing one's last frame (held) gives way to the new one. Both pictures are drawn: the held
 *     frame over the live incoming one, the same in the live preview and the export.
 *
 * Pure timing and validation; the drawing is compose.ts and draw2d.ts.
 */
import { parsePath, parsePathStyle, type CamKey, type PathStyle } from './campath';
import { buildTimeMap, MAX_SCENE_MS, newEffectId, parseEdit, type ClipEdit, type Effect } from './effects';
import { parseReframe, type Reframe } from './reel';
import { readTrackSettings, type TrackSettings } from '@/lib/voice/voiceRules';
import { normalizePluginIds } from '@/lib/replay3d/overlays/catalog';

/** Saved sequences hold these strings: add new ones at the end, never rename ('fade' is the dip to black). */
export const TRANSITIONS = ['cut', 'fade', 'flash', 'crossfade', 'wipeLeft', 'wipeRight', 'slide', 'zoom'] as const;
export type Transition = (typeof TRANSITIONS)[number];
export const TRANSITION_LABELS: Record<Transition, string> = {
  cut: 'Cut',
  fade: 'Dip to black',
  flash: 'White flash',
  crossfade: 'Crossfade',
  wipeLeft: 'Wipe left',
  wipeRight: 'Wipe right',
  slide: 'Slide away',
  zoom: 'Zoom blur',
};
/** One or two characters for the marker on the timeline. */
export const TRANSITION_GLYPHS: Record<Transition, string> = { cut: '|', fade: 'B', flash: 'W', crossfade: 'X', wipeLeft: '◀', wipeRight: '▶', slide: 'S', zoom: 'Z' };
export type BlendKind = Exclude<Transition, 'cut' | 'fade' | 'flash'>;
export const isBlend = (t: Transition): t is BlendKind => t !== 'cut' && t !== 'fade' && t !== 'flash';

/** A transition's whole length: the default (the old fixed 0.7 s) and the range you may pick from. */
export const TRANSITION_MS_DEFAULT = 700;
export const TRANSITION_MS_MIN = 200;
export const TRANSITION_MS_MAX = 1500;
export const clampTransitionMs = (ms: number) => Math.round(Math.min(TRANSITION_MS_MAX, Math.max(TRANSITION_MS_MIN, ms)));
/** A segment's transition length (sequences saved before it was a setting have none: the default). */
export const transitionMsOf = (s: { transitionMs?: number }) => (typeof s.transitionMs === 'number' && Number.isFinite(s.transitionMs) ? clampTransitionMs(s.transitionMs) : TRANSITION_MS_DEFAULT);

/**
 * Camera presets a segment may name (lib/replay3d/camera/types PRESETS, plus the player's own camera,
 * and 'path': the segment's own recorded camera path).
 */
export const SEGMENT_CAMERAS = ['game', 'follow', 'shoulder', 'boss', 'wide', 'topDown', 'orbit', 'low', 'path'] as const;
/** Shots since retired, saved in older sequences: what they play as now. */
const RETIRED_CAMERAS: Record<string, SegmentCamera> = { pullOut: 'follow', pushIn: 'follow' };
export type SegmentCamera = (typeof SEGMENT_CAMERAS)[number];

export interface Segment extends ClipEdit, Reframe {
  /** The clip whose replay this comes from (clip_replays.clip_id). */
  replayId: number;
  /** How this segment comes in from the one before (ignored on the first). */
  transition: Transition;
  /** How long that transition takes, ms (absent: TRANSITION_MS_DEFAULT). */
  transitionMs?: number;
  camera: SegmentCamera;
  /** A camera path recorded with the cinematic camera (scene ms keys); used when camera is 'path'. */
  path?: CamKey[];
  /** How the path plays: smoothing, ease, even speed, the subject lock (absent: as its keys say). */
  pathStyle?: PathStyle;
  /** The interface drawn over it. */
  hud: boolean;
  /** RuneLite's plugin overlays (ground markers, NPC and tile indicators) drawn over it; absent: on. */
  plugins?: boolean;
  /** Plugins drawn as though off in it (overlays/catalog ids; only ever hides what was recorded). */
  hiddenPlugins?: string[];
  /** The client's look: 'standard' draws the game's defaults, not the player's GPU and Stretched Mode settings; absent: as recorded. */
  clientLook?: 'standard';
  /** Your own words for it in the list. */
  label: string;
  /** Who the camera shots follow (an actor's key; absent: you). */
  subject?: string;
}

/**
 * A video's shape. 'source' ("As recorded"): the recording's own, the player's whole game window edge
 * to edge, as they saw it. The default; a sequence saved before it existed keeps the shape it was
 * saved with, and one saved with none takes it. '9:16' is the vertical video for Shorts and TikTok (a
 * crop of the player's view, studio/reel.ts), '1:1' square.
 */
export const ASPECT_IDS = ['source', '16:9', '9:16', '1:1'] as const;
export type AspectId = (typeof ASPECT_IDS)[number];
export const DEFAULT_ASPECT: AspectId = 'source';

/** A shape's width / height; 'source' is the recording's own (`recorded`, its client's width / height; 16:9 while unknown). */
export function aspectRatioOf(a: AspectId, recorded?: number | null): number {
  if (a === 'source') return recorded && recorded > 0 && Number.isFinite(recorded) ? recorded : 16 / 9;
  return a === '9:16' ? 9 / 16 : a === '1:1' ? 1 : 16 / 9;
}

export interface SequenceDraft {
  title: string;
  aspect: AspectId;
  segments: Segment[];
  /** Per-track sound: volume, mute and silenced stretches for each track (game lanes, mic, PC audio). */
  audio?: TrackSettings;
}

export const MAX_SEGMENTS = 12;
/** Different replays one sequence may draw from (each is a whole 3D scene loaded at once). */
export const MAX_SOURCES = 4;
export const TITLE_MAX = 80;
/** Half of a default fade or flash: out over the end of one segment, in over the start of the next. */
export const TRANSITION_HALF_MS = TRANSITION_MS_DEFAULT / 2;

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
  /**
   * A blend under way into segment `index` (only ever the incoming one): the segment before, held
   * on its last frame, drawn over the live picture. `p` runs 0..1 over the transition.
   */
  blend: { kind: BlendKind; p: number; from: number } | null;
}

/** What sequenceAt reads of a segment: its transition and how long it takes. */
export type TransitionSpec = Transition | { transition: Transition; transitionMs?: number };
const specOf = (t: TransitionSpec | undefined): { kind: Transition; ms: number } =>
  t == null ? { kind: 'cut', ms: TRANSITION_MS_DEFAULT } : typeof t === 'string' ? { kind: t, ms: TRANSITION_MS_DEFAULT } : { kind: t.transition, ms: transitionMsOf(t) };

/** Where output ms `t` of the whole sequence falls, and the transition there. */
export function sequenceAt(lengths: readonly number[], transitions: readonly TransitionSpec[], t: number): SequenceMoment {
  if (!lengths.length) return { index: 0, local: 0, black: 0, white: 0, blend: null };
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
  const len = lengths[index];
  let veil = 0;
  let kind: Transition = 'cut';
  let blend: SequenceMoment['blend'] = null;
  // Coming in from the segment before.
  const inn = index > 0 ? specOf(transitions[index]) : specOf(undefined);
  if (isBlend(inn.kind)) {
    const d = Math.min(inn.ms, len);
    if (d > 0 && local < d) blend = { kind: inn.kind, p: local / d, from: index - 1 };
  } else if (inn.kind !== 'cut') {
    const h = Math.min(inn.ms / 2, len / 2, lengths[index - 1] / 2);
    if (local < h) {
      veil = 1 - local / h;
      kind = inn.kind;
    }
  }
  // Going out to the next (only the dips start before the cut).
  const out = index + 1 < lengths.length ? specOf(transitions[index + 1]) : specOf(undefined);
  if (out.kind === 'fade' || out.kind === 'flash') {
    const h = Math.min(out.ms / 2, len / 2, lengths[index + 1] / 2);
    const left = len - local;
    if (left < h && 1 - left / h > veil) {
      veil = 1 - left / h;
      kind = out.kind;
    }
  }
  return { index, local, black: kind === 'fade' ? veil : 0, white: kind === 'flash' ? veil : 0, blend };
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
  const camera = (SEGMENT_CAMERAS as readonly string[]).includes(o.camera as string) ? (o.camera as SegmentCamera) : (RETIRED_CAMERAS[o.camera as string] ?? 'game');
  const label = typeof o.label === 'string' ? o.label.replace(/[\u0000-\u001f\u007f]/g, ' ').trim().slice(0, 60) : '';
  const path = parsePath(o.path, MAX_SCENE_MS);
  const out: Segment = { ...edit, replayId, transition, camera: camera === 'path' && !path ? 'game' : camera, hud: o.hud !== false, label };
  if (path) out.path = path;
  const pathStyle = path ? parsePathStyle(o.pathStyle) : undefined;
  if (pathStyle) out.pathStyle = pathStyle;
  if (o.plugins === false) out.plugins = false;
  const hiddenPlugins = normalizePluginIds(o.hiddenPlugins);
  if (hiddenPlugins.length) out.hiddenPlugins = hiddenPlugins;
  if (o.clientLook === 'standard') out.clientLook = 'standard';
  Object.assign(out, parseReframe(o));
  if (typeof o.subject === 'string' && /^[a-z][\w~-]{0,40}$/i.test(o.subject)) out.subject = o.subject;
  if (typeof o.transitionMs === 'number' && Number.isFinite(o.transitionMs)) out.transitionMs = clampTransitionMs(o.transitionMs);
  return out;
}

export type SequenceParse = { ok: true; draft: SequenceDraft } | { ok: false; error: string };

/** A sequence as a person saves it (untrusted): title, shape and 1 to MAX_SEGMENTS segments. */
export function parseSequence(v: unknown): SequenceParse {
  if (!v || typeof v !== 'object') return { ok: false, error: 'Not a sequence' };
  const o = v as Record<string, unknown>;
  const title = typeof o.title === 'string' ? o.title.replace(/[\u0000-\u001f\u007f]/g, ' ').trim().slice(0, TITLE_MAX) : '';
  const aspect = (ASPECT_IDS as readonly string[]).includes(o.aspect as string) ? (o.aspect as AspectId) : DEFAULT_ASPECT;
  if (!Array.isArray(o.segments) || !o.segments.length) return { ok: false, error: 'A sequence needs at least one segment' };
  if (o.segments.length > MAX_SEGMENTS) return { ok: false, error: `At most ${MAX_SEGMENTS} segments` };
  const segments: Segment[] = [];
  for (const s of o.segments) {
    const seg = parseSegment(s);
    if (!seg) return { ok: false, error: 'A segment is broken' };
    segments.push(seg);
  }
  if (sourcesOf(segments).length > MAX_SOURCES) return { ok: false, error: `At most ${MAX_SOURCES} different replays in one sequence` };
  const audio = readTrackSettings(o.audio);
  return { ok: true, draft: { title, aspect, segments, ...(Object.keys(audio).length ? { audio } : {}) } };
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


// ── Clip operations (the context menus) ──────────────────────────────────────────────────────

/** Fresh ids for a copy's effects, so selecting one never selects its twin. */
const freshEffects = (effects: readonly Effect[]): Effect[] => effects.map((e) => ({ ...e, id: newEffectId() }));

/** Segment `i` copied in right after itself (null when the sequence is full). */
export function duplicateSegment<S extends Segment>(segments: readonly S[], i: number): S[] | null {
  const s = segments[i];
  if (!s || segments.length >= MAX_SEGMENTS) return null;
  const copy = { ...s, effects: freshEffects(s.effects), transition: 'cut' as Transition };
  return [...segments.slice(0, i + 1), copy, ...segments.slice(i + 1)];
}

/** Shortest piece a split may leave on either side, scene ms. */
export const SPLIT_MIN_MS = 300;

/** Can segment `s` be split at scene ms `at`? */
export const canSplit = (s: Pick<Segment, 'inMs' | 'outMs'> | undefined, at: number, count: number) =>
  !!s && count < MAX_SEGMENTS && at - s.inMs >= SPLIT_MIN_MS && s.outMs - at >= SPLIT_MIN_MS;

/**
 * Segment `i` cut in two at scene ms `at`: the first ends there, the second starts there with a
 * straight cut (so it plays on seamlessly). Both keep every effect (each only shows inside its own
 * stretch); the second's get fresh ids. Null when it can't be split there.
 */
export function splitSegment<S extends Segment>(segments: readonly S[], i: number, at: number): S[] | null {
  const s = segments[i];
  const cut = Math.round(at);
  if (!s || !canSplit(s, cut, segments.length)) return null;
  const a = { ...s, outMs: cut };
  const b = { ...s, inMs: cut, transition: 'cut' as Transition, effects: freshEffects(s.effects) };
  return [...segments.slice(0, i), a, b, ...segments.slice(i + 1)];
}

/** Segment `from` moved to index `to`. */
export function moveSegment<S>(segments: readonly S[], from: number, to: number): S[] {
  if (from === to || from < 0 || from >= segments.length) return [...segments];
  const list = [...segments];
  const [m] = list.splice(from, 1);
  list.splice(Math.max(0, Math.min(list.length, to)), 0, m);
  return list;
}

/** Where the active index lands after moving `from` to `to`. */
export function activeAfterMove(active: number, from: number, to: number): number {
  if (from === active) return to;
  if (from < active && to >= active) return active - 1;
  if (from > active && to <= active) return active + 1;
  return active;
}
