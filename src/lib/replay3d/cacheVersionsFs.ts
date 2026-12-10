/**
 * The cache builds on disk (cacheVersions.ts), for the server and the update job: versions.json read
 * and written (written whole to a temporary name, then renamed over, so a reader only ever sees a
 * complete list), and, for a cache root written before builds were versioned, the pinned build as
 * the only one.
 */
import { existsSync, mkdirSync, readFileSync, renameSync, writeFileSync, openSync, fsyncSync, closeSync } from 'node:fs';
import { readFile } from 'node:fs/promises';
import path from 'node:path';

import { OSRS_CACHE_ID, OSRS_CACHE_REVISION, OSRS_CACHE_TIMESTAMP, VERSIONS_FILE } from './cachePaths';
import { parseVersions, singleVersion, type CacheVersion, type CacheVersions } from './cacheVersions';

/** A build folder's manifest.json, as fetch.ts and update.ts write it (the fields used). */
export interface BuildManifest {
  id?: number;
  revision?: number;
  timestamp?: string;
  complete?: boolean;
  files?: number;
  bytes?: number;
  changed?: number;
  addedBytes?: number;
  base?: number | null;
}

export function readManifest(root: string, id: number): BuildManifest | null {
  try {
    return JSON.parse(readFileSync(path.join(root, String(id), 'manifest.json'), 'utf8')) as BuildManifest;
  } catch {
    return null;
  }
}

/** A complete build folder as a versions entry (null unless its manifest says complete). */
export function versionFromManifest(id: number, m: BuildManifest | null): CacheVersion | null {
  if (!m?.complete || m.id !== id || typeof m.revision !== 'number' || typeof m.timestamp !== 'string') return null;
  const v: CacheVersion = { id, revision: m.revision, timestamp: m.timestamp };
  for (const k of ['files', 'bytes', 'changed', 'addedBytes', 'base'] as const) if (m[k] != null) (v as unknown as Record<string, unknown>)[k] = m[k];
  return v;
}

/** versions.json from disk; null when absent or unreadable. */
export function readVersionsSync(root: string): CacheVersions | null {
  try {
    return parseVersions(JSON.parse(readFileSync(path.join(root, VERSIONS_FILE), 'utf8')));
  } catch {
    return null;
  }
}

/** Writes versions.json atomically (temporary file, fsync, rename). */
export function writeVersionsSync(root: string, set: CacheVersions): void {
  mkdirSync(root, { recursive: true });
  const tmp = path.join(root, `.${VERSIONS_FILE}.${process.pid}.tmp`);
  writeFileSync(tmp, JSON.stringify(set, null, 2));
  const fd = openSync(tmp, 'r');
  try {
    fsyncSync(fd);
  } finally {
    closeSync(fd);
  }
  renameSync(tmp, path.join(root, VERSIONS_FILE));
}

/** What a root serves when it has no versions.json: the pinned build, if it is there. */
export function legacyVersions(root: string): CacheVersions | null {
  const m = readManifest(root, OSRS_CACHE_ID);
  if (!m?.complete) return existsSync(path.join(root, String(OSRS_CACHE_ID))) ? singleVersion(OSRS_CACHE_ID, OSRS_CACHE_REVISION, OSRS_CACHE_TIMESTAMP) : null;
  return singleVersion(OSRS_CACHE_ID, m.revision ?? OSRS_CACHE_REVISION, m.timestamp ?? OSRS_CACHE_TIMESTAMP);
}

const SERVER_TTL_MS = 60_000;
let memo: { root: string; at: number; set: Promise<CacheVersions | null> } | null = null;

/** The server's view (re-read at most once a minute): versions.json, else the pinned build, else null. */
export function serverVersions(root: string, now = Date.now()): Promise<CacheVersions | null> {
  if (memo && memo.root === root && now - memo.at < SERVER_TTL_MS) return memo.set;
  const set = readFile(path.join(root, VERSIONS_FILE), 'utf8')
    .then((t) => parseVersions(JSON.parse(t)))
    .catch(() => null)
    .then((s) => s ?? legacyVersions(root));
  memo = { root, at: now, set };
  return set;
}
