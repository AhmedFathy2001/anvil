// Repeating weeklies against a real database: the roll makes exactly one successor, carries the
// rotation forward, and stops when repeat is switched off.
//
// Run: npm run test:weeklyroll

import { test, before, after } from 'node:test';
import assert from 'node:assert/strict';
import { eq } from 'drizzle-orm';

import { useTestDatabase, resetDatabase, dropDatabase, loadDb } from './helpers/testDb.ts';

const DB = useTestDatabase('weekly-repeat-roll');
const DAY = 86_400_000;

let db: Awaited<ReturnType<typeof loadDb>>['db'];
let s: Awaited<ReturnType<typeof loadDb>>['schema'];
let pool: Awaited<ReturnType<typeof loadDb>>['pool'];
let roll: typeof import('../src/lib/weeklyRepeat.ts');
let clanId: number;

before(async () => {
  await resetDatabase(DB);
  ({ db, schema: s, pool } = await loadDb());
  roll = await import('../src/lib/weeklyRepeat.ts');
  const [c] = await db.insert(s.clans).values({ slug: 'rolls', name: 'Rolls' }).returning();
  clanId = c.id;
});

after(async () => {
  await pool.end();
  await dropDatabase(DB);
});

test('a finished repeating week starts the next one in its rotation, once', async () => {
  const now = Date.now();
  const [w1] = await db
    .insert(s.weeklyCompetitions)
    .values({
      clanId, type: 'skill', metric: 'agility', title: 'SOTW: Agility',
      startDate: new Date(now - 8 * DAY).toISOString(), endDate: new Date(now - DAY).toISOString(),
      status: 'completed', resultsPostedAt: '2026-01-01T00:00:00Z', includeGuests: 0,
    })
    .returning();
  await roll.setWeeklyRepeat(clanId, w1.id, { rotation: ['agility', 'slayer'] });

  assert.equal(await roll.rollWeeklySeries(now), 1);
  assert.equal(await roll.rollWeeklySeries(now), 0, 'a second tick makes nothing');

  const all = await db.select().from(s.weeklyCompetitions).where(eq(s.weeklyCompetitions.clanId, clanId));
  assert.equal(all.length, 2);
  const w2 = all.find((w) => w.id !== w1.id)!;
  assert.equal(w2.metric, 'slayer');
  assert.equal(w2.title, 'SOTW: Slayer');
  assert.equal(w2.status, 'active');
  assert.equal(w2.includeGuests, 0);
  assert.deepEqual(await roll.getWeeklyRepeat(clanId, w2.id), { rotation: ['agility', 'slayer'] });

  // Switched off on the running week: when it ends, nothing follows.
  await roll.setWeeklyRepeat(clanId, w2.id, null);
  await db.update(s.weeklyCompetitions).set({ status: 'completed', resultsPostedAt: '2026-01-01T00:00:00Z' }).where(eq(s.weeklyCompetitions.id, w2.id));
  assert.equal(await roll.rollWeeklySeries(now + 7 * DAY), 0);
});

test('the next week keeps "selected people", and a boss set keeps its name', async () => {
  const now = Date.now();
  const [w1] = await db
    .insert(s.weeklyCompetitions)
    .values({
      clanId, type: 'boss', metric: 'vorkath,zulrah', title: 'BOTW: Vorkath + Zulrah',
      startDate: new Date(now - 8 * DAY).toISOString(), endDate: new Date(now - DAY).toISOString(),
      status: 'completed', resultsPostedAt: '2026-01-01T00:00:00Z', includeGuests: 0, hostEntrants: 'selected',
    })
    .returning();
  await roll.setWeeklyRepeat(clanId, w1.id, { rotation: null });
  assert.equal(await roll.rollWeeklySeries(now), 1);
  const all = await db.select().from(s.weeklyCompetitions).where(eq(s.weeklyCompetitions.clanId, clanId));
  const w2 = all.find((w) => w.id > w1.id)!;
  assert.equal(w2.hostEntrants, 'selected', 'or the roster would be swept back in after one week');
  assert.equal(w2.metric, 'vorkath,zulrah');
  assert.equal(w2.title, 'BOTW: Vorkath + Zulrah');
  await roll.setWeeklyRepeat(clanId, w2.id, null);
});

test('three runs nobody scored in stop the series and tell staff; turned back on, it starts over', async () => {
  const start = Date.now() - 10 * DAY;
  const finish = async (id: number, gain: number) => {
    await db.delete(s.weeklyParticipants).where(eq(s.weeklyParticipants.competitionId, id));
    await db.insert(s.weeklyParticipants).values({ competitionId: id, rsn: 'Zezima', rsnNormalized: 'zezima', baselineValue: 100, currentValue: 100 + gain });
    await db.update(s.weeklyCompetitions).set({ status: 'completed', resultsPostedAt: '2026-01-01T00:00:00Z' }).where(eq(s.weeklyCompetitions.id, id));
  };
  const newest = async () => Math.max(...(await db.select({ id: s.weeklyCompetitions.id }).from(s.weeklyCompetitions).where(eq(s.weeklyCompetitions.clanId, clanId))).map((r) => r.id));
  const [owner] = await db.insert(s.users).values({ discordId: 'repeat-owner', displayName: 'Owner' }).returning();
  await db.insert(s.clanStaff).values({ clanId, userId: owner.id, role: 'owner' });

  const [first] = await db
    .insert(s.weeklyCompetitions)
    .values({ clanId, type: 'boss', metric: 'zulrah', title: 'BOTW: Zulrah', startDate: new Date(start - DAY).toISOString(), endDate: new Date(start).toISOString(), status: 'upcoming', includeGuests: 0 })
    .returning();
  await roll.setWeeklyRepeat(clanId, first.id, { rotation: ['zulrah', 'vorkath'] });

  // A run with a score, then three without: the count only takes the ones in a row.
  let id = first.id;
  for (const [i, gain] of [5, 0, 0].entries()) {
    await finish(id, gain);
    assert.equal(await roll.rollWeeklySeries(start + i * DAY + 1000), 1, `run ${i + 1} is followed`);
    id = await newest();
  }
  await finish(id, 0);
  assert.equal(await roll.rollWeeklySeries(start + 3 * DAY + 1000), 0);
  assert.equal(await newest(), id, 'no fifth run');
  assert.equal(await roll.rollWeeklySeries(start + 3 * DAY + 2000), 0);

  const notices = await db.select().from(s.userNotices).where(eq(s.userNotices.userId, owner.id));
  assert.equal(notices.length, 1, 'told once');
  assert.equal(notices[0].refId, id);

  // Any run of the series points at the newest one and says why it stopped.
  const state = await roll.repeatState(first);
  assert.deepEqual(state, { latestId: id, on: false, every: 'every day', quiet: true, rotation: ['zulrah', 'vorkath'] });

  // Staff want it anyway: it carries on, and the old empty runs are not counted again.
  await roll.setWeeklyRepeat(clanId, id, { rotation: state.rotation });
  assert.equal(await roll.rollWeeklySeries(start + 3 * DAY + 3000), 1);
  id = await newest();
  await finish(id, 0);
  assert.equal(await roll.rollWeeklySeries(start + 4 * DAY + 1000), 1);
  await roll.setWeeklyRepeat(clanId, await newest(), null);
});
