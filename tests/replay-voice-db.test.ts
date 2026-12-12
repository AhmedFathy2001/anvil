// Voice storage against a real database (lib/voice/voiceStore): who may add tracks and segments, the
// storage budget, and whose bytes are counted. The bucket is a local HTTP server that takes anything.
//
// Run: npx tsx --test --test-concurrency=1 tests/replay-voice-db.test.ts

import { test, before, after } from 'node:test';
import assert from 'node:assert/strict';
import http from 'node:http';
import type { AddressInfo } from 'node:net';
import { eq } from 'drizzle-orm';

import { useTestDatabase, resetDatabase, dropDatabase, loadDb } from './helpers/testDb.ts';

const DB = useTestDatabase('replay-voice-db');
const GB = 1024 ** 3;

let db: Awaited<ReturnType<typeof loadDb>>['db'];
let pool: Awaited<ReturnType<typeof loadDb>>['pool'];
let s: Awaited<ReturnType<typeof loadDb>>['schema'];
let voice: typeof import('../src/lib/voice/voiceStore.ts');
let storage: typeof import('../src/lib/clipStorage.ts');
let bucket: http.Server;
let puts = 0;

let n = 0;
async function person(): Promise<{ userId: number; accountId: number }> {
  n += 1;
  const [pl] = await db.insert(s.players).values({ displayName: `Talker${n}` }).returning();
  const [user] = await db.insert(s.users).values({ displayName: `Talker${n}`, playerId: pl.id }).returning();
  const [a] = await db.insert(s.accounts).values({ playerId: pl.id, rsn: `Talker${n}`, rsnNormalized: `talker${n}` }).returning();
  return { userId: user.id, accountId: a.id };
}

async function session(who: { userId: number; accountId: number }, o: { ended?: boolean; idleMs?: number; startMs?: number; lastMs?: number } = {}): Promise<number> {
  const start = o.startMs ?? Date.now() - 60_000;
  const [row] = await db
    .insert(s.replaySessions)
    .values({
      userId: who.userId,
      accountId: who.accountId,
      clientKey: start,
      startedAt: new Date(start),
      lastMs: o.lastMs ?? Date.now(),
      endSeq: o.ended ? 3 : null,
      updatedAt: new Date(Date.now() - (o.idleMs ?? 0)),
    })
    .returning({ id: s.replaySessions.id });
  return row.id;
}

const audio = (bytes = 2_000) => Buffer.alloc(bytes, 7);
const span = (back = 30_000) => ({ fromMs: Date.now() - back, toMs: Date.now() - 1_000 });

before(async () => {
  bucket = http.createServer((req, res) => {
    req.resume();
    req.on('end', () => {
      if (req.method === 'PUT') puts++;
      res.statusCode = req.method === 'DELETE' ? 204 : 200;
      res.end('');
    });
  });
  await new Promise<void>((r) => bucket.listen(0, '127.0.0.1', r));
  const url = `http://127.0.0.1:${(bucket.address() as AddressInfo).port}`;
  Object.assign(process.env, { S3_ENDPOINT: url, S3_BUCKET: 'pub', S3_CLIPS_BUCKET: 'priv', S3_ACCESS_KEY_ID: 'k', S3_SECRET_ACCESS_KEY: 's', S3_PUBLIC_BASE_URL: 'https://media.example' });
  await resetDatabase(DB);
  ({ db, pool, schema: s } = await loadDb());
  voice = await import('../src/lib/voice/voiceStore.ts');
  storage = await import('../src/lib/clipStorage.ts');
});

after(async () => {
  await pool.end();
  await dropDatabase(DB);
  bucket.close();
});

test('a recording session takes a track and segments; the bytes count toward the person’s storage', async () => {
  const who = await person();
  const sid = await session(who);
  const t = await voice.createTrack(who.userId, sid, 'mic', null);
  assert.ok(t.ok);
  const before = puts;
  const seg = await voice.storeSegment(who.userId, t.id, 0, audio(4_000), span(), []);
  assert.ok(seg.ok && !seg.dup);
  assert.equal(puts, before + 1);
  const again = await voice.storeSegment(who.userId, t.id, 0, audio(4_000), span(), []);
  assert.ok(again.ok && again.dup, 'a retry is not stored twice');
  assert.equal((await storage.clipStorageUsage(who.userId)).used, 4_000, 'voice is part of their usage');
});

test('a session that has ended or gone idle takes no new tracks; an ended one takes its last segments for a while', async () => {
  const who = await person();
  const ended = await session(who, { ended: true });
  const idle = await session(who, { idleMs: 11 * 60_000 });
  const t1 = await voice.createTrack(who.userId, ended, 'mic', null);
  assert.ok(!t1.ok && t1.status === 409);
  const t2 = await voice.createTrack(who.userId, idle, 'mic', null);
  assert.ok(!t2.ok && t2.status === 409);

  // A track made while it recorded: the last segment still lands just after the end.
  const live = await session(who);
  const t = await voice.createTrack(who.userId, live, 'mic', null);
  assert.ok(t.ok);
  await db.update(s.replaySessions).set({ endSeq: 4, updatedAt: new Date() }).where(eq(s.replaySessions.id, live));
  assert.ok((await voice.storeSegment(who.userId, t.id, 0, audio(), span(), [])).ok);
  // Long after: refused.
  await db
    .update(s.replaySessions)
    .set({ updatedAt: new Date(Date.now() - 16 * 60_000) })
    .where(eq(s.replaySessions.id, live));
  const late = await voice.storeSegment(who.userId, t.id, 1, audio(), span(), []);
  assert.ok(!late.ok && late.status === 409);
});

test('a segment past what the session recorded is refused, however recent the server clock', async () => {
  const who = await person();
  const sid = await session(who, { startMs: Date.now() - 3_600_000, lastMs: Date.now() - 3_000_000 });
  const t = await voice.createTrack(who.userId, sid, 'mic', null);
  assert.ok(t.ok);
  const r = await voice.storeSegment(who.userId, t.id, 0, audio(), span(), []);
  assert.ok(!r.ok && r.status === 400 && /outside/.test(r.error));
});

test('a segment past the person’s storage budget is refused before anything is stored', async () => {
  const who = await person();
  const sid = await session(who);
  const t = await voice.createTrack(who.userId, sid, 'mic', null);
  assert.ok(t.ok);
  // A pinned clip video filling the free budget: nothing of theirs can expire to make room.
  await db.insert(s.clips).values({ userId: who.userId, accountId: who.accountId, saveAt: new Date(), videoKey: 'clips/full.mp4', videoBytes: 5 * GB, pinnedAt: new Date() });
  const before = puts;
  const r = await voice.storeSegment(who.userId, t.id, 0, audio(), span(), []);
  assert.ok(!r.ok && r.status === 413);
  assert.equal(puts, before, 'nothing went to the bucket');
});

test('a session’s voice bytes are only ever its owner’s', async () => {
  const a = await person();
  const b = await person();
  const sa = await session(a);
  const ta = await voice.createTrack(a.userId, sa, 'mic', null);
  assert.ok(ta.ok);
  assert.ok((await voice.storeSegment(a.userId, ta.id, 0, audio(3_000), span(), [])).ok);
  assert.equal(await voice.voiceBytes({ userId: a.userId, sessionId: sa }), 3_000);
  assert.equal(await voice.voiceBytes({ userId: b.userId, sessionId: sa }), 0, 'someone else asking about it reads nothing');
  // Nor may they add to it.
  const tb = await voice.createTrack(b.userId, sa, 'mic', null);
  assert.ok(!tb.ok && tb.status === 404);
  const sb = await voice.storeSegment(b.userId, ta.id, 1, audio(), span(), []);
  assert.ok(!sb.ok && sb.status === 404);
});
