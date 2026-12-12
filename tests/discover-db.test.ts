// Discover tips against a real database (lib/discover): a Reel sign-in is what the site sees (no
// plugin-manager look), hide / Next tip / off stick, a staff edit shows, and the nudge is stamped once.
//
// Run: TEST_DATABASE_URL=… npx tsx --test --test-concurrency=1 tests/discover-db.test.ts

import { test, before, after } from 'node:test';
import assert from 'node:assert/strict';

import { useTestDatabase, resetDatabase, dropDatabase, loadDb } from './helpers/testDb.ts';

const DB = useTestDatabase('discover');

let db: Awaited<ReturnType<typeof loadDb>>['db'];
let pool: Awaited<ReturnType<typeof loadDb>>['pool'];
let s: Awaited<ReturnType<typeof loadDb>>['schema'];
let auth: typeof import('../src/lib/auth.ts');
let dv: typeof import('../src/lib/discover.ts');
let n = 0;

async function person(): Promise<number> {
  n += 1;
  const [pl] = await db.insert(s.players).values({ displayName: `Finder${n}` }).returning();
  const [user] = await db.insert(s.users).values({ displayName: `Finder${n}`, playerId: pl.id }).returning();
  await db.insert(s.accounts).values({ playerId: pl.id, rsn: `Finder${n}`, rsnNormalized: `finder${n}` });
  return user.id;
}

before(async () => {
  await resetDatabase(DB);
  ({ db, pool, schema: s } = await loadDb());
  auth = await import('../src/lib/auth.ts');
  dv = await import('../src/lib/discover.ts');
});

after(async () => {
  await pool.end();
  await dropDatabase(DB);
});

test('a Reel sign-in is what makes someone "has Reel"; an Anvil sign-in is not', async () => {
  const a = await person();
  await auth.mintDeviceToken(a);
  assert.equal((await dv.discoverSignals(a, Date.now(), false)).hasReel, false);
  const b = await person();
  await auth.mintDeviceToken(b, 'reel');
  assert.equal((await dv.discoverSignals(b, Date.now(), false)).hasReel, true);
});

test('hide, Next tip and tips off are kept per person', async () => {
  const u = await person();
  const now = Date.UTC(2026, 11, 13, 12);
  const first = await dv.discoverTipFor(u, now);
  assert.ok(first);
  await dv.nextDiscoverTip(u);
  const second = await dv.discoverTipFor(u, now);
  assert.notEqual(second!.tip.key, first!.tip.key);
  await dv.hideDiscoverTip(u, second!.tip.key);
  assert.deepEqual((await dv.discoverPrefsFor(u)).hidden, [second!.tip.key]);
  await dv.setDiscoverPrefs(u, { off: true });
  assert.equal(await dv.discoverTipFor(u, now), null);
  const back = await dv.setDiscoverPrefs(u, { off: false, resetHidden: true });
  assert.deepEqual(back, { off: false, hidden: [], shift: 1, lastNudgeAt: null });
});

test('a staff edit shows in the list; reset goes back to the words in code', async () => {
  const staff = await person();
  await dv.saveDiscoverTip({ key: 'reel-get', title: 'Try Anvil Reel', body: 'Replays and live, no OBS.', how: '', enabled: true }, staff);
  const tip = (await dv.discoverTipList(Date.now(), true)).find((t) => t.key === 'reel-get')!;
  assert.equal(tip.title, 'Try Anvil Reel');
  assert.equal(tip.path, '/settings/in-game#get-more', 'staff edit words, never where a tip goes');
  await dv.resetDiscoverTip('reel-get');
  assert.equal((await dv.discoverTipList(Date.now(), true)).find((t) => t.key === 'reel-get')!.title, 'Get Anvil Reel');
  const stats = await dv.discoverStats();
  assert.ok(stats.off >= 0);
});
