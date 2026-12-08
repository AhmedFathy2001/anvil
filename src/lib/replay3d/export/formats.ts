/** Output shapes and codec choices for clip exports. Pure. */

export const ASPECTS = ['16:9', '9:16', '1:1'] as const;
export type Aspect = (typeof ASPECTS)[number];

export const QUALITIES = ['720p', '1080p'] as const;
export type Quality = (typeof QUALITIES)[number];

export const ASPECT_LABELS: Record<Aspect, string> = { '16:9': 'Wide 16:9', '9:16': 'Vertical 9:16', '1:1': 'Square 1:1' };

export const EXPORT_FPS = 30;

/** Pixel size of an export: the short side is the quality's height. */
export function outputSize(aspect: Aspect, quality: Quality): { width: number; height: number } {
  const s = quality === '1080p' ? 1080 : 720;
  const l = Math.round((s * 16) / 9);
  if (aspect === '16:9') return { width: l, height: s };
  if (aspect === '9:16') return { width: s, height: l };
  return { width: s, height: s };
}

export const aspectRatio = (a: Aspect): number => {
  const { width, height } = outputSize(a, '720p');
  return width / height;
};

/** Bits per second: plenty for a mostly still 3D scene, small enough to share. */
export function bitrateFor(width: number, height: number): number {
  return Math.round(width * height * EXPORT_FPS * 0.12);
}

export type MuxCodec = 'avc' | 'vp9' | 'av1';

export interface CodecChoice {
  /** WebCodecs codec string. */
  codec: string;
  mux: MuxCodec;
}

/**
 * Codecs to try in order: H.264 (High, then Main, then Baseline) at a level that holds the frame,
 * then VP9 and AV1 (both also go in MP4). The first one the browser's encoder supports wins.
 */
export function codecCandidates(width: number, height: number): CodecChoice[] {
  const mbs = Math.ceil(width / 16) * Math.ceil(height / 16);
  // Level 3.1 holds 3600 macroblocks per frame (720p), 4.0 holds 8192 (1080p, either way round).
  const level = mbs <= 3600 ? '1f' : '28';
  return [
    { codec: `avc1.6400${level}`, mux: 'avc' },
    { codec: `avc1.4d00${level}`, mux: 'avc' },
    { codec: `avc1.4200${level}`, mux: 'avc' },
    { codec: 'vp09.00.40.08', mux: 'vp9' },
    { codec: 'av01.0.08M.08', mux: 'av1' },
  ];
}

/** Output time (ms) of frame `i`, and the frame count for a length. */
export const frameTime = (i: number, fps = EXPORT_FPS) => (i * 1000) / fps;
export const frameCount = (ms: number, fps = EXPORT_FPS) => Math.max(1, Math.round((ms * fps) / 1000));
