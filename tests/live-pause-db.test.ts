// A logout or world hop while live, against a real database (lib/liveStream): pause batches keep the stream
// (one stream, paused then playing again), a stream still paused past the grace ends, another character's
// batches never join it, and a character's new stream is what /live/<name> moves its pages to.
//
// Run: TEST_DATABASE_URL=… npx tsx --test tests/live-pause-db.test.ts

import { test, before, after } from 'node:test';
import assert from 'node:assert/strict';
import { eq } from 'drizzle-orm';

import { useTestDatabase, resetDatabase, dropDatabase, loadDb } from './helpers/testDb.ts';
import { CLIP_DEFAULTS } from '../src/lib/clipRules.ts';
import { writeTape } from '../src/lib/tapeCodec.ts';
import { LIVE_PAUSE_MAX_MS, LIVE_PAUSE_SLACK_MS } from '../src/lib/liveStreamRules.ts';
import { nextStreamPick } from '../src/lib/liveViewerRules.ts';

const DB = useTestDatabase('live-pause-db');

let db: Awaited<ReturnType<typeof loadDb>>['db'];
let pool: Awaited<ReturnType<typeof loadDb>>['pool'];
let s: Awaited<ReturnType<typeof loadDb>>['schema'];
let live: typeof import('../src/lib/liveStream.ts');

let n = 0;
async function person(clips: Partial<typeof CLIP_DEFAULTS> = {}): Promise<{ userId: number; accountId: number; playerId: number; rsn: string }> {
  n += 1;
  const rsn = `Pauser${n}`;
  const [pl] = await db.insert(s.players).values({ displayName: rsn }).returning();
  const [user] = await db
    .insert(s.users)
    .values({ displayName: rsn, playerId: pl.id, notifyPrefs: JSON.stringify({ clips: { ...CLIP_DEFAULTS, obs: false, liveDelay: 0, ...clips } }) })
    .returning();
  const [a] = await db.insert(s.accounts).values({ playerId: pl.id, rsn, rsnNormalized: rsn.toLowerCase(), verifiedAt: new Date().toISOString() }).returning();
  return { userId: user.id, accountId: a.id, playerId: pl.id, rsn };
}

const play = (ms: number, hud: Record<string, unknown> | null = null) => [ms, 0, [['me', -1, 6400, 6400, 0, -1, 808]], [], [], hud, 1];
const pause = (ms: number) => [ms, 0, [['me', -1, 6400, 6400, 0, -1, 808]], [], [], { brb: 1, pz: 1 }, 1];
const gz = (frames: unknown[]) => writeTape({ v: 1, frames: frames as unknown[][], looks: {} });

before(async () => {
  await resetDatabase(DB);
  ({ db, pool, schema: s } = await loadDb());
  live = await import('../src/lib/liveStream.ts');
});

after(async () => {
  await pool.end();
  await dropDatabase(DB);
});

test('a logout pauses and the return resumes the same stream: never ended, Paused only while paused', async () => {
  const who = await person();
  const start = Date.now() - 60_000;
  const t = (seq: number, key = true) => ({ startMs: start, seq, end: false, key });
  assert.ok((await live.storeLiveBatch(t(0), who.userId, who.accountId, null, gz([play(start, { inv: [] }), play(start + 600)]), start + 1_000, 12850)).ok);
  for (let i = 1; i <= 3; i++) {
    const ms = start + i * 5_000;
    const r = await live.storeLiveBatch(t(i), who.userId, who.accountId, null, gz([pause(ms)]), ms + 100);
    assert.ok(r.ok, `pause batch ${i}`);
  }
  const [row] = await db.select().from(s.replayStreams).where(eq(s.replayStreams.userId, who.userId));
  assert.equal(row.endedAt, null, 'a logout is not the end');
  const paused = await live.streamState((await live.streamByKey(row.key))!, { viewer: null, own: false }, start + 16_000);
  assert.equal(paused.live, true);
  assert.equal(paused.over, false);
  assert.equal(paused.paused, true);
  // Back: the same token, the same stream, a whole batch.
  const back = await live.storeLiveBatch(t(4), who.userId, who.accountId, null, gz([play(start + 20_000, { inv: [], brb: 0 })]), start + 20_100, 12851);
  assert.ok(back.ok && back.key === row.key, 'resumed in the same stream');
  const streams = await db.select().from(s.replayStreams).where(eq(s.replayStreams.userId, who.userId));
  assert.equal(streams.length, 1);
  const resumed = await live.streamState((await live.streamByKey(row.key))!, { viewer: null, own: false }, start + 21_000);
  assert.equal(resumed.paused, false);
  assert.equal(resumed.over, false);
});

test('a stream still paused past the grace period is ended by the site', async () => {
  const who = await person();
  const start = Date.now() - 20 * 60_000;
  const t = (seq: number) => ({ startMs: start, seq, end: false, key: true });
  assert.ok((await live.storeLiveBatch(t(0), who.userId, who.accountId, null, gz([play(start, { inv: [] })]), start + 100, 1)).ok);
  const pausedAt = start + 1_000;
  let seq = 1;
  let endedAfter: number | null = null;
  for (let ms = pausedAt; ms <= pausedAt + LIVE_PAUSE_MAX_MS + LIVE_PAUSE_SLACK_MS + 30_000; ms += 30_000) {
    const r = await live.storeLiveBatch(t(seq++), who.userId, who.accountId, null, gz([pause(ms)]), ms + 100);
    if (!r.ok) break;
    const [row] = await db.select({ endedAt: s.replayStreams.endedAt }).from(s.replayStreams).where(eq(s.replayStreams.userId, who.userId));
    if (row.endedAt && endedAfter == null) endedAfter = ms - pausedAt;
    if (!endedAfter) assert.ok(ms - pausedAt <= LIVE_PAUSE_MAX_MS + LIVE_PAUSE_SLACK_MS, 'still live inside the grace');
  }
  assert.ok(endedAfter != null && endedAfter > LIVE_PAUSE_MAX_MS, `ended ${endedAfter} ms into the pause`);
});

test('another account never continues the stream: its batches are refused, and its own stream is a new one', async () => {
  const who = await person();
  const [alt] = await db.insert(s.accounts).values({ playerId: who.playerId, rsn: 'PauserAlt', rsnNormalized: 'pauseralt' }).returning();
  const start = Date.now() - 30_000;
  assert.ok((await live.storeLiveBatch({ startMs: start, seq: 0, end: false, key: true }, who.userId, who.accountId, null, gz([play(start, { inv: [] })]), start + 100)).ok);
  assert.ok((await live.storeLiveBatch({ startMs: start, seq: 1, end: false, key: true }, who.userId, who.accountId, null, gz([pause(start + 5_000)]), start + 5_100)).ok);
  // The other account logs in: Reel ends the old stream as its own account ...
  const end = await live.storeLiveBatch({ startMs: start, seq: 2, end: true, key: false }, who.userId, who.accountId, null, gz([pause(start + 6_000)]), start + 6_100);
  assert.ok(end.ok);
  // ... and a batch of the old stream that comes as the new account is refused.
  const wrong = await live.storeLiveBatch({ startMs: start, seq: 3, end: false, key: false }, who.userId, alt.id, null, gz([play(start + 7_000)]), start + 7_100);
  assert.ok(!wrong.ok && wrong.status === 410);
  const fresh = await live.storeLiveBatch({ startMs: start + 8_000, seq: 0, end: false, key: true }, who.userId, alt.id, null, gz([play(start + 8_000, { inv: [] })]), start + 8_100);
  assert.ok(fresh.ok && end.ok && fresh.key !== end.key, 'a new stream, not the old one continued');
  const rows = await db.select().from(s.replayStreams).where(eq(s.replayStreams.userId, who.userId));
  assert.equal(rows.length, 2);
  assert.ok(rows.find((r) => r.accountId === who.accountId)!.endedAt, 'the old stream ended');
  // The other character's new stream tells no page on the first character's streams.
  const newId = rows.find((r) => r.accountId === alt.id)!.id;
  assert.deepEqual(await live.tellEarlierStreams(alt.id, newId), []);
});

test('live again after the stream ended: its pages are told, and /live/<name> finds the new stream to move to', async () => {
  const who = await person({ liveVis: 'public' });
  const start = Date.now() - 40 * 60_000;
  const a = await live.storeLiveBatch({ startMs: start, seq: 0, end: false, key: true }, who.userId, who.accountId, null, gz([play(start, { inv: [] })]), start + 100);
  assert.ok(a.ok);
  // Ended by the grace (or a crash, a client restart): later a new stream of the same character.
  await live.storeLiveBatch({ startMs: start, seq: 1, end: true, key: false }, who.userId, who.accountId, null, gz([pause(start + 1_000)]), start + 1_100);
  const now = Date.now();
  const b = await live.storeLiveBatch({ startMs: now - 2_000, seq: 0, end: false, key: true }, who.userId, who.accountId, null, gz([play(now - 2_000, { inv: [] })]), now);
  assert.ok(b.ok && a.ok && b.key !== a.key);
  const [oldRow] = await db.select().from(s.replayStreams).where(eq(s.replayStreams.key, a.key));
  const [newRow] = await db.select().from(s.replayStreams).where(eq(s.replayStreams.key, b.key));
  // Heard from in the last hours: the old stream's room is told.
  await db.update(s.replayStreams).set({ lastSeenAt: new Date(now - 30 * 60_000) }).where(eq(s.replayStreams.id, oldRow.id));
  assert.deepEqual(await live.tellEarlierStreams(who.accountId, newRow.id, now), [oldRow.id]);
  // What the page asks (GET /api/live/next): the name finds the newer running stream, which it moves to.
  const cand = (await live.streamByName(who.rsn.toLowerCase(), now))!;
  assert.equal(cand.key, b.key);
  const cur = (await live.streamByKey(a.key))!;
  assert.equal(
    nextStreamPick({ key: cur.key, accountId: cur.accountId, startedAt: cur.startedAt.getTime() }, { key: cand.key, accountId: cand.accountId, startedAt: cand.startedAt.getTime(), live: true }),
    true,
  );
  assert.equal(await live.mayWatch(cand, null, async () => false), true, 'public: anyone may');
  // A link-only stream is never found by name: a page by name doesn't move to it.
  const hidden = await person({ liveVis: 'link' });
  const h = await live.storeLiveBatch({ startMs: now - 1_000, seq: 0, end: false, key: true }, hidden.userId, hidden.accountId, null, gz([play(now - 1_000, { inv: [] })]), now);
  assert.ok(h.ok);
  assert.equal(await live.streamByName(hidden.rsn.toLowerCase(), now), null);
});
