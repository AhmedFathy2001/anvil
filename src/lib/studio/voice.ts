/**
 * Voice clips: short recordings or audio files laid on the video's audio lane, each at a place in
 * the video (sequence ms), trimmed to a stretch of itself, at its own volume. Kept in this browser
 * (components/studio/useVoiceClips, IndexedDB), never sent to the server. Pure timing here; the
 * preview plays them with audio elements, the export mixes them (mixVoice) into the file.
 */

export interface VoiceClip {
  id: string;
  name: string;
  /** Where it starts in the video, ms. */
  at: number;
  /** Where in the recording it starts (the trimmed-off head), ms. */
  offset: number;
  /** How much of it plays, ms. */
  length: number;
  /** The recording's own length, ms. */
  duration: number;
  /** 0 (silent) to 1.5. */
  volume: number;
}

export const VOICE_CLIP_MAX_MS = 2 * 60_000;
export const VOICE_TOTAL_BYTES = 20 * 1024 * 1024;
export const VOICE_CLIPS_MAX = 20;
export const VOICE_VOLUME_MAX = 1.5;
/** Shortest stretch a clip may be trimmed to, ms. */
export const VOICE_MIN_MS = 200;

const clamp = (x: number, a: number, b: number) => Math.min(b, Math.max(a, x));

/** A clip kept sane: inside its recording, at or after the video's start, at most two minutes, volume in range. */
export function fitVoice(c: VoiceClip): VoiceClip {
  const duration = Math.max(VOICE_MIN_MS, Math.min(VOICE_CLIP_MAX_MS, c.duration));
  const offset = Math.round(clamp(c.offset, 0, duration - VOICE_MIN_MS));
  const length = Math.round(clamp(c.length, VOICE_MIN_MS, duration - offset));
  return { ...c, duration, offset, length, at: Math.round(Math.max(0, c.at)), volume: clamp(Number.isFinite(c.volume) ? c.volume : 1, 0, VOICE_VOLUME_MAX) };
}

/** The clips sounding at video ms `t`, each with how far into its recording it is (ms). */
export function voicesAt(clips: readonly VoiceClip[], t: number): { clip: VoiceClip; pos: number }[] {
  const out: { clip: VoiceClip; pos: number }[] = [];
  for (const c of clips) if (t >= c.at && t < c.at + c.length) out.push({ clip: c, pos: c.offset + (t - c.at) });
  return out;
}

export interface MixPiece {
  id: string;
  /** Seconds into the output. */
  when: number;
  /** Seconds into the recording. */
  offset: number;
  /** Seconds to play. */
  duration: number;
  gain: number;
}

/** What the export's mixdown plays: each clip cut to the output's length (ms); silent or past-the-end ones left out. */
export function mixPlan(clips: readonly VoiceClip[], outputMs: number): MixPiece[] {
  const out: MixPiece[] = [];
  for (const c of clips) {
    if (c.volume <= 0 || c.at >= outputMs) continue;
    const ms = Math.min(c.length, outputMs - c.at);
    if (ms <= 0) continue;
    out.push({ id: c.id, when: c.at / 1000, offset: c.offset / 1000, duration: ms / 1000, gain: c.volume });
  }
  return out;
}

/** Room left for another recording of `bytes`, given the ones kept. */
export const voiceFits = (keptBytes: number, bytes: number, count: number) => count < VOICE_CLIPS_MAX && keptBytes + bytes <= VOICE_TOTAL_BYTES;
