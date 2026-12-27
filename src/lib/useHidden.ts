'use client';

import { useCallback, useSyncExternalStore } from 'react';

const listeners = new Set<() => void>();
const memory = new Map<string, boolean>();

/**
 * Whether this person put something on the page away, remembered in their browser under `key` (one per
 * event). With no storage it still holds until the page is left.
 */
export function useHidden(key: string): [boolean, (hidden: boolean) => void] {
  const hidden = useSyncExternalStore(
    useCallback((cb: () => void) => {
      listeners.add(cb);
      return () => { listeners.delete(cb); };
    }, []),
    () => {
      const held = memory.get(key);
      if (held !== undefined) return held;
      try {
        return localStorage.getItem(key) === '1';
      } catch {
        return false;
      }
    },
    () => false,
  );
  const set = useCallback((v: boolean) => {
    memory.set(key, v);
    try {
      if (v) localStorage.setItem(key, '1');
      else localStorage.removeItem(key);
    } catch { /* private window: memory holds it */ }
    listeners.forEach((l) => l());
  }, [key]);
  return [hidden, set];
}
