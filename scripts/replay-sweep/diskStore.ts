/**
 * A FlatStore that reads groups straight from the split cache folder on disk (what the site's cache
 * route would serve), on first use. Big one-shot indexes (models, maps, audio) are read from disk each
 * time rather than kept, so a long sweep's memory stays flat.
 */
import { existsSync, readdirSync, readFileSync } from 'node:fs';
import path from 'node:path';
import { fileURLToPath } from 'node:url';

import { FlatStore } from '../../src/lib/replay3d/flatStore.ts';
import { OSRS_CACHE_ID } from '../../src/lib/replay3d/cachePaths.ts';

/** Indexes read through and not kept: models, maps, sound effects, music. */
const TRANSIENT = new Set([4, 5, 6, 7]);

export function cacheRoot(): string {
  const base = process.env.OSRS_CACHE_DIR ?? path.resolve('.osrs-cache');
  return path.join(base, String(OSRS_CACHE_ID));
}

/** The sweep-only overlay (fetch-extra.ts): groups the served cache leaves out (most interfaces). */
export function extraRoot(): string {
  return path.join(path.dirname(fileURLToPath(import.meta.url)), 'out', 'extra-cache', String(OSRS_CACHE_ID));
}

export class DiskStore extends FlatStore {
  private readonly exists = new Map<number, boolean>();
  bytesRead = 0;

  constructor(readonly root: string) {
    super({ cacheId: OSRS_CACHE_ID, retries: 0 });
  }

  private file(index: number, group: number): string {
    const extra = path.join(extraRoot(), String(index), `${group}.dat`);
    return existsSync(extra) ? extra : path.join(this.root, String(index), `${group}.dat`);
  }

  private load(index: number, group: number): Int8Array | null {
    try {
      const b = readFileSync(this.file(index, group));
      this.bytesRead += b.byteLength;
      // A fresh buffer: the decoders read .buffer from offset 0 (a pooled Buffer would not start there).
      const own = new Int8Array(b.byteLength);
      own.set(new Int8Array(b.buffer, b.byteOffset, b.byteLength));
      return own;
    } catch {
      return null;
    }
  }

  override holds(index: number, group: number): boolean {
    if (super.holds(index, group)) return true;
    const k = index * 0x1000000 + group;
    let e = this.exists.get(k);
    if (e === undefined) this.exists.set(k, (e = existsSync(this.file(index, group))));
    return e;
  }

  override has(index: number, group: number): boolean {
    return this.holds(index, group);
  }

  override read(index: number, group: number): Int8Array {
    if (super.holds(index, group)) return super.read(index, group);
    const data = this.load(index, group);
    if (!data) return new Int8Array(0);
    if (!TRANSIENT.has(index)) this.put(index, group, data);
    return data;
  }
}

/** The group ids of an index as files on disk, ascending. */
export function groupsOnDisk(root: string, index: number): number[] {
  const out = new Set<number>();
  for (const base of [root, extraRoot()]) {
    const dir = path.join(base, String(index));
    if (!existsSync(dir)) continue;
    for (const f of readdirSync(dir)) {
      const m = /^(\d+)\.dat$/.exec(f);
      if (m) out.add(Number(m[1]));
    }
  }
  return [...out].sort((a, b) => a - b);
}
