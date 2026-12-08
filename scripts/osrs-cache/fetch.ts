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
 * output for the pinned id is left alone.
 */
import { createHash } from 'node:crypto';
import { spawnSync } from 'node:child_process';
import { createReadStream, createWriteStream, existsSync, mkdirSync, readdirSync, readFileSync, renameSync, rmSync, statSync, writeFileSync } from 'node:fs';
import { createRequire } from 'node:module';
import path from 'node:path';
import { Readable } from 'node:stream';
import { pipeline } from 'node:stream/promises';
import { gzipSync } from 'node:zlib';

import { OSRS_CACHE_ID, OSRS_CACHE_REVISION, SERVED_INDEXES } from '../../src/lib/replay3d/cachePaths';
import { Xtea } from '../../src/lib/replay3d/rs/crypto/Xtea';
import { ByteBuffer } from '../../src/lib/replay3d/rs/io/ByteBuffer';

const require = createRequire(import.meta.url);
const Bunzip = require('seek-bzip') as { decode(input: Buffer, output?: Buffer): Buffer };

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

/** A container made browser-ready: decrypted if a key is given, bzip2 re-encoded as gzip, version trailer dropped. */
function normaliseContainer(data: Buffer, key?: number[]): Buffer {
  if (data.length < 5) return data;
  const type = data[0];
  const size = data.readUInt32BE(1);
  if (key && Xtea.isValidKey(key)) {
    const copy = new Int8Array(data.buffer.slice(data.byteOffset, data.byteOffset + data.length));
    const buf = new ByteBuffer(copy);
    Xtea.decrypt(buf, 5, 5 + (type === 0 ? 0 : 4) + size, key);
    data = Buffer.from(copy.buffer);
  }
  if (type === 0) return data.subarray(0, 5 + size);
  if (type === 2) return data.subarray(0, 9 + size);
  if (type !== 1) throw new Error(`unknown container compression ${type}`);
  const rawSize = data.readUInt32BE(5);
  const bz = Buffer.concat([Buffer.from('BZh1'), data.subarray(9, 9 + size)]);
  const raw = Bunzip.decode(bz, Buffer.alloc(rawSize));
  if (raw.length !== rawSize) throw new Error(`bzip2 size mismatch: ${raw.length} != ${rawSize}`);
  const gz = gzipSync(raw, { level: 9 });
  const head = Buffer.alloc(9);
  head[0] = 2;
  head.writeUInt32BE(gz.length, 1);
  head.writeUInt32BE(rawSize, 5);
  return Buffer.concat([head, gz]);
}

async function main(): Promise<void> {
  const manifestPath = path.join(outDir, 'manifest.json');
  if (existsSync(manifestPath)) {
    const m = JSON.parse(readFileSync(manifestPath, 'utf8')) as { id?: number; flatFileSha256?: string; complete?: boolean };
    if (m.id === PIN.id && m.flatFileSha256 === PIN.flatFileSha256 && m.complete) {
      console.log(`[osrs-cache] ${outDir} already holds cache ${PIN.id}; nothing to do.`);
      return;
    }
  }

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

  const keysRes = await fetch(`${BASE}/keys.json`, { headers: { 'User-Agent': 'osrs-cache-fetch' } });
  if (!keysRes.ok) throw new Error(`keys.json: HTTP ${keysRes.status}`);
  const keys = (await keysRes.json()) as KeyEntry[];
  const keyOf = new Map<string, number[]>();
  for (const k of keys) if (Array.isArray(k.key) && k.key.length === 4) keyOf.set(`${k.archive}/${k.group}`, k.key);

  // Extracted into a fresh folder beside the download, never inside the output.
  const extractDir = path.join(downloadDir, `extract-${PIN.id}`);
  rmSync(extractDir, { recursive: true, force: true });
  mkdirSync(extractDir, { recursive: true });
  const wanted = SERVED_INDEXES.map((i) => `cache/${i}`);
  const tar = spawnSync('tar', ['-xzf', tarball, '-C', extractDir, '--no-same-owner', '--no-same-permissions', ...wanted], { stdio: 'inherit' });
  if (tar.status !== 0) throw new Error(`tar exited ${tar.status}`);

  const staging = `${outDir}.staging`;
  rmSync(staging, { recursive: true, force: true });
  let files = 0;
  let bytes = 0;
  let reencoded = 0;
  let decrypted = 0;
  for (const index of SERVED_INDEXES) {
    const src = path.join(extractDir, 'cache', String(index));
    if (!existsSync(src)) throw new Error(`index ${index} missing from the export`);
    const dst = path.join(staging, String(index));
    mkdirSync(dst, { recursive: true });
    for (const name of readdirSync(src)) {
      const m = /^(\d+)\.dat$/.exec(name);
      if (!m) continue;
      // Reference tables are only kept for the indexes served.
      if (index === 255 && !SERVED_INDEXES.includes(Number(m[1]))) continue;
      const raw = readFileSync(path.join(src, name));
      const key = index === MAPS_INDEX ? keyOf.get(`${index}/${m[1]}`) : undefined;
      const out = normaliseContainer(raw, key);
      if (raw[0] === 1) reencoded++;
      if (key) decrypted++;
      writeFileSync(path.join(dst, name), out);
      files++;
      bytes += out.length;
    }
  }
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
  rmSync(extractDir, { recursive: true, force: true });
  if (!keepDownload) rmSync(tarball, { force: true });
  console.log(`[osrs-cache] wrote ${files} groups (${(bytes / 1e6).toFixed(1)} MB, ${reencoded} re-encoded from bzip2, ${decrypted} decrypted) to ${outDir}`);
}

main().catch((e) => {
  console.error('[osrs-cache]', e instanceof Error ? e.message : e);
  process.exit(1);
});
