/**
 * Recorded session tape in the object store (drizzle/0357). A chunk's gzipped replay JSON lives in the
 * PRIVATE clips bucket (lib/storage clipsBucket: no public domain, never under the media base Bunny
 * serves) at lib/replaySessionRules tapeKey; Postgres keeps only the chunk's row (seq, span, ticks,
 * bytes, moments, data_key). Rows from before the switch still hold their bytes in `data` until
 * scripts/replay-tape-to-r2.mjs moves them: every reader goes through tapeBytes, which takes either.
 *
 * No private bucket (production without S3_CLIPS_BUCKET): tapeStore is null and chunks stay in
 * `data` as before. Only ever read after the owner check (lib/replaySession).
 */
import { and, eq, inArray, isNotNull } from 'drizzle-orm';

import type { db } from '@/db';
import { replaySessionChunks, replaySessions } from '@/db/schema';
import { log } from '@/lib/logger';
import { clipsBucket, delKeys, getObject, put } from '@/lib/storage';

export interface TapeStore {
  put(key: string, gz: Buffer): Promise<void>;
  /** Null when there is no such object. Throws when the store can't be reached. */
  get(key: string): Promise<Buffer | null>;
  /** Best effort. */
  del(keys: string[]): Promise<void>;
}

let override: TapeStore | null | undefined;

/** Tests swap the store (null: none configured); undefined puts the real one back. */
export function setTapeStoreForTests(store: TapeStore | null | undefined): void {
  override = store;
}

/** The private bucket's tape store, or null when there is none. */
export function tapeStore(): TapeStore | null {
  if (override !== undefined) return override;
  const bucket = clipsBucket();
  if (!bucket) return null;
  return {
    put: async (key, gz) => {
      await put(key, gz, 'application/octet-stream', { bucket, timeoutMs: 20_000, cacheControl: 'private, no-store' });
    },
    get: async (key) => (await getObject(key, { bucket, timeoutMs: 10_000 }))?.bytes ?? null,
    del: (keys) => delKeys(keys, bucket),
  };
}

export type TapeRow = { data: Buffer | null; dataKey: string | null };

/** One chunk's stored bytes: from the bucket when the row has a key, else the row's own `data`. */
export async function tapeBytes(row: TapeRow, store: TapeStore | null = tapeStore()): Promise<Buffer | null> {
  if (!row.dataKey) return row.data ?? null;
  if (!store) {
    log.warn('replay-tape.no-store', { key: row.dataKey });
    return null;
  }
  return store.get(row.dataKey);
}

/** Many chunks' bytes, in the rows' order, a few fetched at once. */
export async function tapeBytesAll(rows: readonly TapeRow[], concurrency = 6): Promise<(Buffer | null)[]> {
  const store = tapeStore();
  const out: (Buffer | null)[] = new Array(rows.length).fill(null);
  let next = 0;
  const worker = async () => {
    while (next < rows.length) {
      const i = next++;
      out[i] = await tapeBytes(rows[i], store);
    }
  };
  await Promise.all(Array.from({ length: Math.min(concurrency, rows.length) }, worker));
  return out;
}

/** Deletes chunk objects once their rows are gone (after the commit). Best effort: a failure is logged. */
export async function deleteTape(keys: readonly (string | null | undefined)[]): Promise<void> {
  const list = [...new Set(keys.filter((k): k is string => !!k))];
  if (list.length === 0) return;
  const store = tapeStore();
  if (!store) {
    log.warn('replay-tape.delete-no-store', { objects: list.length });
    return;
  }
  try {
    await store.del(list);
  } catch (err) {
    log.warn('replay-tape.delete-fail', { objects: list.length }, err);
  }
}

/**
 * The tape keys of every session recorded on these characters. Read BEFORE an account row is deleted
 * (lib/mergeSeats, lib/characterRename): its sessions go by ON DELETE CASCADE, which can't reach the
 * bucket, so the caller passes these to deleteTape once the delete is done.
 */
export async function tapeKeysOfAccounts(q: Pick<typeof db, 'select'>, accountIds: number[]): Promise<string[]> {
  if (accountIds.length === 0) return [];
  const rows = await q
    .select({ k: replaySessionChunks.dataKey })
    .from(replaySessionChunks)
    .innerJoin(replaySessions, eq(replaySessions.id, replaySessionChunks.sessionId))
    .where(and(inArray(replaySessions.accountId, accountIds), isNotNull(replaySessionChunks.dataKey)));
  return rows.map((r) => r.k).filter((k): k is string => !!k);
}
