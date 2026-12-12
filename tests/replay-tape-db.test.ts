// Recorded session tape in the private bucket (lib/replayTape, drizzle/0357), against a real database
// with an in-memory store: the upload writes the bucket first and the row names it; retries and
// refusals leave no stray object; every reader takes a chunk from the bucket or from the row's own
// `data` (rows from before the switch); the owner check comes before any read; deleting a session, the
// 90-day sweep, eviction and erasing the person delete the objects too.
//
// Needs the test database (tests/helpers/testDb.ts). Run: npm run test:replaytape-db

import { test, before, after, beforeEach } from 'node:test';
import assert from 'node:assert/strict';
import { gunzipSync, gzipSync } from 'node:zlib';
import { and, eq } from 'drizzle-orm';

import { useTestDatabase, resetDatabase, dropDatabase, loadDb } from './helpers/testDb.ts';

const DB = useTestDatabase('replay-tape');
// No game cache here: NPC and item names read as unknown, which the moments allow.
process.env.OSRS_CACHE_DIR = '/nonexistent-osrs-cache';

let db: Awaited<ReturnType<typeof loadDb>>['db'];
let pool: Awaited<ReturnType<typeof loadDb>>['pool'];
let s: Awaited<ReturnType<typeof loadDb>>['schema'];
let rs: typeof import('../src/lib/replaySession.ts');
let tape: typeof import('../src/lib/replayTape.ts');
let rules: typeof import('../src/lib/replaySessionRules.ts');
let erasePerson: typeof import('../src/lib/erasePerson.ts')['erasePerson'];

/** The in-memory bucket, with a switch to make it fail and a record of what was asked of it. */
const objects = new Map<string, Buffer>();
const calls = { put: 0, get: 0, del: [] as string[] };
let failPut = false;
const memStore = {
  put: async (key: string, gz: Buffer) => {
    calls.put++;
    if (failPut) throw new Error('store down');
    objects.set(key, Buffer.from(gz));
  },
  get: async (key: string) => {
    calls.get++;
    return objects.get(key) ?? null;
  },
  del: async (keys: string[]) => {
    calls.del.push(...keys);
    for (const k of keys) objects.delete(k);
  },
};

const NOW = Date.now();
const actor = (key: string) => [key, -1, 0, 3200, 3200, -1, -1, -1, 30, 30];
/** One chunk: three ticks starting `at` ms after `start`. */
const chunk = (start: number, at: number) =>
  gzipSync(
    Buffer.from(
      JSON.stringify({
        v: 1,
        frames: [0, 600, 1200].map((d) => [start + at + d, 0, [actor('me')], [], []]),
      }),
    ),
  );

let userId: number;
let accountId: number;
let otherUserId: number;

async function person(name: string) {
  const [p] = await db.insert(s.players).values({ displayName: name }).returning();
  const [u] = await db.insert(s.users).values({ displayName: name, playerId: p.id }).returning();
  const [a] = await db.insert(s.accounts).values({ playerId: p.id, rsn: name, rsnNormalized: name.toLowerCase() }).returning();
  return { userId: u.id, accountId: a.id };
}

const rowOf = async (sessionId: number, seq: number) =>
  (await db.select().from(s.replaySessionChunks).where(and(eq(s.replaySessionChunks.sessionId, sessionId), eq(s.replaySessionChunks.seq, seq))))[0];

before(async () => {
  await resetDatabase(DB);
  ({ db, pool, schema: s } = await loadDb());
  rs = await import('../src/lib/replaySession.ts');
  tape = await import('../src/lib/replayTape.ts');
  rules = await import('../src/lib/replaySessionRules.ts');
  ({ erasePerson } = await import('../src/lib/erasePerson.ts'));
  tape.setTapeStoreForTests(memStore);
  ({ userId, accountId } = await person('Taper'));
  ({ userId: otherUserId } = await person('Nosy'));
});

beforeEach(() => {
  failPut = false;
  calls.put = 0;
  calls.get = 0;
  calls.del = [];
  tape.setTapeStoreForTests(memStore);
});

after(async () => {
  tape.setTapeStoreForTests(undefined);
  await pool.end();
  await dropDatabase(DB);
});

test('upload: the bucket first, then a row that names it and holds no bytes; a retry writes nothing', async () => {
  const start = NOW - 120_000;
  const gz = chunk(start, 0);
  const r = await rs.storeSessionChunk({ startMs: start, seq: 0, end: false, raid: null }, userId, accountId, gz);
  assert.ok(r.ok && !r.dup);
  const key = rules.tapeKey(userId, start, 0);
  assert.deepEqual(objects.get(key), gz);
  const row = await rowOf(r.sessionId, 0);
  assert.equal(row.data, null);
  assert.equal(row.dataKey, key);
  assert.equal(row.bytes, gz.length, 'bytes stays the stored gzip size (the storage quota counts it)');
  const [sess] = await db.select().from(s.replaySessions).where(eq(s.replaySessions.id, r.sessionId));
  assert.equal(sess.bytes, gz.length);

  const again = await rs.storeSessionChunk({ startMs: start, seq: 0, end: false, raid: null }, userId, accountId, gz);
  assert.ok(again.ok && again.dup && again.sessionId === r.sessionId);
  assert.equal(calls.put, 1, 'a retry of a held chunk answers before writing');
  assert.equal(calls.del.length, 0);
});

test('upload: a store that fails keeps the chunk in the row; no store at all does too', async () => {
  const start = NOW - 240_000;
  failPut = true;
  const r = await rs.storeSessionChunk({ startMs: start, seq: 0, end: false, raid: null }, userId, accountId, chunk(start, 0));
  assert.ok(r.ok && !r.dup);
  const row = await rowOf(r.sessionId, 0);
  assert.ok(row.data && row.data.length > 0);
  assert.equal(row.dataKey, null);

  tape.setTapeStoreForTests(null);
  const r2 = await rs.storeSessionChunk({ startMs: start, seq: 1, end: false, raid: null }, userId, accountId, chunk(start, 45_000));
  assert.ok(r2.ok);
  assert.equal((await rowOf(r2.sessionId, 1)).dataKey, null);
});

test('upload: a refused chunk (after the plugin’s last) leaves no object behind; size limits hold', async () => {
  const start = NOW - 360_000;
  const r = await rs.storeSessionChunk({ startMs: start, seq: 0, end: true, raid: null }, userId, accountId, chunk(start, 0));
  assert.ok(r.ok);
  const late = await rs.storeSessionChunk({ startMs: start, seq: 1, end: false, raid: null }, userId, accountId, chunk(start, 45_000));
  assert.ok(!late.ok && late.status === 409);
  assert.equal(objects.has(rules.tapeKey(userId, start, 1)), false);
  assert.deepEqual(calls.del, [rules.tapeKey(userId, start, 1)]);

  const big = Buffer.alloc(rules.SESSION_CHUNK_MAX_BYTES + 1);
  const tooBig = await rs.storeSessionChunk({ startMs: start, seq: 2, end: false, raid: null }, userId, accountId, big);
  assert.ok(!tooBig.ok && tooBig.status === 413);
  assert.equal(calls.put, 2, 'the first chunk and the refused late one; nothing for a refused size');
});

test('read: chunks come from the bucket or the row, joined the same; only after the owner check', async () => {
  const start = NOW - 600_000;
  const a = chunk(start, 0);
  const b = chunk(start, 45_000);
  const r = await rs.storeSessionChunk({ startMs: start, seq: 0, end: false, raid: null }, userId, accountId, a);
  assert.ok(r.ok);
  // A row from before the switch: its bytes in `data`.
  await db.insert(s.replaySessionChunks).values({ sessionId: r.sessionId, seq: 1, fromMs: start + 45_000, toMs: start + 46_200, ticks: 3, bytes: b.length, data: b, moments: [] });
  await db.update(s.replaySessions).set({ lastMs: start + 46_200 }).where(eq(s.replaySessions.id, r.sessionId));

  assert.deepEqual(await rs.sessionChunk(userId, r.sessionId, 0), a);
  assert.deepEqual(await rs.sessionChunk(userId, r.sessionId, 1), b);
  assert.equal(await rs.sessionChunk(userId, r.sessionId, 7), null);

  calls.get = 0;
  assert.equal(await rs.sessionChunk(otherUserId, r.sessionId, 0), null, 'not theirs');
  assert.equal(await rs.sessionWindow(otherUserId, r.sessionId, 0, 60_000), null);
  assert.equal(calls.get, 0, 'nothing is read from the bucket for someone else');

  const w = await rs.sessionWindow(userId, r.sessionId, 0, 50_000);
  assert.ok(w);
  assert.equal(w.replay.frames.length, 6, 'both chunks, one from each place');

  // A key whose object is missing reads as no chunk.
  objects.delete(rules.tapeKey(userId, start, 0));
  assert.equal(await rs.sessionChunk(userId, r.sessionId, 0), null);
});

test('moments: stale chunks are read again from the bucket', async () => {
  const start = NOW - 900_000;
  const r = await rs.storeSessionChunk({ startMs: start, seq: 0, end: false, raid: null }, userId, accountId, chunk(start, 0));
  assert.ok(r.ok);
  await db.update(s.replaySessionChunks).set({ moments: [] }).where(eq(s.replaySessionChunks.sessionId, r.sessionId));
  calls.get = 0;
  const o = await rs.sessionOverview(userId, r.sessionId);
  assert.ok(o);
  assert.equal(calls.get, 1);
  assert.equal(rules.momentsCurrent((await rowOf(r.sessionId, 0)).moments), true);
});

test('cut: a kept stretch is its own copy and outlives the session and its objects', async () => {
  const start = NOW - 1_200_000;
  const r = await rs.storeSessionChunk({ startMs: start, seq: 0, end: false, raid: null }, userId, accountId, chunk(start, 0));
  assert.ok(r.ok);
  const cut = await rs.cutSession(userId, r.sessionId, 0, 2_000, 'keep');
  assert.ok(cut.ok);
  assert.equal(await rs.deleteSession(userId, r.sessionId), true);
  assert.deepEqual(calls.del, [rules.tapeKey(userId, start, 0)]);
  const [kept] = await db.select().from(s.clipReplays).where(eq(s.clipReplays.clipId, cut.clipId));
  assert.ok(kept.data && kept.data.length > 0);
});

test('delete: only the owner deletes, and the objects go with the rows', async () => {
  const start = NOW - 1_500_000;
  const r = await rs.storeSessionChunk({ startMs: start, seq: 0, end: false, raid: null }, userId, accountId, chunk(start, 0));
  assert.ok(r.ok);
  assert.equal(await rs.deleteSession(otherUserId, r.sessionId), false);
  assert.equal(calls.del.length, 0);
  assert.equal(await rs.deleteSession(userId, r.sessionId), true);
  assert.equal(objects.has(rules.tapeKey(userId, start, 0)), false);
});

test('sweep: sessions past 90 days go with their objects; a dry run touches nothing', async () => {
  const start = NOW - 1_800_000;
  const r = await rs.storeSessionChunk({ startMs: start, seq: 0, end: false, raid: null }, userId, accountId, chunk(start, 0));
  assert.ok(r.ok);
  const later = new Date(start + rules.SESSION_RETENTION_MS + 60_000);
  const dry = await rs.purgeOldSessions(later, { dryRun: true });
  assert.ok(dry.sessions >= 1);
  assert.equal(calls.del.length, 0);
  await rs.purgeOldSessions(later);
  assert.ok(calls.del.includes(rules.tapeKey(userId, start, 0)));
  assert.equal((await db.select().from(s.replaySessions).where(eq(s.replaySessions.id, r.sessionId))).length, 0);
});

test('erase: deleting the person deletes their tape objects too', async () => {
  const p = await person('Leaver');
  const start = NOW - 60_000;
  const r = await rs.storeSessionChunk({ startMs: start, seq: 0, end: false, raid: null }, p.userId, p.accountId, chunk(start, 0));
  assert.ok(r.ok);
  const deleted: string[] = [];
  const e = await erasePerson({ userId: p.userId, delClipKeys: async (keys) => void deleted.push(...keys) });
  assert.ok(e.ok && !e.alreadyGone);
  assert.ok(deleted.includes(rules.tapeKey(p.userId, start, 0)));
  assert.equal((await db.select().from(s.replaySessions).where(eq(s.replaySessions.userId, p.userId))).length, 0);
});

test('the database refuses a chunk that holds its tape nowhere', async () => {
  const start = NOW - 30_000;
  const r = await rs.storeSessionChunk({ startMs: start, seq: 0, end: false, raid: null }, userId, accountId, chunk(start, 0));
  assert.ok(r.ok);
  await assert.rejects(db.insert(s.replaySessionChunks).values({ sessionId: r.sessionId, seq: 5, fromMs: start, toMs: start, ticks: 1, bytes: 1, moments: [] }));
});

test('merge: a merged-away character takes its sessions’ tape objects with it', async () => {
  const { mergeSeats } = await import('../src/lib/mergeSeats.ts');
  const [clan] = await db.insert(s.clans).values({ slug: 'tape', name: 'Tape Clan' }).returning();
  const [p1] = await db.insert(s.players).values({ displayName: 'Old Tape' }).returning();
  const [u1] = await db.insert(s.users).values({ displayName: 'Old Tape', playerId: p1.id }).returning();
  const [oldAcct] = await db.insert(s.accounts).values({ playerId: p1.id, rsn: 'Old Tape', rsnNormalized: 'old tape', accountHash: 'hash-old-tape' }).returning();
  const [oldSeat] = await db.insert(s.clanMemberships).values({ clanId: clan.id, accountId: oldAcct.id, kind: 'member', source: 'roster', leftAt: '2026-09-27 10:00:00' }).returning();
  const [p2] = await db.insert(s.players).values({ displayName: 'New Tape' }).returning();
  const [newAcct] = await db.insert(s.accounts).values({ playerId: p2.id, rsn: 'New Tape', rsnNormalized: 'new tape' }).returning();
  const [newSeat] = await db.insert(s.clanMemberships).values({ clanId: clan.id, accountId: newAcct.id, kind: 'member', source: 'roster', rank: 'general' }).returning();

  const start = NOW - 90_000;
  const r = await rs.storeSessionChunk({ startMs: start, seq: 0, end: false, raid: null }, u1.id, oldAcct.id, chunk(start, 0));
  assert.ok(r.ok);
  const key = rules.tapeKey(u1.id, start, 0);
  assert.deepEqual(await tape.tapeKeysOfAccounts(db, [oldAcct.id]), [key]);
  assert.deepEqual(await tape.tapeKeysOfAccounts(db, [newAcct.id]), []);

  const m = await mergeSeats({ clanId: clan.id, sourceId: oldSeat.id, targetId: newSeat.id, actorUserId: null });
  assert.ok(m.ok, JSON.stringify(m));
  assert.equal((await db.select().from(s.accounts).where(eq(s.accounts.id, oldAcct.id))).length, 0, 'the source account went');
  assert.equal((await db.select().from(s.replaySessions).where(eq(s.replaySessions.id, r.sessionId))).length, 0);
  assert.ok(calls.del.includes(key));
  assert.equal(objects.has(key), false);
});

test('quota: info box images go to the shared store, after the scrub; `bytes` counts only the tape kept', async () => {
  const img = await import('../src/lib/replayImageStore.ts');
  const images = new Map<string, Buffer>();
  img.setImageStoreForTests({
    has: async (k) => images.has(k),
    put: async (k, b) => void images.set(k, Buffer.from(b)),
    get: async (k) => images.get(k) ?? null,
  });
  try {
    // A 32 x 32 PNG header (all the checks read) with enough after it to weigh something.
    const ihdr = Buffer.alloc(25);
    ihdr.writeUInt32BE(13, 0);
    ihdr.write('IHDR', 4, 'latin1');
    ihdr.writeUInt32BE(32, 8);
    ihdr.writeUInt32BE(32, 12);
    const png = Buffer.concat([Buffer.from([0x89, 0x50, 0x4e, 0x47, 0x0d, 0x0a, 0x1a, 0x0a]), ihdr, Buffer.from(Array.from({ length: 4000 }, (_, i) => (i * 7919) & 255))]);
    const start = NOW - 3_000_000;
    const ui = { ib: [['X', '', 'null', '11']], ibi: { '11': png.toString('base64') }, chat: [[3, 'Friend', 'a private message'], [0, '', 'public']] };
    const gz = gzipSync(Buffer.from(JSON.stringify({ v: 1, frames: [0, 600, 1200].map((d, i) => [start + d, 0, [actor('me')], [], [], i === 0 ? ui : null, 0]) })));
    const r = await rs.storeSessionChunk({ startMs: start, seq: 0, end: false, raid: null }, userId, accountId, gz);
    assert.ok(r.ok && !r.dup);
    assert.equal(images.size, 1, 'the image is stored once, shared');
    const key = rules.tapeKey(userId, start, 0);
    const stored = objects.get(key)!;
    const kept = JSON.parse(gunzipSync(stored).toString());
    assert.deepEqual(kept.frames[0][5].ibi['11'], { $img: [...images.keys()][0].slice('replays/img/'.length, -'.png'.length) });
    assert.deepEqual(kept.frames[0][5].chat, [[0, '', 'public']], 'the private message is still scrubbed');
    assert.ok(stored.length < gz.length, 'smaller than what came');
    const row = await rowOf(r.sessionId, 0);
    assert.equal(row.bytes, stored.length, 'the quota counts the stored tape, not what came nor the shared image');
    const [sess] = await db.select().from(s.replaySessions).where(eq(s.replaySessions.id, r.sessionId));
    assert.equal(sess.bytes, stored.length);
    // Deleting the session leaves the shared image: other tapes name it.
    assert.ok(await rs.deleteSession(userId, r.sessionId));
    assert.equal(images.size, 1);
  } finally {
    img.setImageStoreForTests(undefined);
  }
});
