// Live batches for the push socket against a real database (lib/liveStream): each batch kept is announced
// once (NOTIFY, never for a repeat), and what the push server is handed for it is exactly what the feed
// hands a viewer of that stream: made fit for the stream's audience when it was stored (a public stream
// without clan chat, a clan stream with it, private messages only when the streamer shows them), so the
// socket sanitizes nothing again and every page of a stream gets the same bytes. A banned streamer's
// batches say so (only their own page keeps watching).
//
// Run: TEST_DATABASE_URL=… npx tsx --test tests/live-push-db.test.ts

import { test, before, after } from 'node:test';
import assert from 'node:assert/strict';
import { eq } from 'drizzle-orm';
import pg from 'pg';

import { useTestDatabase, resetDatabase, dropDatabase, loadDb } from './helpers/testDb.ts';
import { CLIP_DEFAULTS } from '../src/lib/clipRules.ts';
import { writeTape } from '../src/lib/tapeCodec.ts';
import { parseLiveNotice, parseLiveRevoke, type LiveNotice, type LiveRevoke } from '../src/lib/push/liveWire.ts';

const DB = useTestDatabase('live-push-db');
process.env.PUSH_WS = '1';

let db: Awaited<ReturnType<typeof loadDb>>['db'];
let pool: Awaited<ReturnType<typeof loadDb>>['pool'];
let s: Awaited<ReturnType<typeof loadDb>>['schema'];
let live: typeof import('../src/lib/liveStream.ts');
let listener: pg.Client;
const heard: LiveNotice[] = [];
const revokes: LiveRevoke[] = [];

let n = 0;
async function person(clips: Partial<typeof CLIP_DEFAULTS> = {}) {
  n += 1;
  const [pl] = await db.insert(s.players).values({ displayName: `Pusher${n}` }).returning();
  const [user] = await db
    .insert(s.users)
    .values({ displayName: `Pusher${n}`, playerId: pl.id, notifyPrefs: JSON.stringify({ clips: { ...CLIP_DEFAULTS, obs: false, ...clips } }) })
    .returning();
  const [a] = await db.insert(s.accounts).values({ playerId: pl.id, rsn: `Pusher${n}`, rsnNormalized: `pusher${n}` }).returning();
  return { userId: user.id, accountId: a.id, playerId: pl.id };
}

const tick = (ms: number, hud: Record<string, unknown> | null = null) => [ms, 0, [['me', -1, 6400, 6400, 0, -1, 808]], [], [], hud, 1];
const gz = (frames: unknown[]) => writeTape({ v: 1, frames: frames as unknown[][], looks: {} });
/** A public line, a clan line, a private message and a game message. */
const CHAT = [
  [2, 'Bob', 'hello all'],
  [41, 'Bob', 'clan only'],
  [3, 'Bob', 'just you'],
  [0, '', 'a game message'],
];
const chatOf = (json: Buffer) => (JSON.parse(json.toString()).frames[0][5] as { chat: unknown[][] }).chat.map((l) => l[2]);
const settle = () => new Promise((r) => setTimeout(r, 150));

before(async () => {
  await resetDatabase(DB);
  ({ db, pool, schema: s } = await loadDb());
  live = await import('../src/lib/liveStream.ts');
  listener = new pg.Client({ connectionString: process.env.DATABASE_URL });
  await listener.connect();
  listener.on('notification', (m) => {
    const got = m.payload ? parseLiveNotice(m.payload) : null;
    if (got) heard.push(got);
    const rv = m.payload ? parseLiveRevoke(m.payload) : null;
    if (rv) revokes.push(rv);
  });
  await listener.query('LISTEN anvil_push');
});

after(async () => {
  await listener.end();
  await pool.end();
  await dropDatabase(DB);
});

test('each batch kept is announced once, with its seq, ticks, key flag and the stream’s delay', async () => {
  const who = await person({ liveDelay: 30 });
  const start = Date.now() - 5_000;
  heard.length = 0;
  const a = await live.storeLiveBatch({ startMs: start, seq: 0, end: false, key: true }, who.userId, who.accountId, null, gz([tick(start, { inv: [] }), tick(start + 600)]));
  const b = await live.storeLiveBatch({ startMs: start, seq: 1, end: true, key: false }, who.userId, who.accountId, null, gz([tick(start + 1200), tick(start + 1800)]));
  const again = await live.storeLiveBatch({ startMs: start, seq: 1, end: true, key: false }, who.userId, who.accountId, null, gz([tick(start + 1200)]));
  assert.ok(a.ok && b.ok && again.ok && again.dup);
  await settle();
  const [row] = await db.select().from(s.replayStreams).where(eq(s.replayStreams.userId, who.userId));
  assert.deepEqual(heard, [
    { streamId: row.id, seq: 0, fromMs: start, toMs: start + 600, key: true, end: false, delayMs: 30_000 },
    { streamId: row.id, seq: 1, fromMs: start + 1200, toMs: start + 1800, key: false, end: true, delayMs: 30_000 },
  ]);
});

test('the push server is handed exactly what the feed hands: sanitized once for the stream’s own audience', async () => {
  const [clan] = await db.insert(s.clans).values({ name: 'Push Clan', slug: 'push-clan' }).returning();
  const pub = await person({ liveVis: 'public', liveDelay: 0 });
  const inClan = await person({ liveVis: 'clan', liveDelay: 0 });
  const withPms = await person({ liveVis: 'link', liveDelay: 0, liveChat: { private: true } });
  const start = Date.now() - 5_000;
  const read = async (who: { userId: number; accountId: number }, clanId: number | null) => {
    const r = await live.storeLiveBatch({ startMs: start, seq: 0, end: false, key: true }, who.userId, who.accountId, clanId, gz([tick(start, { inv: [], chat: CHAT }), tick(start + 600)]));
    assert.ok(r.ok);
    const [row] = await db.select().from(s.replayStreams).where(eq(s.replayStreams.userId, who.userId));
    const pushed = (await live.liveBatchForPush(row.id, 0))!;
    const stream = (await live.streamByKey(row.key))!;
    const feed = await live.streamFeed(stream, { cursor: null, viewer: null }, Date.now());
    assert.deepEqual(JSON.parse(pushed.json.toString()).frames, feed.join!.frames, 'the same ticks the feed hands');
    assert.equal(pushed.hidden, false);
    return chatOf(pushed.json);
  };
  assert.deepEqual(await read(pub, null), ['hello all', 'a game message'], 'public: no clan chat, no private messages');
  assert.deepEqual(await read(inClan, clan.id), ['hello all', 'clan only', 'a game message'], 'clan: clan chat too');
  assert.deepEqual(await read(withPms, null), ['hello all', 'clan only', 'just you', 'a game message'], 'private messages only when the streamer shows them');
});

test('a banned streamer’s batches say so; a batch not held is nothing', async () => {
  const who = await person({ liveDelay: 0 });
  const start = Date.now() - 5_000;
  await live.storeLiveBatch({ startMs: start, seq: 0, end: false, key: true }, who.userId, who.accountId, null, gz([tick(start, { inv: [] })]));
  const [row] = await db.select().from(s.replayStreams).where(eq(s.replayStreams.userId, who.userId));
  assert.equal((await live.liveBatchForPush(row.id, 0))!.hidden, false);
  await db.update(s.players).set({ banned: true }).where(eq(s.players.id, who.playerId));
  assert.equal((await live.liveBatchForPush(row.id, 0))!.hidden, true);
  assert.equal(await live.liveBatchForPush(row.id, 9), null);
});

test('someone leaving, removed from or banned out of a clan tells the push server that clan (migration 0375)', async () => {
  const [clan] = await db.insert(s.clans).values({ name: 'Leave Clan', slug: 'leave-clan' }).returning();
  const a = await person();
  const b = await person();
  const [seatA] = await db.insert(s.clanMemberships).values({ clanId: clan.id, accountId: a.accountId }).returning();
  const [seatB] = await db.insert(s.clanMemberships).values({ clanId: clan.id, accountId: b.accountId, kind: 'member' }).returning();
  await settle();
  revokes.length = 0;
  await db.update(s.clanMemberships).set({ rank: 'Captain' }).where(eq(s.clanMemberships.id, seatA.id));
  await settle();
  assert.deepEqual(revokes, [], 'nothing narrowed: no revoke');
  await db.update(s.clanMemberships).set({ leftAt: new Date().toISOString() }).where(eq(s.clanMemberships.id, seatA.id));
  await db.update(s.clanMemberships).set({ kind: 'guest' }).where(eq(s.clanMemberships.id, seatB.id));
  await db.delete(s.clanMemberships).where(eq(s.clanMemberships.id, seatB.id));
  await settle();
  assert.deepEqual(revokes, [{ clanId: clan.id }, { clanId: clan.id }, { clanId: clan.id }]);
});

test('the streamer changing who may watch, and a mod ban or timeout, tell the push server that stream', async () => {
  const who = await person({ liveVis: 'public', liveDelay: 0 });
  const fan = await person();
  const start = Date.now() - 5_000;
  await live.storeLiveBatch({ startMs: start, seq: 0, end: false, key: true }, who.userId, who.accountId, null, gz([tick(start, { inv: [] })]));
  const [row] = await db.select().from(s.replayStreams).where(eq(s.replayStreams.userId, who.userId));
  const stream = (await live.streamByKey(row.key))!;
  await db.insert(s.replayStreamChat).values({ streamId: row.id, userId: fan.userId, name: 'Fan', body: 'hi' });
  revokes.length = 0;
  const { sanction } = await import('../src/lib/streamChat.ts');
  assert.ok((await sanction(stream, who.userId, fan.userId, 'timeout', '5m')).ok);
  assert.ok((await sanction(stream, who.userId, fan.userId, 'ban', null)).ok);
  await settle();
  assert.deepEqual(revokes, [{ streams: [row.id] }, { streams: [row.id] }]);
  // The host route, visibility changed: its call (the route itself needs a session).
  revokes.length = 0;
  await live.notifyLiveRevoke([row.id]);
  await settle();
  assert.deepEqual(revokes, [{ streams: [row.id] }]);
});
