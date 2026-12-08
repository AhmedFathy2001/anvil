// Run: npx tsx --test tests/replay3d-batch.test.ts (pure: no database, no cache on disk).
import { test } from 'node:test';
import assert from 'node:assert/strict';

import {
  BATCH_MAX_GROUPS,
  BatchDecoder,
  batchUrl,
  encodeBatchBody,
  encodeRanges,
  parseBatchPath,
  planBatches,
  type BatchRef,
} from '../src/lib/replay3d/cacheBatch.ts';
import { FlatStore } from '../src/lib/replay3d/flatStore.ts';

const ROUTE = '/api/osrs-cache';
const segsOf = (url: string) => url.slice(ROUTE.length + 1).split('/');

test('batch: ranges are canonical and the URL is sorted, deduplicated and ends in .bin', () => {
  assert.equal(encodeRanges([7, 1, 2, 3, 3, 9, 10]), '1-3,7,9-10');
  const a = batchUrl(
    [
      [7, 5],
      [2, 10],
      [7, 4],
      [2, 11],
      [7, 5],
    ],
    2778,
    ROUTE,
  );
  const b = batchUrl(
    [
      [7, 4],
      [7, 5],
      [2, 11],
      [2, 10],
    ],
    2778,
    ROUTE,
  );
  assert.equal(a, '/api/osrs-cache/2778/batch/2:10-11/7:4-5.bin');
  assert.equal(a, b);
});

test('batch: the parser reads back what the encoder wrote, and nothing else', () => {
  const refs: BatchRef[] = [
    [2, 10],
    [2, 11],
    [5, 1],
    [7, 3],
    [7, 9],
  ];
  assert.deepEqual(parseBatchPath(segsOf(batchUrl(refs, 2778, ROUTE))), {
    cacheId: 2778,
    refs,
  });
  const bad = [
    '2778/batch/7:1-3.dat',
    '2778/batch/7:1-3',
    '2778/batch/7:1,2,3.bin', // not maximal ranges
    '2778/batch/7:3,1.bin', // not ascending
    '2778/batch/7:1-1.bin',
    '2778/batch/7:3-1.bin',
    '2778/batch/7:01.bin',
    '2778/batch/7:1/2:1.bin', // indexes not ascending
    '2778/batch/7:1/7:2.bin', // index twice
    '2778/batch/3:1.bin', // index not served
    '2778/batch/7:-1.bin',
    '2778/batch/7:1%2C2.bin',
    '2778/batch/..%2F7:1.bin',
    '2778/batch/.bin',
    '2778/other/7:1.bin',
    `2778/batch/7:0-${BATCH_MAX_GROUPS}.bin`, // one too many
    '2778/batch/7:0-4294967295.bin',
  ];
  for (const p of bad) assert.equal(parseBatchPath(p.split('/')), null, p);
  assert.equal(parseBatchPath(`2778/batch/7:0-${BATCH_MAX_GROUPS - 1}.bin`.split('/'))?.refs.length, BATCH_MAX_GROUPS);
});

test('batch: planning caps groups and path length, deterministically', () => {
  const refs: BatchRef[] = [];
  for (let g = 0; g < 900; g++) refs.push([7, g * 3]);
  const batches = planBatches(refs, 2778, ROUTE, 400, 3500);
  assert.equal(batches.flat().length, 900);
  for (const b of batches) {
    assert.ok(b.length <= 400);
    assert.ok(batchUrl(b, 2778, ROUTE).length <= 3500, String(batchUrl(b, 2778, ROUTE).length));
  }
  assert.deepEqual(planBatches([...refs].reverse(), 2778, ROUTE, 400, 3500), batches);
});

test('batch: body round-trips through the streaming decoder, any chunking', () => {
  const parts = [new Uint8Array([1, 2, 3]), null, undefined, new Uint8Array(0), new Uint8Array([9])];
  const body = encodeBatchBody(parts);
  for (const size of [1, 2, 3, 5, 7, body.length]) {
    const out: (number[] | null | undefined)[] = [];
    const d = new BatchDecoder(parts.length, (i, data) => (out[i] = data ? [...data] : data));
    for (let at = 0; at < body.length; at += size) d.push(body.slice(at, at + size));
    d.finish();
    assert.deepEqual(out, [[1, 2, 3], null, undefined, [], [9]]);
  }
  const d = new BatchDecoder(5, () => {});
  d.push(body.slice(0, body.length - 1));
  assert.throws(() => d.finish());
  assert.throws(() => new BatchDecoder(4, () => {}).push(body));
});

/** A fake route: answers batch URLs from `files` the way the real one does. */
function fakeServer(files: Map<string, Uint8Array>, hook?: (url: string, n: number) => Response | Promise<Response> | undefined) {
  const asked: string[] = [];
  const fetchImpl = (async (url: string, init?: RequestInit) => {
    asked.push(url);
    const hooked = hook?.(url, asked.length);
    if (hooked) {
      // A hanging fetch that still honours its signal, as a real one does.
      return await new Promise<Response>((resolve, reject) => {
        init?.signal?.addEventListener('abort', () => reject(init.signal?.reason));
        Promise.resolve(hooked).then(resolve, reject);
      });
    }
    const req = parseBatchPath(segsOf(url));
    if (req) return new Response(encodeBatchBody(req.refs.map(([i, g]) => files.get(`${i}/${g}`) ?? null)) as Uint8Array<ArrayBuffer>);
    const single = /\/(\d+)\/(\d+)\.dat$/.exec(url);
    const f = single && files.get(`${single[1]}/${single[2]}`);
    return f ? new Response(f as Uint8Array<ArrayBuffer>) : new Response('', { status: 404 });
  }) as unknown as typeof fetch;
  return { asked, fetchImpl };
}

test('flat store: a phase is one batch request; absent groups read empty', async () => {
  const files = new Map<string, Uint8Array>();
  for (let g = 0; g < 300; g++) files.set(`7/${g}`, new Uint8Array([g & 255]));
  const { asked, fetchImpl } = fakeServer(files);
  const store = new FlatStore({ fetchImpl });
  const refs: BatchRef[] = Array.from({ length: 300 }, (_, g) => [7, g] as const);
  await store.fetchGroups([...refs, [5, 42]]);
  assert.equal(asked.length, 1);
  assert.equal(store.requests, 1);
  assert.equal(store.groupsLoaded, 301);
  assert.equal(store.groupsPlanned, 301);
  assert.deepEqual([...store.read(7, 299)], [299 & 255]);
  assert.equal(store.read(5, 42).length, 0);
  await store.fetchGroups(refs);
  assert.equal(asked.length, 1);
});

test('flat store: a request that hangs once and one that fails once still load everything', async () => {
  const files = new Map<string, Uint8Array>();
  for (let g = 0; g < 50; g++) files.set(`7/${g}`, new Uint8Array([g]));
  const { asked, fetchImpl } = fakeServer(files, (_, n) => {
    if (n === 1) return new Promise<Response>(() => {}); // hangs forever
    if (n === 2) return new Response('busy', { status: 503 });
    return undefined;
  });
  const store = new FlatStore({ fetchImpl, idleMs: 50, retryDelayMs: 5 });
  await store.fetchGroups(Array.from({ length: 50 }, (_, g) => [7, g] as const));
  assert.equal(asked.length, 3);
  assert.equal(store.groupsLoaded, 50);
  assert.deepEqual([...store.read(7, 49)], [49]);
});

test('flat store: a server without the batch route falls back to single groups', async () => {
  const files = new Map<string, Uint8Array>([
    ['7/1', new Uint8Array([1])],
    ['7/2', new Uint8Array([2])],
  ]);
  const { asked, fetchImpl } = fakeServer(files, (url) => (url.endsWith('.bin') ? new Response('', { status: 404 }) : undefined));
  const store = new FlatStore({ fetchImpl });
  await store.fetchGroups([
    [7, 1],
    [7, 2],
    [7, 3],
  ]);
  assert.equal(asked.length, 4);
  assert.deepEqual([...store.read(7, 2)], [2]);
  assert.equal(store.read(7, 3).length, 0);
});

test('flat store: gives up with an error, never a silent stall, when every attempt fails', async () => {
  const { fetchImpl } = fakeServer(new Map(), () => new Response('down', { status: 502 }));
  const store = new FlatStore({ fetchImpl, retries: 2, retryDelayMs: 1 });
  await assert.rejects(store.fetchGroups([[7, 1]]));
});

test('flat store: the page abort stops the load at once', async () => {
  const { fetchImpl } = fakeServer(new Map(), () => new Promise<Response>(() => {}));
  const store = new FlatStore({ fetchImpl });
  const ctl = new AbortController();
  const p = store.fetchGroups([[7, 1]], ctl.signal);
  ctl.abort(new Error('left the page'));
  await assert.rejects(p, /left the page/);
});
