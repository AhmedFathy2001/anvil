// Game builds of the split cache (lib/replay3d/cacheVersions): which build a recording is drawn
// with and what it falls back on, which archive caches to fetch, which groups to fetch or share,
// which builds may be removed; the store's fallback chain and the route's builds list. Pure.
import { test } from 'node:test';
import assert from 'node:assert/strict';

import { encodeBatchBody, parseBatchPath } from '../src/lib/replay3d/cacheBatch.ts';
import { type CacheFs, serveCache } from '../src/lib/replay3d/cacheServe.ts';
import {
  buildsInUse,
  buildsToPrune,
  CHAIN_MAX,
  newBuilds,
  parseVersions,
  pickCacheChain,
  planIndex,
  replayStamp,
  withoutVersions,
  withVersion,
  type ArchiveCache,
  type CacheVersions,
} from '../src/lib/replay3d/cacheVersions.ts';
import { FlatStore } from '../src/lib/replay3d/flatStore.ts';
import { trackOfRow } from '../src/lib/replay3d/audio/cues.ts';
import { parseMusicRows } from '../src/lib/replay3d/audio/musicRows.ts';
import { sessionRaidAfter } from '../src/lib/replaySessionRules.ts';

const T = (iso: string) => Date.parse(iso);
const DAY = 86_400_000;

// Three weekly caches of build 242, then two of 243 (the second a hotfix the same week).
const SET: CacheVersions = parseVersions({
  v: 1,
  latest: 2796,
  versions: [
    { id: 2778, revision: 243, timestamp: '2026-12-01T10:15:04Z' },
    { id: 2762, revision: 242, timestamp: '2026-11-11T11:45:06Z' },
    { id: 2771, revision: 242, timestamp: '2026-11-18T11:45:05Z' },
    { id: 2757, revision: 242, timestamp: '2026-11-03T10:00:06Z' },
    { id: 2796, revision: 243, timestamp: '2026-12-09T12:15:05Z' },
  ],
})!;

test('versions: parsed, sorted oldest first, broken entries dropped, latest checked', () => {
  assert.deepEqual(
    SET.versions.map((v) => v.id),
    [2757, 2762, 2771, 2778, 2796],
  );
  assert.equal(SET.latest, 2796);
  assert.equal(parseVersions({ v: 2, latest: 1, versions: [] }), null);
  assert.equal(parseVersions({ v: 1, versions: [{ id: -1, revision: 1, timestamp: 'x' }] }), null);
  const p = parseVersions({ v: 1, latest: 99, versions: [{ id: 5, revision: 1, timestamp: '2026-01-01T00:00:00Z' }, { id: 'x' }] });
  assert.equal(p?.latest, 5, 'a latest not in the list: the newest');
  assert.equal(p?.versions.length, 1);
});

test('stamp: the revision from the HUD cv (6th), the time from the first frame', () => {
  const at = T('2026-12-05T12:00:00Z');
  const frames = [
    [at, 0, [], [], [], null],
    [at + 600, 0, [], [], [], { cv: [765, 503, 400, 765, 80, 243] }],
  ];
  assert.deepEqual(replayStamp(frames), { revision: 243, atMs: at });
  assert.deepEqual(replayStamp([[at, 0, [], [], [], { cv: [765, 503, 400, 765, 80] }]]), { revision: null, atMs: at }, 'an older plugin: no revision');
  assert.deepEqual(replayStamp([[0, 0, [], [], []]]), { revision: null, atMs: null }, 'a fixture: relative times are not a date');
  assert.deepEqual(replayStamp(undefined), { revision: null, atMs: null });
});

test('pick: a stamped recording gets the last build of its revision captured by then, newer ones after', () => {
  const c = pickCacheChain(SET, { revision: 243, atMs: T('2026-12-05T12:00:00Z') });
  assert.deepEqual(c, { ids: [2778, 2796], revision: 243 });
  assert.deepEqual(pickCacheChain(SET, { revision: 243, atMs: T('2026-12-10T08:00:00Z') }).ids, [2796]);
  // Recorded on 243 before the archive caught it (or no time): the earliest 243.
  assert.deepEqual(pickCacheChain(SET, { revision: 243, atMs: T('2026-11-26T00:00:00Z') }).ids, [2778, 2796]);
  assert.deepEqual(pickCacheChain(SET, { revision: 242, atMs: null }).ids, [2757, 2762, 2771, 2778, 2796]);
});

test('pick: the revision outranks the clock (a recording whose time is off still gets its build)', () => {
  assert.deepEqual(pickCacheChain(SET, { revision: 242, atMs: T('2026-12-09T13:00:00Z') }).ids[0], 2771);
});

test('pick: a revision newer than any held: the latest (the new build is not fetched yet)', () => {
  assert.deepEqual(pickCacheChain(SET, { revision: 244, atMs: T('2026-12-16T12:00:00Z') }), { ids: [2796], revision: 243 });
});

test('pick: no revision: by time; before every build the oldest; nothing at all the latest', () => {
  assert.equal(pickCacheChain(SET, { revision: null, atMs: T('2026-11-20T00:00:00Z') }).ids[0], 2771);
  assert.equal(pickCacheChain(SET, { revision: null, atMs: T('2026-01-01T00:00:00Z') }).ids[0], 2757);
  assert.equal(pickCacheChain(SET, { revision: 100, atMs: null }).ids[0], 2796, 'an old revision we never held, no time');
  assert.deepEqual(pickCacheChain(SET, { revision: null, atMs: null }), { ids: [2796], revision: 243 });
});

test('pick: the fallback chain is capped, nearest first, always ending at the latest', () => {
  let set: CacheVersions | null = null;
  for (let i = 0; i < 10; i++) set = withVersion(set, { id: 100 + i, revision: 200 + i, timestamp: new Date(T('2026-01-01T00:00:00Z') + i * 7 * DAY).toISOString() });
  const c = pickCacheChain(set!, { revision: 200, atMs: null });
  assert.equal(c.ids.length, 1 + CHAIN_MAX);
  assert.deepEqual(c.ids, [100, 101, 102, 103, 109]);
});

const cache = (id: number, ts: string, over: Partial<ArchiveCache> = {}): ArchiveCache => ({
  id,
  game: 'oldschool',
  environment: 'live',
  builds: [{ major: 243, minor: null }],
  timestamp: ts,
  valid_indexes: 25,
  indexes: 25,
  valid_groups: 100,
  groups: 100,
  ...over,
});

test('new builds: live oldschool, complete, newer than ours, oldest first, a few a run', () => {
  const caches = [
    cache(2796, '2026-12-09T12:15:05Z'),
    cache(2778, '2026-12-01T10:15:04Z'),
    cache(2797, '2026-12-09T13:00:00Z', { valid_groups: 99 }),
    cache(2798, '2026-12-09T14:00:00Z', { environment: 'beta' }),
    cache(2799, '2026-12-09T15:00:00Z', { game: 'runescape' }),
    cache(2800, '2026-12-10T15:00:00Z', { hidden: true }),
    cache(2801, '2026-12-16T11:45:00Z', { builds: [{ major: 244, minor: null }] }),
    cache(2802, '2026-12-17T11:45:00Z'),
    cache(2803, '2026-12-18T11:45:00Z'),
  ];
  const have = parseVersions({ v: 1, latest: 2778, versions: [{ id: 2778, revision: 243, timestamp: '2026-12-01T10:15:04Z' }] })!;
  assert.deepEqual(
    newBuilds(caches, have).map((c) => c.id),
    [2796, 2801, 2802],
  );
  assert.deepEqual(
    newBuilds(caches, null).map((c) => c.id),
    [2803],
    'nothing held: just the newest',
  );
  assert.deepEqual(newBuilds([cache(2778, '2026-12-01T10:15:04Z')], have), []);
});

test('plan: fetch what is new or listed differently, share the rest (only when the file is there)', () => {
  const prev = new Map([
    [1, { crc: 10, revision: 1 }],
    [2, { crc: 20, revision: 1 }],
    [3, { crc: 30, revision: 1 }],
    [4, { crc: 40, revision: 1 }],
  ]);
  const next = new Map([
    [1, { crc: 10, revision: 1 }],
    [2, { crc: 21, revision: 2 }],
    [3, { crc: 30, revision: 2 }],
    [4, { crc: 40, revision: 1 }],
    [5, { crc: 50, revision: 1 }],
  ]);
  assert.deepEqual(
    planIndex(next, prev, (g) => g !== 4),
    { fetch: [2, 3, 4, 5], share: [1] },
  );
  assert.deepEqual(planIndex(next, null, () => true).fetch, [1, 2, 3, 4, 5], 'no build before: everything');
});

test('in use: a recording keeps the build it falls in (a day of slack each side), and nothing else', () => {
  const day = (iso: string) => T(iso) - (T(iso) % DAY);
  assert.deepEqual([...buildsInUse(SET, [day('2026-11-20T12:00:00Z')])].sort(), [2771]);
  // The day before a capture also keeps the build captured next (the archive lags the update).
  assert.deepEqual([...buildsInUse(SET, [day('2026-11-30T12:00:00Z')])].sort(), [2771, 2778]);
  assert.deepEqual([...buildsInUse(SET, [day('2026-06-01T00:00:00Z')])], [2757], 'older than every build: the oldest');
  assert.deepEqual([...buildsInUse(SET, [])], []);
});

test('prune: never the newest few or the latest, never what recordings use, nothing when usage is unknown', () => {
  assert.deepEqual(buildsToPrune(SET, new Set(), 2), [2757, 2762, 2771]);
  assert.deepEqual(buildsToPrune(SET, new Set([2762]), 2), [2757, 2771]);
  assert.deepEqual(buildsToPrune(SET, null, 1), []);
  assert.deepEqual(buildsToPrune(SET, new Set(), 10), []);
  const after = withoutVersions(SET, [2757, 2796]);
  assert.deepEqual(
    after.versions.map((v) => v.id),
    [2762, 2771, 2778, 2796],
    'the latest is never removed',
  );
});

test('add: a new build becomes latest; an older one slots in by capture time', () => {
  const s = withVersion(SET, { id: 2810, revision: 244, timestamp: '2026-12-16T11:45:00Z' });
  assert.equal(s.latest, 2810);
  const t = withVersion(SET, { id: 2765, revision: 242, timestamp: '2026-11-14T00:00:00Z' });
  assert.equal(t.latest, 2796);
  assert.deepEqual(
    t.versions.map((v) => v.id),
    [2757, 2762, 2765, 2771, 2778, 2796],
  );
});

/** A fake route over several builds: `files` keyed "<cacheId>/<index>/<group>". */
function fakeServer(files: Map<string, Uint8Array>) {
  const asked: string[] = [];
  const fetchImpl = (async (url: string) => {
    asked.push(url);
    const segs = url.replace(/^\/api\/osrs-cache\//, '').split('/');
    const req = parseBatchPath(segs);
    if (req) return new Response(encodeBatchBody(req.refs.map(([i, g]) => files.get(`${req.cacheId}/${i}/${g}`) ?? null)) as Uint8Array<ArrayBuffer>);
    const f = files.get(segs.join('/').replace(/\.dat$/, ''));
    return f ? new Response(f as Uint8Array<ArrayBuffer>) : new Response('', { status: 404 });
  }) as unknown as typeof fetch;
  return { asked, fetchImpl };
}

test('store: a group its build lacks comes from the next build that has it; absent only when none do', async () => {
  const files = new Map<string, Uint8Array>([
    ['2778/7/1', new Uint8Array([1])],
    ['2796/7/1', new Uint8Array([9])],
    ['2796/7/2', new Uint8Array([2])],
    ['2800/7/3', new Uint8Array([3])],
  ]);
  for (const batchSize of [undefined, 0]) {
    const { asked, fetchImpl } = fakeServer(files);
    const store = new FlatStore({ cacheId: 2778, fallbackIds: [2796, 2800], fetchImpl, batchSize });
    await store.fetchGroups([
      [7, 1],
      [7, 2],
      [7, 3],
      [7, 4],
    ]);
    assert.deepEqual([...store.read(7, 1)], [1], 'its own build first');
    assert.deepEqual([...store.read(7, 2)], [2]);
    assert.deepEqual([...store.read(7, 3)], [3]);
    assert.equal(store.read(7, 4).length, 0);
    assert.equal(store.groupsLoaded, 4);
    assert.equal(store.groupsPlanned, 4);
    assert.ok(asked.every((u) => !u.includes('/2796/') || !u.includes(':1-')), 'found groups are not asked again');
    if (batchSize === undefined) assert.equal(asked.length, 3, 'one batch per build');
  }
});

test('store: without fallbacks nothing changes (one build, absent reads empty)', async () => {
  const { asked, fetchImpl } = fakeServer(new Map([['2778/7/1', new Uint8Array([1])]]));
  const store = new FlatStore({ cacheId: 2778, fetchImpl });
  await store.fetchGroups([
    [7, 1],
    [7, 2],
  ]);
  assert.equal(asked.length, 1);
  assert.equal(store.read(7, 2).length, 0);
});

function fakeFs(files: Record<string, number[]>): CacheFs {
  return {
    read: async (file) => {
      const f = files[file.slice('/c/'.length)];
      if (!f) throw Object.assign(new Error('ENOENT'), { code: 'ENOENT' });
      return new Uint8Array(f);
    },
    exists: async (file) => file.slice('/c/'.length) in files,
  };
}

test('route: versions.json lists the builds for a minute; a build’s music table is forever', async () => {
  const disk = { '2796/manifest.json': [1] };
  const v = await serveCache(['versions.json'], '/c', fakeFs(disk), { versions: async () => SET, music: async () => [5, 6] });
  assert.equal(v.status, 200);
  assert.equal(JSON.parse(v.body as string).latest, 2796);
  assert.match(v.headers['Cache-Control'], /max-age=60\b/);
  const none = await serveCache(['versions.json'], '/c', fakeFs(disk), { versions: async () => null });
  assert.equal(none.status, 404);
  const m = await serveCache(['2796', 'music.json'], '/c', fakeFs(disk), { music: async (id) => [id, 1] });
  assert.equal(m.status, 200);
  assert.deepEqual(JSON.parse(m.body as string), [2796, 1]);
  assert.match(m.headers['Cache-Control'], /immutable/);
  assert.equal((await serveCache(['2796', 'music.json'], '/c', fakeFs(disk))).status, 404, 'no music reader: not served');
  assert.equal((await serveCache(['x', 'music.json'], '/c', fakeFs(disk), { music: async () => [] })).status, 404);
});

test('music: a build’s own table, else the bundled one', () => {
  assert.equal(trackOfRow(2777), 76, 'bundled');
  assert.equal(trackOfRow(2777, [2777, 5, 9000, 7]), 5);
  assert.equal(trackOfRow(9000, [2777, 5, 9000, 7]), 7);
  assert.equal(trackOfRow(9000), -1);
  assert.deepEqual(parseMusicRows([1, 2, 3, 4]), [1, 2, 3, 4]);
  assert.equal(parseMusicRows([1, 2, 3]), null);
  assert.equal(parseMusicRows({}), null);
  assert.equal(parseMusicRows([1, 'x']), null);
});

test('session raid: taken when it had none, Entry becomes the full raid, never back', () => {
  assert.equal(sessionRaidAfter(null, 'toa-entry'), 'toa-entry');
  assert.equal(sessionRaidAfter('toa-entry', 'toa'), 'toa');
  assert.equal(sessionRaidAfter('toa', 'toa-entry'), 'toa');
  assert.equal(sessionRaidAfter('toa', null), 'toa');
  assert.equal(sessionRaidAfter('cox', 'toa'), 'cox');
  assert.equal(sessionRaidAfter(null, null), null);
});
