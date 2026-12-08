/**
 * The browser's view of the split cache: a map of the groups fetched so far, read synchronously by
 * the vendored loaders (rs/cache/CacheIndex reads through `CacheStore.read`). Nothing is read over the
 * network on demand: `fetchGroups` loads a batch up front (see prefetch.ts), and reading a group that
 * was never fetched throws MissingGroupError, which names what the planner forgot.
 */
import { ApiType } from './rs/cache/ApiType';
import type { CacheStore } from './rs/cache/store/CacheStore';
import { groupUrl, OSRS_CACHE_ID, OSRS_CACHE_ROUTE } from './cachePaths';

export class MissingGroupError extends Error {
  constructor(
    readonly index: number,
    readonly group: number,
  ) {
    super(`OSRS cache group ${index}/${group} was not prefetched`);
    this.name = 'MissingGroupError';
  }
}

export type GroupRef = readonly [index: number, group: number];

const key = (index: number, group: number) => index * 0x1000000 + group;

export interface FlatStoreOptions {
  cacheId?: number;
  baseUrl?: string;
  /** Parallel requests per batch. */
  concurrency?: number;
  fetchImpl?: typeof fetch;
}

export class FlatStore implements CacheStore<ApiType.SYNC> {
  readonly cacheId: number;
  readonly baseUrl: string;
  private readonly concurrency: number;
  private readonly fetchImpl: typeof fetch;
  private readonly groups = new Map<number, Int8Array>();
  /** Groups the server answered 404 for: not in this cache. Read as empty, never asked for again. */
  private readonly absent = new Set<number>();
  /** Bytes received so far (bodies only), for the page's load readout and budgets. */
  bytesFetched = 0;
  requests = 0;

  constructor(opts: FlatStoreOptions = {}) {
    this.cacheId = opts.cacheId ?? OSRS_CACHE_ID;
    this.baseUrl = opts.baseUrl ?? OSRS_CACHE_ROUTE;
    this.concurrency = opts.concurrency ?? 8;
    this.fetchImpl = opts.fetchImpl ?? ((...args) => fetch(...args));
  }

  has(index: number, group: number): boolean {
    const k = key(index, group);
    return this.groups.has(k) || this.absent.has(k);
  }

  /** Whether a group was fetched and found (not merely asked for). */
  holds(index: number, group: number): boolean {
    return this.groups.has(key(index, group));
  }

  /** Puts a group in directly (tests, or a page that already holds the bytes). */
  put(index: number, group: number, data: Int8Array): void {
    this.groups.set(key(index, group), data);
  }

  read(index: number, group: number): Int8Array {
    const k = key(index, group);
    const data = this.groups.get(k);
    if (data) return data;
    if (this.absent.has(k)) return new Int8Array(0);
    throw new MissingGroupError(index, group);
  }

  /** Fetches every group in `refs` not already held. Resolves when all have answered. */
  async fetchGroups(refs: Iterable<GroupRef>, signal?: AbortSignal): Promise<void> {
    const todo: GroupRef[] = [];
    const seen = new Set<number>();
    for (const [index, group] of refs) {
      const k = key(index, group);
      if (seen.has(k) || this.has(index, group)) continue;
      seen.add(k);
      todo.push([index, group]);
    }
    await this.pool(todo, async ([index, group]) => {
      const res = await this.fetchImpl(groupUrl(index, group, this.cacheId, this.baseUrl), { signal });
      this.requests++;
      if (res.status === 404) {
        this.absent.add(key(index, group));
        return;
      }
      if (!res.ok) throw new Error(`OSRS cache group ${index}/${group}: HTTP ${res.status}`);
      const buf = await res.arrayBuffer();
      this.bytesFetched += buf.byteLength;
      this.groups.set(key(index, group), new Int8Array(buf));
    });
  }

  private async pool<T>(items: T[], run: (item: T) => Promise<void>): Promise<void> {
    let next = 0;
    const worker = async () => {
      while (next < items.length) await run(items[next++]);
    };
    await Promise.all(Array.from({ length: Math.min(this.concurrency, items.length) }, worker));
  }
}
