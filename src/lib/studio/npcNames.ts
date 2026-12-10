import { readFile } from 'node:fs/promises';
import path from 'node:path';

import type { NpcInfo } from '@/lib/replaySessionRules';
import { pickCacheChain, type ReplayStamp } from '@/lib/replay3d/cacheVersions';
import { serverVersions } from '@/lib/replay3d/cacheVersionsFs';
import type { CacheInfo } from '@/lib/replay3d/rs/cache/CacheInfo';
import { Archive } from '@/lib/replay3d/rs/cache/Archive';
import { Container } from '@/lib/replay3d/rs/cache/Container';
import { ReferenceTable } from '@/lib/replay3d/rs/cache/ref/ReferenceTable';
import { NpcType } from '@/lib/replay3d/rs/config/npctype/NpcType';
import { ByteBuffer } from '@/lib/replay3d/rs/io/ByteBuffer';

/**
 * NPC names, combat levels and hitpoints on the server, for the moments a session chunk is read for
 * ("Zebak went down", and only for NPCs that strong: replaySessionRules notableNpc). Read
 * from the cache the 3D viewer is served from (OSRS_CACHE_DIR: configs index 2, group 9), from the
 * game build the chunk was recorded on (lib/replay3d/cacheVersions; the latest without a stamp), each
 * build once per process. Without the cache (a dev box that never fetched it) names are simply unknown.
 */

type Info = (id: number) => NpcInfo | null;

const CONFIGS = 2;
const NPC_GROUP = 9;
const NONE: Info = () => null;
/** Builds read so far (a few: this week's, last week's for late chunks). */
const loaded = new Map<number, Promise<Info>>();
const BUILDS_KEPT = 3;

async function load(root: string, cacheId: number, revision: number): Promise<Info> {
  const dir = path.join(root, String(cacheId));
  const unpack = (b: Buffer) => Container.decode(new ByteBuffer(new Int8Array(b.buffer, b.byteOffset, b.byteLength))).data;
  const table = ReferenceTable.decode(new ByteBuffer(unpack(await readFile(path.join(dir, '255', `${CONFIGS}.dat`)))));
  const ref = table.getArchiveReference(NPC_GROUP);
  if (!ref) return NONE;
  const archive = Archive.decode(NPC_GROUP, ref.lastFileId, ref.fileCount, ref.fileIds, ref.fileNameHashes, new ByteBuffer(unpack(await readFile(path.join(dir, String(CONFIGS), `${NPC_GROUP}.dat`)))));
  const info: CacheInfo = { name: `openrs2-${cacheId}`, game: 'oldschool', environment: 'live', revision, timestamp: '', size: 0 };
  const known = new Map<number, NpcInfo | null>();
  return (id) => {
    if (!Number.isInteger(id) || id < 0) return null;
    if (known.has(id)) return known.get(id)!;
    let out: NpcInfo | null = null;
    try {
      const file = archive.getFile(id);
      if (file) {
        const t = new NpcType(id, info);
        t.decode(new ByteBuffer(file.data));
        out = { name: t.name && t.name !== 'null' ? t.name : null, combatLevel: t.combatLevel, hitpoints: t.stats[3] ?? 1 };
      }
    } catch {
      out = null;
    }
    if (known.size < 20_000) known.set(id, out);
    return out;
  };
}

/**
 * The server's NPC facts: name, combat level and hitpoints (null when the cache can't be read), from
 * the build `stamp` says the recording was made on (lib/replay3d/cacheVersions replayStamp).
 */
export async function serverNpcInfo(stamp: ReplayStamp = { revision: null, atMs: null }): Promise<Info> {
  const root = path.resolve(process.env.OSRS_CACHE_DIR ?? '.osrs-cache');
  const set = await serverVersions(root);
  if (!set) return NONE;
  const { ids, revision } = pickCacheChain(set, stamp);
  const id = ids[0];
  let p = loaded.get(id);
  if (!p) {
    p = load(root, id, revision).catch(() => NONE);
    loaded.set(id, p);
    while (loaded.size > BUILDS_KEPT) loaded.delete(loaded.keys().next().value!);
  }
  return p;
}
