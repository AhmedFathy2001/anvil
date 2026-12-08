/**
 * Many cache groups in one request: the address and the length-prefixed body the batch route
 * (app/api/osrs-cache/[...path]) answers and FlatStore reads. A replay needs several hundred groups;
 * fetched one by one that is several hundred round trips, so the store asks for each phase's groups
 * in a few batches instead.
 *
 * Address: `/api/osrs-cache/<cacheId>/batch/<index>:<ranges>/<index>:<ranges>....bin`, indexes
 * strictly ascending, each `<ranges>` a comma list of `g` or `a-b` (a < b), ascending and not
 * touching. There is exactly one way to write any set of groups, so the same set is always the same
 * URL and a CDN can cache it; the route refuses any other spelling. The list is in the path (not a
 * query string) and the path ends in `.bin`, one of the extensions Cloudflare caches by default
 * (`.dat` is not), so the edge caches batches without a cache rule.
 *
 * Body (big-endian): uint32 group count, then per group in address order an int32 and its bytes:
 *   n >= 0   the group's n bytes follow
 *   -1       not in this cache (the single-file route's 404)
 *   -2       left out because the response reached its size cap: ask again
 *
 * Pure: no fs, no fetch, so tests import it freely.
 */
import { SERVED_INDEXES } from './cachePaths';

/** Most groups one batch may name. */
export const BATCH_MAX_GROUPS = 1024;
/** Longest batch path the client writes (well under common proxy and CDN URL limits). */
export const BATCH_MAX_PATH = 3500;
/** The route stops adding groups past this many body bytes and marks the rest -2. */
export const BATCH_MAX_BYTES = 16 * 1024 * 1024;

/** Batch paths end in this (see the address above). */
export const BATCH_EXT = '.bin';

export const BATCH_ABSENT = -1;
export const BATCH_OMITTED = -2;

export type BatchRef = readonly [index: number, group: number];

const NUM = '(0|[1-9][0-9]{0,8})';
const SEGMENT_RE = new RegExp(`^${NUM}:(${NUM}(-${NUM})?(,${NUM}(-${NUM})?)*)$`);
const MAX_GROUP = 0x7fffffff;

/** Groups (deduplicated, sorted) as the canonical ranges list: [1,2,3,7] -> "1-3,7". */
export function encodeRanges(groups: Iterable<number>): string {
  const sorted = [...new Set(groups)].sort((a, b) => a - b);
  const parts: string[] = [];
  for (let i = 0; i < sorted.length; ) {
    let j = i;
    while (j + 1 < sorted.length && sorted[j + 1] === sorted[j] + 1) j++;
    parts.push(j > i ? `${sorted[i]}-${sorted[j]}` : String(sorted[i]));
    i = j + 1;
  }
  return parts.join(',');
}

/** Refs sorted by index then group, deduplicated: the order a batch body answers in. */
export function sortRefs(refs: Iterable<BatchRef>): BatchRef[] {
  const seen = new Set<number>();
  const out: BatchRef[] = [];
  for (const [i, g] of refs) {
    const k = i * 0x100000000 + g;
    if (seen.has(k)) continue;
    seen.add(k);
    out.push([i, g]);
  }
  return out.sort((a, b) => a[0] - b[0] || a[1] - b[1]);
}

/** The path segments after `<cacheId>/batch/` for a set of refs (sorted and deduplicated here). */
export function batchSegments(refs: Iterable<BatchRef>): string[] {
  const byIndex = new Map<number, number[]>();
  for (const [i, g] of sortRefs(refs)) {
    const list = byIndex.get(i);
    if (list) list.push(g);
    else byIndex.set(i, [g]);
  }
  return [...byIndex].map(([i, gs]) => `${i}:${encodeRanges(gs)}`);
}

export function batchUrl(refs: Iterable<BatchRef>, cacheId: number, base: string): string {
  return `${base}/${cacheId}/batch/${batchSegments(refs).join('/')}${BATCH_EXT}`;
}

/**
 * Splits refs into batches the route accepts: each at most `maxGroups` groups and a path of at most
 * `maxPath` characters. Batches come out in sorted order, so a given set always splits the same way.
 */
export function planBatches(refs: Iterable<BatchRef>, cacheId: number, base: string, maxGroups = BATCH_MAX_GROUPS, maxPath = BATCH_MAX_PATH): BatchRef[][] {
  const sorted = sortRefs(refs);
  const out: BatchRef[][] = [];
  let cur: BatchRef[] = [];
  // Path length grows by at most the group's digits plus a separator, plus a new `/<index>:` segment.
  const head = `${base}/${cacheId}/batch`.length + BATCH_EXT.length;
  let len = head;
  for (const ref of sorted) {
    const add = String(ref[1]).length + 1 + (cur.length === 0 || cur[cur.length - 1][0] !== ref[0] ? String(ref[0]).length + 2 : 0);
    if (cur.length && (cur.length >= maxGroups || len + add > maxPath)) {
      out.push(cur);
      cur = [];
      len = head;
      // The first group of a fresh batch always opens a segment.
      len += String(ref[1]).length + 1 + String(ref[0]).length + 2;
    } else len += add;
    cur.push(ref);
  }
  if (cur.length) out.push(cur);
  return out;
}

export type CacheBatchRequest = { cacheId: number; refs: BatchRef[] };

/**
 * The batch route's path segments after /api/osrs-cache/, read strictly: `<cacheId>/batch/<seg>...`
 * written exactly as batchSegments writes it (so only canonical URLs are answered), only served
 * indexes, at most BATCH_MAX_GROUPS groups. Anything else is null.
 */
export function parseBatchPath(segments: readonly string[]): CacheBatchRequest | null {
  if (segments.length < 3 || segments[1] !== 'batch') return null;
  const last = segments[segments.length - 1];
  if (!last.endsWith(BATCH_EXT)) return null;
  segments = [...segments.slice(0, -1), last.slice(0, -BATCH_EXT.length)];
  if (!new RegExp(`^${NUM}$`).test(segments[0])) return null;
  const cacheId = Number(segments[0]);
  const refs: BatchRef[] = [];
  let lastIndex = -1;
  for (const seg of segments.slice(2)) {
    if (seg.length > BATCH_MAX_PATH) return null;
    const m = SEGMENT_RE.exec(seg);
    if (!m) return null;
    const index = Number(m[1]);
    if (index <= lastIndex || !SERVED_INDEXES.includes(index)) return null;
    lastIndex = index;
    const groups: number[] = [];
    for (const part of m[2].split(',')) {
      const [a, b] = part.split('-').map(Number);
      if (a > MAX_GROUP || (b !== undefined && b > MAX_GROUP)) return null;
      const end = b ?? a;
      if (end - a + 1 + refs.length + groups.length > BATCH_MAX_GROUPS) return null;
      for (let g = a; g <= end; g++) groups.push(g);
    }
    // Canonical spelling only: ascending, ranges maximal, no a-a.
    if (encodeRanges(groups) !== m[2]) return null;
    for (const g of groups) refs.push([index, g]);
  }
  return { cacheId, refs };
}

/** Builds a batch body: `parts[i]` is ref i's bytes, null (absent) or undefined (left out). */
export function encodeBatchBody(parts: readonly (Uint8Array | null | undefined)[]): Uint8Array {
  let size = 4;
  for (const p of parts) size += 4 + (p ? p.length : 0);
  const out = new Uint8Array(size);
  const view = new DataView(out.buffer);
  view.setUint32(0, parts.length);
  let at = 4;
  for (const p of parts) {
    view.setInt32(at, p ? p.length : p === null ? BATCH_ABSENT : BATCH_OMITTED);
    at += 4;
    if (p) {
      out.set(p, at);
      at += p.length;
    }
  }
  return out;
}

export type BatchRecord = { i: number; data: Int8Array | null | undefined };

/**
 * Reads a batch body as it streams in: feed it chunks, it calls `onRecord(i, data)` for each group
 * as soon as that group's bytes are all there (data null = absent, undefined = left out), so a
 * loading readout can count groups while one large response downloads. `finish()` throws unless
 * exactly the announced count arrived.
 */
export class BatchDecoder {
  private buf = new Uint8Array(0);
  private count = -1;
  private seen = 0;

  constructor(
    private readonly expected: number,
    private readonly onRecord: (i: number, data: Int8Array | null | undefined) => void,
  ) {}

  push(chunk: Uint8Array): void {
    if (this.buf.length) {
      const joined = new Uint8Array(this.buf.length + chunk.length);
      joined.set(this.buf);
      joined.set(chunk, this.buf.length);
      chunk = joined;
    }
    const view = new DataView(chunk.buffer, chunk.byteOffset, chunk.byteLength);
    let at = 0;
    if (this.count < 0) {
      if (chunk.length < 4) {
        this.buf = chunk.slice();
        return;
      }
      this.count = view.getUint32(0);
      if (this.count !== this.expected) throw new Error(`OSRS cache batch: ${this.count} groups, asked for ${this.expected}`);
      at = 4;
    }
    while (this.seen < this.count && chunk.length - at >= 4) {
      const n = view.getInt32(at);
      if (n < BATCH_OMITTED) throw new Error(`OSRS cache batch: bad length ${n}`);
      if (n >= 0 && chunk.length - at - 4 < n) break;
      at += 4;
      if (n >= 0) {
        this.onRecord(this.seen++, new Int8Array(chunk.slice(at, at + n).buffer));
        at += n;
      } else this.onRecord(this.seen++, n === BATCH_ABSENT ? null : undefined);
    }
    if (this.seen === this.count && at < chunk.length) throw new Error('OSRS cache batch: trailing bytes');
    this.buf = at < chunk.length ? chunk.slice(at) : new Uint8Array(0);
  }

  finish(): void {
    if (this.count < 0 || this.seen !== this.count || this.buf.length) throw new Error('OSRS cache batch: truncated body');
  }
}
