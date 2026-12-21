// A kept clip with an OBS video and no scene replay still has a watch page (lib/replayStudio
// replayShareInfo / publicReplayCard, lib/clipFeed watchClipFor): another viewer may open it, a hidden
// one only its owner, a removed one nobody.
//
// Run: TEST_DATABASE_URL=… npx tsx --test tests/obs-clip-page-db.test.ts

import { test, before, after } from 'node:test';
import assert from 'node:assert/strict';
import { AsyncLocalStorage } from 'node:async_hooks';

import { useTestDatabase, resetDatabase, dropDatabase, loadDb } from './helpers/testDb.ts';

(globalThis as { AsyncLocalStorage?: unknown }).AsyncLocalStorage ??= AsyncLocalStorage;
const DB = useTestDatabase('obs-clip-page-db');

let db: Awaited<ReturnType<typeof loadDb>>['db'];
let pool: Awaited<ReturnType<typeof loadDb>>['pool'];
let s: Awaited<ReturnType<typeof loadDb>>['schema'];
let rs: typeof import('../src/lib/replayStudio.ts');

let n = 0;
async function person() {
  n += 1;
  const [pl] = await db.insert(s.players).values({ displayName: `O${n}` }).returning();
  const [user] = await db.insert(s.users).values({ displayName: `Obs${n}`, playerId: pl.id }).returning();
  const [a] = await db.insert(s.accounts).values({ playerId: pl.id, rsn: `Obsrsn${n}`, rsnNormalized: `obsrsn${n}` }).returning();
  return { userId: user.id, playerId: pl.id, accountId: a.id };
}
async function keptClip(p: { userId: number; accountId: number }, extra: Partial<typeof s.clips.$inferInsert> = {}) {
  const [c] = await db
    .insert(s.clips)
    .values({ userId: p.userId, accountId: p.accountId, clanId: null, moments: [], saveAt: new Date(), status: 'kept', videoKey: `k/${n}-${Math.random()}`, ...extra })
    .returning();
  return c;
}

let owner: Awaited<ReturnType<typeof person>>;
let other: Awaited<ReturnType<typeof person>>;

before(async () => {
  await resetDatabase(DB);
  ({ db, pool, schema: s } = await loadDb());
  rs = await import('../src/lib/replayStudio.ts');
  owner = await person();
  other = await person();
});
after(async () => {
  await pool.end();
  await dropDatabase(DB);
});

test('a kept OBS-only clip opens for another viewer and for a stranger, with no studio', async () => {
  const c = await keptClip(owner);
  const asOther = await rs.replayShareInfo(c.id, { userId: other.userId, playerId: other.playerId });
  assert.ok(asOther.title);
  assert.equal(asOther.hasScene, false);
  assert.equal(asOther.edit, false);
  assert.ok((await rs.replayShareInfo(c.id, null)).title);
  const mine = await rs.replayShareInfo(c.id, { userId: owner.userId, playerId: owner.playerId });
  assert.equal(mine.mine, true);
  assert.equal(mine.edit, false, 'nothing to edit in the studio');
  const card = await rs.publicReplayCard(c.id);
  assert.equal(card?.hasScene, false);
});

test('a hidden one opens only for its owner', async () => {
  const c = await keptClip(owner, { hiddenAt: new Date() });
  assert.equal((await rs.replayShareInfo(c.id, { userId: other.userId, playerId: other.playerId })).title, null);
  assert.equal((await rs.replayShareInfo(c.id, null)).title, null);
  assert.equal(await rs.publicReplayCard(c.id), null);
  assert.ok((await rs.replayShareInfo(c.id, { userId: owner.userId, playerId: owner.playerId })).title);
});

test('a removed one opens for nobody, owner included', async () => {
  const c = await keptClip(owner, { removedAt: new Date() });
  for (const v of [null, { userId: other.userId, playerId: other.playerId }, { userId: owner.userId, playerId: owner.playerId }]) {
    assert.equal((await rs.replayShareInfo(c.id, v)).title, null);
  }
  assert.equal(await rs.publicReplayCard(c.id), null);
});

test('a clip with neither a scene replay nor a video has no page', async () => {
  const c = await keptClip(owner, { videoKey: null });
  assert.equal((await rs.replayShareInfo(c.id, { userId: owner.userId, playerId: owner.playerId })).title, null);
  assert.equal(await rs.publicReplayCard(c.id), null);
});

test('a clip with a scene replay still reports it', async () => {
  const c = await keptClip(owner);
  await db.insert(s.clipReplays).values({ clipId: c.id, tokenHash: `h${c.id}`, data: Buffer.from('x'), bytes: 1, ticks: 5, uploadedAt: new Date() });
  const info = await rs.replayShareInfo(c.id, { userId: owner.userId, playerId: owner.playerId });
  assert.equal(info.hasScene, true);
  assert.equal(info.edit, true);
});
