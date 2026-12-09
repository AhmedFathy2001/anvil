'use client';

import { useCallback, useEffect, useRef, useState } from 'react';

const LIMIT = 100;
/** Changes closer together than this (a drag, typing) go back as one step. */
const SETTLE_MS = 400;

interface Stacks<T> {
  past: T[];
  future: T[];
  /** The last settled edit (what the next step is measured from). */
  settled: T;
}

/**
 * Undo and redo over a small edit state. Each settled change is a step; `apply` puts a snapshot back
 * (setting every piece of state the snapshot holds). Compared by value, so a re-render with the same
 * edit is not a step.
 */
export function useEditHistory<T>(value: T, apply: (v: T) => void): { undo: () => void; redo: () => void; reset: (v: T) => void; canUndo: boolean; canRedo: boolean } {
  const [stacks, setStacks] = useState<Stacks<T>>(() => ({ past: [], future: [], settled: value }));
  const current = useRef(value);
  const applyRef = useRef(apply);
  const stacksRef = useRef(stacks);
  const key = JSON.stringify(value);
  const settledKey = JSON.stringify(stacks.settled);

  useEffect(() => {
    current.current = value;
    applyRef.current = apply;
    stacksRef.current = stacks;
  });

  // A new edit settles into a step once it stops changing.
  useEffect(() => {
    if (key === settledKey) return;
    const t = window.setTimeout(() => {
      setStacks((s) => ({ past: [...s.past, s.settled].slice(-LIMIT), future: [], settled: current.current }));
    }, SETTLE_MS);
    return () => window.clearTimeout(t);
  }, [key, settledKey]);

  const go = useCallback((dir: 'undo' | 'redo') => {
    const s = stacksRef.current;
    const now = current.current;
    // A change still settling counts as a step of its own.
    const pending = JSON.stringify(s.settled) !== JSON.stringify(now);
    const past = pending ? [...s.past, s.settled] : [...s.past];
    const future = pending ? [] : [...s.future];
    const from = dir === 'undo' ? past : future;
    const to = dir === 'undo' ? future : past;
    const next = from.pop();
    if (next === undefined) return;
    to.push(now);
    const after = { past, future, settled: next };
    stacksRef.current = after;
    setStacks(after);
    applyRef.current(next);
  }, []);

  const undo = useCallback(() => go('undo'), [go]);
  const redo = useCallback(() => go('redo'), [go]);
  /** Starts over from `v` (a newly loaded replay): nothing to undo. */
  const reset = useCallback((v: T) => {
    const after = { past: [], future: [], settled: v };
    stacksRef.current = after;
    setStacks(after);
  }, []);
  const pending = key !== settledKey;
  return { undo, redo, reset, canUndo: stacks.past.length > 0 || pending, canRedo: stacks.future.length > 0 && !pending };
}
