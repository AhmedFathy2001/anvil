/**
 * The browser's view of the split cache: a map of the groups fetched so far, read synchronously by
 * the vendored loaders (rs/cache/CacheIndex reads through `CacheStore.read`). Nothing is read over the
 * network on demand: `fetchGroups` loads a batch up front (see prefetch.ts), and reading a group that
 * was never fetched throws MissingGroupError, which names what the planner forgot.
 *
 * Groups are fetched in a few batch requests (cacheBatch.ts) rather than one request each; a batch
 * the server can't answer falls back to the single-group route.
 *
 * The cache is versioned by game build (cacheVersions.ts): `cacheId` is the build a recording was made
 * on, `fallbackIds` newer builds to look in for a group that build doesn't have (in order).
 */
import { ApiType } from './rs/cache/ApiType';
import type { CacheStore } from './rs/cache/store/CacheStore';
import { BatchDecoder, batchUrl, planBatches } from './cacheBatch';
import { groupUrl, OSRS_CACHE_ID, OSRS_CACHE_ROUTE } from './cachePaths';
import { noteProblem } from './problems';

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
  /** Newer builds to ask, in order, for groups `cacheId` doesn't have (cacheVersions pickCacheChain). */
  fallbackIds?: readonly number[];
  baseUrl?: string;
  /** Parallel single-group requests (the fallback when batches fail). */
  concurrency?: number;
  /** Parallel batch requests. */
  batchConcurrency?: number;
  /** Most groups per batch request (the route's cap is the default); 0 fetches every group alone. */
  batchSize?: number;
  /** Abort an attempt when no bytes have arrived for this long (ms). */
  idleMs?: number;
  /** Retries after a failed or stalled attempt, and the first backoff (tripled each time). */
  retries?: number;
  retryDelayMs?: number;
  fetchImpl?: typeof fetch;
}

export class FlatStore implements CacheStore<ApiType.SYNC> {
  readonly cacheId: number;
  readonly fallbackIds: readonly number[];
  readonly baseUrl: string;
  private readonly concurrency: number;
  private readonly batchConcurrency: number;
  private readonly batchSize: number | undefined;
  private readonly idleMs: number;
  private readonly retries: number;
  private readonly retryDelayMs: number;
  private readonly fetchImpl: typeof fetch;
  private readonly groups = new Map<number, Int8Array>();
  /** Groups the server answered 404 for: not in this cache. Read as empty, never asked for again. */
  private readonly absent = new Set<number>();
  /** Bytes received so far (bodies only), for the page's load readout and budgets. */
  bytesFetched = 0;
  requests = 0;
  /** Groups asked for so far and how many of those have arrived (or turned out absent): progress. */
  groupsPlanned = 0;
  groupsLoaded = 0;

  constructor(opts: FlatStoreOptions = {}) {
    this.cacheId = opts.cacheId ?? OSRS_CACHE_ID;
    this.fallbackIds = (opts.fallbackIds ?? []).filter((id) => id !== this.cacheId);
    this.baseUrl = opts.baseUrl ?? OSRS_CACHE_ROUTE;
    this.concurrency = opts.concurrency ?? 8;
    this.batchConcurrency = opts.batchConcurrency ?? 4;
    this.batchSize = opts.batchSize;
    this.idleMs = opts.idleMs ?? 15_000;
    this.retries = opts.retries ?? 3;
    this.retryDelayMs = opts.retryDelayMs ?? 500;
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
    noteProblem('file_not_prefetched', `${index}/${group}`);
    this.fetchLate(index, group);
    throw new MissingGroupError(index, group);
  }

  /** Groups read before they were fetched, now fetched on demand (each once). */
  private readonly late = new Set<number>();
  private readonly lateListeners = new Set<() => void>();

  /**
   * Called each time a group that was read before it was fetched has arrived on demand: what failed for
   * want of it (a model, a pose) can be built now. Returns the unsubscribe.
   */
  onLate(fn: () => void): () => void {
    this.lateListeners.add(fn);
    return () => this.lateListeners.delete(fn);
  }

  /** A group the plan missed: fetched in the background so the next try finds it (the loaders are synchronous). */
  private fetchLate(index: number, group: number): void {
    const k = key(index, group);
    if (this.late.has(k)) return;
    this.late.add(k);
    void this.fetchGroups([[index, group]]).then(
      () => {
        for (const fn of this.lateListeners) fn();
      },
      () => undefined,
    );
  }

  /** Groups a fetchGroups call is fetching now (its fallbacks included): another caller waits for those, not asks again. */
  private readonly inflight = new Map<number, Promise<void>>();

  /**
   * Fetches every group in `refs` not already held. Resolves when all have answered. Callers may run
   * at once (a scene's map, its interface, another place): a group one of them is fetching is waited
   * for, not asked for twice.
   */
  async fetchGroups(refs: Iterable<GroupRef>, signal?: AbortSignal): Promise<void> {
    const todo: GroupRef[] = [];
    const seen = new Set<number>();
    const waits = new Set<Promise<void>>();
    for (const [index, group] of refs) {
      const k = key(index, group);
      if (seen.has(k)) continue;
      seen.add(k);
      const pending = this.inflight.get(k);
      if (pending) waits.add(pending);
      else if (!this.has(index, group)) todo.push([index, group]);
    }
    if (todo.length) {
      this.groupsPlanned += todo.length;
      const run = this.fetchAll(todo, signal);
      const settled = run.then(
        () => undefined,
        () => undefined,
      );
      for (const [i, g] of todo) this.inflight.set(key(i, g), settled);
      void settled.then(() => {
        for (const [i, g] of todo) if (this.inflight.get(key(i, g)) === settled) this.inflight.delete(key(i, g));
      });
      waits.add(run);
    }
    if (!waits.size) return;
    await Promise.all(waits);
    signal?.throwIfAborted();
    // A group another call was fetching that never came (that call failed or was stopped): asked for here.
    const left = [...seen].filter((k) => !this.groups.has(k) && !this.absent.has(k));
    if (left.length) await this.fetchGroups(left.map((k) => [Math.floor(k / 0x1000000), k % 0x1000000] as const), signal);
  }

  private async fetchAll(todo: GroupRef[], signal?: AbortSignal): Promise<void> {
    await this.fetchFrom(this.cacheId, todo, false, signal);
    // Groups this build doesn't have: the newer builds, nearest first.
    for (const id of this.fallbackIds) {
      const missing = todo.filter(([i, g]) => this.absent.has(key(i, g)));
      if (!missing.length) break;
      await this.fetchFrom(id, missing, true, signal);
    }
  }

  /** Fetches `refs` from one build. `again`: they already landed absent; only a find counts. */
  private async fetchFrom(cacheId: number, refs: GroupRef[], again: boolean, signal?: AbortSignal): Promise<void> {
    if (this.batchSize === 0) {
      await this.pool(refs, this.concurrency, (ref) => this.fetchOne(ref, cacheId, again, signal));
      return;
    }
    // Rounds of batches: what a round leaves out (a full response, or a request that failed after
    // its retries) goes again; a round that lands nothing falls back to one request per group.
    let left = refs;
    while (left.length) {
      const before = this.answered;
      const rest: GroupRef[] = [];
      const batches = planBatches(left, cacheId, this.baseUrl, this.batchSize);
      await this.pool(batches, this.batchConcurrency, async (b) => {
        rest.push(...(await this.fetchBatch(b, cacheId, again, signal)));
      });
      if (rest.length && this.answered === before) {
        await this.pool(rest, this.concurrency, (ref) => this.fetchOne(ref, cacheId, again, signal));
        return;
      }
      left = rest;
    }
  }

  /** Answers received (found or absent), fallbacks included: whether a round got anywhere. */
  private answered = 0;

  private landed(index: number, group: number, data: Int8Array | null, again = false): void {
    const k = key(index, group);
    this.answered++;
    if (again) {
      // Found in a newer build: no longer absent (it was counted as loaded when it first landed).
      if (data && this.absent.delete(k)) this.groups.set(k, data);
      return;
    }
    if (this.groups.has(k) || this.absent.has(k)) return;
    if (data) this.groups.set(k, data);
    else {
      this.absent.add(k);
      // Map squares (open sea) and font metrics are often simply not there; anything else should be.
      if (index !== 5 && index !== 13) noteProblem('file_missing', `${index}/${group}`);
    }
    this.groupsLoaded++;
  }

  /**
   * Runs one request (`read` reads its body) with retries: each attempt is aborted when no bytes have
   * arrived for `idleMs` (a stalled connection must never stall the load), and a failed or stalled
   * attempt is tried again after a short backoff. Only the page's own abort, a 404, or the last
   * attempt's error get out.
   */
  private async attempt<T>(url: string, signal: AbortSignal | undefined, read: (res: Response, tick: () => void) => Promise<T>): Promise<T | 404> {
    let lastError: unknown;
    for (let attempt = 0; attempt <= this.retries; attempt++) {
      if (attempt > 0) await sleep(this.retryDelayMs * 3 ** (attempt - 1), signal);
      signal?.throwIfAborted();
      const ctl = new AbortController();
      const onAbort = () => ctl.abort(signal?.reason);
      signal?.addEventListener('abort', onAbort);
      let timer: ReturnType<typeof setTimeout> | undefined;
      const tick = () => {
        clearTimeout(timer);
        timer = setTimeout(() => ctl.abort(new Error(`OSRS cache: no data for ${this.idleMs} ms`)), this.idleMs);
      };
      tick();
      try {
        // Racing the abort too, so even a fetch that ignores its signal can't hang the load.
        const run = (async () => {
          const res = await this.fetchImpl(url, { signal: ctl.signal });
          this.requests++;
          tick();
          if (res.status === 404) return 404 as const;
          if (!res.ok) throw new Error(`OSRS cache: HTTP ${res.status}`);
          return read(res, tick);
        })();
        run.catch(() => {}); // settled by the race below; a late rejection is not an error
        return await Promise.race([run, aborted(ctl.signal)]);
      } catch (e) {
        if (signal?.aborted) throw e;
        lastError = e;
      } finally {
        clearTimeout(timer);
        signal?.removeEventListener('abort', onAbort);
      }
    }
    throw lastError;
  }

  private async fetchOne([index, group]: GroupRef, cacheId: number, again: boolean, signal?: AbortSignal): Promise<void> {
    const buf = await this.attempt(groupUrl(index, group, cacheId, this.baseUrl), signal, (res) => res.arrayBuffer());
    if (buf === 404) {
      this.landed(index, group, null, again);
      return;
    }
    this.bytesFetched += buf.byteLength;
    this.landed(index, group, new Int8Array(buf), again);
  }

  /**
   * One batch request (with retries); returns the refs that didn't land (left out of a full
   * response, or the request failed every time), for the next round.
   */
  private async fetchBatch(refs: GroupRef[], cacheId: number, again: boolean, signal?: AbortSignal): Promise<GroupRef[]> {
    const got = new Set<number>();
    try {
      await this.attempt(batchUrl(refs, cacheId, this.baseUrl), signal, async (res, tick) => {
        // A retry reads the whole body again; groups that landed the first time are skipped.
        const decoder = new BatchDecoder(refs.length, (i, data) => {
          if (data === undefined) return;
          got.add(i);
          this.landed(refs[i][0], refs[i][1], data, again);
        });
        const reader = res.body?.getReader();
        if (reader) {
          for (;;) {
            const { done, value } = await reader.read();
            if (done) break;
            tick();
            this.bytesFetched += value.byteLength;
            decoder.push(value);
          }
        } else {
          const buf = new Uint8Array(await res.arrayBuffer());
          this.bytesFetched += buf.byteLength;
          decoder.push(buf);
        }
        decoder.finish();
      });
    } catch (e) {
      if (signal?.aborted) throw e;
    }
    return refs.filter((_, i) => !got.has(i));
  }

  private async pool<T>(items: T[], concurrency: number, run: (item: T) => Promise<void>): Promise<void> {
    let next = 0;
    const worker = async () => {
      while (next < items.length) await run(items[next++]);
    };
    await Promise.all(Array.from({ length: Math.min(concurrency, items.length) }, worker));
  }
}

function sleep(ms: number, signal?: AbortSignal): Promise<void> {
  return new Promise((resolve, reject) => {
    const t = setTimeout(() => {
      signal?.removeEventListener('abort', stop);
      resolve();
    }, ms);
    const stop = () => {
      clearTimeout(t);
      reject(signal?.reason);
    };
    signal?.addEventListener('abort', stop, { once: true });
  });
}

/** A promise that rejects when `signal` aborts (and never settles otherwise). */
function aborted(signal: AbortSignal): Promise<never> {
  return new Promise((_, reject) => {
    if (signal.aborted) reject(signal.reason);
    else
      signal.addEventListener('abort', () => reject(signal.reason), {
        once: true,
      });
  });
}
