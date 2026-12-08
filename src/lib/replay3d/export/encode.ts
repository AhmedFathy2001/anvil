/**
 * Frame-by-frame video encoding in the browser. The caller draws each frame onto a canvas (any
 * speed: the clock is stepped per output frame, never real time) and this turns them into a file:
 *
 *   - WebCodecs VideoEncoder → MP4 via mp4-muxer (MIT). H.264 when the browser has an encoder for
 *     it, else VP9 or AV1 (also valid in MP4).
 *   - No WebCodecs: MediaRecorder → WebM. That one records in real time, so frames are paced to the
 *     wall clock and the export takes as long as the clip.
 *
 * No audio yet. `audio` is the hook for a voice track later (mp4-muxer takes an AAC/Opus track).
 */
import { ArrayBufferTarget, Muxer } from 'mp4-muxer';

import { bitrateFor, codecCandidates, EXPORT_FPS, frameTime, type CodecChoice } from './formats';

export interface EncodeAudioHook {
  /** Not used yet: a later step mixes a voice track in here. */
  codec: 'aac' | 'opus';
  sampleRate: number;
  numberOfChannels: number;
}

export interface EncodeOptions {
  /** The canvas frames are drawn on (an on-page or detached HTMLCanvasElement). */
  canvas: HTMLCanvasElement;
  frames: number;
  /** Draws output frame `i` (time frameTime(i)) onto the canvas. */
  draw: (i: number, ms: number) => void | Promise<void>;
  fps?: number;
  signal?: AbortSignal;
  onProgress?: (done: number, total: number) => void;
  /** Skip WebCodecs and use MediaRecorder (tests the fallback). */
  forceFallback?: boolean;
  audio?: EncodeAudioHook;
}

export interface EncodedClip {
  blob: Blob;
  mime: string;
  container: 'mp4' | 'webm';
  /** The codec string used. */
  codec: string;
  frames: number;
  ms: number;
}

const abortError = () => new DOMException('Export cancelled', 'AbortError');

export function webCodecsAvailable(): boolean {
  return typeof VideoEncoder !== 'undefined' && typeof VideoFrame !== 'undefined';
}

/** The first codec the browser can encode at this size, or null. */
export async function pickCodec(width: number, height: number, fps = EXPORT_FPS): Promise<CodecChoice | null> {
  if (!webCodecsAvailable()) return null;
  for (const c of codecCandidates(width, height)) {
    try {
      const r = await VideoEncoder.isConfigSupported(encoderConfig(c, width, height, fps));
      if (r.supported) return c;
    } catch {
      // Unknown codec string: try the next.
    }
  }
  return null;
}

function encoderConfig(c: CodecChoice, width: number, height: number, fps: number): VideoEncoderConfig {
  return {
    codec: c.codec,
    width,
    height,
    bitrate: bitrateFor(width, height),
    framerate: fps,
    latencyMode: 'quality',
    ...(c.mux === 'avc' ? { avc: { format: 'avc' as const } } : {}),
  };
}

/** Encodes `frames` frames drawn by `draw`. */
export async function encodeFrames(o: EncodeOptions): Promise<EncodedClip> {
  const fps = o.fps ?? EXPORT_FPS;
  const choice = o.forceFallback ? null : await pickCodec(o.canvas.width, o.canvas.height, fps);
  if (choice) return encodeWebCodecs(o, choice, fps);
  if (typeof MediaRecorder !== 'undefined' && typeof o.canvas.captureStream === 'function') return encodeMediaRecorder(o, fps);
  throw new Error('This browser can’t make videos (no WebCodecs or MediaRecorder).');
}

async function encodeWebCodecs(o: EncodeOptions, choice: CodecChoice, fps: number): Promise<EncodedClip> {
  const { width, height } = o.canvas;
  const muxer = new Muxer({
    target: new ArrayBufferTarget(),
    video: { codec: choice.mux, width, height, frameRate: fps },
    fastStart: 'in-memory',
    firstTimestampBehavior: 'offset',
  });
  let failed: Error | null = null;
  const encoder = new VideoEncoder({
    output: (chunk, meta) => muxer.addVideoChunk(chunk, meta),
    error: (e) => {
      failed = e instanceof Error ? e : new Error(String(e));
    },
  });
  encoder.configure(encoderConfig(choice, width, height, fps));
  const usPerFrame = 1e6 / fps;
  const keyEvery = fps * 2;
  try {
    for (let i = 0; i < o.frames; i++) {
      if (o.signal?.aborted) throw abortError();
      if (failed) throw failed;
      await o.draw(i, frameTime(i, fps));
      const frame = new VideoFrame(o.canvas, { timestamp: Math.round(i * usPerFrame), duration: Math.round(usPerFrame) });
      encoder.encode(frame, { keyFrame: i % keyEvery === 0 });
      frame.close();
      // Backpressure: let the encoder catch up rather than queueing the whole clip in memory.
      while (encoder.encodeQueueSize > 4) await new Promise((r) => setTimeout(r, 1));
      o.onProgress?.(i + 1, o.frames);
    }
    await encoder.flush();
    if (failed) throw failed;
  } finally {
    if (encoder.state !== 'closed') encoder.close();
  }
  muxer.finalize();
  const blob = new Blob([muxer.target.buffer], { type: 'video/mp4' });
  return { blob, mime: 'video/mp4', container: 'mp4', codec: choice.codec, frames: o.frames, ms: (o.frames * 1000) / fps };
}

function recorderMime(): string {
  for (const m of ['video/webm;codecs=vp9', 'video/webm;codecs=vp8', 'video/webm']) if (MediaRecorder.isTypeSupported(m)) return m;
  return '';
}

async function encodeMediaRecorder(o: EncodeOptions, fps: number): Promise<EncodedClip> {
  const stream = o.canvas.captureStream(0);
  const track = stream.getVideoTracks()[0] as MediaStreamTrack & { requestFrame?: () => void };
  const mime = recorderMime();
  const rec = new MediaRecorder(stream, { mimeType: mime || undefined, videoBitsPerSecond: bitrateFor(o.canvas.width, o.canvas.height) });
  const chunks: Blob[] = [];
  rec.ondataavailable = (e) => {
    if (e.data.size) chunks.push(e.data);
  };
  const stopped = new Promise<void>((r) => (rec.onstop = () => r()));
  const frameMs = 1000 / fps;
  // Draw the first frame before starting, so the recording doesn't open on a blank canvas.
  await o.draw(0, 0);
  rec.start(1000);
  const t0 = performance.now();
  try {
    for (let i = 0; i < o.frames; i++) {
      if (o.signal?.aborted) throw abortError();
      if (i > 0) await o.draw(i, frameTime(i, fps));
      track.requestFrame?.();
      o.onProgress?.(i + 1, o.frames);
      const wait = t0 + (i + 1) * frameMs - performance.now();
      if (wait > 0) await new Promise((r) => setTimeout(r, wait));
    }
  } finally {
    rec.stop();
    await stopped;
    stream.getTracks().forEach((t) => t.stop());
  }
  const type = mime.split(';')[0] || 'video/webm';
  return { blob: new Blob(chunks, { type }), mime: type, container: 'webm', codec: mime || 'webm', frames: o.frames, ms: (o.frames * 1000) / fps };
}
