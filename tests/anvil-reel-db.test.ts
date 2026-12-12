// Anvil Reel against a real database: a Reel sign-in's token opens Reel's routes and the shared ones,
// never an Anvil-only route (and an Anvil token never a Reel-only one), and one occurrence reported by
// both plugins is kept once (lib/eventClaims), across pushes and retries.
//
// Run: TEST_DATABASE_URL=… npx tsx --test tests/anvil-reel-db.test.ts

import { test, before, after } from 'node:test';
import assert from 'node:assert/strict';

import { useTestDatabase, resetDatabase, dropDatabase, loadDb } from './helpers/testDb.ts';

const DB = useTestDatabase('anvil-reel');

let db: Awaited<ReturnType<typeof loadDb>>['db'];
let pool: Awaited<ReturnType<typeof loadDb>>['pool'];
let s: Awaited<ReturnType<typeof loadDb>>['schema'];
let auth: typeof import('../src/lib/auth.ts');
let pc: typeof import('../src/lib/pluginClient.ts');
let claims: typeof import('../src/lib/eventClaims.ts');
let n = 0;

async function person(): Promise<{ userId: number; accountId: number }> {
  n += 1;
  const [user] = await db.insert(s.users).values({ displayName: `Reeler${n}` }).returning();
  const [pl] = await db.insert(s.players).values({ displayName: `Reeler${n}` }).returning();
  const [a] = await db.insert(s.accounts).values({ playerId: pl.id, rsn: `Reeler${n}`, rsnNormalized: `reeler${n}` }).returning();
  return { userId: user.id, accountId: a.id };
}

const bearer = (token: string) => new Request('https://anvilosrs.com/api/x', { headers: { Authorization: `Bearer ${token}` } });

before(async () => {
  await resetDatabase(DB);
  ({ db, pool, schema: s } = await loadDb());
  auth = await import('../src/lib/auth.ts');
  pc = await import('../src/lib/pluginClient.ts');
  claims = await import('../src/lib/eventClaims.ts');
});

after(async () => {
  await pool.end();
  await dropDatabase(DB);
});

test('a Reel token is refused on Anvil-only routes and taken on Reel and shared ones', async () => {
  const who = await person();
  const reel = await auth.mintDeviceToken(who.userId, 'reel');
  const anvil = await auth.mintDeviceToken(who.userId);

  assert.equal(await auth.verifyPluginTokenUser(bearer(reel)), null, 'Anvil-only by default');
  assert.equal(await auth.pluginTokenPerson(bearer(reel)), null, 'nor through the legacy link fallback (roster sync)');
  assert.equal(await auth.resolvePluginClan(bearer(reel)), null);

  const reelRoute = bearer(reel);
  pc.acceptPluginClients(reelRoute, pc.REEL_ONLY);
  assert.deepEqual(await auth.verifyPluginTokenUser(reelRoute), { userId: who.userId });
  const shared = bearer(reel);
  pc.acceptPluginClients(shared, pc.BOTH);
  assert.deepEqual(await auth.verifyPluginTokenUser(shared), { userId: who.userId });

  const anvilOnReel = bearer(anvil);
  pc.acceptPluginClients(anvilOnReel, pc.REEL_ONLY);
  assert.equal(await auth.verifyPluginTokenUser(anvilOnReel), null, 'an Anvil token cannot pose as Reel');
  assert.deepEqual(await auth.verifyPluginTokenUser(bearer(anvil)), { userId: who.userId });

  assert.equal(await auth.pluginTokenClient(bearer(reel)), 'reel');
  assert.equal(await auth.pluginTokenClient(bearer(anvil)), 'anvil');
  assert.equal(await auth.pluginTokenClient(bearer('nope')), null);
});

test('a revoked Reel token opens nothing', async () => {
  const who = await person();
  const reel = await auth.mintDeviceToken(who.userId, 'reel');
  assert.equal(await auth.revokePluginToken(reel), true);
  const r = bearer(reel);
  pc.acceptPluginClients(r, pc.BOTH);
  assert.equal(await auth.verifyPluginTokenUser(r), null);
});

test('one occurrence from both plugins is kept once; a retry stays what it was', async () => {
  const who = await person();
  const t = Date.now();
  const at = (ms: number) => new Date(t + ms).toISOString();
  // The Anvil plugin first: a pet and a whip.
  const anvil = [
    { kind: 'pet', key: 'pet|vorkath|1', at: at(0), source: 'Vorkath' },
    { kind: 'drop', key: 'drop|vorkath|4151|1', at: at(0), itemId: 4151, itemName: 'Abyssal whip' },
  ];
  assert.deepEqual(await claims.claimReports(who.accountId, 'anvil', anvil, t), []);
  // Reel a few seconds later: the same pet, the same whip, and a second whip of its own.
  const reel = [
    { kind: 'pet', key: 'r1', at: at(2_000) },
    { kind: 'drop', key: 'r2', at: at(2_000), itemName: 'Abyssal whip' },
    { kind: 'drop', key: 'r3', at: at(2_100), itemName: 'Abyssal whip' },
    { kind: 'kill', key: 'r4', at: at(2_000), npc: 'Vorkath' },
  ];
  const dups = await claims.claimReports(who.accountId, 'reel', reel, t + 2_500);
  assert.deepEqual(dups, [
    { index: 0, otherKey: 'pet|vorkath|1' },
    { index: 1, otherKey: 'drop|vorkath|4151|1' },
  ]);
  // Reel's push retried: the same two are duplicates, the second whip is still its own.
  assert.deepEqual((await claims.claimReports(who.accountId, 'reel', reel, t + 9_000)).map((d) => d.index), [0, 1]);
  // The Anvil plugin's retry is no duplicate: it was first.
  assert.deepEqual(await claims.claimReports(who.accountId, 'anvil', anvil, t + 9_000), []);
  // Another character's identical report is its own.
  const other = await person();
  assert.deepEqual(await claims.claimReports(other.accountId, 'reel', reel, t + 2_500), []);
});

test('the same pet a minute apart is two pets', async () => {
  const who = await person();
  const t = Date.now();
  await claims.claimReports(who.accountId, 'anvil', [{ kind: 'pet', key: 'a', at: new Date(t).toISOString() }], t);
  assert.deepEqual(await claims.claimReports(who.accountId, 'reel', [{ kind: 'pet', key: 'b', at: new Date(t + 60_000).toISOString() }], t + 60_000), []);
});

test('missed orders: only this character’s clips still waiting, inside the window, each with a new token that works once', async () => {
  const store = await import('../src/lib/clipStore.ts');
  const { userId, accountId } = await person();
  const other = await person();
  const now = Date.now();
  const clip = (acct: number, ago: number, status: string, key: string) =>
    db.insert(s.clips).values({ userId, accountId: acct, saveAt: new Date(now - ago), status, tokenHash: store.hashClipToken(`old-${key}`), moments: [{ key, kind: 'pet', text: 'got a pet', at: now - ago - 3000, eventId: null }] }).returning({ id: s.clips.id });
  await clip(accountId, 2_000, 'pending', 'fresh');
  await clip(accountId, 60_000, 'pending', 'stale');
  await clip(accountId, 1_000, 'posted', 'done');
  await clip(other.accountId, 1_000, 'pending', 'theirs');
  const missed = await store.missedClipOrders(userId, accountId, 5_000, now);
  assert.deepEqual(missed.map((m) => m.key), ['fresh']);
  assert.equal(missed[0].at, now - 5_000, 'the moment’s own time, for Reel’s expiry');
  const token = missed[0].token!;
  assert.ok((await store.clipByToken(token, userId, accountId, now)).ok, 'the new token names it');
  assert.equal((await store.clipByToken('old-fresh', userId, accountId, now)).ok, false, 'the old one no longer does');
  assert.equal((await store.missedClipOrders(userId, accountId, 999_999, now)).length, 1, 'never more than 30 s back');
});

test('Reel config says whether live is public', async () => {
  const { reelConfig } = await import('../src/lib/reelConfig.ts');
  const { CLIP_DEFAULTS } = await import('../src/lib/clipRules.ts');
  assert.equal(reelConfig({ ...CLIP_DEFAULTS, liveVis: 'public' }, true).livePublic, true);
  assert.equal(reelConfig({ ...CLIP_DEFAULTS, liveVis: 'clan' as never }, true).livePublic, false);
});

test('Reel’s OBS status: one row per person, the latest wins, and the page reads its steps', async () => {
  const store = await import('../src/lib/reelObsStore.ts');
  const { userId } = await person();
  await store.putObsStatus(userId, 'noBuffer', null);
  await store.putObsStatus(userId, 'ready', 45);
  const v = await store.getObsView(userId);
  assert.equal(v.state, 'ready');
  assert.equal(v.line, 'OBS is ready: clips keep the last 45 s');
  assert.equal((await store.getObsView(userId, Date.now() + 10 * 60_000)).state, null, 'stale: Reel isn’t running');
});
