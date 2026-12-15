// "Keep a replay" saves the live stream itself (lib/liveKeep), against a real database with an in-memory bucket:
// a stream kept from its start becomes one recording of whole key-span chunks in the normal format and place,
// closed and shared with exactly its audience at the end; turned on mid-stream it saves the ring's last minutes,
// off stops saving and keeps what was saved private, on again saves only from then; what a recording must never
// keep is gone; staff ending it keeps it private; out of storage it stops and says so; erasing the person takes
// it with the rest.
//
// Needs the test database (tests/helpers/testDb.ts). Run: npx tsx --test --test-concurrency=1 tests/live-keep-db.test.ts

import { test, before, after } from 'node:test';
import assert from 'node:assert/strict';
import { asc, eq } from 'drizzle-orm';

import { useTestDatabase, resetDatabase, dropDatabase, loadDb } from './helpers/testDb.ts';
import { CLIP_DEFAULTS } from '../src/lib/clipRules.ts';
import { readTape, writeTape } from '../src/lib/tapeCodec.ts';

const DB = useTestDatabase('live-keep-db');
process.env.OSRS_CACHE_DIR = '/nonexistent-osrs-cache';

let db: Awaited<ReturnType<typeof loadDb>>['db'];
let pool: Awaited<ReturnType<typeof loadDb>>['pool'];
let s: Awaited<ReturnType<typeof loadDb>>['schema'];
let live: typeof import('../src/lib/liveStream.ts');
let keep: typeof import('../src/lib/liveKeep.ts');
let replay: typeof import('../src/lib/liveReplay.ts');
let rs: typeof import('../src/lib/replaySession.ts');

const objects = new Map<string, Buffer>();
const memStore = {
  put: async (key: string, gz: Buffer) => void objects.set(key, Buffer.from(gz)),
  get: async (key: string) => objects.get(key) ?? null,
  del: async (keys: string[]) => {
    for (const k of keys) objects.delete(k);
  },
};

let n = 0;
async function person(clips: Partial<typeof CLIP_DEFAULTS> = {}) {
  n += 1;
  const [pl] = await db.insert(s.players).values({ displayName: `Keeper${n}` }).returning();
  const [user] = await db
    .insert(s.users)
    .values({ displayName: `Keeper${n}`, playerId: pl.id, notifyPrefs: JSON.stringify({ clips: { ...CLIP_DEFAULTS, obs: false, liveDelay: 0, ...clips } }) })
    .returning();
  const [a] = await db.insert(s.accounts).values({ playerId: pl.id, rsn: `Keeper${n}`, rsnNormalized: `keeper${n}` }).returning();
  return { userId: user.id, accountId: a.id };
}

const tick = (ms: number, hud: Record<string, unknown> | null = null) => [ms, 0, [['me', -1, 6400 + (ms % 7) * 128, 6400, 0, -1, 808]], [], [], hud, 1];
const BATCH_MS = 2_000;
/** Batch `seq` of a stream started at `start`: three ticks, a key batch every 30 s carrying the interface. */
function batch(start: number, seq: number, extra: Record<string, unknown> = {}) {
  const at = start + seq * BATCH_MS;
  const key = seq % 15 === 0;
  const frames = [tick(at, key ? { inv: [], ...extra } : Object.keys(extra).length ? extra : null), tick(at + 600), tick(at + 1200)];
  return { gz: writeTape({ v: 1, frames: frames as unknown[][], looks: {} }), key, at };
}

/** Sends batches [from, to) as Reel would, the clock just after each; the last one ends the stream when `end`. */
async function feed(who: { userId: number; accountId: number }, start: number, from: number, to: number, opts: { end?: boolean; clanId?: number | null; extra?: (seq: number) => Record<string, unknown> } = {}) {
  for (let seq = from; seq < to; seq++) {
    const b = batch(start, seq, opts.extra?.(seq) ?? {});
    const end = !!opts.end && seq === to - 1;
    const r = await live.storeLiveBatch({ startMs: start, seq, end, key: b.key }, who.userId, who.accountId, opts.clanId ?? null, b.gz, b.at + 1_400);
    assert.ok(r.ok, `batch ${seq}: ${JSON.stringify(r)}`);
  }
}

const streamOf = async (userId: number) => (await db.select().from(s.replayStreams).where(eq(s.replayStreams.userId, userId)))[0];
const chunksOf = async (sessionId: number) => db.select().from(s.replaySessionChunks).where(eq(s.replaySessionChunks.sessionId, sessionId)).orderBy(asc(s.replaySessionChunks.seq));
const sessionOf = async (id: number) => (await db.select().from(s.replaySessions).where(eq(s.replaySessions.id, id)))[0];

before(async () => {
  await resetDatabase(DB);
  ({ db, pool, schema: s } = await loadDb());
  live = await import('../src/lib/liveStream.ts');
  keep = await import('../src/lib/liveKeep.ts');
  replay = await import('../src/lib/liveReplay.ts');
  rs = await import('../src/lib/replaySession.ts');
  (await import('../src/lib/replayTape.ts')).setTapeStoreForTests(memStore);
});

after(async () => {
  (await import('../src/lib/replayTape.ts')).setTapeStoreForTests(undefined);
  await pool.end();
  await dropDatabase(DB);
});

test('kept from the start: one recording of whole key spans, closed and shared with the stream’s audience at the end', async () => {
  const who = await person({ liveKeep: true, liveVis: 'public' });
  const start = Date.now() - 400_000;
  // 150 s: key batches at 0, 30, 60, 90 and 120 s.
  await feed(who, start, 0, 75, { end: true });
  const st = await streamOf(who.userId);
  assert.equal(st.publicReplay, true, 'on from the start by the person’s default');
  await keep.flushKeep(st.id);
  const shared = await keep.finishKeep(st.id, start + 75 * BATCH_MS + 20_000);
  const row = await streamOf(who.userId);
  assert.ok(row.keepSessionId != null);
  assert.equal(shared, row.keepSessionId);
  assert.equal(row.replaySessionId, row.keepSessionId);
  assert.equal(row.replayShare, 'public');
  const sess = await sessionOf(row.keepSessionId!);
  assert.equal(sess.userId, who.userId);
  assert.equal(sess.clientKey, st.id, 'keyed by the stream, never a plugin’s start time');
  assert.equal(sess.visibility, 'public');
  assert.equal(sess.startedAt.getTime(), start, 'starts at its first tick');
  const chunks = await chunksOf(sess.id);
  assert.equal(sess.endSeq, chunks[chunks.length - 1].seq, 'closed');
  assert.equal(sess.chunks, chunks.length);
  assert.equal(sess.ticks, 75 * 3, 'every tick, once');
  // Each chunk in the bucket, in the normal format, playing on its own from a whole interface.
  let prevTo = -Infinity;
  for (const c of chunks) {
    assert.equal(c.data, null);
    assert.ok(c.dataKey && objects.has(c.dataKey));
    const tape = readTape(await rs.sessionChunk(who.userId, sess.id, c.seq));
    assert.ok(tape);
    assert.equal(tape.frames[0][0], c.fromMs);
    assert.ok(tape.frames[0][5] && typeof tape.frames[0][5] === 'object', 'starts with the interface');
    assert.ok(c.toMs - c.fromMs <= 90_000);
    assert.ok(c.fromMs > prevTo, 'no overlap');
    prevTo = c.toMs;
  }
  assert.equal(chunks[0].fromMs, start);
  assert.equal(chunks[chunks.length - 1].toMs, start + 74 * BATCH_MS + 1200);
  // Plays as any recording: the overview the player opens covers the whole stream with no gap, and a stretch
  // across two chunks comes back as one replay, every tick in order, starting from the whole interface.
  const ov = (await rs.sessionOverview(who.userId, sess.id))!;
  assert.equal(ov.live, false);
  assert.equal(ov.chunks.length, chunks.length);
  for (let i = 1; i < ov.spans.length; i++) assert.ok(ov.spans[i][0] - ov.spans[i - 1][1] < 1_000, 'no gap between chunks');
  const across = chunks[0].toMs - 10_000;
  const win = await rs.sessionWindow(who.userId, sess.id, across - start, across - start + 20_000);
  assert.ok(win && win !== 'too-big');
  const ms = win.replay.frames.map((f) => f[0] as number);
  assert.ok(ms.some((m) => m > chunks[0].toMs), 'reaches into the next chunk');
  assert.deepEqual(ms, [...ms].sort((a, b) => a - b));
  assert.ok(win.replay.frames[0][5] && 'inv' in (win.replay.frames[0][5] as object), 'the first tick carries the interface');
  // The watch page offers it to anyone who could watch the stream.
  const streamRow = (await live.streamByKey(st.key))!;
  assert.equal(await replay.replayFor(streamRow, null, async () => false), `/replay/session/${sess.id}`);
  // Twice is nothing more.
  assert.equal(await keep.finishKeep(st.id), null);
  assert.equal((await chunksOf(sess.id)).length, chunks.length);
});

test('what a recording never keeps is gone from the saved replay', async () => {
  const who = await person({ liveKeep: true });
  const start = Date.now() - 300_000;
  const secret = { ov: ['Secret/Overlay'], grp: { party: 'abc', inst: 'def' }, chat: [[3, 'Friend', 'private hello'], [0, '', 'Welcome to World 302']], pm: [['Mate', 99, 99]] };
  await feed(who, start, 0, 40, { end: true, extra: (seq) => (seq % 15 === 0 || seq === 7 ? secret : {}) });
  const st = await streamOf(who.userId);
  await keep.finishKeep(st.id, start + 40 * BATCH_MS + 20_000);
  const row = await streamOf(who.userId);
  const all: string[] = [];
  for (const c of await chunksOf(row.keepSessionId!)) all.push(JSON.stringify(readTape(await rs.sessionChunk(who.userId, row.keepSessionId!, c.seq))));
  const text = all.join('\n');
  assert.ok(text.length > 0);
  assert.doesNotMatch(text, /Secret\/Overlay/, 'no drawn overlays (ov)');
  assert.doesNotMatch(text, /"grp"|abc|def/, 'no party or instance hashes (grp)');
  assert.doesNotMatch(text, /private hello/, 'no private messages');
  assert.doesNotMatch(text, /World 302/, 'World Hider never seen off: no world number');
  assert.match(text, /World XXX/);
  assert.doesNotMatch(text, /"pm"|Mate/, 'no party members');
});

test('on mid-stream saves the ring’s last minutes; off stops and keeps it private; on again saves only from then', async () => {
  const who = await person({ liveVis: 'public' });
  const start = Date.now() - 900_000;
  await feed(who, start, 0, 120);
  let st = (await live.streamByKey((await streamOf(who.userId)).key))!;
  assert.equal(st.publicReplay, false);
  const ringHeld = await db.select({ seq: s.replayStreamBatches.seq, key: s.replayStreamBatches.key }).from(s.replayStreamBatches).where(eq(s.replayStreamBatches.streamId, st.id));
  const firstKey = Math.min(...ringHeld.filter((b) => b.key).map((b) => b.seq));
  assert.ok(firstKey > 0, 'the ring has let the start go');
  // On mid-stream (the stream is running: its last batch just came).
  const on = await replay.setPublicReplay(st, who.userId, true, start + 120 * BATCH_MS);
  assert.deepEqual(on, { ok: true, publicReplay: true });
  await keep.flushKeep(st.id);
  await feed(who, start, 120, 160);
  st = (await live.streamByKey(st.key))!;
  const off = await replay.setPublicReplay(st, who.userId, false, start + 160 * BATCH_MS);
  assert.deepEqual(off, { ok: true, publicReplay: false });
  st = (await live.streamByKey(st.key))!;
  const sessionId = st.keepSessionId!;
  assert.ok(sessionId);
  const saved = await chunksOf(sessionId);
  assert.equal(saved[0].fromMs, start + firstKey * BATCH_MS, 'from the oldest key batch the ring held');
  assert.equal(saved[saved.length - 1].toMs, start + 159 * BATCH_MS + 1200, 'off saved everything up to it');
  assert.equal((await sessionOf(sessionId)).visibility, null, 'private while live, and off keeps it private');
  assert.equal(st.keepSeq, 159);
  // Off for a while, then on again: only what comes after.
  await feed(who, start, 160, 190);
  st = (await live.streamByKey(st.key))!;
  await replay.setPublicReplay(st, who.userId, true, start + 190 * BATCH_MS);
  await feed(who, start, 190, 240, { end: true });
  await keep.finishKeep(st.id, start + 240 * BATCH_MS + 20_000);
  const all = await chunksOf(sessionId);
  const offFrom = start + 160 * BATCH_MS;
  const offTo = start + 190 * BATCH_MS;
  for (const c of all) assert.ok(c.toMs < offFrom || c.fromMs >= offTo, `chunk ${c.seq} holds nothing of the off stretch`);
  assert.ok(all.some((c) => c.fromMs >= offTo), 'saved again after');
  const sess = await sessionOf(sessionId);
  assert.equal(sess.visibility, 'public', 'on at the end: shared');
  assert.equal((await db.select().from(s.replaySessions).where(eq(s.replaySessions.userId, who.userId))).length, 1, 'one recording for the stream');
});

test('a clan stream shares with its clan; a stream staff ended stays private', async () => {
  const [clan] = await db.insert(s.clans).values({ name: 'Keepers', slug: 'keepers' } as never).returning();
  const who = await person({ liveKeep: true, liveVis: 'clan' });
  await db.insert(s.clanMemberships).values({ clanId: clan.id, accountId: who.accountId, kind: 'member' });
  const start = Date.now() - 300_000;
  await feed(who, start, 0, 40, { end: true, clanId: clan.id });
  let st = await streamOf(who.userId);
  await keep.finishKeep(st.id, start + 40 * BATCH_MS + 20_000);
  st = await streamOf(who.userId);
  const sess = await sessionOf(st.keepSessionId!);
  assert.deepEqual([sess.visibility, sess.clanId], ['clan', clan.id]);

  const other = await person({ liveKeep: true, liveVis: 'public' });
  const start2 = Date.now() - 200_000;
  await feed(other, start2, 0, 40);
  const row = (await live.streamByKey((await streamOf(other.userId)).key))!;
  const { endStream } = await import('../src/lib/liveMod.ts');
  assert.ok(await endStream(row, other.userId, 'staff', start2 + 40 * BATCH_MS));
  assert.equal(await keep.finishKeep(row.id, start2 + 40 * BATCH_MS + 20_000), null);
  const after = await streamOf(other.userId);
  assert.ok(after.keepSessionId);
  assert.equal((await sessionOf(after.keepSessionId!)).visibility, null, 'staff ended it: private');
});

test('out of storage: saving stops, nothing else of theirs is deleted, and the host bar says why', async () => {
  const who = await person({ liveKeep: true });
  // Their recordings already fill the free 5 GB.
  const [old] = await db
    .insert(s.replaySessions)
    .values([0, 1, 2].map((i) => ({ userId: who.userId, accountId: who.accountId, clientKey: 1_700_000_000_000 + i, startedAt: new Date(), lastMs: Date.now(), bytes: 2_000_000_000 })))
    .returning();
  const start = Date.now() - 300_000;
  await feed(who, start, 0, 70);
  const st = await streamOf(who.userId);
  await keep.flushKeep(st.id);
  const row = await streamOf(who.userId);
  assert.equal(row.keepStop, 'room');
  assert.equal(row.keepSessionId, null, 'nothing saved, no empty recording');
  assert.ok(await sessionOf(old.id), 'their other recording stays');
  const state = await live.streamState((await live.streamByKey(st.key))!, { viewer: null, own: true });
  assert.match(state.keep?.stop ?? '', /out of storage/);
  const viewer = await live.streamState((await live.streamByKey(st.key))!, { viewer: null, own: false });
  assert.equal(viewer.keep, undefined, 'only the streamer is told');
});

test('erasing the person takes the saved replay and its tape', async () => {
  const who = await person({ liveKeep: true });
  const start = Date.now() - 300_000;
  await feed(who, start, 0, 40, { end: true });
  const st = await streamOf(who.userId);
  await keep.finishKeep(st.id, start + 40 * BATCH_MS + 20_000);
  const sessionId = (await streamOf(who.userId)).keepSessionId!;
  const keys = (await chunksOf(sessionId)).map((c) => c.dataKey!);
  assert.ok(keys.length > 0);
  const { erasePerson } = await import('../src/lib/erasePerson.ts');
  const deleted: string[] = [];
  await erasePerson({ userId: who.userId, delClipKeys: async (k) => void deleted.push(...k) });
  assert.equal(await sessionOf(sessionId), undefined);
  for (const k of keys) assert.ok(deleted.includes(k) || !objects.has(k), `tape ${k} deleted`);
});

test('past its length cap a kept stream stops (never rolls into another recording), and the reason is kept', async () => {
  const who = await person();
  const streamId = 900_001;
  const start = Date.now() - 7 * 3_600_000;
  const at = (ms: number) => writeTape({ v: 1, frames: [tick(ms, { inv: [] }), tick(ms + 600)] as unknown[][], looks: {} });
  const opts = { live: { clientKey: streamId, startMs: start, hider: null } };
  const first = await rs.storeSessionChunk({ startMs: start, seq: 3000, end: false, raid: null }, who.userId, who.accountId, at(start), start + 2_000, opts);
  assert.ok(first.ok);
  // Hours later, no logout or idle roll: the same recording.
  const later = await rs.storeSessionChunk({ startMs: start, seq: 3001, end: false, raid: null }, who.userId, who.accountId, at(start + 3 * 3_600_000), start + 3 * 3_600_000 + 2_000, opts);
  assert.ok(later.ok && later.sessionId === first.sessionId, 'a three hour gap stays one replay');
  const over = await rs.storeSessionChunk({ startMs: start, seq: 3002, end: false, raid: null }, who.userId, who.accountId, at(start + 6 * 3_600_000 + 60_000), Date.now(), opts);
  assert.ok(!over.ok && over.status === 409);
  const rows = await db.select().from(s.replaySessions).where(eq(s.replaySessions.userId, who.userId));
  assert.equal(rows.length, 1, 'no second recording');
  assert.equal(rows[0].closed, 'cap');
});

test('a busy span too big for one chunk is saved as several, each playing on its own', async () => {
  const { randomBytes } = await import('node:crypto');
  const who = await person({ liveKeep: true });
  const start = Date.now() - 300_000;
  // Incompressible chat lines: about 40 KB a batch, 600 KB a 30 s span.
  await feed(who, start, 0, 40, { end: true, extra: () => ({ chat: [[0, '', randomBytes(30_000).toString('base64')]] }) });
  const st = await streamOf(who.userId);
  await keep.finishKeep(st.id, start + 40 * BATCH_MS + 20_000);
  const sessionId = (await streamOf(who.userId)).keepSessionId!;
  const chunks = await chunksOf(sessionId);
  assert.ok(chunks.length > 3, `split (${chunks.length} chunks)`);
  const sess = await sessionOf(sessionId);
  assert.equal(sess.ticks, 40 * 3, 'nothing left out');
  for (const c of chunks) {
    assert.ok(c.bytes <= 512 * 1024);
    const tape = readTape(await rs.sessionChunk(who.userId, sessionId, c.seq))!;
    assert.ok(tape.frames[0][5] && 'inv' in (tape.frames[0][5] as object), `chunk ${c.seq} starts from the whole interface`);
  }
});
