import { gunzipSync, gzipSync } from 'node:zlib';

import { decodeTape, encodeTape, tapeVersion, type FramesReplay } from '@/lib/reelTape';

/** The most a tape may unpack to (as lib/clipReplay's replays). */
const REPLAY_MAX_RAW = 8 * 1024 * 1024;

/**
 * A stored or sent tape (gzipped, lib/reelTape) as frames, by the version it names (decodeTape); null when it
 * isn't one this site reads. Stored tapes are never rewritten to a newer version: they are read as they are.
 */
export function readTape(gz: Buffer | null | undefined): FramesReplay | null {
  if (!gz || gz.length === 0) return null;
  try {
    const x: unknown = JSON.parse(gunzipSync(gz, { maxOutputLength: REPLAY_MAX_RAW }).toString('utf8'));
    return decodeTape(tapeVersion(x), x);
  } catch {
    return null;
  }
}

/** Frames as a gzipped v2 tape (only when the privacy scrub changed a tape: what came is kept as it came otherwise). */
export function writeTape(r: FramesReplay): Buffer {
  return gzipSync(Buffer.from(JSON.stringify(encodeTape(r))));
}
