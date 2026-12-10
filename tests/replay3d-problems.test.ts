// Run: npx tsx --test tests/replay3d-problems.test.ts (pure: no database, no cache on disk).
import { test } from 'node:test';
import assert from 'node:assert/strict';

import { errorKey, noteProblem, ProblemCollector, setProblemSink } from '../src/lib/replay3d/problems.ts';
import { rateLimitByKey } from '../src/lib/rate-limit.ts';
import {
  LIMITS,
  MAX_ITEMS_PER_BATCH,
  PROBLEM_DETAIL_MAX,
  PROBLEM_KEY_MAX,
  SHOT_MAX_BYTES,
  areaOf,
  browserFamily,
  cleanText,
  decodeShot,
  deviceClass,
  foldBatch,
  gpuFamily,
  parseBatch,
  parseContext,
  parseViewerReport,
  readCappedText,
  replayLink,
  timeBucket,
  LOAD_EDGES,
} from '../src/lib/replayProblemRules.ts';

const ctx = { surface: 'studio', browser: 'chrome', gpu: 'nvidia', device: 'high' };

test('problems: nothing is recorded without a sink, and a throwing sink never escapes', () => {
  setProblemSink(null);
  noteProblem('file_missing', '7/1');
  const seen: string[] = [];
  setProblemSink((c, k) => seen.push(`${c}:${k}`));
  noteProblem('file_missing', 7);
  assert.deepEqual(seen, ['file_missing:7']);
  setProblemSink(() => {
    throw new Error('boom');
  });
  assert.doesNotThrow(() => noteProblem('exception', 'x'));
  setProblemSink(null);
});

test('problems: errorKey folds ids so one bug is one key', () => {
  assert.equal(errorKey(new Error('group 7/1234 not in the cache')), errorKey(new Error('group 7/99 not in the cache')));
  assert.equal(errorKey(new TypeError('x 0xff')), 'TypeError: x #');
  assert.ok(errorKey(new Error('a'.repeat(500))).length <= PROBLEM_KEY_MAX);
});

test('collector: repeats fold into a count, per area; take sends only what changed', () => {
  const c = new ProblemCollector(3);
  c.add('model_failed', 'npc 5', new Error('bad'), { area: 12850, at: 1200, replayId: 9 });
  c.add('model_failed', 'npc 5', undefined, { area: 12850 });
  c.add('model_failed', 'npc 5', undefined, { area: 1 });
  let out = c.take();
  assert.equal(out.length, 2);
  assert.deepEqual(
    out.map((i) => [i.k, i.area, i.n]),
    [
      ['npc 5', 12850, 2],
      ['npc 5', 1, 1],
    ],
  );
  assert.equal(out[0].r, 9);
  assert.equal(out[0].at, 1200);
  assert.ok(out[0].d?.startsWith('bad'));
  assert.deepEqual(c.take(), [], 'nothing new');
  c.add('model_failed', 'npc 5', undefined, { area: 12850 });
  out = c.take();
  assert.deepEqual(out.map((i) => i.n), [1], 'only the new occurrence');
  // Capped: past maxDistinct new keys are dropped, old keys still count.
  c.add('file_missing', 'a', undefined);
  c.add('file_missing', 'b', undefined);
  assert.equal(c.size, 3);
  assert.equal(c.dropped, 1);
  assert.equal(c.pending(), true);
  assert.equal(c.take(1).length, 1, 'batch size respected');
});

test('rules: context is coarse and closed; unknown values fall back, bad surface refuses', () => {
  assert.deepEqual(parseContext({ ...ctx, browser: 'netscape', gpu: 'NVIDIA GeForce RTX 4090/PCIe/SSE2', device: 'x', extra: 'leak' }), {
    surface: 'studio',
    browser: 'other',
    gpu: 'unknown',
    device: 'unknown',
  });
  assert.equal(parseContext({ ...ctx, surface: 'admin' }), null);
  assert.equal(parseContext({ ...ctx, plugin: '1.18.0' })?.plugin, '1.18.0');
  assert.equal(parseContext({ ...ctx, plugin: '<script>' })?.plugin, undefined);
  assert.equal(browserFamily('Mozilla/5.0 (Windows NT 10.0) AppleWebKit/537.36 (KHTML, like Gecko) Chrome/131.0 Safari/537.36 Edg/131.0'), 'edge');
  assert.equal(browserFamily('Mozilla/5.0 (Macintosh) AppleWebKit/605.1.15 (KHTML, like Gecko) Version/17.0 Safari/605.1.15'), 'safari');
  assert.equal(gpuFamily('ANGLE (NVIDIA, NVIDIA GeForce RTX 3060 Direct3D11)'), 'nvidia');
  assert.equal(gpuFamily('Google SwiftShader'), 'software');
  assert.equal(gpuFamily('Apple M2'), 'apple');
  assert.equal(gpuFamily(null), 'unknown');
  assert.equal(deviceClass(2, 8), 'low');
  assert.equal(deviceClass(8, 8), 'high');
  assert.equal(deviceClass(4, undefined), 'mid');
  assert.equal(deviceClass(undefined, undefined), 'unknown');
});

test('rules: batches keep only valid items, capped in count and size', () => {
  const items = [
    { c: 'file_missing', k: '7/1', n: 2, area: 12850, r: 5, at: 1000 },
    { c: 'nope', k: 'x', n: 1 },
    { c: 'file_missing', k: '', n: 1 },
    { c: 'file_missing', k: 'x', n: 0 },
    { c: 'file_missing', k: 'x', n: 1.5 },
    { c: 'exception', k: 'TypeError:\u0000 x\n\ny', n: 1, d: 'z'.repeat(999), area: 1 << 20, r: -3, s: 2 ** 40 },
  ];
  const b = parseBatch({ items, ctx })!;
  assert.equal(b.items.length, 2);
  assert.deepEqual(b.items[0], { c: 'file_missing', k: '7/1', n: 2, area: 12850, r: 5, at: 1000 });
  assert.equal(b.items[1].k, 'TypeError: x y', 'control characters and newlines are folded');
  assert.equal(b.items[1].d!.length, PROBLEM_DETAIL_MAX);
  assert.equal(b.items[1].area, -1, 'an area off the map is unknown');
  assert.equal(b.items[1].r, undefined);
  assert.equal(b.items[1].s, undefined);
  const many = Array.from({ length: 100 }, (_, i) => ({ c: 'file_missing', k: `7/${i}`, n: 1 }));
  assert.equal(parseBatch({ items: many, ctx })!.items.length, MAX_ITEMS_PER_BATCH);
  assert.equal(parseBatch({ items: [], ctx }), null);
  assert.equal(parseBatch({ items, ctx: null }), null);
  assert.equal(parseBatch('x'), null);
});

test('rules: folding sums repeats of one row and keeps the newest sample; user id only from the server', () => {
  const b = parseBatch({
    items: [
      { c: 'file_missing', k: '7/1', n: 2, area: 3, r: 5 },
      { c: 'file_missing', k: '7/1', n: 3, area: 3, r: 6 },
      { c: 'file_missing', k: '7/1', n: 1, area: 4 },
    ],
    ctx: { ...ctx, userId: 99 },
  })!;
  const f = foldBatch(b, { userId: 7, site: '1.2.3' });
  assert.equal(f.length, 2);
  assert.equal(f[0].count, 5);
  assert.equal(f[0].sample.replayId, 6);
  assert.equal(f[0].sample.userId, 7);
  assert.equal(f[0].sample.site, '1.2.3');
  assert.equal(foldBatch(b)[0].sample.userId, undefined, 'a body cannot name a user');
});

test('rules: viewer reports need a reason and a replay; camera and screenshot are checked', () => {
  const jpeg = new Uint8Array([0xff, 0xd8, 0xff, 0xe0, 1, 2, 3, 4]);
  const shot = `data:image/jpeg;base64,${Buffer.from(jpeg).toString('base64')}`;
  const ok = parseViewerReport({ reason: 'wrong_model', note: ' a\nnote ', ctx, replayId: 4, at: 5000, area: 12850, camera: { x: 1, y: 2, z: 3, dx: 0, dy: -1, dz: 0, fov: 45 }, shot });
  assert.ok('report' in ok);
  assert.equal(ok.report.note, 'a note');
  assert.deepEqual([...ok.report.shot!], [...jpeg]);
  assert.equal(ok.report.camera?.fov, 45);
  assert.ok('error' in parseViewerReport({ reason: 'bad', ctx, replayId: 4 }));
  assert.ok('error' in parseViewerReport({ reason: 'other', ctx }), 'which replay');
  assert.ok('error' in parseViewerReport({ reason: 'other', ctx, replayId: 4, shot: 'data:image/png;base64,iVBORw0KGgo=' }), 'png refused');
  const noCam = parseViewerReport({ reason: 'other', ctx, sessionId: 3, camera: { x: Number.NaN, y: 0, z: 0, dx: 0, dy: 0, dz: 0, fov: 45 } });
  assert.ok('report' in noCam && noCam.report.camera === undefined, 'a NaN camera is left out');
  // Not a JPEG inside, or too big.
  assert.equal(decodeShot(`data:image/jpeg;base64,${Buffer.from('hello world').toString('base64')}`), null);
  const big = new Uint8Array(SHOT_MAX_BYTES + 10);
  big.set([0xff, 0xd8, 0xff]);
  assert.equal(decodeShot(`data:image/jpeg;base64,${Buffer.from(big).toString('base64')}`), null);
});

test('rules: areas, links, buckets and text', () => {
  assert.equal(areaOf(3222, 3218), (50 << 8) | 50);
  assert.equal(areaOf(-1, 5), -1);
  assert.equal(areaOf(Number.NaN, 5), -1);
  assert.equal(replayLink({ replayId: 12, at: 65_400 }), '/replay/12?t=65');
  assert.equal(replayLink({ replayId: 12 }), '/replay/12');
  assert.equal(replayLink({ sessionId: 3, at: 1 }), null, 'sessions are their owner’s only');
  assert.equal(timeBucket(2_000, LOAD_EDGES), '<3s');
  assert.equal(timeBucket(90_000, LOAD_EDGES), '>=60s');
  assert.equal(cleanText('a b\u0007c', 10), 'a b c');
});

test('rules: bodies are cut off past the cap, declared or not', async () => {
  const stream = (s: string) => new Response(s).body;
  assert.equal(await readCappedText({ headers: new Headers(), body: stream('hello') }, 10), 'hello');
  assert.equal(await readCappedText({ headers: new Headers(), body: stream('x'.repeat(11)) }, 10), null);
  assert.equal(await readCappedText({ headers: new Headers({ 'content-length': '999' }), body: stream('x') }, 10), null);
});

test('rate limits: per-person budgets run out and are separate per person', async () => {
  const scope = `t-${Date.now()}`;
  for (let i = 0; i < LIMITS.reportPerUserHour; i++) assert.ok((await rateLimitByKey(scope, 'u1', { limit: LIMITS.reportPerUserHour, windowMs: 3_600_000 })).ok);
  assert.equal((await rateLimitByKey(scope, 'u1', { limit: LIMITS.reportPerUserHour, windowMs: 3_600_000 })).ok, false);
  assert.ok((await rateLimitByKey(scope, 'u2', { limit: LIMITS.reportPerUserHour, windowMs: 3_600_000 })).ok);
});
