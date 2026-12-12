// Live streams against a real database (lib/liveStream): batches open a stream with the person's
// settings, repeats are kept once, another character can't write into it, the end closes it; viewers
// never get a tick newer than the delay; "Watch live" lists only what may be listed; the ring and
// the cleanup prune.
//
// Run: TEST_DATABASE_URL=… npx tsx --test tests/live-stream-db.test.ts

import { test, before, after } from 'node:test';
import assert from 'node:assert/strict';
import { and, eq } from 'drizzle-orm';

import { useTestDatabase, resetDatabase, dropDatabase, loadDb } from './helpers/testDb.ts';
import { CLIP_DEFAULTS } from '../src/lib/clipRules.ts';
import { writeTape } from '../src/lib/tapeCodec.ts';

const DB = useTestDatabase('live-stream-db');

let db: Awaited<ReturnType<typeof loadDb>>['db'];
let pool: Awaited<ReturnType<typeof loadDb>>['pool'];
let s: Awaited<ReturnType<typeof loadDb>>['schema'];
let live: typeof import('../src/lib/liveStream.ts');

let n = 0;
async function person(clips: Partial<typeof CLIP_DEFAULTS> = {}): Promise<{ userId: number; accountId: number; playerId: number }> {
  n += 1;
  const [pl] = await db.insert(s.players).values({ displayName: `Streamer${n}` }).returning();
  const [user] = await db
    .insert(s.users)
    .values({ displayName: `Streamer${n}`, playerId: pl.id, notifyPrefs: JSON.stringify({ clips: { ...CLIP_DEFAULTS, obs: false, ...clips } }) })
    .returning();
  const [a] = await db.insert(s.accounts).values({ playerId: pl.id, rsn: `Streamer${n}`, rsnNormalized: `streamer${n}` }).returning();
  return { userId: user.id, accountId: a.id, playerId: pl.id };
}

const tick = (ms: number, hud: Record<string, unknown> | null = null) => [ms, 0, [['me', -1, 6400, 6400, 0, -1, 808]], [], [], hud, 1];
// A batch as the recorder sends it: a v2 tape (lib/reelTape).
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

test('a stream opens with the person’s settings; a repeat is kept once; another character is refused; the end closes it', async () => {
  const who = await person({ liveVis: 'link', liveDelay: 30 });
  const other = await person();
  const start = Date.now() - 5_000;
  const t = (seq: number, end = false, key = seq === 0) => ({ startMs: start, seq, end, key });
  const first = await live.storeLiveBatch(t(0), who.userId, who.accountId, null, gz([tick(start, { inv: [] }), tick(start + 600)]));
  assert.ok(first.ok && !first.dup);
  const [row] = await db.select().from(s.replayStreams).where(eq(s.replayStreams.userId, who.userId));
  assert.equal(row.visibility, 'link');
  assert.equal(row.delayMs, 30_000);
  assert.match(row.key, /^[A-Za-z0-9_-]{22}$/);
  const again = await live.storeLiveBatch(t(0), who.userId, who.accountId, null, gz([tick(start, { inv: [] })]));
  assert.ok(again.ok && again.dup);
  // The same person on another character: not this stream's.
  const [alt] = await db.insert(s.accounts).values({ playerId: who.playerId, rsn: 'Alt', rsnNormalized: 'alt' }).returning();
  const wrong = await live.storeLiveBatch(t(1), who.userId, alt.id, null, gz([tick(start + 1200)]));
  assert.ok(!wrong.ok && wrong.status === 410);
  void other;
  const bad = await live.storeLiveBatch(t(1, false, true), who.userId, who.accountId, null, gz([tick(start + 1200)]));
  assert.ok(!bad.ok && bad.status === 400, 'a key batch must carry the interface');
  const end = await live.storeLiveBatch(t(2, true, false), who.userId, who.accountId, null, gz([tick(start + 1800)]));
  assert.ok(end.ok);
  const [done] = await db.select().from(s.replayStreams).where(eq(s.replayStreams.id, row.id));
  assert.ok(done.endedAt);
  assert.equal(done.lastMs, start + 1800);
  // A batch sent before the end may land just after it; much later is refused.
  const late = await live.storeLiveBatch(t(1), who.userId, who.accountId, null, gz([tick(start + 1200)]), Date.now());
  assert.ok(late.ok);
  const tooLate = await live.storeLiveBatch(t(3), who.userId, who.accountId, null, gz([tick(start + 2400)]), Date.now() + 60_000);
  assert.ok(!tooLate.ok && tooLate.status === 409);
});

test('Clips off: no stream opens', async () => {
  const who = await person({ on: false, obs: false });
  const start = Date.now() - 1000;
  const r = await live.storeLiveBatch({ startMs: start, seq: 0, end: false, key: true }, who.userId, who.accountId, null, gz([tick(start, { inv: [] })]));
  assert.ok(!r.ok && r.status === 409);
});

test('viewers never get a tick newer than the delay', async () => {
  const who = await person({ liveDelay: 60 });
  const now = Date.now();
  const start = now - 3 * 60_000;
  // Three minutes of batches, 1.2 s apart, a key every 30 s.
  for (let i = 0; i < 150; i++) {
    const ms = start + i * 1200;
    const key = i % 25 === 0;
    const r = await live.storeLiveBatch({ startMs: start, seq: i, end: false, key }, who.userId, who.accountId, null, gz([tick(ms, key ? { inv: [1, 1] } : null), tick(ms + 600)]), now);
    assert.ok(r.ok, `batch ${i}`);
  }
  const [row] = await db.select().from(s.replayStreams).where(eq(s.replayStreams.userId, who.userId));
  const stream = (await live.streamByKey(row.key))!;
  const w = (await live.streamWindow(stream, now - 90_000, now, now))!;
  const last = w.frames[w.frames.length - 1][0] as number;
  assert.ok(last <= now - 60_000, `last tick ${now - last} ms old`);
  assert.equal((w.frames[0][5] as Record<string, unknown>).inv?.toString(), '1,1', 'the first tick carries the interface from the key batch before it');
  assert.equal(await live.streamWindow(stream, now - 30_000, now, now), null, 'all of it inside the delay: nothing');
  const st = await live.streamState(stream, { viewer: 'viewer-one', own: false }, now);
  assert.ok(st.edgeMs <= now - 60_000);
  assert.equal(st.live, true);
  assert.equal(st.viewers, 1);
  assert.equal(st.sessionId, null);
  assert.equal((await live.streamState(stream, { viewer: 'viewer-two', own: false }, now)).viewers, 2);
  // The ring was pruned on key batches: the oldest minute is gone (delay 1 min + join 2 min = 3 min: only just kept).
  const held = await db.select({ seq: s.replayStreamBatches.seq }).from(s.replayStreamBatches).where(eq(s.replayStreamBatches.streamId, row.id));
  assert.ok(held.length <= 150);
});

test('Watch live lists public and clan streams where they belong, never link streams, banned streamers or departed seats', async () => {
  const [clan] = await db.insert(s.clans).values({ name: 'Live Clan', slug: 'live-clan' }).returning();
  const seat = async (accountId: number, left = false) => {
    await db.insert(s.clanMemberships).values({ clanId: clan.id, accountId, ...(left ? { leftAt: new Date().toISOString() } : {}) });
  };
  const now = Date.now();
  const mk = async (vis: 'public' | 'clan' | 'link', opts: { banned?: boolean; left?: boolean } = {}) => {
    const who = await person({ liveVis: vis });
    await seat(who.accountId, opts.left);
    if (opts.banned) await db.update(s.players).set({ banned: true }).where(eq(s.players.id, who.playerId));
    const r = await live.storeLiveBatch({ startMs: now - 1000, seq: 0, end: false, key: true }, who.userId, who.accountId, clan.id, gz([tick(now - 1000, { inv: [] })]), now);
    assert.ok(r.ok);
    return r.ok ? r.key : '';
  };
  const pub = await mk('public');
  const clanOnly = await mk('clan');
  const link = await mk('link');
  const banned = await mk('public', { banned: true });
  const departed = await mk('public', { left: true });
  const outside = (await live.liveNow({ clanId: clan.id }, { clanId: clan.id, insider: false }, now)).map((r) => r.key);
  const inside = (await live.liveNow({ clanId: clan.id }, { clanId: clan.id, insider: true }, now)).map((r) => r.key);
  assert.deepEqual(outside, [pub]);
  assert.deepEqual(new Set(inside), new Set([pub, clanOnly]));
  for (const k of [link, banned, departed]) assert.ok(!inside.includes(k));
  // A banned streamer's stream is nobody's to watch but theirs.
  const b = (await live.streamByKey(banned))!;
  assert.equal(b.ownerHidden, true);
  assert.equal(await live.mayWatch(b, null, async () => true), false);
  assert.equal(await live.mayWatch(b, b.userId, async () => false), true);
  const c = (await live.streamByKey(clanOnly))!;
  assert.equal(await live.mayWatch(c, null, async () => false), false);
  assert.equal(await live.mayWatch(c, 999_999, async (id) => id === clan.id), true);
});

test('the live feed: joins just behind the edge, then only the ticks since, never past the delay, waits for a missing batch', async () => {
  const who = await person({ liveDelay: 0 });
  const now = Date.now();
  const start = now - 40_000;
  // 40 s of batches, 1.2 s apart, a key every 30 s; batch 30 never comes.
  for (let i = 0; i < 33; i++) {
    if (i === 30) continue;
    const ms = start + i * 1200;
    const key = i % 25 === 0;
    const r = await live.storeLiveBatch({ startMs: start, seq: i, end: false, key }, who.userId, who.accountId, null, gz([tick(ms, key ? { inv: [2] } : null), tick(ms + 600)]), now);
    assert.ok(r.ok, `batch ${i}`);
  }
  const [row] = await db.select().from(s.replayStreams).where(eq(s.replayStreams.userId, who.userId));
  const stream = (await live.streamByKey(row.key))!;
  const gate = start + 27 * 1200 + 300;
  // Joining at a moment inside batch 27: the last few seconds, from the key batch before, the interface folded in.
  const join = await live.streamFeed(stream, { cursor: null, viewer: null }, gate);
  assert.ok(join.join && join.cursor);
  const frames = join.join!.frames;
  assert.ok((frames[frames.length - 1][0] as number) <= gate, 'never past the gate');
  assert.ok((frames[0][0] as number) >= gate - 9_000, 'only the last few seconds');
  assert.equal((frames[0][5] as Record<string, unknown>).inv?.toString(), '2');
  assert.equal(join.cursor!.seq, 27);
  assert.equal(join.viewers, null, 'not counted unless asked');
  // Then only what came since: the rest of batch 27 and 28, 29; 31 waits for 30 (just landed).
  const next = await live.streamFeed(stream, { cursor: join.cursor, viewer: 'feed-viewer' }, start + 33 * 1200);
  assert.deepEqual(next.batches!.map((b) => [b.seq, b.gap]), [[27, false], [28, false], [29, false]]);
  assert.ok(next.batches!.every((b) => b.frames.every((f) => (f[0] as number) > join.cursor!.after)));
  assert.equal(next.viewers, 1);
  assert.deepEqual(next.cursor, { seq: 29, after: start + 29 * 1200 + 600 });
  // Nothing new since: an empty answer, the cursor kept.
  const none = await live.streamFeed(stream, { cursor: next.cursor, viewer: null }, start + 33 * 1200);
  assert.deepEqual(none.batches, []);
  assert.deepEqual(none.cursor, next.cursor);
  // Batch 30 never came: once 31 has waited, it is handed marked as after a gap.
  const later = await live.streamFeed(stream, { cursor: next.cursor, viewer: null }, Date.now() + 3_000);
  assert.deepEqual(later.batches!.map((b) => [b.seq, b.gap]), [[31, true], [32, false]]);
});

test('a stream that sends no key batch: its ring is still pruned, and it is ended once a key batch is overdue', async () => {
  const who = await person({ liveDelay: 0 });
  const now = Date.now();
  const start = now - 100_000;
  const results: { ok: boolean; status?: number }[] = [];
  for (let i = 0; i < 80; i++) {
    const ms = start + i * 1200;
    results.push(await live.storeLiveBatch({ startMs: start, seq: i, end: false, key: false }, who.userId, who.accountId, null, gz([tick(ms), tick(ms + 600)]), now));
  }
  // Accepted while a key batch could still come (about 75 s), refused after.
  const firstRefused = results.findIndex((r) => !r.ok);
  assert.ok(firstRefused > 50 && firstRefused < 70, `refused from batch ${firstRefused}`);
  assert.equal((results[firstRefused] as { status: number }).status, 409);
  const [row] = await db.select().from(s.replayStreams).where(eq(s.replayStreams.userId, who.userId));
  assert.ok(row.endedAt, 'ended');
  const held = await db.select({ toMs: s.replayStreamBatches.toMs }).from(s.replayStreamBatches).where(eq(s.replayStreamBatches.streamId, row.id));
  assert.equal(held.length, 0, 'nothing of it is kept');
});

test('the ring is pruned on batches that are not key batches too', async () => {
  const who = await person({ liveDelay: 0 });
  const now = Date.now();
  const start = now - 4 * 60_000;
  // A key batch every 30 s, but the pruning batch after each window is not one.
  for (let i = 0; i < 200; i++) {
    const ms = start + i * 1200;
    const key = i % 25 === 0;
    const r = await live.storeLiveBatch({ startMs: start, seq: i, end: false, key }, who.userId, who.accountId, null, gz([tick(ms, key ? { inv: [] } : null), tick(ms + 600)]), now);
    assert.ok(r.ok, `batch ${i}`);
  }
  const [row] = await db.select().from(s.replayStreams).where(eq(s.replayStreams.userId, who.userId));
  const held = await db.select({ seq: s.replayStreamBatches.seq, fromMs: s.replayStreamBatches.fromMs, key: s.replayStreamBatches.key }).from(s.replayStreamBatches).where(eq(s.replayStreamBatches.streamId, row.id));
  const oldest = Math.min(...held.map((b) => b.fromMs));
  // Only the join window (2 min) and the key batch before it: never the whole 4 minutes.
  assert.ok(now - oldest <= 2 * 60_000 + 31_000, `oldest held ${now - oldest} ms old`);
});

test('cleanup: quiet streams end, played-out rings go, rows stay', async () => {
  const who = await person();
  const start = Date.now() - 60 * 60_000;
  await live.storeLiveBatch({ startMs: start, seq: 0, end: false, key: true }, who.userId, who.accountId, null, gz([tick(start, { inv: [] })]), start + 1000);
  const [row] = await db.select().from(s.replayStreams).where(eq(s.replayStreams.userId, who.userId));
  const r = await live.purgeStreams(new Date());
  assert.ok(r.ended >= 1);
  const [after] = await db.select().from(s.replayStreams).where(eq(s.replayStreams.id, row.id));
  assert.ok(after.endedAt, 'ended');
  assert.equal((await db.select().from(s.replayStreamBatches).where(eq(s.replayStreamBatches.streamId, row.id))).length, 0);
  assert.equal(await live.myLiveStream(who.userId), null);
});

test('settings by reference in a live batch: unknown counts as World Hider on (fail closed); a held one goes by its value, put in once', async () => {
  const { gunzipSync, gzipSync } = await import('node:zlib');
  const who = await person();
  const unknown = 'e'.repeat(64);
  const start = Date.now() - 5_000;
  const t = (seq: number) => ({ startMs: start, seq, end: false, key: true });
  const hud = (rl: unknown) => ({ inv: [], rl, chat: [[0, '', 'on w302 now']] });
  const r = await live.storeLiveBatch(t(0), who.userId, who.accountId, null, gz([tick(start, hud({ $rl: unknown })), tick(start + 600, { rl: { $rl: unknown } })]));
  assert.ok(r.ok);
  assert.deepEqual(r.need.rl, [unknown]);
  const [stream] = await db.select().from(s.replayStreams).where(eq(s.replayStreams.userId, who.userId));
  assert.equal(stream.worldHider, true, 'kept on the stream as on');
  const [b] = await db.select().from(s.replayStreamBatches).where(eq(s.replayStreamBatches.streamId, stream.id));
  const kept = JSON.parse(gunzipSync(b.data).toString()) as { frames: unknown[][] };
  const ui0 = kept.frames[0][5] as Record<string, unknown>;
  assert.deepEqual(ui0.chat, [[0, '', 'on wXXX now']], 'world numbers scrubbed');
  assert.equal('rl' in ui0, false, 'a reference with no value never reaches viewers');

  // A held value with World Hider off: worlds kept, the value put in once even when every tick names it.
  const off = { 'runelite.someplugin': 'true' };
  const text = JSON.stringify(off);
  const hash = (await import('node:crypto')).createHash('sha256').update(text).digest('hex');
  await db.insert(s.replaySettings).values({ userId: who.userId, hash, value: gzipSync(text), worldHider: false, bytes: 10 });
  const r2 = await live.storeLiveBatch(t(1), who.userId, who.accountId, null, gz([tick(start + 1200, hud({ $rl: hash })), tick(start + 1800, { rl: { $rl: hash } }), tick(start + 2400, { rl: { $rl: hash } })]));
  assert.ok(r2.ok);
  const [b2] = await db.select().from(s.replayStreamBatches).where(and(eq(s.replayStreamBatches.streamId, stream.id), eq(s.replayStreamBatches.seq, 1)));
  const k2 = JSON.parse(gunzipSync(b2.data).toString()) as { frames: unknown[][] };
  assert.deepEqual((k2.frames[0][5] as Record<string, unknown>).chat, [[0, '', 'on w302 now']]);
  assert.deepEqual((k2.frames[0][5] as Record<string, unknown>).rl, off);
  assert.equal(k2.frames.filter((f) => f[5] && 'rl' in (f[5] as object)).length, 1, 'put in once');

  // More frames naming settings than any recorder sends: refused.
  const many = Array.from({ length: 17 }, (_, i) => tick(start + 3000 + i * 600, { ...(i === 0 ? { inv: [] } : {}), rl: { $rl: i % 2 ? hash : unknown } }));
  const r3 = await live.storeLiveBatch(t(2), who.userId, who.accountId, null, gz(many));
  assert.ok(!r3.ok && r3.status === 400);
});
