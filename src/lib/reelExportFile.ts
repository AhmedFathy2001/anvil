/**
 * An Anvil Reel export (`.anvilreel`), unpacked in the browser into the files of a recording folder, so /replays
 * sends them through the same import routes as a picked folder (lib/replayFileRules planRecordings, then
 * /api/replays/import). The server never sees the container. Format: reelExportFile.FORMAT.md.
 *
 * Only a plain ZIP with every entry stored is read: no compression (so no zip bomb, and each entry is a slice of
 * the file, never copied), no encryption, no ZIP64, no multi-disk. Anything else is refused whole. The entries are
 * not trusted either: the server checks each one as it does a picked folder's.
 *
 * Client-safe: no database, no Node.
 */

export const REEL_FILE_EXT = '.anvilreel';
/** The biggest export read (a 6 h recording is well under 1 GB). */
export const REEL_FILE_MAX_BYTES = 3 * 1024 ** 3;
/** Entries one export may hold: a recording's chunks (FILE_CHUNKS_MAX), its assets and who.txt, with room. */
export const REEL_FILE_MAX_ENTRIES = 10_000;
/** An entry's name: Reel writes `s<start>/<file>`. */
const NAME_MAX = 200;
/** The central directory: REEL_FILE_MAX_ENTRIES short names fit in well under this. */
const CD_MAX_BYTES = 8 * 1024 * 1024;

const EOCD = 0x06054b50;
const CEN = 0x02014b50;
const LOC = 0x04034b50;

export const isReelFile = (name: string): boolean => name.toLowerCase().endsWith(REEL_FILE_EXT);

export interface ReelFileEntry {
  /** As stored: `s<start>/<file name>`. */
  path: string;
  size: number;
  /** The entry's bytes, a slice of the export (not read yet). */
  blob: Blob;
}

export type ReelFileResult = { entries: ReelFileEntry[] } | { error: string };

const BAD = 'That .anvilreel file couldn’t be read. Export it again from Anvil Reel.';

async function bytes(file: Blob, from: number, to: number): Promise<DataView> {
  return new DataView(await file.slice(from, to).arrayBuffer());
}

/** The files an export holds, or why it can't be read (said to the person). */
export async function readReelFile(file: Blob): Promise<ReelFileResult> {
  const size = file.size;
  if (size > REEL_FILE_MAX_BYTES) return { error: 'That .anvilreel file is too big.' };
  if (size < 22) return { error: BAD };

  // The end of central directory record: the last 22 bytes, or earlier by a trailing comment.
  const tailFrom = Math.max(0, size - 22 - 0xffff);
  const tail = await bytes(file, tailFrom, size);
  let at = -1;
  for (let i = tail.byteLength - 22; i >= 0; i--) {
    if (tail.getUint32(i, true) === EOCD && i + 22 + tail.getUint16(i + 20, true) === tail.byteLength) {
      at = i;
      break;
    }
  }
  if (at < 0) return { error: BAD };
  const disk = tail.getUint16(at + 4, true);
  const cdDisk = tail.getUint16(at + 6, true);
  const onDisk = tail.getUint16(at + 8, true);
  const count = tail.getUint16(at + 10, true);
  const cdSize = tail.getUint32(at + 12, true);
  const cdOffset = tail.getUint32(at + 16, true);
  const eocdAt = tailFrom + at;
  // ZIP64 and split archives mark these with all ones; Reel writes neither.
  if (disk !== 0 || cdDisk !== 0 || onDisk !== count || count === 0xffff || cdOffset === 0xffffffff || cdSize === 0xffffffff) return { error: BAD };
  if (count > REEL_FILE_MAX_ENTRIES) return { error: 'That .anvilreel file holds too many files.' };
  if (cdOffset + cdSize > eocdAt || cdSize > CD_MAX_BYTES) return { error: BAD };

  const cd = await bytes(file, cdOffset, cdOffset + cdSize);
  const entries: ReelFileEntry[] = [];
  let p = 0;
  const text = new TextDecoder();
  for (let n = 0; n < count; n++) {
    if (p + 46 > cd.byteLength || cd.getUint32(p, true) !== CEN) return { error: BAD };
    const flags = cd.getUint16(p + 8, true);
    const method = cd.getUint16(p + 10, true);
    const packed = cd.getUint32(p + 20, true);
    const plain = cd.getUint32(p + 24, true);
    const nameLen = cd.getUint16(p + 28, true);
    const extraLen = cd.getUint16(p + 30, true);
    const commentLen = cd.getUint16(p + 32, true);
    const local = cd.getUint32(p + 42, true);
    if (p + 46 + nameLen > cd.byteLength) return { error: BAD };
    const path = text.decode(new Uint8Array(cd.buffer, cd.byteOffset + p + 46, nameLen));
    p += 46 + nameLen + extraLen + commentLen;
    // Encrypted or compressed: not Reel's.
    if (flags & 1 || method !== 0 || packed !== plain) return { error: BAD };
    // A folder entry, or a name no recording file has: left out (planRecordings takes only Reel's names anyway).
    if (path.endsWith('/') || nameLen > NAME_MAX || path.includes('\\') || path.split('/').some((s) => s === '..' || s === '.')) continue;
    if (local + 30 > cdOffset) return { error: BAD };
    const head = await bytes(file, local, local + 30);
    if (head.getUint32(0, true) !== LOC) return { error: BAD };
    const start = local + 30 + head.getUint16(26, true) + head.getUint16(28, true);
    if (start + packed > cdOffset) return { error: BAD };
    entries.push({ path, size: packed, blob: file.slice(start, start + packed) });
  }
  return { entries };
}
