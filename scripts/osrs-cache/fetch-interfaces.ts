/**
 * Adds the interfaces the replay HUD lays out (cachePaths HUD_INTERFACES) to an existing split cache,
 * one group at a time from the OpenRS2 Archive, without the whole cache download:
 *
 *   npx tsx scripts/osrs-cache/fetch-interfaces.ts [--out .osrs-cache]
 *
 * Each group is checked against the CRC its reference table (255/3) lists before it is written, and
 * made browser-ready the same way fetch.ts does (bzip2 re-encoded as gzip).
 */
import { mkdirSync, writeFileSync } from 'node:fs';
import path from 'node:path';
import { crc32, gunzipSync } from 'node:zlib';
import { HUD_INTERFACES, OSRS_CACHE_ID } from '../../src/lib/replay3d/cachePaths';
import { ReferenceTable } from '../../src/lib/replay3d/rs/cache/ref/ReferenceTable';
import { ByteBuffer } from '../../src/lib/replay3d/rs/io/ByteBuffer';
import { normaliseContainer } from './container';

const BASE = `https://archive.openrs2.org/caches/runescape/${OSRS_CACHE_ID}/archives`;
const outArg = process.argv.indexOf('--out');
const out = path.resolve(outArg > 0 ? process.argv[outArg + 1] : process.env.OSRS_CACHE_DIR || '.osrs-cache', String(OSRS_CACHE_ID));

async function get(archive: number, group: number): Promise<Buffer> {
  const res = await fetch(`${BASE}/${archive}/groups/${group}.dat`);
  if (!res.ok) throw new Error(`${archive}/${group}: HTTP ${res.status}`);
  return Buffer.from(await res.arrayBuffer());
}

/** A container's payload, decompressed (gzip after normalising). */
function payload(c: Buffer): Buffer {
  const size = c.readUInt32BE(1);
  return c[0] === 0 ? c.subarray(5, 5 + size) : gunzipSync(c.subarray(9, 9 + size));
}

async function main(): Promise<void> {
  const ref = normaliseContainer(await get(255, 3));
  const table = ReferenceTable.decode(new ByteBuffer(new Int8Array(payload(ref))));
  mkdirSync(path.join(out, '3'), { recursive: true });
  mkdirSync(path.join(out, '255'), { recursive: true });
  for (const g of HUD_INTERFACES) {
    const raw = await get(3, g);
    const a = table.getArchiveReference(g);
    if (!a) throw new Error(`interface ${g} is not in the reference table`);
    // The listed CRC covers the container as stored, without its two-byte version trailer.
    const size = raw.readUInt32BE(1) + (raw[0] === 0 ? 5 : 9);
    if ((crc32(raw.subarray(0, size)) | 0) !== a.crc) throw new Error(`interface ${g}: CRC mismatch`);
    writeFileSync(path.join(out, '3', `${g}.dat`), normaliseContainer(raw));
  }
  writeFileSync(path.join(out, '255', '3.dat'), ref);
  console.log(`[osrs-cache] ${HUD_INTERFACES.length} interfaces into ${path.join(out, '3')}`);
}

main().catch((e) => {
  console.error('[osrs-cache]', e instanceof Error ? e.message : e);
  process.exit(1);
});
