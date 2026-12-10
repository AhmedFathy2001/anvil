/**
 * Keeps the split OSRS cache up with the game, one folder per game build (lib/replay3d/cacheVersions):
 * finds builds the OpenRS2 Archive captured since our newest, fetches only the groups that changed
 * (by the reference tables' CRC and version), hard-links every other file to the build before, and
 * lists a build in versions.json only once its folder is complete. Then removes builds no kept
 * recording uses (asking each site which days it holds recordings from), keeping the newest few.
 *
 *   npx tsx scripts/osrs-cache/update.ts [build|publish]          (dev)
 *   node scripts/osrs-cache/update.mjs [build|publish]            (the site image: bundled at build time)
 *
 *   build     fetch new builds into complete folders, not listed yet (a mirror can copy them first)
 *   publish   list the complete folders in versions.json (atomic rename), then prune
 *   (none)    both
 *
 * Env: OSRS_CACHE_DIR (the cache root, read-write here), OSRS_CACHE_USAGE ("<url> <secret>" pairs,
 * comma-separated: each site's /api/cron/osrs-cache-usage; unset or any failing = prune nothing),
 * OSRS_CACHE_KEEP (newest builds always kept, default 4). The last line printed is a JSON summary,
 * which deploy/cron/osrs-cache-update.sh posts to the ops channel.
 *
 * A first run on a root fetched before builds were versioned (fetch.ts) takes its complete folder as
 * the first build. Every fetched group is checked against the CRC its reference table lists. A run
 * that fails leaves a `.staging-<id>` folder the next run starts over; nothing half-made is listed.
 */
import { closeSync, copyFileSync, existsSync, linkSync, mkdirSync, openSync, readdirSync, readFileSync, renameSync, rmSync, statSync, writeFileSync } from 'node:fs';
import path from 'node:path';
import { crc32 } from 'node:zlib';

import { SERVED_INDEXES } from '../../src/lib/replay3d/cachePaths';
import {
  buildOf,
  buildsInUse,
  buildsToPrune,
  KEEP_LATEST,
  newBuilds,
  planIndex,
  withoutVersions,
  withVersion,
  type ArchiveCache,
  type CacheVersion,
  type CacheVersions,
  type GroupStamp,
} from '../../src/lib/replay3d/cacheVersions';
import { readManifest, readVersionsSync, versionFromManifest, writeVersionsSync } from '../../src/lib/replay3d/cacheVersionsFs';
import { Container } from '../../src/lib/replay3d/rs/cache/Container';
import { ReferenceTable } from '../../src/lib/replay3d/rs/cache/ref/ReferenceTable';
import { ByteBuffer } from '../../src/lib/replay3d/rs/io/ByteBuffer';
import { normaliseContainer } from './container';

const ARCHIVE = 'https://archive.openrs2.org';
const UA = { 'User-Agent': 'osrs-cache-update' };
const MAPS_INDEX = 5;
const CONCURRENCY = 8;
const LOCK_STALE_MS = 6 * 3_600_000;

const root = path.resolve(process.env.OSRS_CACHE_DIR ?? '.osrs-cache');
const log = (...a: unknown[]) => console.error('[osrs-cache]', ...a);

async function get(url: string, tries = 4): Promise<Buffer> {
  let last: unknown;
  for (let i = 0; i < tries; i++) {
    if (i) await new Promise((r) => setTimeout(r, 1000 * 3 ** (i - 1)));
    try {
      const res = await fetch(url, { headers: UA, signal: AbortSignal.timeout(120_000) });
      if (res.status === 404) throw Object.assign(new Error(`${url}: HTTP 404`), { final: true });
      if (!res.ok) throw new Error(`${url}: HTTP ${res.status}`);
      return Buffer.from(await res.arrayBuffer());
    } catch (e) {
      last = e;
      if ((e as { final?: boolean }).final) break;
    }
  }
  throw last;
}

/** A reference table as group -> stamp, from its container (as served or as downloaded). */
function stampsOf(container: Buffer): Map<number, GroupStamp> {
  // A copy: ByteBuffer reads from the start of the underlying buffer, and small Buffers share a pool.
  const data = Container.decode(new ByteBuffer(Int8Array.from(container))).data;
  const table = ReferenceTable.decode(new ByteBuffer(data));
  const out = new Map<number, GroupStamp>();
  for (const id of table.archiveIds) {
    const a = table.getArchiveReference(id);
    if (a) out.set(id, { crc: a.crc, revision: a.revision });
  }
  return out;
}

/** The listed CRC covers the container as stored, without its two-byte version trailer. */
function crcOk(raw: Buffer, crc: number): boolean {
  if (raw.length < 5) return false;
  const size = raw.readUInt32BE(1) + (raw[0] === 0 ? 5 : 9);
  return size <= raw.length && (crc32(raw.subarray(0, size)) | 0) === crc;
}

async function pool<T>(items: T[], n: number, run: (item: T) => Promise<void>): Promise<void> {
  let next = 0;
  await Promise.all(
    Array.from({ length: Math.min(n, items.length) }, async () => {
      while (next < items.length) await run(items[next++]);
    }),
  );
}

/** Complete build folders on disk (numeric names, manifest complete), newest capture last. */
function completeBuilds(): CacheVersion[] {
  if (!existsSync(root)) return [];
  const out: CacheVersion[] = [];
  for (const name of readdirSync(root)) {
    if (!/^\d+$/.test(name)) continue;
    const v = versionFromManifest(Number(name), readManifest(root, Number(name)));
    if (v) out.push(v);
  }
  return out.sort((a, b) => Date.parse(a.timestamp) - Date.parse(b.timestamp));
}

/** versions.json, or (first run on a pre-versions root) the complete folders already there. */
function currentVersions(): CacheVersions | null {
  const listed = readVersionsSync(root);
  if (listed) return listed;
  let set: CacheVersions | null = null;
  for (const v of completeBuilds()) set = withVersion(set, { ...v, readyAt: new Date().toISOString() });
  if (set) {
    writeVersionsSync(root, set);
    log(`versions.json started from the builds already here: ${set.versions.map((v) => v.id).join(', ')}`);
  }
  return set;
}

/** Fetches one new build into `<root>/<id>`, sharing what didn't change with `base`'s folder. */
async function buildOne(c: ArchiveCache, base: CacheVersion | null): Promise<CacheVersion> {
  const id = c.id;
  const src = `${ARCHIVE}/caches/runescape/${id}`;
  const prevDir = base ? path.join(root, String(base.id)) : null;
  const staging = path.join(root, `.staging-${id}`);
  rmSync(staging, { recursive: true, force: true });
  mkdirSync(path.join(staging, '255'), { recursive: true });
  let keys: Map<string, number[]> | null = null;
  const keyOf = async (group: number): Promise<number[] | undefined> => {
    if (!c.keys) return undefined;
    if (!keys) {
      keys = new Map();
      for (const k of JSON.parse((await get(`${src}/keys.json`)).toString('utf8')) as { archive: number; group: number; key: number[] }[])
        if (Array.isArray(k.key) && k.key.length === 4) keys.set(`${k.archive}/${k.group}`, k.key);
    }
    return keys.get(`${MAPS_INDEX}/${group}`);
  };

  let files = 0;
  let bytes = 0;
  let changed = 0;
  let addedBytes = 0;
  for (const index of SERVED_INDEXES) {
    if (index === 255) continue;
    const refRaw = await get(`${src}/archives/255/groups/${index}.dat`);
    const ref = normaliseContainer(refRaw);
    writeFileSync(path.join(staging, '255', `${index}.dat`), ref);
    files++;
    bytes += ref.length;
    const next = stampsOf(ref);
    const prevRef = prevDir ? path.join(prevDir, '255', `${index}.dat`) : null;
    const prev = prevRef && existsSync(prevRef) ? stampsOf(readFileSync(prevRef)) : null;
    const prevIndexDir = prevDir ? path.join(prevDir, String(index)) : null;
    const onDisk = new Set(prevIndexDir && existsSync(prevIndexDir) ? readdirSync(prevIndexDir) : []);
    const plan = planIndex(next, prev, (g) => onDisk.has(`${g}.dat`));
    const dir = path.join(staging, String(index));
    mkdirSync(dir, { recursive: true });
    for (const g of plan.share) {
      const from = path.join(prevIndexDir!, `${g}.dat`);
      const to = path.join(dir, `${g}.dat`);
      try {
        linkSync(from, to);
      } catch {
        copyFileSync(from, to); // another file system, or too many links: a copy does the same
      }
      files++;
      bytes += statSync(to).size;
    }
    await pool(plan.fetch, CONCURRENCY, async (g) => {
      const raw = await get(`${src}/archives/${index}/groups/${g}.dat`);
      if (!crcOk(raw, next.get(g)!.crc)) throw new Error(`${id}: ${index}/${g} CRC mismatch`);
      const out = normaliseContainer(raw, index === MAPS_INDEX ? await keyOf(g) : undefined);
      writeFileSync(path.join(dir, `${g}.dat`), out);
      files++;
      bytes += out.length;
      changed++;
      addedBytes += out.length;
    });
    // Every group the table lists is there.
    const have = readdirSync(dir).length;
    if (have !== next.size) throw new Error(`${id}: index ${index} has ${have} files, its table lists ${next.size}`);
    log(`${id}: index ${index}: ${plan.fetch.length} fetched, ${plan.share.length} shared`);
  }
  const v: CacheVersion = { id, revision: buildOf(c), timestamp: c.timestamp!, files, bytes, changed, addedBytes, base: base?.id ?? null };
  writeFileSync(
    path.join(staging, 'manifest.json'),
    JSON.stringify({ ...v, source: `${src}/archives`, indexes: SERVED_INDEXES, fetchedAt: new Date().toISOString(), complete: true }, null, 2),
  );
  const out = path.join(root, String(id));
  rmSync(out, { recursive: true, force: true });
  renameSync(staging, out);
  return v;
}

async function build(): Promise<CacheVersion[]> {
  const listed = currentVersions();
  // Built by an earlier run but not listed yet: held all the same (and the base for what comes next).
  const held = completeBuilds();
  let have = listed;
  for (const v of held) have = withVersion(have, v);
  const caches = JSON.parse((await get(`${ARCHIVE}/caches.json`)).toString('utf8')) as ArchiveCache[];
  const todo = newBuilds(caches, have);
  if (!todo.length) {
    log('no new game build');
    return [];
  }
  const built: CacheVersion[] = [];
  let base = have ? have.versions[have.versions.length - 1] : null;
  for (const c of todo) {
    log(`fetching build ${buildOf(c)} (archive cache ${c.id}, ${c.timestamp}) on top of ${base?.id ?? 'nothing'}`);
    const v = await buildOne(c, base);
    log(`${v.id}: ${v.changed} groups fetched (${((v.addedBytes ?? 0) / 1e6).toFixed(1)} MB), ${(v.files ?? 0) - (v.changed ?? 0)} shared`);
    built.push(v);
    base = v;
  }
  return built;
}

/** Each site's recording days; null when any of them can't say (then nothing is pruned). */
async function usageDays(): Promise<number[] | null> {
  const spec = (process.env.OSRS_CACHE_USAGE ?? '').trim();
  if (!spec) return null;
  const days = new Set<number>();
  for (const pair of spec.split(',')) {
    const [url, secret] = pair.trim().split(/\s+/);
    if (!url) continue;
    try {
      const res = await fetch(url, { headers: { ...UA, Authorization: `Bearer ${secret ?? ''}` }, signal: AbortSignal.timeout(60_000) });
      const j = (await res.json()) as { days?: unknown };
      if (!res.ok || !Array.isArray(j.days)) throw new Error(`HTTP ${res.status}`);
      for (const d of j.days) if (typeof d === 'number' && Number.isFinite(d)) days.add(d);
    } catch (e) {
      log(`usage from ${new URL(url).host} failed (${e instanceof Error ? e.message : e}); pruning nothing`);
      return null;
    }
  }
  return [...days];
}

async function publish(): Promise<{ published: number[]; pruned: number[]; latest: number | null; kept: number[] }> {
  let set = currentVersions();
  const listed = new Set(set?.versions.map((v) => v.id) ?? []);
  const published: number[] = [];
  for (const v of completeBuilds()) {
    if (listed.has(v.id)) continue;
    set = withVersion(set, { ...v, readyAt: new Date().toISOString() });
    published.push(v.id);
  }
  if (!set) return { published, pruned: [], latest: null, kept: [] };
  if (published.length) {
    writeVersionsSync(root, set);
    log(`listed ${published.join(', ')}; latest ${set.latest}`);
  }
  const days = await usageDays();
  const keep = Math.max(1, Number(process.env.OSRS_CACHE_KEEP) || KEEP_LATEST);
  const prune = buildsToPrune(set, days ? buildsInUse(set, days) : null, keep);
  if (prune.length) {
    set = withoutVersions(set, prune);
    // Unlisted first (no new page picks them), then the folders go.
    writeVersionsSync(root, set);
    for (const id of prune) {
      const trash = path.join(root, `.trash-${id}`);
      renameSync(path.join(root, String(id)), trash);
      rmSync(trash, { recursive: true, force: true });
    }
    log(`removed ${prune.join(', ')}: no kept recording uses them`);
  }
  return { published, pruned: prune, latest: set.latest, kept: set.versions.map((v) => v.id) };
}

/** One run at a time on a root (the box script also holds a flock). */
function lock(): () => void {
  mkdirSync(root, { recursive: true });
  const file = path.join(root, '.update.lock');
  try {
    if (Date.now() - statSync(file).mtimeMs > LOCK_STALE_MS) rmSync(file, { force: true });
  } catch {
    /* none */
  }
  closeSync(openSync(file, 'wx'));
  return () => rmSync(file, { force: true });
}

async function main(): Promise<void> {
  const step = process.argv[2] ?? 'all';
  if (!['build', 'publish', 'all'].includes(step)) throw new Error(`unknown step ${step}: build, publish, or none for both`);
  const unlock = lock();
  try {
    const built = step === 'publish' ? [] : await build();
    const pub = step === 'build' ? null : await publish();
    console.log(JSON.stringify({ step, built, ...(pub ?? {}) }));
  } finally {
    unlock();
  }
}

main().catch((e) => {
  log(e instanceof Error ? e.message : e);
  process.exit(1);
});
