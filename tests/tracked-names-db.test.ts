// Names somebody looked up (lib/trackedNames), read by the stats sweep once a day, and the same path
// for a claimed character in no clan: both have no seat, so their last reading is loaded on its own.
//
// Run: npx tsx --test tests/tracked-names-db.test.ts

import { test, before, after } from 'node:test';
import assert from 'node:assert/strict';
import { eq } from 'drizzle-orm';

import { useTestDatabase, resetDatabase, dropDatabase, loadDb } from './helpers/testDb.ts';

const DB = useTestDatabase('tracked-names');

let db: Awaited<ReturnType<typeof loadDb>>['db'];
let pool: Awaited<ReturnType<typeof loadDb>>['pool'];
let s: Awaited<ReturnType<typeof loadDb>>['schema'];
let runStatsSweep: typeof import('../src/lib/statsSweep.ts')['runStatsSweep'];
let trackName: typeof import('../src/lib/trackedNames.ts')['trackName'];
let runHiscoresRetention: typeof import('../src/lib/hiscoresMembersDb.ts')['runHiscoresRetention'];

const body = (xp: number, kc: number) =>
  JSON.stringify({
    skills: [
      { id: 0, name: 'Overall', rank: 5, level: 100, xp },
      { id: 1, name: 'Attack', rank: 5, level: 20, xp },
    ],
    activities: [{ id: 0, name: 'Zulrah', rank: 9, score: kc }],
  });

const accountOf = async (key: string) => (await db.select().from(s.accounts).where(eq(s.accounts.rsnNormalized, key)))[0];
const waiting = async (key: string) =>
  (await db.select().from(s.hiscoresFetches).where(eq(s.hiscoresFetches.rsnKey, key))).filter((x) => x.mode === 'main' && x.fetchedAt == null).length;

/** Queue, answer as Forge would, apply. */
async function read(key: string, outcome: 'ok' | 'unranked', raw: string | null) {
  await runStatsSweep('forge');
  assert.equal(await waiting(key), 1, `${key} is queued`);
  await pool.query(`UPDATE hiscores_fetches SET fetched_at = $2, outcome = $3, body = $4, claimed_at = $2 WHERE rsn_key = $1 AND mode = 'main' AND fetched_at IS NULL`, [key, new Date(), outcome, raw]);
  await runStatsSweep('forge');
}
/** A day goes by. */
const nextDay = (key: string) =>
  db.update(s.accounts).set({ statsPolledAt: new Date(Date.now() - 25 * 3_600_000).toISOString(), statsNextDueAt: null, statsChangedAt: new Date(Date.now() - 25 * 3_600_000).toISOString() }).where(eq(s.accounts.rsnNormalized, key));

before(async () => {
  await resetDatabase(DB);
  ({ db, pool, schema: s } = await loadDb());
  ({ runStatsSweep } = await import('../src/lib/statsSweep.ts'));
  ({ trackName } = await import('../src/lib/trackedNames.ts'));
  ({ runHiscoresRetention } = await import('../src/lib/hiscoresMembersDb.ts'));
  const [p] = await db.insert(s.players).values({ displayName: 'Loner' }).returning();
  await db.insert(s.accounts).values({ playerId: p.id, rsn: 'Loner', rsnNormalized: 'loner', claimedAt: new Date().toISOString() });
});

after(async () => {
  await pool.end();
  await dropDatabase(DB);
});

test('a looked-up name becomes one unclaimed account, however often it is asked for', async () => {
  assert.equal(await trackName('New Stranger'), true);
  assert.equal(await trackName('new_stranger'), true);
  const a = await accountOf('new stranger');
  assert.ok(a.trackedAt);
  assert.equal(a.claimedAt, null);
  assert.equal(await trackName('way too long a name'), false);
  // Already on Anvil: nothing to add.
  assert.equal(await trackName('Loner'), true);
  assert.equal((await accountOf('loner')).trackedAt, null);
});

test('somebody who deleted their account or asked to be left out is not read again', async () => {
  for (const [name, mark] of [['Gone One', { erasedAt: '2026-10-01T00:00:00Z' }], ['Left Out', { hiscoresOptOutAt: '2026-10-01T00:00:00Z' }]] as const) {
    const [p] = await db.insert(s.players).values({ displayName: name }).returning();
    await db.insert(s.accounts).values({ playerId: p.id, rsn: name, rsnNormalized: name.toLowerCase(), ...mark });
    assert.equal(await trackName(name), false);
    assert.equal((await accountOf(name.toLowerCase())).trackedAt, null);
  }
});

for (const key of ['new stranger', 'loner']) {
  test(`${key}: a first reading is the starting line, the next one records what they gained`, async () => {
    await read(key, 'ok', body(5_000_000, 100));
    const a = await accountOf(key);
    let days = await db.select().from(s.memberDailyStats).where(eq(s.memberDailyStats.accountId, a.id));
    assert.deepEqual(days.map((d) => d.xpGained), [0]);

    await nextDay(key);
    await read(key, 'ok', body(5_250_000, 130));
    days = await db.select().from(s.memberDailyStats).where(eq(s.memberDailyStats.accountId, a.id));
    assert.equal(days.reduce((n, d) => n + d.xpGained, 0), 250_000);
    assert.equal(JSON.parse(days.at(-1)!.deltas!).bosses.zulrah, 30);
  });
}

test('read once a day: not queued again a tick later', async () => {
  // As if the ladder were already due again.
  await db.update(s.accounts).set({ statsNextDueAt: null }).where(eq(s.accounts.rsnNormalized, 'new stranger'));
  await runStatsSweep('forge');
  assert.equal(await waiting('new stranger'), 0);
});

test('a name that left the hiscores waits a day instead of being asked every tick', async () => {
  await nextDay('loner');
  await read('loner', 'unranked', null);
  await runStatsSweep('forge');
  assert.equal(await waiting('loner'), 0);
  assert.ok((await accountOf('loner')).statsNextDueAt! > new Date().toISOString());
});

test('retention keeps a looked-up name’s readings', async () => {
  await db.update(s.accounts).set({ statsPolledAt: '2026-01-01T00:00:00Z' }).where(eq(s.accounts.rsnNormalized, 'new stranger'));
  const r = await runHiscoresRetention({});
  assert.equal(r.expired, 0);
  const a = await accountOf('new stranger');
  assert.ok(a.statsOverallXp);
});

test('more names than one tick reads: the longest-waiting go first, the rest wait their turn', async () => {
  const people = await db.insert(s.players).values(Array.from({ length: 150 }, (_, i) => ({ displayName: `Crowd ${i}` }))).returning();
  await db.insert(s.accounts).values(people.map((p, i) => ({ playerId: p.id, rsn: `Crowd ${i}`, rsnNormalized: `crowd ${i}`, trackedAt: new Date(Date.now() - (150 - i) * 60_000).toISOString() })));
  await runStatsSweep('forge');
  const queued = async () => (await Promise.all(people.map((_, i) => waiting(`crowd ${i}`)))).map((n, i) => (n ? i : -1)).filter((i) => i >= 0);
  const first = await queued();
  // 'new stranger' was last read in January (the test above), so it takes one of the hundred.
  assert.deepEqual(first, Array.from({ length: 99 }, (_, i) => i));
});

test('a looked-up name’s own year shows hiscores readings from after the lookup, and nothing of a former owner', async () => {
  const { ownYear } = await import('../src/lib/outsideYear.ts');
  const { releaseCharacter } = await import('../src/lib/accountRelease.ts');
  const [p] = await db.insert(s.players).values({ displayName: 'Had Owner' }).returning();
  const [a] = await db.insert(s.accounts).values({ playerId: p.id, rsn: 'Had Owner', rsnNormalized: 'had owner', trackedAt: '2026-02-01T10:00:00Z', claimedAt: '2026-03-01T00:00:00Z' }).returning();
  const day = (d: string, xpGained: number) => db.insert(s.memberDailyStats).values({ accountId: a.id, day: d, overallXp: 9_000_000, xpGained, deltas: JSON.stringify({ skills: { attack: xpGained }, bosses: {} }) });
  await day('2026-05-01', 700_000);
  assert.equal(await ownYear('Had Owner', '2026', false), null, 'claimed: they have their own Wrapped');

  await releaseCharacter({ userId: null, playerId: p.id, accountId: a.id, via: 'profile' });
  assert.equal((await accountOf('had owner')).trackedAt, null, 'unlinking ends the tracking');
  assert.equal(await ownYear('Had Owner', '2026', false), null);

  // Looked up again later: only days after that count.
  await db.update(s.accounts).set({ trackedAt: '2026-08-01T10:00:00Z' }).where(eq(s.accounts.id, a.id));
  assert.equal(await ownYear('Had Owner', '2026', false), null, 'the owner’s days stay out');
  await day('2026-09-01', 50_000);
  const found = await ownYear('Had Owner', '2026', false);
  assert.ok(found?.kind === 'year');
  assert.equal(found.story.input.days.skillGains.attack, 50_000);
  assert.equal(found.y.trackedSince, '2026-08-01');
  assert.deepEqual(found.y.events, []);

  for (const mark of [{ erasedAt: '2026-10-01T00:00:00Z' }, { erasedAt: null, hiscoresOptOutAt: '2026-10-01T00:00:00Z' }]) {
    await db.update(s.accounts).set(mark).where(eq(s.accounts.id, a.id));
    assert.equal(await ownYear('Had Owner', '2026', false), null);
  }
});

test('gone from the hiscores: dated from the first miss, out of the rankings, and undone when they answer again', async () => {
  const { offHiscoresSince } = await import('../src/lib/offHiscores.ts');
  const { topPlayers } = await import('../src/lib/clanLeaderboard.ts');
  await db.update(s.accounts).set({ offHiscoresAt: null, statsPolledAt: null, statsNextDueAt: null }).where(eq(s.accounts.rsnNormalized, 'loner'));
  const ranked = async () => (await topPlayers('all', 25, null, 0, 'all', true)).some((p) => p.rsn === 'Loner');
  assert.equal(await ranked(), true);

  await read('loner', 'unranked', null);
  const first = (await accountOf('loner')).offHiscoresAt;
  assert.ok(first);
  assert.equal(await ranked(), true, 'one bad answer changes nothing yet');
  const a = { offHiscoresAt: first, liveStatsAt: null };
  assert.equal(offHiscoresSince(a, Date.parse(first) + 3_600_000), null);
  assert.ok(offHiscoresSince(a, Date.parse(first) + 20 * 3_600_000));
  assert.equal(offHiscoresSince({ ...a, liveStatsAt: new Date(Date.parse(first) + 3_600_000).toISOString() }, Date.parse(first) + 20 * 3_600_000), null, 'still playing with the plugin: a rename');

  const old = new Date(Date.now() - 30 * 3_600_000).toISOString();
  await db.update(s.accounts).set({ offHiscoresAt: old, statsPolledAt: null, statsNextDueAt: null }).where(eq(s.accounts.rsnNormalized, 'loner'));
  assert.equal(await ranked(), false);
  await read('loner', 'unranked', null);
  assert.equal((await accountOf('loner')).offHiscoresAt, old, 'the first miss is the date');

  await nextDay('loner');
  await read('loner', 'ok', body(5_300_000, 131));
  assert.equal((await accountOf('loner')).offHiscoresAt, null);
  assert.equal(await ranked(), true);
});
