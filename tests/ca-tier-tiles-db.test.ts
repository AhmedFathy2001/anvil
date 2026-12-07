// "Reach the Elite tier" tiles against a real database: a rising CA tier from the progress push
// credits the tier tiles it crossed, a tier already held never does, and a Hardcore Worlds save's
// tier is kept apart and only counts on a board that counts Hardcore Worlds.
//
// Run: TEST_DATABASE_URL=... npx tsx --test tests/ca-tier-tiles-db.test.ts

import { test, before, after } from 'node:test';
import assert from 'node:assert/strict';
import { and, eq } from 'drizzle-orm';

import { useTestDatabase, resetDatabase, dropDatabase, loadDb } from './helpers/testDb.ts';
import { tokenHash } from './helpers/tokenHash.ts';
import { clanHeaders } from './helpers/clanHeader.ts';

const DB = useTestDatabase('ca-tier-tiles');
let db: Awaited<ReturnType<typeof loadDb>>['db'];
let pool: Awaited<ReturnType<typeof loadDb>>['pool'];
let s: Awaited<ReturnType<typeof loadDb>>['schema'];
const ids = {} as Record<string, number>;

const day = (d: number) => new Date(Date.now() + d * 86_400_000).toISOString();

function push(caTier: number, world?: string) {
  return new Request('https://example.test/api/plugin/progress', {
    method: 'POST',
    headers: {
      Authorization: 'Bearer tok-ca',
      'X-RSN': 'Tierguy',
      'X-Account-Hash': 'hash-ca',
      ...clanHeaders('alpha'),
      ...(world ? { 'X-World-Types': world } : {}),
      'Content-Type': 'application/json',
    },
    body: JSON.stringify({ progress: [{ key: 'caTier', value: caTier }] }),
  });
}

const subs = (tileId: number) => db.select().from(s.submissions).where(eq(s.submissions.tileId, tileId));
const done = async (tileId: number) =>
  (await db.select().from(s.completions).where(and(eq(s.completions.tileId, tileId), eq(s.completions.teamId, ids[`team${tileId}`])))).length > 0;

before(async () => {
  await resetDatabase(DB);
  ({ db, pool, schema: s } = await loadDb());
  const [clan] = await db.insert(s.clans).values({ slug: 'alpha', name: 'Alpha' }).returning();
  const [person] = await db.insert(s.players).values({ displayName: 'Tierguy' }).returning();
  await db.insert(s.users).values({ displayName: 'Tierguy', discordId: 'd-ca', pluginTokenHash: tokenHash('tok-ca'), playerId: person.id });
  const now = new Date().toISOString();
  const [acct] = await db
    .insert(s.accounts)
    .values({ playerId: person.id, rsn: 'Tierguy', rsnNormalized: 'tierguy', accountHash: 'hash-ca', claimedAt: now, verifiedAt: now, verificationMethod: 'plugin' })
    .returning();
  ids.account = acct.id;
  const [seat] = await db.insert(s.clanMemberships).values({ clanId: clan.id, accountId: acct.id, kind: 'member', source: 'roster' }).returning();
  // The main game was at Hard before any of this.
  await db.insert(s.memberProgress).values({ accountId: acct.id, key: 'caTier', value: 3, updatedAt: now });

  const board = async (name: string, rules: object | null, selectors: string[]) => {
    const [ev] = await db
      .insert(s.events)
      .values({ clanId: clan.id, name, boardSize: 1, scoringMode: 'points', startDate: day(-1), endDate: day(5), tilesRevealed: 1, startNotified: 1, rules: rules ? JSON.stringify(rules) : null })
      .returning();
    const [team] = await db.insert(s.teams).values({ eventId: ev.id, name: `${name} team`, color: '#fff' }).returning();
    await db.insert(s.eventParticipants).values({ eventId: ev.id, clanMemberId: seat.id, accountId: acct.id, name: 'Tierguy', teamId: team.id });
    const [tile] = await db
      .insert(s.tiles)
      .values({ eventId: ev.id, position: 0, label: name, tileType: 'ca', targetNpcs: JSON.stringify(selectors), requiredAmount: 1, points: 1 })
      .returning();
    ids[`team${tile.id}`] = team.id;
    return tile.id;
  };
  ids.mainElite = await board('Main: reach Elite', null, ['Tier: Elite']);
  ids.mainHard = await board('Main: reach Hard', null, ['Tier: Hard']);
  ids.hcwElite = await board('HCW: reach Elite', { worldModes: ['hardcore'], mainGameOff: true }, ['Tier: Elite']);
});

after(async () => {
  await pool.end();
  await dropDatabase(DB);
});

test('the main game crossing Elite completes the Elite tile, not the one already held, not the HCW board', async () => {
  const { POST } = await import('../src/app/api/plugin/progress/route.ts');
  const res = await POST(push(4));
  assert.equal(res.status, 200);
  assert.equal(await done(ids.mainElite), true);
  assert.equal((await subs(ids.mainElite)).length, 1);
  assert.equal((await subs(ids.mainHard)).length, 0, 'Hard was already held when the event ran');
  assert.equal((await subs(ids.hcwElite)).length, 0, 'the main save never counts on a Hardcore Worlds board');
});

test("a Hardcore Worlds save's first report is its starting point, its crossing counts on the HCW board", async () => {
  const { POST } = await import('../src/app/api/plugin/progress/route.ts');
  const hcw = 'MEMBERS,HARDCORE_MAIN';
  assert.equal((await POST(push(3, hcw))).status, 202);
  const [held] = await db.select().from(s.memberProgress).where(and(eq(s.memberProgress.accountId, ids.account), eq(s.memberProgress.key, 'hardcore:caTier')));
  assert.equal(held?.value, 3);
  assert.equal((await subs(ids.hcwElite)).length, 0);

  assert.equal((await POST(push(4, hcw))).status, 202);
  assert.equal(await done(ids.hcwElite), true);
  const [main] = await db.select().from(s.memberProgress).where(and(eq(s.memberProgress.accountId, ids.account), eq(s.memberProgress.key, 'caTier')));
  assert.equal(main.value, 4, "the HCW report never touched the main game's tier");
});
