import { readFile } from 'node:fs/promises';
import path from 'node:path';

import { OSRS_CACHE_ID, OSRS_CACHE_REVISION } from '@/lib/replay3d/cachePaths';
import type { CacheInfo } from '@/lib/replay3d/rs/cache/CacheInfo';
import { Archive } from '@/lib/replay3d/rs/cache/Archive';
import { Container } from '@/lib/replay3d/rs/cache/Container';
import { ReferenceTable } from '@/lib/replay3d/rs/cache/ref/ReferenceTable';
import { NpcType } from '@/lib/replay3d/rs/config/npctype/NpcType';
import { ByteBuffer } from '@/lib/replay3d/rs/io/ByteBuffer';

/**
 * NPC names on the server, for the moments a session chunk is read for ("Zebak went down"). Read
 * from the pinned cache the 3D viewer is served from (OSRS_CACHE_DIR: configs index 2, group 9),
 * once per process. Without the cache (a dev box that never fetched it) names are simply unknown.
 */

type Namer = (id: number) => string | null;

const CONFIGS = 2;
const NPC_GROUP = 9;
const NONE: Namer = () => null;
let loading: Promise<Namer> | null = null;

async function load(root: string): Promise<Namer> {
  const dir = path.join(root, String(OSRS_CACHE_ID));
  const unpack = (b: Buffer) => Container.decode(new ByteBuffer(new Int8Array(b.buffer, b.byteOffset, b.byteLength))).data;
  const table = ReferenceTable.decode(new ByteBuffer(unpack(await readFile(path.join(dir, '255', `${CONFIGS}.dat`)))));
  const ref = table.getArchiveReference(NPC_GROUP);
  if (!ref) return NONE;
  const archive = Archive.decode(NPC_GROUP, ref.lastFileId, ref.fileCount, ref.fileIds, ref.fileNameHashes, new ByteBuffer(unpack(await readFile(path.join(dir, String(CONFIGS), `${NPC_GROUP}.dat`)))));
  const info: CacheInfo = { name: `openrs2-${OSRS_CACHE_ID}`, game: 'oldschool', environment: 'live', revision: OSRS_CACHE_REVISION, timestamp: '', size: 0 };
  const names = new Map<number, string | null>();
  return (id) => {
    if (!Number.isInteger(id) || id < 0) return null;
    if (names.has(id)) return names.get(id)!;
    let name: string | null = null;
    try {
      const file = archive.getFile(id);
      if (file) {
        const t = new NpcType(id, info);
        t.decode(new ByteBuffer(file.data));
        name = t.name && t.name !== 'null' ? t.name : null;
      }
    } catch {
      name = null;
    }
    if (names.size < 20_000) names.set(id, name);
    return name;
  };
}

/** The server's NPC namer (null names when the cache can't be read). */
export function serverNpcNames(): Promise<Namer> {
  loading ??= load(process.env.OSRS_CACHE_DIR ?? '.osrs-cache').catch(() => NONE);
  return loading;
}
