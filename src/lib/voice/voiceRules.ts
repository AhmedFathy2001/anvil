/**
 * Voice for replays and live streams: the rules, pure (tests; no database, no browser).
 *
 * A session has N audio tracks. Each track is one source (the streamer's mic, their PC audio; the
 * game's own sound effects, area sounds and music are tracks too, made from the tape) with a kind, a
 * label, a codec and segments. Recorded sources are stored as self-contained Opus/WebM segments of a
 * few minutes, never pre-mixed, each placed on the tape's clock (epoch ms, as the plugin stamps its
 * ticks) by the voice page's clock samples. Playback and the studio's export lay them back on that
 * clock, each at its own volume, mute and silenced stretches.
 */

/** Recorded voice sources. */
export const VOICE_TRACK_KINDS = ['mic', 'pc'] as const;
export type VoiceTrackKind = (typeof VOICE_TRACK_KINDS)[number];
/** The game's own sound, split the way the replay plays it (lib/replay3d/audio). */
export const GAME_TRACK_KINDS = ['effects', 'area', 'music'] as const;
export type GameTrackKind = (typeof GAME_TRACK_KINDS)[number];
export type TrackKind = VoiceTrackKind | GameTrackKind;
export const ALL_TRACK_KINDS: readonly TrackKind[] = [...GAME_TRACK_KINDS, ...VOICE_TRACK_KINDS];

export const TRACK_LABELS: Record<TrackKind, string> = {
  effects: 'Sound effects',
  area: 'Area sounds',
  music: 'Music',
  mic: 'Mic',
  pc: 'PC audio',
};

export const isVoiceKind = (k: unknown): k is VoiceTrackKind => k === 'mic' || k === 'pc';
export const isTrackKind = (k: unknown): k is TrackKind => typeof k === 'string' && (ALL_TRACK_KINDS as readonly string[]).includes(k);

/** How each recorded source is encoded. */
export const VOICE_ENCODING: Record<VoiceTrackKind, { bitrate: number; channels: 1 | 2 }> = {
  mic: { bitrate: 32_000, channels: 1 },
  pc: { bitrate: 96_000, channels: 2 },
};
export const VOICE_CODEC = 'opus/webm';

/** A stored segment's length: the recorder restarts this often (a crashed tab loses at most this). */
export const VOICE_SEGMENT_MS = 120_000;
/** Longest a segment may claim to be (a late restart, a slow tab). */
export const VOICE_SEGMENT_MAX_MS = 6 * 60_000;
/** Biggest segment accepted: 6 min of stereo at 96 kbps is about 4.3 MB. */
export const VOICE_SEGMENT_MAX_BYTES = 5 * 1024 * 1024;
/** Segments one track may hold (a 4-hour session at 2-minute segments is 120). */
export const VOICE_TRACK_MAX_SEGMENTS = 400;
/** Tracks one session may gather (reloads and reconnects each start new ones). */
export const VOICE_SESSION_MAX_TRACKS = 60;
/** Audio may run this far outside the session's own span (the page starts before the plugin's first chunk lands). */
export const VOICE_SESSION_SLACK_MS = 10 * 60_000;
/**
 * How long after a session's last activity (its last chunk, or its end) its audio may still come in:
 * the voice page's last segment is cut when the session stops and uploads after, with retries.
 */
export const VOICE_UPLOAD_GRACE_MS = 15 * 60_000;
/** A session counts as recording while it has no end and had a chunk this recently (SESSION_IDLE_MS). */
export const VOICE_SESSION_IDLE_MS = 10 * 60_000;

/**
 * Whether a session still takes audio: a new track only while it is recording; a segment until
 * VOICE_UPLOAD_GRACE_MS after its last activity (ended or gone idle). Null when it does, else why not.
 */
export function sessionTakes(what: 'track' | 'segment', session: { ended: boolean; updatedAtMs: number }, now: number): string | null {
  if (what === 'track') return session.ended || now - session.updatedAtMs > VOICE_SESSION_IDLE_MS ? 'This session is no longer recording.' : null;
  return now - session.updatedAtMs > VOICE_UPLOAD_GRACE_MS ? 'This session stopped recording too long ago.' : null;
}
/** Clock samples kept per segment. */
export const VOICE_CLOCK_SAMPLES_MAX = 200;
/** The voice page sends a clock sample this often. */
export const VOICE_CLOCK_EVERY_MS = 5_000;
/** Live voice frames: about this long each. */
export const VOICE_LIVE_FRAME_MS = 200;

/**
 * Whether the live packets waiting (oldest first, tape ms each) make a frame to send now: a frame's
 * worth has built up. Asked as each encoded packet comes in, so sending never waits on a timer: a
 * voice page in a background tab has its timers held back by the browser (once a second, then once a
 * minute), and frames sent in late bursts arrive behind the delay's edge and are refused.
 */
export function liveFlushDue(packets: readonly { at: number }[], frameMs = VOICE_LIVE_FRAME_MS): boolean {
  if (!packets.length) return false;
  return packets[packets.length - 1].at - packets[0].at >= frameMs - 20;
}
/** Voice plays at about normal speed only; a live catch-up (a few percent) still counts. */
export const VOICE_SPEED_TOLERANCE = 0.12;
/** Recorded segments are fetched this far ahead of the playhead, and decoded once this close. */
export const VOICE_PRELOAD_AHEAD_MS = 60_000;
export const VOICE_DECODE_AHEAD_MS = 20_000;
/** A playing voice further than this from where the clock says it should be is placed again. */
export const VOICE_DRIFT_MS = 80;
/** Volume range, as the game lanes (lib/replay3d/audio LANE_MAX). */
export const TRACK_VOLUME_MAX = 1.5;
/** Fade on a silenced stretch's edges, ms: default and most. */
export const RANGE_FADE_MS = 150;
export const RANGE_FADE_MAX_MS = 3_000;
/** Silenced stretches per track. */
export const TRACK_RANGES_MAX = 100;

const clamp = (x: number, a: number, b: number) => Math.min(b, Math.max(a, x));
const finite = (v: unknown): v is number => typeof v === 'number' && Number.isFinite(v);

// ── The clock ───────────────────────────────────────────────────────────────────────────────────

/**
 * One clock sample from the voice page: [performance.now() ms, Date.now() ms] read together. The
 * plugin stamps ticks with the same machine's wall clock, so wall time IS tape time; the samples tie
 * the recorder's steady clock to it and record any wall-clock step (an NTP correction) on the way.
 */
export type ClockSample = [number, number];

/** Samples from a request, checked, in performance order; [] when none are good. */
export function readClock(raw: unknown): ClockSample[] {
  if (!Array.isArray(raw)) return [];
  const out: ClockSample[] = [];
  for (const s of raw.slice(0, VOICE_CLOCK_SAMPLES_MAX)) {
    if (Array.isArray(s) && finite(s[0]) && finite(s[1]) && s[0] >= 0 && s[1] > 1e12 && s[1] < 1e13) out.push([s[0], s[1]]);
  }
  return out.sort((a, b) => a[0] - b[0]);
}

/**
 * Tape time (epoch ms) at the page's performance time `perf`, from its samples: the offset of the
 * nearest sample before it (a wall-clock step lands at the sample that saw it, never smeared back).
 * Null when there are no samples.
 */
export function epochAt(samples: readonly ClockSample[], perf: number): number | null {
  if (!samples.length) return null;
  let pick = samples[0];
  for (const s of samples) {
    if (s[0] <= perf) pick = s;
    else break;
  }
  return perf + (pick[1] - pick[0]);
}

// ── Segments ────────────────────────────────────────────────────────────────────────────────────

export interface SegmentSpan {
  fromMs: number;
  toMs: number;
}

/**
 * An upload's claimed span, checked against the session it belongs to (its start and newest tick,
 * epoch ms). An error to show, or null when it fits.
 */
export function segmentProblem(span: { fromMs: number; toMs: number; bytes: number }, session: { startMs: number; lastMs: number }, now: number): string | null {
  if (!finite(span.fromMs) || !finite(span.toMs) || span.toMs <= span.fromMs) return 'Bad time span';
  if (span.toMs - span.fromMs > VOICE_SEGMENT_MAX_MS) return 'Segment too long';
  if (span.bytes <= 0) return 'Empty segment';
  if (span.bytes > VOICE_SEGMENT_MAX_BYTES) return 'Segment too large';
  if (span.toMs > now + 60_000) return 'Segment is in the future';
  // Inside what the session recorded (its last tick, not the server's clock: an idle session can't grow).
  if (span.fromMs < session.startMs - VOICE_SESSION_SLACK_MS || span.toMs > session.lastMs + VOICE_SESSION_SLACK_MS) return 'Segment is outside the session';
  return null;
}

/** The segments that reach [fromMs, toMs), in time order. */
export function segmentsIn<T extends SegmentSpan>(segments: readonly T[], fromMs: number, toMs: number): T[] {
  return segments.filter((s) => s.toMs > fromMs && s.fromMs < toMs).sort((a, b) => a.fromMs - b.fromMs);
}

/**
 * Around a playhead at `ms`: the segments to have fetched (from a little behind to VOICE_PRELOAD_AHEAD_MS
 * on) and the ones to hold decoded (the one under it and the next if it starts within VOICE_DECODE_AHEAD_MS).
 */
export function preloadPlan<T extends SegmentSpan>(segments: readonly T[], ms: number): { fetch: T[]; decode: T[] } {
  return { fetch: segmentsIn(segments, ms - 5_000, ms + VOICE_PRELOAD_AHEAD_MS), decode: segmentsIn(segments, ms - 1_000, ms + VOICE_DECODE_AHEAD_MS) };
}

/** Whether voice plays at this speed (it isn't sped up or slowed: it would only be noise). */
export const voiceAudible = (speed: number): boolean => Math.abs(speed - 1) <= VOICE_SPEED_TOLERANCE;

/**
 * Where to start a piece of audio covering tape [fromMs, toMs) so it sounds in step with a playhead
 * at `ms`: seconds to wait before it starts and seconds into it to start from. Null when it has ended.
 */
export function placePiece(piece: SegmentSpan, ms: number): { delayS: number; offsetS: number } | null {
  if (ms >= piece.toMs) return null;
  if (ms <= piece.fromMs) return { delayS: (piece.fromMs - ms) / 1000, offsetS: 0 };
  return { delayS: 0, offsetS: (ms - piece.fromMs) / 1000 };
}

// ── Silenced stretches ──────────────────────────────────────────────────────────────────────────

/** A silenced stretch on some timeline (tape ms for a recording, output ms in the studio). */
export interface MuteRange {
  from: number;
  to: number;
  /** Fade out going in, fade in coming out, ms (absent: RANGE_FADE_MS). */
  fadeIn?: number;
  fadeOut?: number;
}

/** Ranges from stored JSON ([[from, to]] pairs or objects), checked, merged where they overlap, in order. */
export function readRanges(raw: unknown): MuteRange[] {
  if (!Array.isArray(raw)) return [];
  const out: MuteRange[] = [];
  for (const r of raw.slice(0, TRACK_RANGES_MAX * 2)) {
    let from: unknown;
    let to: unknown;
    let fadeIn: unknown;
    let fadeOut: unknown;
    if (Array.isArray(r)) [from, to] = r;
    else if (r && typeof r === 'object') ({ from, to, fadeIn, fadeOut } = r as Record<string, unknown>);
    if (!finite(from) || !finite(to) || to <= from) continue;
    const m: MuteRange = { from: Math.round(from), to: Math.round(to) };
    if (finite(fadeIn)) m.fadeIn = Math.round(clamp(fadeIn, 0, RANGE_FADE_MAX_MS));
    if (finite(fadeOut)) m.fadeOut = Math.round(clamp(fadeOut, 0, RANGE_FADE_MAX_MS));
    out.push(m);
  }
  return mergeRanges(out).slice(0, TRACK_RANGES_MAX);
}

/** Overlapping or touching stretches joined (the first one's fade in, the last one's fade out). */
export function mergeRanges(ranges: readonly MuteRange[]): MuteRange[] {
  const sorted = [...ranges].sort((a, b) => a.from - b.from);
  const out: MuteRange[] = [];
  for (const r of sorted) {
    const last = out[out.length - 1];
    if (last && r.from <= last.to) {
      if (r.to > last.to) {
        last.to = r.to;
        if (r.fadeOut != null) last.fadeOut = r.fadeOut;
        else delete last.fadeOut;
      }
    } else out.push({ ...r });
  }
  return out;
}

/** Adds a stretch (a live mute, a studio cut). */
export const addRange = (ranges: readonly MuteRange[], r: MuteRange): MuteRange[] => mergeRanges([...ranges, r]).slice(0, TRACK_RANGES_MAX);

/** Takes [from, to) out of the silenced stretches (unmutes that part). */
export function removeRange(ranges: readonly MuteRange[], from: number, to: number): MuteRange[] {
  const out: MuteRange[] = [];
  for (const r of ranges) {
    if (r.to <= from || r.from >= to) out.push({ ...r });
    else {
      if (r.from < from) out.push({ ...r, to: from });
      if (r.to > to) out.push({ ...r, from: to });
    }
  }
  return out;
}

/** 0..1: how loud a track is at `t` under its silenced stretches, fades included. */
export function rangeGainAt(ranges: readonly MuteRange[], t: number): number {
  let g = 1;
  for (const r of ranges) {
    const fi = r.fadeIn ?? RANGE_FADE_MS;
    const fo = r.fadeOut ?? RANGE_FADE_MS;
    if (t >= r.from && t < r.to) return 0;
    if (fi > 0 && t < r.from && t > r.from - fi) g = Math.min(g, (r.from - t) / fi);
    if (fo > 0 && t >= r.to && t < r.to + fo) g = Math.min(g, (t - r.to) / fo);
  }
  return g;
}

/**
 * The gain curve over [from, to) as points [t, gain] to ramp between (Web Audio automation): flat at
 * 1 outside the stretches, down over each fade in, 0 inside, back up over the fade out.
 */
export function rangeEnvelope(ranges: readonly MuteRange[], from: number, to: number): [number, number][] {
  const pts: [number, number][] = [[from, rangeGainAt(ranges, from)]];
  for (const r of ranges) {
    const fi = r.fadeIn ?? RANGE_FADE_MS;
    const fo = r.fadeOut ?? RANGE_FADE_MS;
    for (const t of [r.from - fi, r.from, r.to, r.to + fo]) if (t > from && t < to) pts.push([t, rangeGainAt(ranges, t)]);
  }
  pts.push([to, rangeGainAt(ranges, to)]);
  pts.sort((a, b) => a[0] - b[0]);
  // Inside a stretch the gain jumps straight to 0 at its start (the fade already reached it).
  return pts.filter((p, i) => i === 0 || p[0] !== pts[i - 1][0] || p[1] !== pts[i - 1][1]);
}

// ── Per-track settings ──────────────────────────────────────────────────────────────────────────

export interface TrackSetting {
  /** 0..TRACK_VOLUME_MAX */
  volume: number;
  muted: boolean;
  /** Silenced stretches (the studio's, on the video's own timeline). */
  ranges: MuteRange[];
}

export type TrackSettings = Partial<Record<TrackKind, TrackSetting>>;

export const DEFAULT_TRACK: TrackSetting = { volume: 1, muted: false, ranges: [] };
/** The music starts quieter, as the replay's own mix does (lib/replay3d/audio DEFAULT_MIX). */
export const defaultTrack = (k: TrackKind): TrackSetting => (k === 'music' ? { ...DEFAULT_TRACK, volume: 0.6 } : { ...DEFAULT_TRACK, ranges: [] });

export function readTrackSetting(raw: unknown, k: TrackKind): TrackSetting {
  const o = raw && typeof raw === 'object' && !Array.isArray(raw) ? (raw as Record<string, unknown>) : {};
  const d = defaultTrack(k);
  return { volume: finite(o.volume) ? clamp(o.volume, 0, TRACK_VOLUME_MAX) : d.volume, muted: typeof o.muted === 'boolean' ? o.muted : d.muted, ranges: readRanges(o.ranges) };
}

/** Settings from stored JSON: only known kinds, each checked. */
export function readTrackSettings(raw: unknown): TrackSettings {
  const o = raw && typeof raw === 'object' && !Array.isArray(raw) ? (raw as Record<string, unknown>) : {};
  const out: TrackSettings = {};
  for (const k of ALL_TRACK_KINDS) if (k in o) out[k] = readTrackSetting(o[k], k);
  return out;
}

/** The settings without their silenced stretches (one clip exported alone: the stretches are on the whole video's timeline). */
export function withoutRanges(s: TrackSettings | undefined): TrackSettings | undefined {
  if (!s) return s;
  const out: TrackSettings = {};
  for (const k of ALL_TRACK_KINDS) if (s[k]) out[k] = { ...s[k]!, ranges: [] };
  return out;
}

export const settingOf = (s: TrackSettings | undefined, k: TrackKind): TrackSetting => s?.[k] ?? defaultTrack(k);
/** The track's level with its switch: 0 when muted. */
export const levelOf = (s: TrackSetting): number => (s.muted ? 0 : s.volume);

// ── Placing recorded voice in an edited video (the studio) ──────────────────────────────────────

/** A stretch of an edited segment's time map (lib/studio/effects buildTimeMap). */
export interface MapPiece {
  /** Output ms into the segment it starts at. */
  out: number;
  /** Scene ms it starts at. */
  scene: number;
  /** Output ms long. */
  len: number;
  /** Scene ms per output ms. */
  rate: number;
}

export interface VoicePlay<S> {
  segment: S;
  /** Output seconds it starts at. */
  when: number;
  /** Seconds into the segment's audio. */
  offset: number;
  duration: number;
}

/**
 * Where a recorded track's segments sound in one edited stretch starting at output ms `start`: only
 * where it plays at normal speed (slow motion, speed-ups and freezes leave the voice out). `epochOf`
 * turns scene ms into tape ms (lib/voice/voiceRules epochOfScene).
 */
export function planVoice<S extends SegmentSpan>(pieces: readonly MapPiece[], start: number, segments: readonly S[], epochOf: (sceneMs: number) => number): VoicePlay<S>[] {
  const out: VoicePlay<S>[] = [];
  for (const p of pieces) {
    if (!voiceAudible(p.rate) || p.len <= 0) continue;
    const a = epochOf(p.scene);
    const b = epochOf(p.scene + p.len * p.rate);
    if (!(b > a)) continue;
    for (const s of segmentsIn(segments, a, b)) {
      const from = Math.max(a, s.fromMs);
      const to = Math.min(b, s.toMs);
      if (to <= from) continue;
      // Placed where its moment lands in the output; within the audible band it plays at its own pace.
      out.push({ segment: s, when: (start + p.out + (from - a) / p.rate) / 1000, offset: (from - s.fromMs) / 1000, duration: (to - from) / 1000 });
    }
  }
  return out;
}

/**
 * Tape time (epoch ms) at scene ms `sceneMs` of a replay: its ticks' stamps (`stamps`, epoch ms) at
 * their playback times (`times`, scene ms), interpolated between ticks, run on past the last one.
 */
export function epochOfScene(stamps: ArrayLike<number>, times: ArrayLike<number>, sceneMs: number): number {
  const n = Math.min(stamps.length, times.length);
  if (!n) return sceneMs;
  if (sceneMs <= times[0]) return stamps[0] - (times[0] - sceneMs);
  let lo = 0;
  let hi = n - 1;
  while (lo < hi) {
    const mid = (lo + hi + 1) >> 1;
    if (times[mid] <= sceneMs) lo = mid;
    else hi = mid - 1;
  }
  if (lo + 1 >= n) return stamps[lo] + (sceneMs - times[lo]);
  const t0 = times[lo];
  const t1 = times[lo + 1];
  return stamps[lo] + (t1 > t0 ? ((sceneMs - t0) / (t1 - t0)) * (stamps[lo + 1] - stamps[lo]) : 0);
}

// ── Reports ─────────────────────────────────────────────────────────────────────────────────────

export const VOICE_REPORT_REASONS = ['abuse', 'private', 'loud', 'other'] as const;
export type VoiceReportReason = (typeof VOICE_REPORT_REASONS)[number];
export const VOICE_REPORT_LABELS: Record<VoiceReportReason, string> = {
  abuse: 'Abuse or hate',
  private: 'Someone recorded without knowing',
  loud: 'Painfully loud',
  other: 'Something else',
};
export const VOICE_REPORT_NOTE_MAX = 500;

export function readVoiceReport(raw: unknown): { trackId: number | null; streamKey: string | null; kind: VoiceTrackKind; atMs: number | null; reason: VoiceReportReason; note: string | null } | { error: string } {
  const o = raw && typeof raw === 'object' && !Array.isArray(raw) ? (raw as Record<string, unknown>) : null;
  if (!o) return { error: 'Bad request' };
  const trackId = Number.isInteger(o.trackId) && (o.trackId as number) > 0 ? (o.trackId as number) : null;
  const streamKey = typeof o.streamKey === 'string' && /^[A-Za-z0-9_-]{22}$/.test(o.streamKey) ? o.streamKey : null;
  if (!trackId && !streamKey) return { error: 'Say which audio' };
  if (!isVoiceKind(o.kind)) return { error: 'Say which track' };
  if (!(VOICE_REPORT_REASONS as readonly unknown[]).includes(o.reason)) return { error: 'Pick a reason' };
  const note = typeof o.note === 'string' ? o.note.trim().slice(0, VOICE_REPORT_NOTE_MAX) : '';
  return { trackId, streamKey, kind: o.kind, atMs: finite(o.atMs) ? Math.round(o.atMs) : null, reason: o.reason as VoiceReportReason, note: note || null };
}

/** A segment's object key in the private bucket: under its owner, unguessable. */
export const voiceObjectKey = (userId: number, trackId: number, seq: number, random: string): string => `voice/${userId}/${trackId}/${seq}-${random}.webm`;
