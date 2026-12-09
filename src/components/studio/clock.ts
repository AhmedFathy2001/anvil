'use client';

import { useSyncExternalStore } from 'react';

/**
 * The playhead as a tiny store: the playback reports every drawn frame, and only the few pieces that
 * show the time (the playhead, the readout) re-render, not the whole studio.
 */
export interface Clock {
  get(): number;
  set(ms: number): void;
  subscribe(cb: () => void): () => void;
}

export function makeClock(): Clock {
  let now = 0;
  const subs = new Set<() => void>();
  return {
    get: () => now,
    set(ms) {
      if (Math.abs(ms - now) < 0.5) return;
      now = ms;
      subs.forEach((cb) => cb());
    },
    subscribe(cb) {
      subs.add(cb);
      return () => subs.delete(cb);
    },
  };
}

export function useClock(clock: Clock): number {
  return useSyncExternalStore(clock.subscribe, clock.get, () => 0);
}

/** m:ss.t */
export function formatClock(ms: number): string {
  const s = Math.max(0, ms) / 1000;
  const m = Math.floor(s / 60);
  const rest = s - m * 60;
  return `${m}:${rest.toFixed(1).padStart(4, '0')}`;
}
