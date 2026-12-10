/**
 * Downloads the pinned OSRS cache from the OpenRS2 Archive and splits it into one file per group for
 * the 3D replay viewer (lib/replay3d, served by app/api/osrs-cache):
 *
 *   npx tsx scripts/osrs-cache/fetch.ts [--out .osrs-cache] [--download-dir <dir>] [--keep-download]
 *
 * Writes `<out>/<cacheId>/<index>/<group>.dat` for the indexes the viewer reads (cachePaths
 * SERVED_INDEXES), `<out>/<cacheId>/255/<index>.dat` (their reference tables) and
 * `<out>/<cacheId>/manifest.json`. On the way every container is made browser-ready:
 *   - bzip2 containers are re-encoded as gzip, so the browser needs only one inflater;
 *   - groups OpenRS2 has XTEA keys for are decrypted, so no keys are ever served.
 * The download is checked against the pinned size and SHA-256 before anything is extracted.
 * `OSRS_CACHE_DIR` (or --out) says where the route reads from. Idempotent: an existing complete
 * output for the pinned id is left alone, except that indexes added to SERVED_INDEXES since it was
 * written (e.g. 4 and 6, the replay sound) are extracted into it and the manifest updated, so a
 * deployed cache picks them up by running this again.
 *
 * This sets up the first build only. After it, scripts/osrs-cache/update.ts adds each new game build
 * beside it (changed groups only, the rest hard-linked) and lists them in versions.json.
 */
import { createHash } from 'node:crypto';
import { spawnSync } from 'node:child_process';
import { createReadStream, createWriteStream, existsSync, mkdirSync, readdirSync, readFileSync, renameSync, rmSync, statSync, writeFileSync } from 'node:fs';
import path from 'node:path';
import { Readable } from 'node:stream';
import { pipeline } from 'node:stream/promises';

import { OSRS_CACHE_ID, OSRS_CACHE_REVISION, SERVED_INDEXES } from '../../src/lib/replay3d/cachePaths';
import { normaliseContainer } from './container';


/**
 * The pin: OpenRS2 cache 2778, oldschool live build 243, archived 2026-12-01T10:15:04Z. The
 * flat-file export is generated deterministically (epoch mtimes, gzip mtime 0), so its hash holds.
 */
const PIN = {
  id: OSRS_CACHE_ID,
  revision: OSRS_CACHE_REVISION,
  timestamp: '2026-12-01T10:15:04.855284Z',
  flatFileBytes: 212_459_288,
  flatFileSha256: 'e0495071ae6664280fbb17193ab286509ab5ed8bb2cbba952b4beccddf35af28',
} as const;

const BASE = `https://archive.openrs2.org/caches/runescape/${PIN.id}`;
const MAPS_INDEX = 5;

function arg(name: string): string | undefined {
  const i = process.argv.indexOf(name);
  return i >= 0 ? process.argv[i + 1] : undefined;
}

const outRoot = path.resolve(arg('--out') ?? process.env.OSRS_CACHE_DIR ?? '.osrs-cache');
const downloadDir = path.resolve(arg('--download-dir') ?? path.join(outRoot, '.download'));
const keepDownload = process.argv.includes('--keep-download');
const outDir = path.join(outRoot, String(PIN.id));

async function sha256File(file: string): Promise<string> {
  const hash = createHash('sha256');
  for await (const chunk of createReadStream(file)) hash.update(chunk as Buffer);
  return hash.digest('hex');
}

async function download(url: string, dest: string): Promise<void> {
  const res = await fetch(url, { headers: { 'User-Agent': 'osrs-cache-fetch' } });
  if (!res.ok || !res.body) throw new Error(`${url}: HTTP ${res.status}`);
  const tmp = `${dest}.part`;
  await pipeline(Readable.fromWeb(res.body as import('node:stream/web').ReadableStream), createWriteStream(tmp));
  renameSync(tmp, dest);
}

/** OpenRS2's keys.json: one entry per encrypted group. */
type KeyEntry = { archive: number; group: number; key: number[] };


type Manifest = { id?: number; flatFileSha256?: string; complete?: boolean; indexes?: number[]; files?: number; bytes?: number };

/** Downloads (or reuses) the pinned flat-file export and checks it; returns its path. */
async function pinnedTarball(): Promise<string> {
  mkdirSync(downloadDir, { recursive: true });
  const tarball = path.join(downloadDir, `openrs2-${PIN.id}-flat-file.tar.gz`);
  if (!existsSync(tarball) || statSync(tarball).size !== PIN.flatFileBytes) {
    console.log(`[osrs-cache] downloading ${BASE}/flat-file.tar.gz (${(PIN.flatFileBytes / 1e6).toFixed(0)} MB)`);
    await download(`${BASE}/flat-file.tar.gz`, tarball);
  }
  const size = statSync(tarball).size;
  const sha = await sha256File(tarball);
  if (size !== PIN.flatFileBytes || sha !== PIN.flatFileSha256) {
    throw new Error(`downloaded cache is ${size} bytes, sha256 ${sha}; the pin is ${PIN.flatFileBytes} bytes, ${PIN.flatFileSha256}`);
  }
  console.log('[osrs-cache] download verified');
  return tarball;
}

/**
 * Extracts `indexes` (and their reference tables) from the tarball into `dst`, made browser-ready.
 * Map groups are decrypted with OpenRS2's keys when the maps index is among them.
 */
async function split(tarball: string, indexes: readonly number[], dst: string): Promise<{ files: number; bytes: number; reencoded: number; decrypted: number }> {
  const keyOf = new Map<string, number[]>();
  if (indexes.includes(MAPS_INDEX)) {
    const keysRes = await fetch(`${BASE}/keys.json`, { headers: { 'User-Agent': 'osrs-cache-fetch' } });
    if (!keysRes.ok) throw new Error(`keys.json: HTTP ${keysRes.status}`);
    const keys = (await keysRes.json()) as KeyEntry[];
    for (const k of keys) if (Array.isArray(k.key) && k.key.length === 4) keyOf.set(`${k.archive}/${k.group}`, k.key);
  }
  // Extracted into a fresh folder beside the download, never inside the output.
  const extractDir = path.join(downloadDir, `extract-${PIN.id}`);
  rmSync(extractDir, { recursive: true, force: true });
  mkdirSync(extractDir, { recursive: true });
  const wanted = indexes.filter((i) => i !== 255).map((i) => `cache/${i}`);
  // Reference tables: the whole 255 folder only for a full split, else just the new indexes' tables.
  if (indexes.includes(255)) wanted.push('cache/255');
  else for (const i of indexes) wanted.push(`cache/255/${i}.dat`);
  const tar = spawnSync('tar', ['-xzf', tarball, '-C', extractDir, '--no-same-owner', '--no-same-permissions', ...wanted], { stdio: 'inherit' });
  if (tar.status !== 0) throw new Error(`tar exited ${tar.status}`);

  let files = 0;
  let bytes = 0;
  let reencoded = 0;
  let decrypted = 0;
  const write = (index: number, name: string, raw: Buffer) => {
    const key = index === MAPS_INDEX ? keyOf.get(`${index}/${name.replace(/\.dat$/, '')}`) : undefined;
    const out = normaliseContainer(raw, key);
    if (raw[0] === 1) reencoded++;
    if (key) decrypted++;
    mkdirSync(path.join(dst, String(index)), { recursive: true });
    writeFileSync(path.join(dst, String(index), name), out);
    files++;
    bytes += out.length;
  };
  for (const index of indexes) {
    if (index === 255) continue;
    const src = path.join(extractDir, 'cache', String(index));
    if (!existsSync(src)) throw new Error(`index ${index} missing from the export`);
    for (const name of readdirSync(src)) if (/^\d+\.dat$/.test(name)) write(index, name, readFileSync(path.join(src, name)));
  }
  // Reference tables are only kept for the indexes served.
  const refs = path.join(extractDir, 'cache', '255');
  for (const name of existsSync(refs) ? readdirSync(refs) : []) {
    const m = /^(\d+)\.dat$/.exec(name);
    if (m && SERVED_INDEXES.includes(Number(m[1])) && (indexes.includes(255) || indexes.includes(Number(m[1])))) write(255, name, readFileSync(path.join(refs, name)));
  }
  rmSync(extractDir, { recursive: true, force: true });
  return { files, bytes, reencoded, decrypted };
}

async function main(): Promise<void> {
  const manifestPath = path.join(outDir, 'manifest.json');
  if (existsSync(manifestPath)) {
    const m = JSON.parse(readFileSync(manifestPath, 'utf8')) as Manifest;
    if (m.id === PIN.id && m.flatFileSha256 === PIN.flatFileSha256 && m.complete) {
      const have = Array.isArray(m.indexes) ? m.indexes : [];
      const missing = SERVED_INDEXES.filter((i) => !have.includes(i) && !existsSync(path.join(outDir, String(i))));
      // Indexes fetched another way (fetch-hud.ts) are on disk but not in the manifest: recorded, not refetched.
      const onDisk = SERVED_INDEXES.filter((i) => !have.includes(i) && !missing.includes(i));
      if (!missing.length) {
        if (onDisk.length) writeFileSync(manifestPath, JSON.stringify({ ...m, indexes: [...have, ...onDisk].sort((a, b) => a - b) }, null, 2));
        console.log(`[osrs-cache] ${outDir} already holds cache ${PIN.id}; nothing to do.`);
        return;
      }
      console.log(`[osrs-cache] adding indexes ${missing.join(', ')} to ${outDir}`);
      const tarball = await pinnedTarball();
      const r = await split(tarball, missing, outDir);
      writeFileSync(
        manifestPath,
        JSON.stringify(
          { ...m, indexes: [...new Set([...have, ...onDisk, ...missing])].sort((a, b) => a - b), files: (m.files ?? 0) + r.files, bytes: (m.bytes ?? 0) + r.bytes, updatedAt: new Date().toISOString() },
          null,
          2,
        ),
      );
      if (!keepDownload) rmSync(tarball, { force: true });
      console.log(`[osrs-cache] added ${r.files} groups (${(r.bytes / 1e6).toFixed(1)} MB) to ${outDir}`);
      return;
    }
  }

  const tarball = await pinnedTarball();
  const staging = `${outDir}.staging`;
  rmSync(staging, { recursive: true, force: true });
  const { files, bytes, reencoded, decrypted } = await split(tarball, SERVED_INDEXES, staging);
  writeFileSync(
    path.join(staging, 'manifest.json'),
    JSON.stringify(
      {
        id: PIN.id,
        revision: PIN.revision,
        timestamp: PIN.timestamp,
        source: `${BASE}/flat-file.tar.gz`,
        flatFileSha256: PIN.flatFileSha256,
        indexes: SERVED_INDEXES,
        files,
        bytes,
        bzip2Reencoded: reencoded,
        xteaDecrypted: decrypted,
        fetchedAt: new Date().toISOString(),
        complete: true,
      },
      null,
      2,
    ),
  );
  rmSync(outDir, { recursive: true, force: true });
  renameSync(staging, outDir);
  if (!keepDownload) rmSync(tarball, { force: true });
  console.log(`[osrs-cache] wrote ${files} groups (${(bytes / 1e6).toFixed(1)} MB, ${reencoded} re-encoded from bzip2, ${decrypted} decrypted) to ${outDir}`);
}

main().catch((e) => {
  console.error('[osrs-cache]', e instanceof Error ? e.message : e);
  process.exit(1);
});
