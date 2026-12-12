import { readFile } from 'node:fs/promises';
import path from 'node:path';

import clogData from '@/data/clog.json';
import { getItemPrices } from '@/lib/itemPrices';
import { pickCacheChain, type ReplayStamp } from '@/lib/replay3d/cacheVersions';
import { serverVersions } from '@/lib/replay3d/cacheVersionsFs';
import type { CacheInfo } from '@/lib/replay3d/rs/cache/CacheInfo';
import { Archive } from '@/lib/replay3d/rs/cache/Archive';
import { Container } from '@/lib/replay3d/rs/cache/Container';
import { ReferenceTable } from '@/lib/replay3d/rs/cache/ref/ReferenceTable';
import { ObjType } from '@/lib/replay3d/rs/config/objtype/ObjType';
import { ByteBuffer } from '@/lib/replay3d/rs/io/ByteBuffer';

import { isClueName, type ItemFacts, type LootOptions } from './loot';

/**
 * Item facts on the server, for the loot a session chunk is read for (lib/studio/loot): the name
 * from the cache the 3D viewer is served from (OSRS_CACHE_DIR: configs index 2, group 10), from the
 * game build the chunk was recorded on; the value from the Grand Exchange (lib/itemPrices, the wiki's
 * latest prices), or the cache's own value when the GE prices can't be had (untradeables have
 * none); rare for collection log items (pets and raid uniques among them) and clue scrolls.
 */

/** An item as the cache has it; a noted item reads as its note's item (`id`: the item's own). */
type Raw = { id: number; name: string | null; price: number; tradeable: boolean };
type Lookup = (id: number) => Raw | null;

const CONFIGS = 2;
const OBJ_GROUP = 10;
const NONE: Lookup = () => null;
const loaded = new Map<number, Promise<Lookup>>();
const BUILDS_KEPT = 3;

let clogIds: Set<number> | null = null;
let clogNames: Set<string> | null = null;
function clog(): { ids: Set<number>; names: Set<string> } {
  if (!clogIds || !clogNames) {
    clogIds = new Set();
    clogNames = new Set();
    const activities = (clogData as { activities?: Record<string, { id: number; name: string }[]> }).activities ?? {};
    for (const items of Object.values(activities))
      for (const it of items) {
        if (typeof it.id === 'number') clogIds.add(it.id);
        if (typeof it.name === 'string') clogNames.add(it.name.toLowerCase());
      }
  }
  return { ids: clogIds, names: clogNames };
}

/** A collection log item or clue scroll by its name (a chat line's). */
export const rareItemName = (name: string): boolean => isClueName(name) || clog().names.has(name.trim().toLowerCase());

async function load(root: string, cacheId: number, revision: number): Promise<Lookup> {
  const dir = path.join(root, String(cacheId));
  const unpack = (b: Buffer) => Container.decode(new ByteBuffer(new Int8Array(b.buffer, b.byteOffset, b.byteLength))).data;
  const table = ReferenceTable.decode(new ByteBuffer(unpack(await readFile(path.join(dir, '255', `${CONFIGS}.dat`)))));
  const ref = table.getArchiveReference(OBJ_GROUP);
  if (!ref) return NONE;
  const archive = Archive.decode(OBJ_GROUP, ref.lastFileId, ref.fileCount, ref.fileIds, ref.fileNameHashes, new ByteBuffer(unpack(await readFile(path.join(dir, String(CONFIGS), `${OBJ_GROUP}.dat`)))));
  const info: CacheInfo = { name: `openrs2-${cacheId}`, game: 'oldschool', environment: 'live', revision, timestamp: '', size: 0 };
  const known = new Map<number, ObjType | null>();
  const read = (id: number): ObjType | null => {
    if (!Number.isInteger(id) || id < 0) return null;
    if (known.has(id)) return known.get(id)!;
    let t: ObjType | null = null;
    try {
      const file = archive.getFile(id);
      if (file) {
        t = new ObjType(id, info);
        t.decode(new ByteBuffer(file.data));
      }
    } catch {
      t = null;
    }
    if (known.size < 40_000) known.set(id, t);
    return t;
  };
  return (id) => {
    let t = read(id);
    if (t && t.noteTemplate >= 0 && t.note >= 0) t = read(t.note);
    if (!t) return null;
    return { id: t.id, name: t.name && t.name !== 'null' ? t.name : null, price: t.price, tradeable: t.tradeable };
  };
}

async function cacheLookup(stamp: ReplayStamp): Promise<Lookup> {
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

/**
 * The loot options for a chunk recorded on `stamp`'s build: each item's name, value (GE, else the
 * cache's) and whether it is rare. Never throws: without the cache or prices items are unknown.
 */
export async function serverLootOptions(stamp: ReplayStamp = { revision: null, atMs: null }): Promise<Required<Pick<LootOptions, 'item' | 'rareName'>>> {
  const [lookup, prices] = await Promise.all([cacheLookup(stamp).catch(() => NONE), getItemPrices().catch(() => new Map<number, number>())]);
  const { ids } = clog();
  const item = (id: number): ItemFacts | null => {
    const raw = lookup(id);
    // A noted item counts as the item: the GE and the log list the item itself.
    const real = raw?.id ?? id;
    const name = raw?.name ?? null;
    const ge = prices.get(real) ?? prices.get(id);
    const value = ge ?? (prices.size ? null : raw && raw.tradeable && raw.price > 0 ? raw.price : null);
    return { name, value, rare: ids.has(real) || ids.has(id) || (name != null && isClueName(name)) };
  };
  return { item, rareName: rareItemName };
}
