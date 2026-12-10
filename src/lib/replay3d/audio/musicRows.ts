/**
 * Which music track (index 6 group) each entry of the game's music table plays, read from a build's
 * cache: the client keeps the playing track in varp 3883 as a row of database table 44 (the music
 * list), not as the track's own id; the row's column 4 names its MIDI group. Read from config group
 * 38 (database rows), which is too big to send to the browser just for this, so the cache route
 * answers it per build (`/api/osrs-cache/<id>/music.json`) and scripts/osrs-cache/music-tracks.ts
 * writes the default build's table into musicTracks.ts.
 */
import type { ReplayCache } from '../cache';
import { Reader } from './reader';

const MUSIC_TABLE = 44;
const MIDI_COLUMN = 4;
const STRING_TYPE = 36; // script var type id of string
/** Config group holding the database rows. */
export const DBROW_GROUP = 38;

/** [row, track, row, track, ...] for every music table row, rows ascending. Needs 255/2 and 2/38 in the store. */
export function musicRowsOf(cache: ReplayCache): number[] {
  const rows = cache.configArchive(DBROW_GROUP);
  const out: [number, number][] = [];
  for (const id of rows.fileIds) {
    const f = rows.getFile(id);
    if (!f) continue;
    const r = new Reader(new Uint8Array(f.data.buffer, f.data.byteOffset, f.data.byteLength));
    let table = -1;
    const cols = new Map<number, unknown[]>();
    for (let op = r.u8(); op !== 0; op = r.u8()) {
      if (op === 3) {
        r.u8();
        for (let col = r.u8(); col !== 255; col = r.u8()) {
          const types: number[] = [];
          for (let n = r.u8(), i = 0; i < n; i++) types.push(r.uSmart());
          const values: unknown[] = [];
          for (let n = r.uSmart(), i = 0; i < n; i++)
            for (const t of types) {
              if (t === STRING_TYPE) {
                let s = '';
                for (let c = r.u8(); c !== 0; c = r.u8()) s += String.fromCharCode(c);
                values.push(s);
              } else values.push(r.i32());
            }
          cols.set(col, values);
        }
      } else if (op === 4) {
        // 7 bits a byte, low bits first, high bit set on all but the last.
        let v = 0;
        for (let bits = 0, b = 128; b & 128 && bits < 35; bits += 7) {
          b = r.u8();
          v |= (b & 127) << bits;
        }
        table = v;
      } else throw new Error(`dbrow ${id}: unknown opcode ${op}`);
    }
    if (table !== MUSIC_TABLE) continue;
    const midi = cols.get(MIDI_COLUMN)?.[0];
    if (typeof midi === 'number') out.push([id, midi]);
  }
  out.sort((a, b) => a[0] - b[0]);
  return out.flat();
}

/** A fetched music.json body checked: an even-length list of non-negative integers. */
export function parseMusicRows(raw: unknown): number[] | null {
  if (!Array.isArray(raw) || raw.length % 2 !== 0) return null;
  for (const v of raw) if (typeof v !== 'number' || !Number.isInteger(v) || v < -1) return null;
  return raw as number[];
}
