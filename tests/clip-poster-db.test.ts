// Clip posters against a real database (lib/clipPoster storeClipPoster, lib/clipStorage): an upload is taken
// only under a clip's own replay token, from the person and character it was ordered from, while young and
// once; a kept poster counts in its owner's clip storage and goes when they delete the clip.
//
// Run: TEST_DATABASE_URL=… npx tsx --test tests/clip-poster-db.test.ts

import { test, before, after } from 'node:test';
import assert from 'node:assert/strict';
import { createHash } from 'node:crypto';
import { eq } from 'drizzle-orm';
import sharp from 'sharp';

import { useTestDatabase, resetDatabase, dropDatabase, loadDb } from './helpers/testDb.ts';
import { POSTER_TOKEN_TTL_MS } from '../src/lib/clipPosterRules.ts';

const DB = useTestDatabase('clip-poster-db');

let db: Awaited<ReturnType<typeof loadDb>>['db'];
let pool: Awaited<ReturnType<typeof loadDb>>['pool'];
let s: Awaited<ReturnType<typeof loadDb>>['schema'];
let poster: typeof import('../src/lib/clipPoster.ts');
let storage: typeof import('../src/lib/clipStorage.ts');
let jpeg: Buffer;
let n = 0;

const hash = (t: string) => createHash('sha256').update(t).digest('hex');

async function person(): Promise<{ userId: number; accountId: number }> {
  n += 1;
  const [user] = await db.insert(s.users).values({ displayName: `Poster${n}` }).returning();
  const [pl] = await db.insert(s.players).values({ displayName: `Poster${n}` }).returning();
  const [a] = await db.insert(s.accounts).values({ playerId: pl.id, rsn: `Poster${n}`, rsnNormalized: `poster${n}` }).returning();
  return { userId: user.id, accountId: a.id };
}

/** A clip ordered from this person, its replay token issued `ago` ms back. */
async function ordered(who: { userId: number; accountId: number }, opts: { ago?: number; status?: string; poster?: string } = {}): Promise<{ clipId: number; token: string }> {
  const token = `tok-${n}-${Math.random().toString(36).slice(2)}-xxxxxxxx`;
  const [c] = await db.insert(s.clips).values({ ...who, saveAt: new Date(), status: opts.status ?? 'replay' }).returning();
  await db.insert(s.clipReplays).values({ clipId: c.id, tokenHash: hash(token), createdAt: new Date(Date.now() - (opts.ago ?? 1_000)), ...(opts.poster ? { posterKey: opts.poster, posterBytes: 1000 } : {}) });
  return { clipId: c.id, token };
}

before(async () => {
  await resetDatabase(DB);
  ({ db, pool, schema: s } = await loadDb());
  poster = await import('../src/lib/clipPoster.ts');
  storage = await import('../src/lib/clipStorage.ts');
  jpeg = await sharp({ create: { width: 320, height: 180, channels: 3, background: '#345' } }).jpeg().toBuffer();
});

after(async () => {
  await pool.end();
  await dropDatabase(DB);
});

test('refused under a token that is not this person’s clip, another character’s, too old or already used', async () => {
  const who = await person();
  const other = await person();
  const { token } = await ordered(who);
  assert.equal((await poster.storeClipPoster('no-such-token-xxxxxxxx', who.userId, who.accountId, jpeg)).ok, false);
  const notTheirs = await poster.storeClipPoster(token, other.userId, other.accountId, jpeg);
  assert.deepEqual(notTheirs, { ok: false, status: 410, error: 'Unknown clip' });
  assert.equal((await poster.storeClipPoster(token, who.userId, other.accountId, jpeg)).ok, false, 'another character');
  const old = await ordered(who, { ago: POSTER_TOKEN_TTL_MS + 5_000 });
  assert.deepEqual(await poster.storeClipPoster(old.token, who.userId, who.accountId, jpeg), { ok: false, status: 410, error: 'Poster token expired' });
  const used = await ordered(who, { poster: 'clips/1/p-x.jpg' });
  assert.deepEqual(await poster.storeClipPoster(used.token, who.userId, who.accountId, jpeg), { ok: false, status: 410, error: 'Poster already saved' });
  const dup = await ordered(who, { status: 'duplicate' });
  assert.equal((await poster.storeClipPoster(dup.token, who.userId, who.accountId, jpeg)).ok, false, 'a thrown-away repeat');
});

test('not a JPEG: refused before anything is kept', async () => {
  const who = await person();
  const { token, clipId } = await ordered(who);
  const png = await sharp({ create: { width: 8, height: 8, channels: 3, background: '#fff' } }).png().toBuffer();
  assert.deepEqual(await poster.storeClipPoster(token, who.userId, who.accountId, png), { ok: false, status: 415, error: 'Not a poster' });
  const [row] = await db.select().from(s.clipReplays).where(eq(s.clipReplays.clipId, clipId));
  assert.equal(row.posterKey, null);
});

test('a kept poster counts in its owner’s clip storage, and goes when they delete the clip', async () => {
  const who = await person();
  const before = await storage.clipStorageUsage(who.userId);
  const { clipId } = await ordered(who, { poster: `clips/${who.userId}/p-kept.jpg` });
  const after = await storage.clipStorageUsage(who.userId);
  assert.equal(after.used - before.used, 1000);
  const dels: string[][] = [];
  await storage.dropClipPoster(clipId, { remux: async () => null, put: async () => undefined, del: async (k) => void dels.push(k) });
  assert.deepEqual(dels, [[`clips/${who.userId}/p-kept.jpg`]]);
  assert.equal((await storage.clipStorageUsage(who.userId)).used, before.used);
});
