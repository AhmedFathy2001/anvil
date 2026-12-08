/**
 * Fit an OBS clip under Discord's upload limit, on the box, without keeping it.
 *
 * A replay buffer is often 30 s or more at a high bitrate, often past the ~20 MB an unboosted server's
 * webhook takes. Two steps, cheapest first, each only when still needed:
 *   1. Cut to the moment: the last {@link CLIP_TAIL_S} seconds (the plugin saves the buffer a few
 *      seconds after the moment, so the moment sits near the end). Stream copy, no re-encode, and it
 *      also remuxes MKV/MOV/WebM to an MP4 Discord plays inline.
 *   2. Shrink: one re-encode at the bitrate that lands under the limit, at the source's size when that
 *      bitrate carries it, else 720p.
 * Still too big after that (a very long tail, a broken file) → null, and the plugin keeps the file.
 *
 * Runs one clip at a time at low priority with two threads: the box also serves the site. Temp
 * files are deleted whatever happens. The argument builders and the bitrate maths are pure.
 */

import { execFile } from 'node:child_process';
import { mkdtemp, readFile, rm, stat, writeFile } from 'node:fs/promises';
import { tmpdir } from 'node:os';
import { join } from 'node:path';

import { encodeHeight } from './clipArchiveRules.ts';

/** Seconds kept from the end of the replay: ~12 s before the moment, ~3 s after. */
export const CLIP_TAIL_S = 15;
/** Audio bitrate on a re-encode, kbps. */
const AUDIO_KBPS = 96;
/** Container overhead and rate-control slack: aim this far under the limit. */
const HEADROOM = 0.9;
/** One ffmpeg step may take this long before it's killed. */
const STEP_TIMEOUT_MS = 120_000;

/** Video kbps that keeps `seconds` of clip under `capBytes` with audio, or null when it can't be done watchably. */
export function shrinkVideoKbps(capBytes: number, seconds: number): number | null {
  if (!(seconds > 0)) return null;
  const totalKbps = Math.floor((capBytes * 8 * HEADROOM) / seconds / 1000);
  const video = totalKbps - AUDIO_KBPS;
  return video >= 300 ? Math.min(video, 8000) : null;
}

/**
 * The container an upload really is, from its first bytes: MP4/MOV ('ftyp' box) or Matroska/WebM
 * (EBML). Anything else is refused before ffmpeg sees it: a playlist or concat list renamed to .mkv
 * would otherwise have ffmpeg open other files or URLs from the box.
 */
export function containerOf(head: Uint8Array): 'mov' | 'matroska' | null {
  if (head.length >= 8 && head[4] === 0x66 && head[5] === 0x74 && head[6] === 0x79 && head[7] === 0x70) return 'mov';
  if (head.length >= 4 && head[0] === 0x1a && head[1] === 0x45 && head[2] === 0xdf && head[3] === 0xa3) return 'matroska';
  return null;
}

/** Input options: the one demuxer the header named, local files only. */
const inputFrom = (format: string, input: string) => ['-protocol_whitelist', 'file', '-f', format, '-i', input];

/** Step 1: the last {@link CLIP_TAIL_S} seconds, stream-copied into an MP4. */
export function trimArgs(input: string, output: string, format: 'mov' | 'matroska' = 'mov'): string[] {
  return ['-hide_banner', '-loglevel', 'error', '-y', '-sseof', `-${CLIP_TAIL_S}`, ...inputFrom(format, input), '-map', '0:v:0', '-map', '0:a?', '-c', 'copy', '-movflags', '+faststart', output];
}

/**
 * Step 2: one re-encode at `videoKbps`. `height` scales down to that height (never up); null keeps the
 * source's own size (lib/clipArchiveRules encodeHeight: only when the bitrate carries it).
 */
export function encodeArgs(input: string, output: string, videoKbps: number, height: number | null = 720): string[] {
  return [
    '-hide_banner', '-loglevel', 'error', '-y', ...inputFrom('mov', input),
    '-map', '0:v:0', '-map', '0:a?',
    ...(height != null ? ['-vf', `scale=-2:'min(${height},ih)'`] : []),
    '-c:v', 'libx264', '-preset', 'veryfast', '-b:v', `${videoKbps}k`, '-maxrate', `${videoKbps}k`, '-bufsize', `${videoKbps * 2}k`,
    '-c:a', 'aac', '-b:a', `${AUDIO_KBPS}k`,
    '-threads', '2', '-movflags', '+faststart', output,
  ];
}

/**
 * The whole clip, stream-copied into an MP4 that starts playing before it has all loaded (faststart):
 * the copy the site keeps (lib/clipVideo). No re-encode, so it costs little more than the copy itself.
 */
export function remuxArgs(input: string, output: string, format: 'mov' | 'matroska' = 'mov'): string[] {
  return ['-hide_banner', '-loglevel', 'error', '-y', ...inputFrom(format, input), '-map', '0:v:0', '-map', '0:a?', '-c', 'copy', '-movflags', '+faststart', output];
}

/** A poster still a few seconds from the end (the moment sits near the end), at most 720 high. */
export function posterArgs(input: string, output: string): string[] {
  return ['-hide_banner', '-loglevel', 'error', '-y', '-sseof', '-3', ...inputFrom('mov', input), '-frames:v', '1', '-vf', "scale=-2:'min(720,ih)'", '-q:v', '4', '-f', 'image2', output];
}

function run(cmd: string, args: string[]): Promise<string> {
  return new Promise((resolve, reject) => {
    // nice: the box serves the site; a clip can wait.
    execFile('nice', ['-n', '10', cmd, ...args], { timeout: STEP_TIMEOUT_MS, maxBuffer: 1 << 20 }, (err, stdout) =>
      err ? reject(err) : resolve(stdout),
    );
  });
}

async function seconds(file: string): Promise<number> {
  const out = await run('ffprobe', ['-v', 'error', '-protocol_whitelist', 'file', '-f', 'mov', '-show_entries', 'format=duration', '-of', 'default=nw=1:nk=1', file]);
  return Number(out.trim());
}

/** The first video stream's height, or null when ffprobe can't say. */
async function height(file: string): Promise<number | null> {
  const out = await run('ffprobe', ['-v', 'error', '-protocol_whitelist', 'file', '-f', 'mov', '-select_streams', 'v:0', '-show_entries', 'stream=height', '-of', 'default=nw=1:nk=1', file]).catch(() => '');
  const h = Number(out.trim().split('\n')[0]);
  return Number.isFinite(h) && h > 0 ? h : null;
}

// One clip at a time, box-wide for this process, and only a few waiting: each holds its upload in
// memory, so a burst past this is refused (the plugin keeps the file) rather than queued.
let queue: Promise<unknown> = Promise.resolve();
let queued = 0;
export const CLIP_QUEUE_MAX = 3;

/** Thrown when the box already has {@link CLIP_QUEUE_MAX} clips waiting. */
export class ClipBusyError extends Error {}

export interface FittedClip {
  bytes: ArrayBuffer;
  filename: string;
}

/**
 * The clip as it can be posted under `capBytes`: as sent when it is an MP4 no bigger than `asIsBytes`
 * (default `capBytes`), else cut, else cut and shrunk. Null when it can't be made to fit (or ffmpeg
 * isn't there).
 */
export async function fitClip(bytes: ArrayBuffer, fileName: string, capBytes: number, asIsBytes: number = capBytes): Promise<FittedClip | null> {
  const name = (fileName || 'clip.mp4').replace(/[^\w.-]+/g, '_').slice(0, 80) || 'clip.mp4';
  const format = containerOf(new Uint8Array(bytes, 0, Math.min(16, bytes.byteLength)));
  if (!format) return null;
  if (bytes.byteLength <= asIsBytes && format === 'mov' && /\.mp4$/i.test(name)) return { bytes, filename: name };
  return fitQueued(bytes, format, capBytes, name.replace(/\.[^.]*$/, '') + '.mp4');
}

function fitQueued(bytes: ArrayBuffer, format: 'mov' | 'matroska', capBytes: number, filename: string): Promise<FittedClip | null> {
  if (queued >= CLIP_QUEUE_MAX) return Promise.reject(new ClipBusyError('clip queue full'));
  return inQueue(() => fitOnDisk(bytes, format, capBytes, filename));
}

/** Run one job after the ones before it (one ffmpeg at a time). */
function inQueue<T>(fn: () => Promise<T>): Promise<T> {
  queued++;
  const job = queue.then(fn).finally(() => queued--);
  queue = job.catch(() => undefined);
  return job;
}

/** The copy the site keeps: the whole clip as an MP4, and a poster still when one could be cut. */
export interface StorableClip {
  video: Buffer;
  poster: Buffer | null;
}

/**
 * The original clip remuxed to an MP4 (stream copy, lib/clipVideo stores it), with a JPEG poster. Null
 * when it isn't a container we take, ffmpeg can't read it, or the MP4 comes out bigger than `maxBytes`.
 * Runs in the same one-at-a-time queue as fitting, but is never refused for a full queue: by now the
 * upload is already admitted and posted, and a remux is cheap.
 */
export async function storableClip(bytes: ArrayBuffer, maxBytes: number): Promise<StorableClip | null> {
  const format = containerOf(new Uint8Array(bytes, 0, Math.min(16, bytes.byteLength)));
  if (!format) return null;
  return inQueue(async () => {
    const dir = await mkdtemp(join(tmpdir(), 'anvil-clipstore-'));
    try {
      const input = join(dir, 'in');
      await writeFile(input, Buffer.from(bytes));
      const out = join(dir, 'clip.mp4');
      await run('ffmpeg', remuxArgs(input, out, format));
      if ((await stat(out)).size > maxBytes) return null;
      const still = join(dir, 'poster.jpg');
      const poster = await run('ffmpeg', posterArgs(out, still))
        .then(() => readFile(still))
        .catch(() => null);
      return { video: await readFile(out), poster: poster && poster.byteLength > 0 ? poster : null };
    } catch {
      return null;
    } finally {
      await rm(dir, { recursive: true, force: true }).catch(() => undefined);
    }
  });
}

async function fitOnDisk(bytes: ArrayBuffer, format: 'mov' | 'matroska', capBytes: number, filename: string): Promise<FittedClip | null> {
  const dir = await mkdtemp(join(tmpdir(), 'anvil-clip-'));
  try {
    const input = join(dir, 'in');
    await writeFile(input, Buffer.from(bytes));
    const cut = join(dir, 'cut.mp4');
    await run('ffmpeg', trimArgs(input, cut, format));
    if ((await stat(cut)).size <= capBytes) return { bytes: toArrayBuffer(await readFile(cut)), filename };
    const kbps = shrinkVideoKbps(capBytes, await seconds(cut));
    if (kbps == null) return null;
    const small = join(dir, 'small.mp4');
    // The source's own size when the bitrate carries it, else 720p.
    await run('ffmpeg', encodeArgs(cut, small, kbps, encodeHeight(await height(cut), kbps)));
    return (await stat(small)).size <= capBytes ? { bytes: toArrayBuffer(await readFile(small)), filename } : null;
  } catch {
    return null;
  } finally {
    await rm(dir, { recursive: true, force: true }).catch(() => undefined);
  }
}

function toArrayBuffer(b: Buffer): ArrayBuffer {
  return b.buffer.slice(b.byteOffset, b.byteOffset + b.byteLength) as ArrayBuffer;
}
