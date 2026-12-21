// "Up next" on a clip page (lib/watchUpNext) and a stream's clip list (lib/liveViewerMeta streamClips)
// against a real database: a link-only clip's address is never listed to anyone but its owner (or a mod),
// and a stream this viewer may not watch lists none of its clips.
//
// Run: TEST_DATABASE_URL=… npx tsx --test --test-concurrency=1 tests/watch-up-next-db.test.ts

import { test, before, after } from 'node:test';
import assert from 'node:assert/strict';
import { AsyncLocalStorage } from 'node:async_hooks';
import { randomBytes } from 'node:crypto';

import { useTestDatabase, resetDatabase, dropDatabase, loadDb } from './helpers/testDb.ts';
import { writeTape } from '../src/lib/tapeCodec.ts';
import { codeLengthFor, shareCodeFrom } from '../src/lib/liveViewerRules.ts';

(globalThis as { AsyncLocalStorage?: unknown }).AsyncLocalStorage ??= AsyncLocalStorage;
const DB = useTestDatabase('watch-up-next-db');

let db: Awaited<ReturnType<typeof loadDb>>['db'];
let pool: Awaited<ReturnType<typeof loadDb>>['pool'];
let s: Awaited<ReturnType<typeof loadDb>>['schema'];
let live: typeof import('../src/lib/liveStream.ts');
let un: typeof import('../src/lib/watchUpNext.ts');

let n = 0;
async function person(liveVis: string) {
  n += 1;
  const [pl] = await db.insert(s.players).values({ displayName: `U${n}` }).returning();
  const [user] = await db.insert(s.users).values({ displayName: `Up${n}`, playerId: pl.id, notifyPrefs: JSON.stringify({ clips: { liveVis } }) }).returning();
  const [a] = await db.insert(s.accounts).values({ playerId: pl.id, rsn: `Uprsn${n}`, rsnNormalized: `uprsn${n}` }).returning();
  return { userId: user.id, accountId: a.id };
}
const tick = (ms: number, hud: Record<string, unknown> | null = null) => [ms, 0, [['me', -1, 6400, 6400, 0, -1, 808]], [], [], hud, 1];

async function streamFor(p: { userId: number; accountId: number }) {
  const start = Date.now() - 20_000;
  const frames = Array.from({ length: 10 }, (_, i) => tick(start + i * 600, i === 0 ? { inv: [] } : null));
  const r = await live.storeLiveBatch({ startMs: start, seq: 0, end: false, key: true }, p.userId, p.accountId, null, writeTape({ v: 1, frames: frames as unknown[][], looks: {} }));
  assert.ok(r.ok, JSON.stringify(r));
  return (await live.streamByKey((r as { key: string }).key))!;
}

async function clipOn(p: { userId: number; accountId: number }, streamId: number, visibility: 'public' | 'link', title: string) {
  const len = codeLengthFor(visibility);
  const [c] = await db
    .insert(s.clips)
    .values({ userId: p.userId, accountId: p.accountId, streamId, clanId: null, title, moments: [], saveAt: new Date(), status: 'live', shareCode: shareCodeFrom(randomBytes(len), len), visibility })
    .returning();
  await db.insert(s.clipReplays).values({ clipId: c.id, tokenHash: randomBytes(16).toString('hex'), data: Buffer.from('x'), bytes: 1, ticks: 50, uploadedAt: new Date() });
  return c;
}

const noClan = async () => false;
let owner: Awaited<ReturnType<typeof person>>;
let other: Awaited<ReturnType<typeof person>>;
let closed: Awaited<ReturnType<typeof person>>;
let openStream: { id: number };
let closedStream: { id: number };

before(async () => {
  await resetDatabase(DB);
  ({ db, pool, schema: s } = await loadDb());
  live = await import('../src/lib/liveStream.ts');
  un = await import('../src/lib/watchUpNext.ts');
  owner = await person('public');
  other = await person('public');
  closed = await person('clan');
  openStream = await streamFor(owner);
  closedStream = await streamFor(closed);
  await clipOn(owner, openStream.id, 'public', 'Public one');
  await clipOn(owner, openStream.id, 'link', 'Link only');
  await clipOn(closed, closedStream.id, 'public', 'On a closed stream');
});

after(async () => {
  await pool.end();
  await dropDatabase(DB);
});

const titles = async (streamId: number, viewerId: number | null, userId = owner.userId) =>
  (await un.streamerUpNext({ userId, streamId, skipPath: '', viewerId, insider: noClan })).filter((i) => i.tag === 'Clip').map((i) => i.title);

test('a link-only clip is not listed to another viewer or a signed-out one, and its code is nowhere in the list', async () => {
  for (const v of [other.userId, null]) {
    const list = await un.streamerUpNext({ userId: owner.userId, streamId: openStream.id, skipPath: '', viewerId: v, insider: noClan });
    assert.deepEqual(list.filter((i) => i.tag === 'Clip').map((i) => i.title), ['Public one']);
    const codes = (await db.select({ c: s.clips.shareCode, v: s.clips.visibility }).from(s.clips)).filter((r) => r.v === 'link').map((r) => r.c!);
    for (const c of codes) assert.ok(!JSON.stringify(list).includes(c));
  }
});

test('the owner sees their link-only clip too', async () => {
  assert.deepEqual((await titles(openStream.id, owner.userId)).sort(), ['Link only', 'Public one']);
});

test('a stream this viewer may not watch lists none of its clips', async () => {
  assert.deepEqual(await titles(closedStream.id, other.userId, closed.userId), []);
  assert.deepEqual(await titles(closedStream.id, closed.userId, closed.userId), ['On a closed stream']);
});

test('streamClips (the live page and after-stream card) holds back link-only clips the same way', async () => {
  const { streamClips } = await import('../src/lib/liveViewerMeta.ts');
  assert.deepEqual((await streamClips(openStream.id, { userId: other.userId, insider: noClan })).map((c) => c.title), ['Public one']);
  assert.equal((await streamClips(openStream.id, { userId: owner.userId, insider: noClan })).length, 2);
});
