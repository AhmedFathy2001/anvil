// Your studio's bulk edit (lib/studioBulk) against a real database: each item goes through the checks of its
// own route, so another person's clip or recording is skipped and left exactly as it was, and a stream starts
// with the default title its streamer saved.
//
// Run: TEST_DATABASE_URL=… npx tsx --test --test-concurrency=1 tests/studio-bulk-db.test.ts

import { test, before, after } from 'node:test';
import assert from 'node:assert/strict';
import { AsyncLocalStorage } from 'node:async_hooks';
import { randomBytes } from 'node:crypto';
import { eq } from 'drizzle-orm';

import { useTestDatabase, resetDatabase, dropDatabase, loadDb } from './helpers/testDb.ts';
import { writeTape } from '../src/lib/tapeCodec.ts';

(globalThis as { AsyncLocalStorage?: unknown }).AsyncLocalStorage ??= AsyncLocalStorage;
const DB = useTestDatabase('studio-bulk-db');

let db: Awaited<ReturnType<typeof loadDb>>['db'];
let pool: Awaited<ReturnType<typeof loadDb>>['pool'];
let s: Awaited<ReturnType<typeof loadDb>>['schema'];
let bulk: typeof import('../src/lib/studioBulk.ts');
let live: typeof import('../src/lib/liveStream.ts');

let n = 0;
async function person(clips: Record<string, unknown> = {}) {
  n += 1;
  const [pl] = await db.insert(s.players).values({ displayName: `S${n}` }).returning();
  const [user] = await db.insert(s.users).values({ displayName: `Studio${n}`, playerId: pl.id, notifyPrefs: JSON.stringify({ clips }) }).returning();
  const [a] = await db.insert(s.accounts).values({ playerId: pl.id, rsn: `Studrsn${n}`, rsnNormalized: `studrsn${n}` }).returning();
  return { userId: user.id, accountId: a.id };
}
type P = Awaited<ReturnType<typeof person>>;

async function clipOf(p: P, title: string) {
  const [c] = await db
    .insert(s.clips)
    .values({ userId: p.userId, accountId: p.accountId, clanId: null, title, moments: [], saveAt: new Date(), status: 'posted', tokenHash: randomBytes(8).toString('hex') })
    .returning();
  return c;
}
let k = 0;
async function sessionOf(p: P) {
  k += 1;
  const [r] = await db.insert(s.replaySessions).values({ userId: p.userId, accountId: p.accountId, clientKey: 1_700_000_000_000 + k, startedAt: new Date(), lastMs: 1_700_000_000_000 + k + 5000 }).returning();
  return r;
}

let me: P;
let them: P;

before(async () => {
  await resetDatabase(DB);
  ({ db, pool, schema: s } = await loadDb());
  bulk = await import('../src/lib/studioBulk.ts');
  live = await import('../src/lib/liveStream.ts');
  me = await person();
  them = await person();
});

after(async () => {
  await pool.end();
  await dropDatabase(DB);
});

const hiddenAt = async (id: number) => (await db.select({ h: s.clips.hiddenAt }).from(s.clips).where(eq(s.clips.id, id)))[0]?.h ?? null;

test('hide and show change only my own clips; another person’s is skipped and left alone', async () => {
  const mine = await clipOf(me, 'mine');
  const theirs = await clipOf(them, 'theirs');
  const out = await bulk.runBulk(me.userId, { type: 'hide' }, [{ kind: 'clip', id: mine.id }, { kind: 'clip', id: theirs.id }, { kind: 'clip', id: 999_999 }]);
  assert.deepEqual(out.map((o) => o.result), ['done', 'skipped', 'skipped']);
  assert.ok(await hiddenAt(mine.id), 'mine is hidden');
  assert.equal(await hiddenAt(theirs.id), null, 'theirs is untouched');
  const back = await bulk.runBulk(me.userId, { type: 'show' }, [{ kind: 'clip', id: mine.id }]);
  assert.equal(back[0].result, 'done');
  assert.equal(await hiddenAt(mine.id), null);
});

test('delete removes my clip and refuses another person’s', async () => {
  const mine = await clipOf(me, 'mine to delete');
  const theirs = await clipOf(them, 'theirs to keep');
  const out = await bulk.runBulk(me.userId, { type: 'delete' }, [{ kind: 'clip', id: mine.id }, { kind: 'clip', id: theirs.id }]);
  assert.deepEqual(out.map((o) => o.result), ['done', 'skipped']);
  const rows = await db.select({ id: s.clips.id, removedAt: s.clips.removedAt }).from(s.clips);
  assert.ok(rows.find((r) => r.id === mine.id)?.removedAt, 'mine is removed');
  assert.equal(rows.find((r) => r.id === theirs.id)?.removedAt, null, 'theirs is not');
});

test('recording visibility and delete reach only my own recordings', async () => {
  const mine = await sessionOf(me);
  const theirs = await sessionOf(them);
  const vis = await bulk.runBulk(me.userId, { type: 'visibility', visibility: 'public' }, [{ kind: 'recording', id: mine.id }, { kind: 'recording', id: theirs.id }]);
  assert.deepEqual(vis.map((o) => o.result), ['done', 'skipped']);
  const after = await db.select({ id: s.replaySessions.id, v: s.replaySessions.visibility }).from(s.replaySessions);
  assert.equal(after.find((r) => r.id === mine.id)?.v, 'public');
  assert.equal(after.find((r) => r.id === theirs.id)?.v ?? null, null, 'theirs stays private');
  const del = await bulk.runBulk(me.userId, { type: 'delete' }, [{ kind: 'recording', id: theirs.id }, { kind: 'recording', id: mine.id }]);
  assert.deepEqual(del.map((o) => o.result), ['skipped', 'done']);
  const left = (await db.select({ id: s.replaySessions.id }).from(s.replaySessions)).map((r) => r.id);
  assert.ok(left.includes(theirs.id) && !left.includes(mine.id));
});

test('an action that doesn’t apply to a kind is skipped, not guessed', async () => {
  const c = await clipOf(me, 'a clip');
  const r = await sessionOf(me);
  const out = await bulk.runBulk(me.userId, { type: 'visibility', visibility: 'link' }, [{ kind: 'clip', id: c.id }]);
  assert.equal(out[0].result, 'skipped');
  const out2 = await bulk.runBulk(me.userId, { type: 'hide' }, [{ kind: 'recording', id: r.id }]);
  assert.equal(out2[0].result, 'skipped');
});

test('a new stream starts with its streamer’s default title', async () => {
  const titled = await person({ liveTitle: 'Nex duo, 0 to 10 KC' });
  const plain = await person();
  const start = Date.now() - 20_000;
  const frames = Array.from({ length: 10 }, (_, i) => [start + i * 600, 0, [['me', -1, 6400, 6400, 0, -1, 808]], [], [], i === 0 ? { inv: [] } : null, 1]);
  for (const [p, want] of [[titled, 'Nex duo, 0 to 10 KC'], [plain, null]] as const) {
    const r = await live.storeLiveBatch({ startMs: start, seq: 0, end: false, key: true }, p.userId, p.accountId, null, writeTape({ v: 1, frames: frames as unknown[][], looks: {} }));
    assert.ok(r.ok, JSON.stringify(r));
    const [row] = await db.select({ title: s.replayStreams.title }).from(s.replayStreams).where(eq(s.replayStreams.userId, p.userId));
    assert.equal(row.title, want);
  }
});

test('stream stats count only my streams, follows and views in the window', async () => {
  const { studioStats } = await import('../src/lib/studioStats.ts');
  const { viewDay } = await import('../src/lib/contentViewRules.ts');
  const owner = await person();
  const fan = await person();
  const now = Date.now();
  const mk = async (p: P, key: string, ago: number, peak: number) =>
    (await db.insert(s.replayStreams).values({ key, userId: p.userId, accountId: p.accountId, clientKey: now - ago, visibility: 'public', delayMs: 0, startedAt: new Date(now - ago), firstMs: now - ago, lastMs: now - ago + 1000, peakViewers: peak }).returning())[0];
  const a = await mk(owner, 'st-a', 2 * 86_400_000, 12);
  await mk(owner, 'st-b', 40 * 86_400_000, 99); // outside the 28 days
  await mk(fan, 'st-c', 86_400_000, 500); // someone else's
  await db.insert(s.liveFollows).values({ followerId: fan.userId, streamerId: owner.userId });
  const clip = await clipOf(owner, 'Watched clip');
  await db.insert(s.contentViews).values([
    { kind: 'live', itemId: a.id, day: viewDay(now), viewer: 'v1' },
    { kind: 'clip', itemId: clip.id, day: viewDay(now), viewer: 'v1' },
    { kind: 'clip', itemId: clip.id, day: viewDay(now), viewer: 'v2' },
    { kind: 'clip', itemId: 999_999, day: viewDay(now), viewer: 'v1' }, // not mine
  ]);
  const st = await studioStats(owner.userId, now);
  assert.equal(st.streams, 1);
  assert.equal(st.peakViewers, 12);
  assert.equal(st.newFollowers, 1);
  assert.equal(st.views, 3);
  assert.deepEqual(st.topClips.map((c) => [c.title, c.views]), [['Watched clip', 2]]);
  assert.equal(st.bars.length, 1);
  assert.equal((await studioStats(fan.userId, now)).newFollowers, 0);
});
