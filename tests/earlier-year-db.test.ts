// The months of a year from before Anvil's first reading (lib/earlierYear), joined to the rest.
// The outside API is a fake `fetch`.
//
// Run: npx tsx --test tests/earlier-year-db.test.ts

import { test, before, after, beforeEach } from 'node:test';
import assert from 'node:assert/strict';
import { eq } from 'drizzle-orm';

import { useTestDatabase, resetDatabase, dropDatabase, loadDb } from './helpers/testDb.ts';

const DB = useTestDatabase('earlier-year');

let db: Awaited<ReturnType<typeof loadDb>>['db'];
let pool: Awaited<ReturnType<typeof loadDb>>['pool'];
let s: Awaited<ReturnType<typeof loadDb>>['schema'];
let earlierYear: typeof import('../src/lib/earlierYear.ts')['earlierYear'];
let yearWithStory: typeof import('../src/lib/yearlyStory.ts')['yearWithStory'];
const realFetch = globalThis.fetch;
let asked: string[] = [];

const change = (start: number, end: number) => ({ gained: end - start, start, end });
/** 10M to 14M Slayer and 40M to 50M in all, January to July. */
const gains = (slayerEnd = 14_000_000) => ({
  startsAt: '2026-01-01T05:00:00.000Z',
  endsAt: '2026-08-10T18:00:00.000Z',
  data: {
    skills: { overall: { experience: change(40_000_000, 50_000_000) }, slayer: { experience: change(10_000_000, slayerEnd) } },
    bosses: { zulrah: { kills: change(100, 400) } },
    activities: { collections_logged: { score: change(300, 340) } },
    computed: { ehp: { value: change(400, 450) }, ehb: { value: change(10, 20) } },
  },
});
const timeline = [
  { value: 40_000_000, date: '2026-01-01T05:00:00.000Z' },
  { value: 49_000_000, date: '2026-01-02T05:00:00.000Z' },
  { value: 50_000_000, date: '2026-08-10T18:00:00.000Z' },
];
const achievements = [
  { metric: 'slayer', measure: 'experience', threshold: 13_034_431, createdAt: '2026-03-04T10:00:00.000Z', accuracy: 3_600_000 },
  { metric: 'zulrah', threshold: 500, createdAt: '2026-10-04T10:00:00.000Z', accuracy: 3_600_000 },
];

function answer(over: (url: string) => { status: number; body: unknown } | null = () => null) {
  asked = [];
  globalThis.fetch = (async (u: string | URL | Request) => {
    const url = String(u);
    asked.push(url);
    const o = over(url);
    const body = o ? o.body : url.includes('/gained') ? gains() : url.includes('/timeline') ? timeline : achievements;
    return new Response(JSON.stringify(body), { status: o?.status ?? 200 });
  }) as typeof fetch;
}

let n = 0;
/** Somebody Anvil first read on 12 August at 50.5M, who gained 1M Slayer XP and 50 Zulrah that day. */
async function member(firstDay = '2026-08-12') {
  const rsn = `Member ${++n}`;
  const [p] = await db.insert(s.players).values({ displayName: rsn }).returning();
  const [a] = await db.insert(s.accounts).values({ playerId: p.id, rsn, rsnNormalized: rsn.toLowerCase(), claimedAt: new Date().toISOString() }).returning();
  await db.insert(s.memberDailyStats).values({ accountId: a.id, day: firstDay, overallXp: 51_500_000, xpGained: 1_000_000, deltas: JSON.stringify({ skills: { slayer: 1_000_000 }, bosses: { zulrah: 50 } }) });
  await db.insert(s.accountStatSnapshots).values({ accountId: a.id, snapshot: JSON.stringify({ skills: { slayer: { rank: 1, level: 99, xp: 15_100_000 } }, bosses: {} }) } as typeof s.accountStatSnapshots.$inferInsert);
  return a;
}

before(async () => {
  await resetDatabase(DB);
  ({ db, pool, schema: s } = await loadDb());
  ({ earlierYear } = await import('../src/lib/earlierYear.ts'));
  ({ yearWithStory } = await import('../src/lib/yearlyStory.ts'));
});
beforeEach(async () => {
  await db.delete(s.rateLimits);
});
after(async () => {
  globalThis.fetch = realFetch;
  await pool.end();
  await dropDatabase(DB);
});

test('the whole year adds up, the story says where each part starts, and it is fetched once', async () => {
  answer();
  const a = await member();
  const { y, story } = await yearWithStory(a.id, a.rsn, '2026', null);
  assert.equal(y.xpGained, 11_000_000);
  assert.equal(y.kcGained, 350);
  assert.deepEqual(y.topSkills.map((t) => [t.key, t.xp]), [['slayer', 5_000_000]]);
  assert.equal(y.newSlots, 40);
  assert.deepEqual(y.maxed, ['Slayer']);
  assert.deepEqual(y.milestones, [], 'October is after the cut: Anvil notices that itself');
  assert.equal(y.trackedSince, null, 'read since 1 January');
  assert.equal(y.earlier?.anvilSince, '2026-08-12');
  assert.equal(y.earlier?.daysKnown, false, 'a gain over seven months is on no day');
  assert.equal(y.daysActive, 1);
  assert.match(story.slides[0].line, /^XP and kills since 1 January, drops and events since 12 August\./);
  assert.match(asked.find((u) => u.includes('/gained'))!, /endDate=2026-08-11T/);
  assert.equal(asked.length, 3);
  answer();
  assert.equal((await earlierYear(a.id, a.rsn, '2026')).value?.xpGained, 10_000_000);
  assert.equal(asked.length, 0);
});

test('somebody else who had the name before adds nothing', async () => {
  const a = await member();
  // More Slayer XP back then than this character had when Anvil started.
  answer((u) => (u.includes('/gained') ? { status: 200, body: gains(14_500_000) } : null));
  const got = await earlierYear(a.id, a.rsn, '2026');
  assert.deepEqual([got.value, got.settled], [null, true]);
  assert.equal(asked.length, 1);
  const { y } = await yearWithStory(a.id, a.rsn, '2026', null);
  assert.equal(y.xpGained, 1_000_000);
  assert.equal(y.trackedSince, '2026-08-12');
  assert.equal(y.earlier, undefined);
});

test('nobody read them back then: one request, remembered', async () => {
  const a = await member();
  answer(() => ({ status: 404, body: {} }));
  assert.deepEqual(await earlierYear(a.id, a.rsn, '2026'), { value: null, settled: true, firstDay: '2026-08-12' });
  await earlierYear(a.id, a.rsn, '2026');
  assert.equal(asked.length, 1);
});

test('no answer now is not an answer: nothing is stored, and it is tried again a little later', async () => {
  const a = await member();
  answer(() => ({ status: 500, body: {} }));
  assert.equal((await earlierYear(a.id, a.rsn, '2026')).settled, false);
  assert.equal((await earlierYear(a.id, a.rsn, '2026')).settled, false);
  assert.equal(asked.length, 1, 'not hammered');
  assert.equal((await db.select().from(s.earlierYears).where(eq(s.earlierYears.accountId, a.id))).length, 0);
  await db.delete(s.rateLimits);
  answer();
  assert.ok((await earlierYear(a.id, a.rsn, '2026')).value);
});

test('nothing is asked for a member Anvil read all year', async () => {
  answer();
  const full = await member('2026-01-03');
  assert.equal((await earlierYear(full.id, full.rsn, '2026')).value, null);
  assert.equal(asked.length, 0);
});

test('filling in ahead of time: only those still waiting, and it ends', async () => {
  const { fillEarlierYears } = await import('../src/lib/earlierYear.ts');
  await db.delete(s.accounts);
  answer();
  await member();
  await member();
  await member('2026-01-03');
  const gone = await member();
  await db.update(s.accounts).set({ erasedAt: new Date().toISOString(), claimedAt: null }).where(eq(s.accounts.id, gone.id));
  assert.deepEqual(await fillEarlierYears('2026', 1), { asked: 1, found: 1, later: 0, left: 1 });
  assert.deepEqual(await fillEarlierYears('2026', 4), { asked: 1, found: 1, later: 0, left: 0 });
  assert.deepEqual(await fillEarlierYears('2026', 4), { asked: 0, found: 0, later: 0, left: 0 });
  assert.equal(asked.length, 6);
});

test('when the readings of a name are cleared, this goes with them', async () => {
  const { dropReadings } = await import('../src/lib/hiscoresMembersDb.ts');
  answer();
  const a = await member();
  assert.ok((await earlierYear(a.id, a.rsn, '2026')).value);
  await dropReadings(a.id);
  assert.equal((await db.select().from(s.earlierYears).where(eq(s.earlierYears.accountId, a.id))).length, 0);
});
