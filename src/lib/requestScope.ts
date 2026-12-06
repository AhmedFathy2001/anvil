import { AsyncLocalStorage } from 'node:async_hooks';
import { cache } from 'react';

/**
 * Per-request memo for route handlers.
 *
 * React's `cache()` only memoizes during a server render. In a route handler it calls straight
 * through, so one plugin request re-read the same token, person, clan and plan trial two to five
 * times: about 40 queries per request under load (load test 2026-12-06). A route wrapped in
 * `withRequestScope` gets a store for the life of the request, including the work it calls in-process
 * (rules builds a config Request and runs that route), and `scopedCache` functions memoize in it.
 * Outside a scope they fall back to React's `cache()`, so pages behave as before.
 *
 * Only reads go through `scopedCache`. A write that changes one of their answers mid-request (a play
 * that claims a character, a person created or merged) calls `forgetRequestScope()`.
 */
type Store = Map<string, Promise<unknown>>;
const als = new AsyncLocalStorage<Store>();

export function withRequestScope<A extends unknown[], R>(handler: (...args: A) => Promise<R>): (...args: A) => Promise<R> {
  return (...args: A) => (als.getStore() ? handler(...args) : als.run(new Map(), () => handler(...args)));
}

export function scopedCache<A extends unknown[], R>(name: string, fn: (...args: A) => Promise<R>): (...args: A) => Promise<R> {
  const rendered = cache(fn);
  return (...args: A) => {
    const store = als.getStore();
    if (!store) return rendered(...args);
    const key = `${name}\u0000${JSON.stringify(args)}`;
    let p = store.get(key) as Promise<R> | undefined;
    if (!p) {
      p = fn(...args);
      store.set(key, p);
      // A failure is not remembered: the next call tries again.
      p.catch(() => {
        if (store.get(key) === p) store.delete(key);
      });
    }
    return p;
  };
}

/** Drop everything this request has memoized: call after a write that changes who or where someone is. */
export function forgetRequestScope(): void {
  als.getStore()?.clear();
}
