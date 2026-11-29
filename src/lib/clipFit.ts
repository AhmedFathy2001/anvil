/**
 * Fit an OBS clip under Discord's upload limit, on the box, without keeping it.
 *
 * A replay buffer is often 30 s or more at a high bitrate, far past the 10 MB an unboosted server's
 * webhook takes. Two steps, cheapest first, each only when still needed:
 *   1. Cut to the moment: the last {@link CLIP_TAIL_S} seconds (the plugin saves the buffer a few
 *      seconds after the moment, so the moment sits near the end). Stream copy, no re-encode, and it
 *      also remuxes MKV/MOV/WebM to an MP4 Discord plays inline.
 *   2. Shrink: one re-encode, at most 720p, at the bitrate that lands under the limit.
 * Still too big after that (a very long tail, a broken file) → null, and the plugin keeps the file.
 *
 * Runs one clip at a time at low priority with two threads: the box also serves the site. Temp
 * files are deleted whatever happens. The argument builders and the bitrate maths are pure.
 */

import { execFile } from 'node:child_process';
import { mkdtemp, readFile, rm, stat, writeFile } from 'node:fs/promises';
import { tmpdir } from 'node:os';
import { join } from 'node:path';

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

/** Step 1: the last {@link CLIP_TAIL_S} seconds, stream-copied into an MP4. */
export function trimArgs(input: string, output: string): string[] {
  return ['-hide_banner', '-loglevel', 'error', '-y', '-sseof', `-${CLIP_TAIL_S}`, '-i', input, '-map', '0:v:0', '-map', '0:a?', '-c', 'copy', '-movflags', '+faststart', output];
}

/** Step 2: one re-encode, at most 720p, at `videoKbps`. */
export function encodeArgs(input: string, output: string, videoKbps: number): string[] {
  return [
    '-hide_banner', '-loglevel', 'error', '-y', '-i', input,
    '-map', '0:v:0', '-map', '0:a?',
    '-vf', "scale=-2:'min(720,ih)'",
    '-c:v', 'libx264', '-preset', 'veryfast', '-b:v', `${videoKbps}k`, '-maxrate', `${videoKbps}k`, '-bufsize', `${videoKbps * 2}k`,
    '-c:a', 'aac', '-b:a', `${AUDIO_KBPS}k`,
    '-threads', '2', '-movflags', '+faststart', output,
  ];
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
  const out = await run('ffprobe', ['-v', 'error', '-show_entries', 'format=duration', '-of', 'default=nw=1:nk=1', file]);
  return Number(out.trim());
}

// One clip at a time, box-wide for this process.
let queue: Promise<unknown> = Promise.resolve();

export interface FittedClip {
  bytes: ArrayBuffer;
  filename: string;
}

/**
 * The clip as it can be posted under `capBytes`: as sent when it already fits and is an MP4, else
 * cut, else cut and shrunk. Null when it can't be made to fit (or ffmpeg isn't there).
 */
export function fitClip(file: File, capBytes: number): Promise<FittedClip | null> {
  const name = (file.name || 'clip.mp4').replace(/[^\w.-]+/g, '_').slice(0, 80) || 'clip.mp4';
  const isMp4 = /\.mp4$/i.test(name);
  if (file.size <= capBytes && isMp4) return file.arrayBuffer().then((bytes) => ({ bytes, filename: name }));
  const job = queue.then(() => fitOnDisk(file, capBytes, name.replace(/\.[^.]*$/, '') + '.mp4'));
  queue = job.catch(() => undefined);
  return job;
}

async function fitOnDisk(file: File, capBytes: number, filename: string): Promise<FittedClip | null> {
  const dir = await mkdtemp(join(tmpdir(), 'anvil-clip-'));
  try {
    const input = join(dir, 'in');
    await writeFile(input, Buffer.from(await file.arrayBuffer()));
    const cut = join(dir, 'cut.mp4');
    await run('ffmpeg', trimArgs(input, cut));
    if ((await stat(cut)).size <= capBytes) return { bytes: toArrayBuffer(await readFile(cut)), filename };
    const kbps = shrinkVideoKbps(capBytes, await seconds(cut));
    if (kbps == null) return null;
    const small = join(dir, 'small.mp4');
    await run('ffmpeg', encodeArgs(cut, small, kbps));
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
