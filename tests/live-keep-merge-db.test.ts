// A kept live stream and Anvil Reel's Record session on the same character make ONE recording (lib/liveKeep,
// lib/replaySession), against a real database with an in-memory bucket: the stream writes into Reel's recording
// running when it starts, or a Reel recording begun meanwhile joins the stream's; each stretch is stored once
// (an older Reel that uploads everything is cut to what's new); the player's overview and window reads see one
// recording in time order. The recording's copy is made from what Reel sent by the recording rules (the owner
// keeps what their recordings keep), the viewers' live copy by the stream's, and anyone the recording is shared
// with gets its chat by the owner's recording switches as they stand at read time.
//
// Needs the test database (tests/helpers/testDb.ts). Run: npx tsx --test --test-concurrency=1 tests/live-keep-merge-db.test.ts

import { test, before, after } from 'node:test';
import assert from 'node:assert/strict';
import { and, asc, eq } from 'drizzle-orm';
import { gunzipSync } from 'node:zlib';
import { AsyncLocalStorage } from 'node:async_hooks';

import { useTestDatabase, resetDatabase, dropDatabase, loadDb } from './helpers/testDb.ts';
import { CLIP_DEFAULTS } from '../src/lib/clipRules.ts';
import { readTape, writeTape } from '../src/lib/tapeCodec.ts';
import { chatShown } from '../src/lib/chatShowRules.ts';
import { KEEP_SEQ_BASE } from '../src/lib/liveKeepRules.ts';

(globalThis as { AsyncLocalStorage?: unknown }).AsyncLocalStorage ??= AsyncLocalStorage;

const DB = useTestDatabase('live-keep-merge-db');
process.env.OSRS_CACHE_DIR = '/nonexistent-osrs-cache';

let db: Awaited<ReturnType<typeof loadDb>>['db'];
let pool: Awaited<ReturnType<typeof loadDb>>['pool'];
let s: Awaited<ReturnType<typeof loadDb>>['schema'];
let live: typeof import('../src/lib/liveStream.ts');
let keep: typeof import('../src/lib/liveKeep.ts');
let rs: typeof import('../src/lib/replaySession.ts');
let auth: typeof import('../src/lib/auth.ts');
let access: typeof import('../src/lib/recordingAccess.ts');

/** A route called as `userId` (null: signed out), as live-follow-db does. */
async function call(userId: number | null, fn: (req: Request) => Promise<Response>, url: string, ip = '10.0.2.9'): Promise<{ status: number; res: Response }> {
  const { workAsyncStorage } = await import('next/dist/server/app-render/work-async-storage.external.js');
  const { workUnitAsyncStorage } = await import('next/dist/server/app-render/work-unit-async-storage.external.js');
  const { RequestCookiesAdapter } = await import('next/dist/server/web/spec-extension/adapters/request-cookies.js');
  const { HeadersAdapter } = await import('next/dist/server/web/spec-extension/adapters/headers.js');
  const { RequestCookies } = await import('next/dist/server/web/spec-extension/cookies.js');
  const headers = new Headers({ 'x-forwarded-for': ip });
  if (userId != null) headers.set('cookie', `admin_session=${auth.signUserToken(userId, `u${userId}`, 'member')}`);
  const req = new Request(`https://example.test${url}`, { headers });
  const store = { type: 'request', phase: 'render', headers: HeadersAdapter.seal(new Headers(headers)), cookies: RequestCookiesAdapter.seal(new RequestCookies(headers)) };
  const res = await workAsyncStorage.run({ route: '/test' } as never, () => workUnitAsyncStorage.run(store as never, () => fn(req)));
  return { status: res.status, res };
}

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
  const [pl] = await db.insert(s.players).values({ displayName: `Merger${n}` }).returning();
  const [user] = await db
    .insert(s.users)
    .values({ displayName: `Merger${n}`, playerId: pl.id, notifyPrefs: JSON.stringify({ clips: { ...CLIP_DEFAULTS, obs: false, liveDelay: 0, ...clips } }) })
    .returning();
  const [a] = await db.insert(s.accounts).values({ playerId: pl.id, rsn: `Merger${n}`, rsnNormalized: `merger${n}` }).returning();
  return { userId: user.id, accountId: a.id };
}

const tick = (ms: number, hud: Record<string, unknown> | null = null) => [ms, 0, [['me', -1, 6400 + (ms % 7) * 128, 6400, 0, -1, 808]], [], [], hud, 1];
const BATCH_MS = 2_000;
function batch(start: number, seq: number, extra: Record<string, unknown> = {}) {
  const at = start + seq * BATCH_MS;
  const key = seq % 15 === 0;
  const frames = [tick(at, key ? { inv: [], ...extra } : Object.keys(extra).length ? extra : null), tick(at + 600), tick(at + 1200)];
  return { gz: writeTape({ v: 1, frames: frames as unknown[][], looks: {} }), key, at };
}
async function feed(who: { userId: number; accountId: number }, start: number, from: number, to: number, opts: { end?: boolean; extra?: (seq: number) => Record<string, unknown> } = {}) {
  const replies = [];
  for (let seq = from; seq < to; seq++) {
    const b = batch(start, seq, opts.extra?.(seq) ?? {});
    const end = !!opts.end && seq === to - 1;
    const r = await live.storeLiveBatch({ startMs: start, seq, end, key: b.key }, who.userId, who.accountId, null, b.gz, b.at + 1_400);
    assert.ok(r.ok, `batch ${seq}: ${JSON.stringify(r)}`);
    replies.push(r);
  }
  return replies;
}

/** A Reel recording chunk: 45 s of ticks 600 ms apart from `from` (the first carrying the interface). */
function reelChunk(from: number, ms = 45_000) {
  const frames = [];
  for (let t = from; t < from + ms; t += 600) frames.push(tick(t, t === from ? { inv: [] } : null));
  return writeTape({ v: 1, frames: frames as unknown[][], looks: {} });
}
const reel = (who: { userId: number; accountId: number }, reelStart: number, seq: number, from: number, now: number, end = false, ms = 45_000) =>
  rs.storeSessionChunk({ startMs: reelStart, seq, end, raid: null }, who.userId, who.accountId, reelChunk(from, ms), now);

const streamOf = async (userId: number) => (await db.select().from(s.replayStreams).where(eq(s.replayStreams.userId, userId)))[0];
const sessionsOf = async (userId: number) => db.select().from(s.replaySessions).where(eq(s.replaySessions.userId, userId));
const chunksOf = async (sessionId: number) => db.select().from(s.replaySessionChunks).where(eq(s.replaySessionChunks.sessionId, sessionId)).orderBy(asc(s.replaySessionChunks.fromMs));

/** One recording, each stretch once: chunks in time order never overlap, and the ticks stored are each held once. */
async function assertOnce(userId: number, sessionId: number) {
  const chunks = await chunksOf(sessionId);
  for (let i = 1; i < chunks.length; i++) assert.ok(chunks[i].fromMs > chunks[i - 1].toMs, `chunk ${chunks[i].seq} overlaps ${chunks[i - 1].seq}`);
  const ticks: number[] = [];
  for (const c of chunks) ticks.push(...readTape(await rs.sessionChunk(userId, sessionId, c.seq))!.frames.map((f) => f[0] as number));
  assert.equal(new Set(ticks).size, ticks.length, 'no tick stored twice');
  const sess = (await db.select().from(s.replaySessions).where(eq(s.replaySessions.id, sessionId)))[0];
  assert.equal(sess.chunks, chunks.length);
  assert.equal(sess.bytes, chunks.reduce((a, c) => a + c.bytes, 0), 'storage counts each stored chunk once');
  return chunks;
}

before(async () => {
  await resetDatabase(DB);
  ({ db, pool, schema: s } = await loadDb());
  live = await import('../src/lib/liveStream.ts');
  keep = await import('../src/lib/liveKeep.ts');
  rs = await import('../src/lib/replaySession.ts');
  auth = await import('../src/lib/auth.ts');
  access = await import('../src/lib/recordingAccess.ts');
  (await import('../src/lib/replayTape.ts')).setTapeStoreForTests(memStore);
});

after(async () => {
  (await import('../src/lib/replayTape.ts')).setTapeStoreForTests(undefined);
  await pool.end();
  await dropDatabase(DB);
});

test('Reel recording first, then a kept stream: one recording, each stretch once, continuous in time order', async () => {
  const who = await person({ liveKeep: true, liveVis: 'public' });
  const start = Date.now() - 900_000;
  const reelStart = start - 120_000;
  // Reel's recording before the stream (its third chunk runs 14.4 s into the stream).
  for (let q = 0; q < 3; q++) assert.ok((await reel(who, reelStart, q, reelStart + q * 45_000, reelStart + (q + 1) * 45_000 + 1_000)).ok);
  const reelId = (await sessionsOf(who.userId))[0].id;
  // The stream, kept from its start: the live reply says so (Reel skips its own uploads meanwhile).
  const replies = await feed(who, start, 0, 60, { end: true });
  assert.ok(replies.every((r) => r.ok && r.keep === true), 'every live reply says the stream is kept');
  const st = await streamOf(who.userId);
  await keep.flushKeep(st.id);
  await keep.finishKeep(st.id, start + 60 * BATCH_MS + 20_000);
  const row = await streamOf(who.userId);
  assert.equal(row.keepSessionId, reelId, 'the stream wrote into Reel’s recording');
  assert.equal(row.replaySessionId, reelId, 'and that recording is the one shared');
  // An older Reel uploads the stretch it should have skipped: nothing of it is stored twice.
  const old = await reel(who, reelStart, 3, start + 15_000, start + 61_000, false, 44_000);
  assert.ok(old.ok && old.dup, 'a chunk the stream already holds is dropped');
  // After the stream: Reel's next chunk reaches back into the kept stretch (cut to what's new), then its end.
  assert.ok((await reel(who, reelStart, 4, start + 105_000, start + 151_000)).ok);
  assert.ok((await reel(who, reelStart, 5, start + 150_000, start + 196_000, true)).ok);
  const all = await sessionsOf(who.userId);
  assert.equal(all.length, 1, 'one recording');
  const sess = all[0];
  assert.equal(sess.endSeq, 5, 'closed by Reel’s own end, not the stream’s');
  const chunks = await assertOnce(who.userId, sess.id);
  assert.ok(chunks.some((c) => c.seq >= KEEP_SEQ_BASE) && chunks.some((c) => c.seq < KEEP_SEQ_BASE), 'parts from both');
  // The player's overview: no gap where either had data.
  const ov = (await rs.sessionOverview(who.userId, sess.id))!;
  for (let i = 1; i < ov.chunks.length; i++) assert.ok(ov.chunks[i][1] - ov.chunks[i - 1][2] <= 1_200, `gap before chunk ${ov.chunks[i][0]}`);
  assert.equal(ov.chunks[0][1], 0);
  // A window across Reel's part into the stream's and on into Reel's again: one replay, every tick once, in order.
  const base = sess.startedAt.getTime();
  for (const at of [start + 5_000, start + 115_000]) {
    const win = await rs.sessionWindow(who.userId, sess.id, at - base, at - base + 30_000);
    assert.ok(win && win !== 'too-big');
    const ms = win.replay.frames.map((f) => f[0] as number);
    assert.deepEqual(ms, [...new Set(ms)].sort((a, b) => a - b), 'in order, once');
    assert.ok(ms[0] <= at + 1_200 && ms[ms.length - 1] >= at + 28_000, 'covers the stretch');
    assert.ok(win.replay.frames[0][5] && 'inv' in (win.replay.frames[0][5] as object), 'starts from the whole interface');
  }
});

test('a Reel recording begun while the stream is kept joins the stream’s: one recording, Reel closes it', async () => {
  const who = await person({ liveKeep: true, liveVis: 'public' });
  const start = Date.now() - 900_000;
  await feed(who, start, 0, 60, { end: true });
  const st = await streamOf(who.userId);
  await keep.flushKeep(st.id);
  await keep.finishKeep(st.id, start + 60 * BATCH_MS + 20_000);
  const keptId = (await streamOf(who.userId)).keepSessionId!;
  // Reel started 30 s into the stream; its chunks while kept were skipped, the one reaching past the end is sent.
  const reelStart = start + 30_000;
  const a = await reel(who, reelStart, 2, start + 100_000, start + 146_000);
  assert.ok(a.ok && a.sessionId === keptId, 'joined the stream’s recording');
  // Its retry is the same chunk; its end closes the recording.
  const again = await reel(who, reelStart, 2, start + 100_000, start + 147_000);
  assert.ok(again.ok && again.dup);
  assert.ok((await reel(who, reelStart, 3, start + 145_000, start + 191_000, true)).ok);
  const all = await sessionsOf(who.userId);
  assert.equal(all.length, 1, 'one recording');
  assert.equal(all[0].reelKey, reelStart);
  assert.equal(all[0].endSeq, 3);
  assert.equal(all[0].visibility, 'public', 'still shared with the stream’s audience');
  await assertOnce(who.userId, keptId);
});

test('the recording keeps what a Reel recording keeps; live viewers and those it is shared with get theirs', async () => {
  // Private messages kept in recordings; the stream (public) shows neither those nor friends chat.
  const who = await person({ liveKeep: true, liveVis: 'public', recChat: { private: true } });
  const start = Date.now() - 900_000;
  const lines = { chat: [[3, 'Mate', 'psst private hello'], [9, 'Pal', 'friends chat hello'], [2, 'Anyone', 'public hello'], [0, '', 'Welcome to World 302']] };
  await feed(who, start, 0, 40, { end: true, extra: (seq) => (seq === 7 || seq === 15 ? lines : {}) });
  const st = await streamOf(who.userId);
  // The viewers' copy in the ring: the stream's rules.
  const ring = await db.select({ data: s.replayStreamBatches.data }).from(s.replayStreamBatches).where(eq(s.replayStreamBatches.streamId, st.id));
  const viewers = ring.map((r) => gunzipSync(r.data).toString('utf8')).join('\n');
  assert.match(viewers, /public hello/);
  assert.doesNotMatch(viewers, /private hello|friends chat hello/);
  await keep.flushKeep(st.id);
  await keep.finishKeep(st.id, start + 40 * BATCH_MS + 20_000);
  const row = await streamOf(who.userId);
  const sessionId = row.keepSessionId!;
  // The recording: what Reel sent, by the recording rules.
  const stored: Buffer[] = [];
  for (const c of await chunksOf(sessionId)) stored.push((await rs.sessionChunk(who.userId, sessionId, c.seq))!);
  const owner = stored.map((b) => JSON.stringify(readTape(b))).join('\n');
  assert.match(owner, /private hello/, 'their private messages, as their recording switch keeps them');
  assert.match(owner, /friends chat hello/, 'friends chat, which recordings show by default');
  assert.doesNotMatch(owner, /World 302/, 'World Hider never seen off: no world number');
  // The recording's copies are dropped from the ring once saved.
  const held = await db.select({ rec: s.replayStreamBatches.rec, seq: s.replayStreamBatches.seq }).from(s.replayStreamBatches).where(eq(s.replayStreamBatches.streamId, st.id));
  assert.ok(held.filter((b) => b.rec != null).length < held.length, 'saved copies cleared');
  // The owner turns friends chat off for recordings: anyone it's shared with gets it without, read now.
  const show = chatShown({ private: true, friends: false }, 'rec');
  const shared = stored.map((b) => JSON.stringify(readTape(rs.shownChunk(b, show)))).join('\n');
  assert.doesNotMatch(shared, /friends chat hello/);
  assert.match(shared, /private hello/);
  assert.match(shared, /public hello/);
  // Nothing changed: the same bytes.
  assert.equal(rs.shownChunk(stored[0], chatShown({ private: true }, 'rec')), stored[0]);
});

test('World Hider never seen: the kept recording masks world numbers', async () => {
  const who = await person({ liveKeep: true, liveVis: 'public' });
  const start = Date.now() - 900_000;
  await feed(who, start, 0, 20, { end: true, extra: (seq) => (seq === 3 ? { chat: [[0, '', 'Welcome to World 302']] } : {}) });
  const st = await streamOf(who.userId);
  await keep.flushKeep(st.id);
  await keep.finishKeep(st.id, start + 20 * BATCH_MS + 20_000);
  const sessionId = (await streamOf(who.userId)).keepSessionId!;
  const text = (await Promise.all((await chunksOf(sessionId)).map(async (c) => JSON.stringify(readTape(await rs.sessionChunk(who.userId, sessionId, c.seq)))))).join('\n');
  assert.doesNotMatch(text, /World 302/, 'unknown World Hider counts as on');
});

test('shared by the stream: anyone else reads only the part that was live, on every read; the owner reads all', async () => {
  const who = await person({ liveKeep: true, liveVis: 'public' });
  const viewer = await person();
  const start = Date.now() - 900_000;
  const reelStart = start - 120_000;
  // Reel before the stream (its last chunk reaching 14.4 s into it), the stream, then Reel after it.
  for (let q = 0; q < 3; q++) assert.ok((await reel(who, reelStart, q, reelStart + q * 45_000, reelStart + (q + 1) * 45_000 + 1_000)).ok);
  await feed(who, start, 0, 60, { end: true });
  const st = await streamOf(who.userId);
  await keep.flushKeep(st.id);
  await keep.finishKeep(st.id, start + 60 * BATCH_MS + 20_000);
  assert.ok((await reel(who, reelStart, 4, start + 120_000, start + 166_000)).ok);
  assert.ok((await reel(who, reelStart, 5, start + 165_000, start + 211_000, true)).ok);
  const sess = (await sessionsOf(who.userId))[0];
  const live0 = start;
  const live1 = start + 59 * BATCH_MS + 1_200;
  const range = { fromMs: live0, toMs: live1 };
  assert.deepEqual([sess.visibility, sess.shareFromMs, sess.shareToMs], ['public', live0, live1], 'shared for the stream’s stretch');

  // Who reads what: the owner all of it, anyone else (signed in or not) the stream's stretch.
  const mine = (await access.recordingFor(who.userId, sess.id, null, async () => false))!;
  assert.equal(mine.range, null);
  for (const v of [viewer.userId, null]) {
    const a = (await access.recordingFor(v, sess.id, null, async () => false))!;
    assert.deepEqual(a.range, { fromMs: live0, toMs: live1 });
  }

  // The chunk route: outside the stretch 404 for them, the straddling one cut to it, the owner's whole.
  const { GET: chunkGET } = await import('../src/app/api/replays/sessions/[id]/chunks/[seq]/route.ts');
  const chunk = async (u: number | null, seq: number) => {
    const r = await call(u, (req) => chunkGET(req, { params: Promise.resolve({ id: String(sess.id), seq: String(seq) }) }), `/api/replays/sessions/${sess.id}/chunks/${seq}`);
    return { status: r.status, tape: r.status === 200 ? readTape(Buffer.from(await r.res.arrayBuffer())) : null };
  };
  for (const seq of [0, 1, 4, 5]) {
    assert.equal((await chunk(viewer.userId, seq)).status, 404, `Reel chunk ${seq}, off stream: not theirs to read`);
    assert.equal((await chunk(null, seq)).status, 404);
    assert.equal((await chunk(who.userId, seq)).status, 200, 'the owner reads it');
  }
  const straddle = await chunk(viewer.userId, 2);
  assert.equal(straddle.status, 200);
  const ticks = straddle.tape!.frames.map((f) => f[0] as number);
  assert.ok(ticks[0] >= live0 && ticks[ticks.length - 1] <= live1, 'cut to the stream’s stretch');
  assert.ok(straddle.tape!.frames[0][5] && 'inv' in (straddle.tape!.frames[0][5] as object), 'starting from the whole interface');
  const ownStraddle = await chunk(who.userId, 2);
  assert.ok((ownStraddle.tape!.frames[0][0] as number) < live0, 'the owner’s is whole');
  for (const c of await chunksOf(sess.id)) {
    if (c.seq < KEEP_SEQ_BASE) continue;
    const r = await chunk(viewer.userId, c.seq);
    assert.equal(r.status, 200, `stream chunk ${c.seq}`);
  }

  // The overview and the window: the stretch as the whole recording, nothing from outside it.
  const ov = (await rs.sessionOverview(who.userId, sess.id, mine.range))!;
  const theirs = (await rs.sessionOverview(who.userId, sess.id, { fromMs: live0, toMs: live1 }))!;
  assert.equal(Date.parse(ov.startedAt), reelStart);
  assert.equal(Date.parse(theirs.startedAt), live0);
  assert.equal(theirs.durationMs, live1 - live0);
  assert.ok(theirs.chunks.every(([, f, t]) => f >= 0 && t <= live1 - live0), 'chunks within it');
  assert.ok(!theirs.chunks.some(([seq]) => seq === 0 || seq === 4 || seq === 5));
  assert.ok(theirs.spans.every(([, t]) => t <= live1 - live0));
  assert.deepEqual(theirs.cuts, []);
  // Nothing of the whole recording reaches them: not its raid, name, ticks, length, start, state or a moment off
  // stream (one in the chunk reaching into the stream, one before it).
  await db.update(s.replaySessions).set({ raid: 'cox' }).where(eq(s.replaySessions.id, sess.id));
  const [c2] = await db.select().from(s.replaySessionChunks).where(and(eq(s.replaySessionChunks.sessionId, sess.id), eq(s.replaySessionChunks.seq, 2)));
  const secret = [live0 - 5_000, 'kill', 'Secret boss off stream', 1];
  await db.update(s.replaySessionChunks).set({ moments: [...((c2.moments as unknown[]) ?? []), secret] }).where(and(eq(s.replaySessionChunks.sessionId, sess.id), eq(s.replaySessionChunks.seq, 2)));
  const ownView = (await rs.sessionOverview(who.userId, sess.id))!;
  assert.equal(ownView.raid, 'cox');
  assert.ok(JSON.stringify(ownView.moments).includes('Secret boss'), 'the owner sees it');
  const viewerView = (await rs.sessionOverview(who.userId, sess.id, range))!;
  const text = JSON.stringify(viewerView);
  assert.doesNotMatch(text, /Secret boss|cox|Chambers/i, 'no raid or moment from outside');
  assert.equal(viewerView.raid, null);
  assert.match(viewerView.name, /^Live stream, /);
  assert.equal(viewerView.live, false);
  assert.equal(viewerView.closed, null);
  assert.ok(viewerView.ticks <= Math.round((live1 - live0) / 600) && viewerView.ticks < ownView.ticks, 'ticks of the stretch only');
  assert.ok(viewerView.durationMs < ownView.durationMs);
  assert.equal(Date.parse(viewerView.expiresAt) - Date.parse(viewerView.startedAt), Date.parse(ownView.expiresAt) - Date.parse(ownView.startedAt));
  assert.equal((await db.select().from(s.replaySessions).where(eq(s.replaySessions.id, sess.id)))[0].raid, 'cox', 'never written back');
  const { publicRecordingName } = await import('../src/lib/replayTitle.ts');
  const card = (await publicRecordingName(sess.id))!;
  assert.match(card.name, /^Live stream, /);
  assert.doesNotMatch(card.name, /Chambers|cox/i);
  const win = await rs.sessionWindow(who.userId, sess.id, 0, 300_000, range);
  assert.ok(win && win !== 'too-big');
  const wms = win.replay.frames.map((f) => f[0] as number);
  assert.ok(wms[0] >= live0 && wms[wms.length - 1] <= live1, 'a window never reaches outside');
  const own = await rs.sessionWindow(who.userId, sess.id, 0, 300_000);
  assert.ok(own && own !== 'too-big' && (own.replay.frames[0][0] as number) < live0);
  // A cut by someone else holds only the stretch too.
  const cut = await rs.cutSession(who.userId, sess.id, 0, 300_000, null, viewer.userId, range);
  assert.ok(cut.ok);

  // The owner sharing it by hand shares all of it.
  await access.setRecordingVisibility(who.userId, sess.id, 'public', null);
  const after = (await sessionsOf(who.userId))[0];
  assert.deepEqual([after.shareFromMs, after.shareToMs], [null, null]);
  assert.equal((await access.recordingFor(viewer.userId, sess.id, null, async () => false))!.range, null);
  assert.equal((await chunk(viewer.userId, 0)).status, 200);
});
