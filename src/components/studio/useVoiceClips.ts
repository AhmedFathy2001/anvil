'use client';

import { useCallback, useEffect, useMemo, useRef, useState } from 'react';

import { newEffectId } from '@/lib/studio/effects';
import { fitVoice, VOICE_CLIP_MAX_MS, VOICE_TOTAL_BYTES, voiceFits, type VoiceClip } from '@/lib/studio/voice';

/** The video's voice clips and their recordings, kept in this browser's IndexedDB (never uploaded). */
const DB = 'anvil-studio';
const STORE = 'voice';

interface Row {
  clip: VoiceClip;
  blob: Blob;
}

function openDb(): Promise<IDBDatabase | null> {
  return new Promise((resolve) => {
    if (typeof indexedDB === 'undefined') return resolve(null);
    const req = indexedDB.open(DB, 1);
    req.onupgradeneeded = () => req.result.createObjectStore(STORE);
    req.onsuccess = () => resolve(req.result);
    req.onerror = () => resolve(null);
  });
}

async function tx<T>(mode: IDBTransactionMode, run: (s: IDBObjectStore) => IDBRequest<T> | void): Promise<T | undefined> {
  const db = await openDb();
  if (!db) return undefined;
  return new Promise((resolve) => {
    const t = db.transaction(STORE, mode);
    const r = run(t.objectStore(STORE));
    t.oncomplete = () => {
      resolve(r ? r.result : undefined);
      db.close();
    };
    t.onerror = t.onabort = () => {
      resolve(undefined);
      db.close();
    };
  });
}

/** A recording's length, ms (decoded once; null when the browser can't read it). */
export async function audioLength(blob: Blob): Promise<number | null> {
  try {
    const ctx = new OfflineAudioContext(1, 1, 48000);
    const buf = await ctx.decodeAudioData(await blob.arrayBuffer());
    return buf.duration * 1000;
  } catch {
    return null;
  }
}

export interface VoiceClips {
  clips: VoiceClip[];
  blobs: ReadonlyMap<string, Blob>;
  bytes: number;
  /** Adds a recording at video ms `at`; returns an error to show, or null. */
  add: (blob: Blob, name: string, at: number) => Promise<string | null>;
  update: (id: string, patch: Partial<VoiceClip>) => void;
  remove: (id: string) => void;
  clear: () => void;
}

export function useVoiceClips(): VoiceClips {
  const [rows, setRows] = useState<Row[]>([]);
  const rowsRef = useRef(rows);
  useEffect(() => {
    rowsRef.current = rows;
  });

  useEffect(() => {
    let gone = false;
    void tx<Row[]>('readonly', (s) => s.getAll() as IDBRequest<Row[]>).then((all) => {
      if (!gone && all) setRows(all.filter((r) => r?.clip && r.blob instanceof Blob).map((r) => ({ ...r, clip: fitVoice(r.clip) })).sort((a, b) => a.clip.at - b.clip.at));
    });
    return () => {
      gone = true;
    };
  }, []);

  const bytes = rows.reduce((a, r) => a + r.blob.size, 0);

  const add = useCallback(async (blob: Blob, name: string, at: number) => {
    const kept = rowsRef.current;
    if (!voiceFits(kept.reduce((a, r) => a + r.blob.size, 0), blob.size, kept.length)) return `Voice clips can take up to ${Math.round(VOICE_TOTAL_BYTES / 1024 / 1024)} MB in all`;
    const ms = await audioLength(blob);
    if (ms == null) return 'That file isn’t audio this browser can read';
    if (ms > VOICE_CLIP_MAX_MS + 500) return 'Voice clips can be up to 2 minutes long';
    const clip = fitVoice({ id: newEffectId(), name: name.slice(0, 60) || 'Voice', at, offset: 0, length: ms, duration: ms, volume: 1 });
    const row = { clip, blob };
    await tx('readwrite', (s) => s.put(row, clip.id));
    setRows((r) => [...r, row].sort((a, b) => a.clip.at - b.clip.at));
    return null;
  }, []);

  const update = useCallback((id: string, patch: Partial<VoiceClip>) => {
    setRows((list) =>
      list.map((r) => {
        if (r.clip.id !== id) return r;
        const next = { ...r, clip: fitVoice({ ...r.clip, ...patch, id }) };
        // A put of the same row: harmless if React runs this updater twice.
        void tx('readwrite', (s) => s.put(next, id));
        return next;
      }),
    );
  }, []);

  const remove = useCallback((id: string) => {
    setRows((list) => list.filter((r) => r.clip.id !== id));
    void tx('readwrite', (s) => s.delete(id));
  }, []);

  const clear = useCallback(() => {
    setRows([]);
    void tx('readwrite', (s) => s.clear());
  }, []);

  const blobs = useMemo(() => new Map(rows.map((r) => [r.clip.id, r.blob])), [rows]);
  const clips = useMemo(() => rows.map((r) => r.clip), [rows]);
  return { clips, blobs, bytes, add, update, remove, clear };
}
