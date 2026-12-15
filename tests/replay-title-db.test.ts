// Titles for live streams and recordings against a real database (lib/replayTitle): only the owner sets one;
// a kept stream's recording follows the stream's title until it is renamed apart; a recording made or adopted
// later takes the stream's title (carryStreamTitle); the recordings list shows the title or the default name.
//
// Needs the test database (tests/helpers/testDb.ts). Run: npx tsx --test --test-concurrency=1 tests/replay-title-db.test.ts

import { test, before, after } from 'node:test';
import assert from 'node:assert/strict';
import { eq } from 'drizzle-orm';

import { useTestDatabase, resetDatabase, dropDatabase, loadDb } from './helpers/testDb.ts';

const DB = useTestDatabase('replay-title-db');
process.env.OSRS_CACHE_DIR = '/nonexistent-osrs-cache';

let db: Awaited<ReturnType<typeof loadDb>>['db'];
let pool: Awaited<ReturnType<typeof loadDb>>['pool'];
let s: Awaited<ReturnType<typeof loadDb>>['schema'];
let titles: typeof import('../src/lib/replayTitle.ts');
let rs: typeof import('../src/lib/replaySession.ts');

let n = 0;
async function person() {
  n += 1;
  const [pl] = await db.insert(s.players).values({ displayName: `Titler${n}` }).returning();
  const [user] = await db.insert(s.users).values({ displayName: `Titler${n}`, playerId: pl.id }).returning();
  const [a] = await db.insert(s.accounts).values({ playerId: pl.id, rsn: `Titler${n}`, rsnNormalized: `titler${n}` }).returning();
  return { userId: user.id, accountId: a.id };
}

const START = Date.UTC(2026, 11, 15, 18, 0);

let streams = 0;
async function stream(who: { userId: number; accountId: number }) {
  streams += 1;
  const [row] = await db
    .insert(s.replayStreams)
    .values({ key: `k${n}x${Math.random().toString(36).slice(2, 12)}`, userId: who.userId, accountId: who.accountId, clientKey: START + streams, visibility: 'public', delayMs: 0, startedAt: new Date(START), firstMs: START, lastMs: START + 60_000 })
    .returning();
  return row;
}

async function recording(who: { userId: number; accountId: number }, clientKey: number, title: string | null = null) {
  const [row] = await db
    .insert(s.replaySessions)
    .values({ userId: who.userId, accountId: who.accountId, clientKey, startedAt: new Date(START), lastMs: START + 60_000, title })
    .returning();
  return row;
}

const streamRow = async (id: number) => (await db.select().from(s.replayStreams).where(eq(s.replayStreams.id, id)))[0];
const sessionRow = async (id: number) => (await db.select().from(s.replaySessions).where(eq(s.replaySessions.id, id)))[0];

before(async () => {
  await resetDatabase(DB);
  ({ db, pool, schema: s } = await loadDb());
  titles = await import('../src/lib/replayTitle.ts');
  rs = await import('../src/lib/replaySession.ts');
});

after(async () => {
  await pool.end();
  await dropDatabase(DB);
});

test('only the streamer titles the stream; a refused title says why and changes nothing', async () => {
  const who = await person();
  const other = await person();
  const st = await stream(who);
  const no = await titles.setStreamTitle(st, other.userId, 'Not mine');
  assert.deepEqual(no, { ok: false, status: 403, error: 'Only the streamer can change this.' });
  const bad = await titles.setStreamTitle(st, who.userId, 'watch at mysite.com');
  assert.equal(bad.ok, false);
  assert.equal((await streamRow(st.id)).title, null);
  const ok = await titles.setStreamTitle(st, who.userId, '  <b>Zuk</b>  attempts ');
  assert.deepEqual(ok, { ok: true, title: 'Zuk attempts' });
  assert.equal((await streamRow(st.id)).title, 'Zuk attempts');
  assert.deepEqual(await titles.setStreamTitle({ ...st, title: 'Zuk attempts' }, who.userId, ''), { ok: true, title: null });
  assert.equal((await streamRow(st.id)).title, null);
});

test('the kept recording follows the stream title until it is renamed apart', async () => {
  const who = await person();
  const st = await stream(who);
  const rec = await recording(who, st.id);
  const before = rec.updatedAt.getTime();
  await db.update(s.replayStreams).set({ keepSessionId: rec.id }).where(eq(s.replayStreams.id, st.id));
  await titles.setStreamTitle({ ...(await streamRow(st.id)), title: null }, who.userId, 'Raids night');
  assert.equal((await sessionRow(rec.id)).title, 'Raids night', 'none of its own yet: takes it');
  assert.equal((await sessionRow(rec.id)).updatedAt.getTime(), before, 'a title never touches updated_at');
  await titles.setStreamTitle(await streamRow(st.id), who.userId, 'Raids night, part 2');
  assert.equal((await sessionRow(rec.id)).title, 'Raids night, part 2', 'still the stream’s old one: follows');
  const r = await titles.setRecordingTitle(who.userId, rec.id, 'My best run');
  assert.deepEqual(r, { ok: true, title: 'My best run', name: 'My best run' });
  await titles.setStreamTitle(await streamRow(st.id), who.userId, 'Something else');
  assert.equal((await sessionRow(rec.id)).title, 'My best run', 'renamed apart: left alone');
});

test('only the owner titles a recording; cleared, it shows its default name again', async () => {
  const who = await person();
  const other = await person();
  const kept = await recording(who, 7);
  const reel = await recording(who, START);
  assert.deepEqual(await titles.setRecordingTitle(other.userId, kept.id, 'Mine now'), { ok: false, status: 404, error: 'Not found' });
  assert.equal((await sessionRow(kept.id)).title, null);
  assert.equal((await titles.setRecordingTitle(who.userId, kept.id, 'cheap gp here')).ok, false);
  const set = await titles.setRecordingTitle(who.userId, kept.id, 'Chill');
  assert.equal(set.ok && set.name, 'Chill');
  const cleared = await titles.setRecordingTitle(who.userId, kept.id, null);
  assert.deepEqual(cleared, { ok: true, title: null, name: 'Live stream, 15 Dec 2026' });
  const mine = await rs.mySessions(who.userId);
  assert.equal(mine.find((m) => m.id === kept.id)?.name, 'Live stream, 15 Dec 2026');
  assert.equal(mine.find((m) => m.id === reel.id)?.name, 'Session');
  await titles.setRecordingTitle(who.userId, reel.id, 'Reel night');
  const again = await rs.mySessions(who.userId);
  assert.equal(again.find((m) => m.id === reel.id)?.name, 'Reel night');
  assert.equal(again.find((m) => m.id === reel.id)?.title, 'Reel night');
});

test('carryStreamTitle: a recording made or adopted later takes the stream title, once, never over its own', async () => {
  const who = await person();
  const st = await stream(who);
  await titles.setStreamTitle(st, who.userId, 'Late keep');
  // No recording yet: nothing to carry into.
  assert.equal(await titles.carryStreamTitle(st.id), false);
  const adopted = await recording(who, START + 5);
  await db.update(s.replayStreams).set({ keepSessionId: adopted.id }).where(eq(s.replayStreams.id, st.id));
  assert.equal(await titles.carryStreamTitle(st.id), true);
  assert.equal((await sessionRow(adopted.id)).title, 'Late keep');
  assert.equal(await titles.carryStreamTitle(st.id), false, 'again: already titled');
  // Its own title stays.
  const own = await recording(who, START + 9, 'Own name');
  await db.update(s.replayStreams).set({ keepSessionId: own.id }).where(eq(s.replayStreams.id, st.id));
  assert.equal(await titles.carryStreamTitle(st.id), false);
  assert.equal((await sessionRow(own.id)).title, 'Own name');
  // A stream with no title carries nothing.
  const quiet = await stream(who);
  const r2 = await recording(who, quiet.id);
  await db.update(s.replayStreams).set({ keepSessionId: r2.id }).where(eq(s.replayStreams.id, quiet.id));
  assert.equal(await titles.carryStreamTitle(quiet.id), false);
  assert.equal((await sessionRow(r2.id)).title, null);
  // Never into someone else's recording.
  const other = await person();
  const theirs = await recording(other, 11);
  await db.update(s.replayStreams).set({ keepSessionId: theirs.id }).where(eq(s.replayStreams.id, st.id));
  assert.equal(await titles.carryStreamTitle(st.id), false);
  assert.equal((await sessionRow(theirs.id)).title, null);
});

test('publicRecordingName: only a public recording names itself to a link preview', async () => {
  const who = await person();
  const rec = await recording(who, 13, 'Public run');
  assert.equal(await titles.publicRecordingName(rec.id), null, 'private');
  await db.update(s.replaySessions).set({ visibility: 'public' }).where(eq(s.replaySessions.id, rec.id));
  const card = await titles.publicRecordingName(rec.id);
  assert.equal(card?.name, 'Public run');
});
