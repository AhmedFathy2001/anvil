/**
 * The split cache the site serves holds only the interfaces and font metrics the HUD reads (index 3
 * and 13, a handful of groups). The sweep wants every interface, so this fetches the rest from the
 * OpenRS2 Archive into a sweep-only overlay folder (out/extra-cache, never served, never committed),
 * checking each group against its reference table's CRC as scripts/osrs-cache/fetch-hud.ts does.
 *
 *   npx tsx scripts/replay-sweep/fetch-extra.ts
 */
import { existsSync, mkdirSync, writeFileSync } from 'node:fs';
import path from 'node:path';
import { crc32, gunzipSync } from 'node:zlib';

import { OSRS_CACHE_ID } from '../../src/lib/replay3d/cachePaths.ts';
import { ReferenceTable } from '../../src/lib/replay3d/rs/cache/ref/ReferenceTable.ts';
import { ByteBuffer } from '../../src/lib/replay3d/rs/io/ByteBuffer.ts';
import { normaliseContainer } from '../osrs-cache/container.ts';
import { extraRoot } from './diskStore.ts';

const BASE = `https://archive.openrs2.org/caches/runescape/${OSRS_CACHE_ID}/archives`;

async function get(archive: number, group: number): Promise<Buffer> {
  const res = await fetch(`${BASE}/${archive}/groups/${group}.dat`);
  if (!res.ok) throw new Error(`${archive}/${group}: HTTP ${res.status}`);
  return Buffer.from(await res.arrayBuffer());
}

function payload(c: Buffer): Buffer {
  const size = c.readUInt32BE(1);
  return c[0] === 0 ? c.subarray(5, 5 + size) : gunzipSync(c.subarray(9, 9 + size));
}

async function fetchIndex(out: string, index: number): Promise<void> {
  const ref = normaliseContainer(await get(255, index));
  const table = ReferenceTable.decode(new ByteBuffer(new Int8Array(payload(ref))));
  const dir = path.join(out, String(index));
  mkdirSync(dir, { recursive: true });
  const groups = Array.from(table.archiveIds);
  let done = 0;
  let failed = 0;
  const queue = groups.filter((g) => !existsSync(path.join(dir, `${g}.dat`)));
  const work = async () => {
    for (let g = queue.shift(); g !== undefined; g = queue.shift()) {
      try {
        const raw = await get(index, g);
        const a = table.getArchiveReference(g);
        const size = raw.readUInt32BE(1) + (raw[0] === 0 ? 5 : 9);
        if (!a || (crc32(raw.subarray(0, size)) | 0) !== a.crc) throw new Error(`${index}/${g}: CRC mismatch`);
        writeFileSync(path.join(dir, `${g}.dat`), normaliseContainer(raw));
        done++;
      } catch (e) {
        failed++;
        console.warn(String(e instanceof Error ? e.message : e));
      }
    }
  };
  await Promise.all(Array.from({ length: 6 }, work));
  console.log(`[replay-sweep] index ${index}: ${done} fetched, ${failed} failed, ${groups.length} listed`);
}

async function main(): Promise<void> {
  const out = extraRoot();
  for (const index of [3, 13]) await fetchIndex(out, index);
}

main().catch((e) => {
  console.error('[replay-sweep]', e instanceof Error ? e.message : e);
  process.exit(1);
});
