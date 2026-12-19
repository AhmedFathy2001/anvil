// OBS clips against a real database (lib/clipStore clipsForPush): a retried push orders nothing
// again, the allowance counts only real clips, and a clanless player gets clips of their own.
//
// Run: TEST_DATABASE_URL=… npx tsx --test tests/clips-db.test.ts

import { test, before, after } from 'node:test';
import assert from 'node:assert/strict';
import { eq } from 'drizzle-orm';

import { useTestDatabase, resetDatabase, dropDatabase, loadDb } from './helpers/testDb.ts';
import { CLIP_DEFAULTS, type ClipMoment, type ClipPrefs } from '../src/lib/clipRules.ts';

const DB = useTestDatabase('clips-db');

let db: Awaited<ReturnType<typeof loadDb>>['db'];
let pool: Awaited<ReturnType<typeof loadDb>>['pool'];
let s: Awaited<ReturnType<typeof loadDb>>['schema'];
let store: typeof import('../src/lib/clipStore.ts');

const ON: ClipPrefs = { ...CLIP_DEFAULTS, on: true, obs: true, kinds: ['pet', 'drop', 'death'] };
let n = 0;

async function person(): Promise<{ userId: number; accountId: number }> {
  n += 1;
  const [user] = await db.insert(s.users).values({ displayName: `Clipper${n}` }).returning();
  const [pl] = await db.insert(s.players).values({ displayName: `Clipper${n}` }).returning();
  const [a] = await db.insert(s.accounts).values({ playerId: pl.id, rsn: `Clipper${n}`, rsnNormalized: `clipper${n}` }).returning();
  return { userId: user.id, accountId: a.id };
}

const moment = (key: string, at: number): ClipMoment => ({ key, kind: 'pet', text: `got ${key}`, at, eventId: null });

before(async () => {
  await resetDatabase(DB);
  ({ db, pool, schema: s } = await loadDb());
  store = await import('../src/lib/clipStore.ts');
});

after(async () => {
  await pool.end();
  await dropDatabase(DB);
});

test('clanless: a clip with nowhere to post gets an upload token when the site keeps clips', async () => {
  const was = process.env.S3_CLIPS_BUCKET;
  process.env.S3_CLIPS_BUCKET = 'clips-test';
  try {
    const who = await person();
    const now = Date.now();
    const first = await store.clipsForPush({ ...who, clanId: null, prefs: ON, candidates: [moment('k1', now - 1000)], now });
    assert.equal(first.clips.length, 1);
    assert.equal(typeof first.clips[0].token, 'string', 'kept on their profile: the video comes up');
    const [row] = await db.select().from(s.clips).where(eq(s.clips.userId, who.userId));
    assert.equal(row.status, 'pending');
  } finally {
    if (was == null) delete process.env.S3_CLIPS_BUCKET;
    else process.env.S3_CLIPS_BUCKET = was;
  }
});

test('clanless with no clip storage: a clip with nowhere to post is kept local; a retried push orders nothing again', async (t) => {
  const was = process.env.S3_CLIPS_BUCKET;
  const env = process.env as Record<string, string | undefined>;
  const node = env.NODE_ENV;
  delete process.env.S3_CLIPS_BUCKET;
  env.NODE_ENV = 'production';
  t.after(() => {
    if (was != null) process.env.S3_CLIPS_BUCKET = was;
    env.NODE_ENV = node;
  });
  const who = await person();
  const now = Date.now();
  const first = await store.clipsForPush({ ...who, clanId: null, prefs: ON, candidates: [moment('p1', now - 1000)], now });
  assert.equal(first.clips.length, 1);
  assert.equal(first.clips[0].key, 'p1');
  assert.equal(first.clips[0].token, null, 'no clan, no webhook: local');
  assert.equal(first.clips[0].label, 'got p1');
  assert.deepEqual(first.clipSkips, []);
  const [row] = await db.select().from(s.clips).where(eq(s.clips.userId, who.userId));
  assert.equal(row.clanId, null);
  assert.equal(row.status, 'local');

  // The same push again: the key is on a clip already.
  const again = await store.clipsForPush({ ...who, clanId: null, prefs: ON, candidates: [moment('p1', now - 1000)], now: now + 500 });
  assert.deepEqual(again, { clips: [], replays: [], clipSkips: [{ key: 'p1', why: 'joined' }] });
  assert.equal((await db.select().from(s.clips).where(eq(s.clips.userId, who.userId))).length, 1);
});

test('the allowance: five at once, then a reason and a wait; stale pending clips stop counting', async () => {
  const who = await person();
  const now = Date.now();
  // Four real clips just made, saved long ago so nothing folds into them.
  const longAgo = new Date(now - 5 * 60_000);
  for (let i = 0; i < 4; i++) {
    await db.insert(s.clips).values({ userId: who.userId, accountId: who.accountId, clanId: null, moments: [], saveAt: longAgo, status: 'posted' });
  }
  const fifth = await store.clipsForPush({ ...who, clanId: null, prefs: ON, candidates: [moment('b5', now - 1000)], now });
  assert.equal(fifth.clips.length, 1);
  // Too far from the fifth to fold into it: the burst is spent.
  const refused = await store.clipsForPush({ ...who, clanId: null, prefs: ON, candidates: [moment('b6', now - 40_000)], now });
  assert.deepEqual(refused.clips, []);
  assert.equal(refused.clipSkips.length, 1);
  assert.equal(refused.clipSkips[0].why, 'limit');
  const wait = refused.clipSkips[0].retryIn ?? 0;
  assert.ok(wait > 100 && wait <= 120, `retryIn ${wait}`);

  // The same five as pending uploads that never came, three minutes old: room again.
  const other = await person();
  const old = new Date(now - 3 * 60_000);
  for (let i = 0; i < 5; i++) {
    await db.insert(s.clips).values({ userId: other.userId, accountId: other.accountId, clanId: null, moments: [], saveAt: old, status: 'pending', createdAt: old, tokenHash: `t${i}` });
  }
  const fresh = await store.clipsForPush({ ...other, clanId: null, prefs: ON, candidates: [moment('ok', now - 1000)], now });
  assert.equal(fresh.clips.length, 1);
});
