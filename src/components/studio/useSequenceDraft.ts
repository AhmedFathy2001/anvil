'use client';

import { useCallback, useSyncExternalStore } from 'react';

import { DEFAULT_ASPECT, parseSequence, type SequenceDraft } from '@/lib/studio/sequence';

/** The sequence being built, kept in this browser so you can add clips from several replay pages. */
export interface DraftState extends SequenceDraft {
  /** The saved copy it was loaded from or saved as (null: not saved yet). */
  savedId: number | null;
  /**
   * A version of this recording (lib/recordingAccess): saved on top of it through its versions route,
   * by its owner or one of their mods, never over the recording itself. Absent: an ordinary sequence.
   */
  sessionId?: number | null;
}

const KEY = 'anvil:studio:sequence:v1';
export const EMPTY_DRAFT: DraftState = { title: '', aspect: DEFAULT_ASPECT, segments: [], savedId: null };

function read(): DraftState {
  try {
    const raw = JSON.parse(localStorage.getItem(KEY) ?? 'null') as (Partial<DraftState> & { segments?: unknown }) | null;
    if (!raw || !Array.isArray(raw.segments) || !raw.segments.length) return { ...EMPTY_DRAFT, title: typeof raw?.title === 'string' ? raw.title : '' };
    const p = parseSequence(raw);
    if (!p.ok) return EMPTY_DRAFT;
    return { ...p.draft, savedId: typeof raw.savedId === 'number' ? raw.savedId : null, sessionId: typeof raw.sessionId === 'number' ? raw.sessionId : null };
  } catch {
    return EMPTY_DRAFT;
  }
}

// One snapshot per page, read once and replaced on every write (or another tab's).
let snapshot: DraftState | null = null;
const subs = new Set<() => void>();

function current(): DraftState {
  snapshot ??= read();
  return snapshot;
}

function subscribe(cb: () => void): () => void {
  subs.add(cb);
  // Another tab (another replay page) changed it.
  const onStorage = (e: StorageEvent) => {
    if (e.key !== KEY) return;
    snapshot = read();
    cb();
  };
  window.addEventListener('storage', onStorage);
  return () => {
    subs.delete(cb);
    window.removeEventListener('storage', onStorage);
  };
}

function write(v: DraftState): void {
  snapshot = v;
  try {
    localStorage.setItem(KEY, JSON.stringify(v));
  } catch {
    // Private mode or full: the draft lives for this page only.
  }
  subs.forEach((cb) => cb());
}

export function useSequenceDraft(): [DraftState, (next: DraftState | ((d: DraftState) => DraftState)) => void] {
  const draft = useSyncExternalStore(subscribe, current, () => EMPTY_DRAFT);
  const set = useCallback((next: DraftState | ((d: DraftState) => DraftState)) => write(typeof next === 'function' ? next(current()) : next), []);
  return [draft, set];
}
