import { gunzipSync, gzipSync } from 'node:zlib';

import { decodeTape, encodeTape, type FramesReplay } from '@/lib/reelTape';

/** The most a tape may unpack to (as lib/clipReplay's replays). */
const REPLAY_MAX_RAW = 8 * 1024 * 1024;

/** A stored or sent v2 tape (gzipped container, lib/reelTape) as frames, or null when it isn't one. */
export function readTape(gz: Buffer | null | undefined): FramesReplay | null {
  if (!gz || gz.length === 0) return null;
  try {
    return decodeTape(JSON.parse(gunzipSync(gz, { maxOutputLength: REPLAY_MAX_RAW }).toString('utf8')));
  } catch {
    return null;
  }
}

/** Frames as a gzipped v2 tape (only when the privacy scrub changed a tape: what came is kept as it came otherwise). */
export function writeTape(r: FramesReplay): Buffer {
  return gzipSync(Buffer.from(JSON.stringify(encodeTape(r))));
}
