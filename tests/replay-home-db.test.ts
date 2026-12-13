// The Replays home and Live now page against a real database (lib/replayHome): which running streams
// are listed to whom, the nav's live count, a clan named only where it may be, viewers, the raid of a
// recording alongside, and your own streams with the running one first.
//
// Run: TEST_DATABASE_URL=… npx tsx --test tests/replay-home-db.test.ts

import { test, before, after } from 'node:test';
import assert from 'node:assert/strict';
import { eq } from 'drizzle-orm';

import { useTestDatabase, resetDatabase, dropDatabase, loadDb } from './helpers/testDb.ts';

const DB = useTestDatabase('replay-home-db');

let db: Awaited<ReturnType<typeof loadDb>>['db'];
let pool: Awaited<ReturnType<typeof loadDb>>['pool'];
let s: Awaited<ReturnType<typeof loadDb>>['schema'];
let home: typeof import('../src/lib/replayHome.ts');

let n = 0;
async function person(): Promise<{ userId: number; accountId: number; playerId: number; rsn: string }> {
  n += 1;
  const rsn = `Viewer${n}`;
  const [pl] = await db.insert(s.players).values({ displayName: rsn }).returning();
  const [user] = await db.insert(s.users).values({ displayName: rsn, playerId: pl.id }).returning();
  const [a] = await db.insert(s.accounts).values({ playerId: pl.id, rsn, rsnNormalized: rsn.toLowerCase() }).returning();
  return { userId: user.id, accountId: a.id, playerId: pl.id, rsn };
}

const NOW = Date.now();
let k = 0;
async function stream(who: { userId: number; accountId: number }, o: { visibility: string; clanId?: number | null; ended?: boolean; quiet?: boolean; startedAgoMs?: number }) {
  k += 1;
  const key = `k${String(k).padStart(21, '0')}`;
  const started = NOW - (o.startedAgoMs ?? 60_000);
  const [row] = await db
    .insert(s.replayStreams)
    .values({
      key,
      userId: who.userId,
      accountId: who.accountId,
      clanId: o.clanId ?? null,
      clientKey: started + k,
      visibility: o.visibility,
      delayMs: 30_000,
      startedAt: new Date(started),
      endedAt: o.ended ? new Date(NOW - 10_000) : null,
      firstMs: started,
      lastMs: NOW - 1_000,
      lastSeenAt: new Date(o.quiet ? NOW - 10 * 60_000 : NOW - 1_000),
    })
    .returning();
  return row;
}

before(async () => {
  await resetDatabase(DB);
  ({ db, pool, schema: s } = await loadDb());
  home = await import('../src/lib/replayHome.ts');
});

after(async () => {
  await pool.end();
  await dropDatabase(DB);
});

test('Live now lists public streams, clan ones to insiders, never link, ended, quiet or banned', async () => {
  const [open] = await db.insert(s.clans).values({ slug: 'open-clan', name: 'Open Clan' }).returning();
  const [shut] = await db.insert(s.clans).values({ slug: 'shut-clan', name: 'Shut Clan', visibility: 'members' }).returning();
  const a = await person();
  const b = await person();
  const c = await person();
  const d = await person();
  const e = await person();
  const f = await person();
  const pub = await stream(a, { visibility: 'public', clanId: open.id });
  const clanOnly = await stream(b, { visibility: 'clan', clanId: shut.id });
  await stream(c, { visibility: 'link' });
  await stream(d, { visibility: 'public', ended: true });
  await stream(e, { visibility: 'public', quiet: true });
  const banned = await stream(f, { visibility: 'public' });
  await db.update(s.players).set({ banned: true }).where(eq(s.players.id, f.playerId));
  // A secret public stream from a private clan: listed, but the clan not named to strangers.
  const g = await person();
  const pubShut = await stream(g, { visibility: 'public', clanId: shut.id });
  // Two viewers on the public one, one long gone.
  await db.insert(s.replayStreamViewers).values([
    { streamId: pub.id, viewer: 'aaaaaaaa1', seenAt: new Date(NOW - 2_000) },
    { streamId: pub.id, viewer: 'aaaaaaaa2', seenAt: new Date(NOW - 5_000) },
    { streamId: pub.id, viewer: 'aaaaaaaa3', seenAt: new Date(NOW - 10 * 60_000) },
  ]);
  // A raid recording running alongside the public one.
  await db.insert(s.replaySessions).values({ userId: a.userId, accountId: a.accountId, clientKey: 1, raid: 'tob', startedAt: new Date(NOW - 60_000), lastMs: NOW - 1_000, updatedAt: new Date(NOW - 1_000) });

  const stranger = await home.liveNowList(null, async () => true, NOW);
  assert.deepEqual(new Set(stranger.map((r) => r.key)), new Set([pub.key, pubShut.key]));
  const p = stranger.find((r) => r.key === pub.key)!;
  assert.equal(p.viewers, 2);
  assert.equal(p.activity, null, 'never the recording’s raid: it runs ahead of the stream’s delay');

  // The stream's own trail, read as of now less its 30 s delay: Lumbridge has played, Edgeville not yet.
  await db.update(s.replayStreams).set({ activityTrail: [[12850, NOW - 50_000], [12342, NOW - 10_000]] }).where(eq(s.replayStreams.id, pub.id));
  const later = (await home.liveNowList(null, async () => true, NOW)).find((r) => r.key === pub.key)!;
  assert.equal(later.activity, 'Lumbridge', 'as of the delay, not where they are now');
  await db.update(s.replayStreams).set({ activityTrail: [[12850, NOW - 50_000], [-1, NOW - 40_000]] }).where(eq(s.replayStreams.id, pub.id));
  assert.equal((await home.liveNowList(null, async () => true, NOW)).find((r) => r.key === pub.key)!.activity, null, 'hidden: nothing');
  assert.equal(p.clan?.name, 'Open Clan');
  assert.equal(stranger.find((r) => r.key === pubShut.key)!.clan, null, 'a private clan is not named to a stranger');
  assert.equal(stranger[0].key, pub.key, 'most watched first');

  const insider = await person();
  const inside = await home.liveNowList(insider.userId, async (id) => id === shut.id, NOW);
  assert.deepEqual(new Set(inside.map((r) => r.key)), new Set([pub.key, pubShut.key, clanOnly.key]));
  assert.equal(inside.find((r) => r.key === pubShut.key)!.clan?.name, 'Shut Clan');
  assert.ok(!inside.some((r) => r.key === banned.key));

  // The nav's count: public ones (not the banned one), plus the clan's own for its people.
  assert.equal(await home.liveNowCount([], NOW), 2);
  assert.equal(await home.liveNowCount([shut.id], NOW), 3);
});

test('your streams: the running one first, with your recording of an ended one', async () => {
  const me = await person();
  const old = await stream(me, { visibility: 'link', ended: true, startedAgoMs: 3_600_000 });
  const running = await stream(me, { visibility: 'public', startedAgoMs: 7_200_000 });
  const [rec] = await db
    .insert(s.replaySessions)
    .values({ userId: me.userId, accountId: me.accountId, clientKey: 99, startedAt: new Date(NOW - 3_600_000), lastMs: NOW - 3_000_000, endSeq: 3 })
    .returning();
  const mine = await home.myStreams(me.userId, NOW);
  assert.deepEqual(mine.map((r) => [r.key, r.live]), [[running.key, true], [old.key, false]]);
  assert.equal(mine[1].sessionId, rec.id);
  // Someone else's never shows.
  const other = await person();
  assert.equal((await home.myStreams(other.userId, NOW)).length, 0);
});
