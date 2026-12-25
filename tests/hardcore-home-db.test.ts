// Who lives on Hardcore Worlds, against a real database and the plugin's own two push routes: a push
// from a Hardcore World marks the character, one from a main-game world clears it (a Transfer), and
// nothing else touches it.
//
// Run: TEST_DATABASE_URL=... npx tsx --test tests/hardcore-home-db.test.ts

import { test, before, after } from 'node:test';
import assert from 'node:assert/strict';
import { eq } from 'drizzle-orm';

import { useTestDatabase, resetDatabase, dropDatabase, loadDb } from './helpers/testDb.ts';
import { tokenHash } from './helpers/tokenHash.ts';
import { clanHeaders } from './helpers/clanHeader.ts';

const DB = useTestDatabase('hardcore-home');
let L: Awaited<ReturnType<typeof loadDb>>;
let clanId: number;
let accountId: number;

const HCW = 'HARDCORE_MAIN,MEMBERS';

async function push(route: 'stats' | 'progress', world: string | null, activity?: string): Promise<number> {
  const { POST } = route === 'stats' ? await import('../src/app/api/plugin/stats/route.ts') : await import('../src/app/api/plugin/progress/route.ts');
  const res = await POST(
    new Request(`https://example.test/api/plugin/${route}`, {
      method: 'POST',
      headers: {
        Authorization: 'Bearer tok-hc',
        'X-RSN': 'Diehard',
        'X-Account-Hash': 'hash-hc',
        ...clanHeaders('alpha'),
        ...(world ? { 'X-World-Types': world } : {}),
        ...(activity ? { 'X-World-Activity': activity } : {}),
        'Content-Type': 'application/json',
      },
      body: JSON.stringify(route === 'stats' ? { skills: [{ name: 'Slayer', xp: 5000 }] } : { progress: [], accountType: 0 }),
    }),
  );
  return res.status;
}

/** What the roster reads for them. */
async function onRoster() {
  const { listMembers } = await import('../src/lib/memberProfile.ts');
  return (await listMembers(clanId)).find((m) => m.rsn === 'Diehard')!;
}
const lives = async () => (await onRoster()).onHardcoreWorlds;

before(async () => {
  await resetDatabase(DB);
  L = await loadDb();
  const { db, schema: s } = L;
  clanId = (await db.insert(s.clans).values({ slug: 'alpha', name: 'Alpha' }).returning())[0].id;
  const [person] = await db.insert(s.players).values({ displayName: 'Diehard' }).returning();
  await db.insert(s.users).values({ displayName: 'Diehard', discordId: 'd-hc', pluginTokenHash: tokenHash('tok-hc'), playerId: person.id });
  const now = new Date().toISOString();
  accountId = (
    await db
      .insert(s.accounts)
      .values({ playerId: person.id, rsn: 'Diehard', rsnNormalized: 'diehard', accountHash: 'hash-hc', claimedAt: now, verifiedAt: now, verificationMethod: 'plugin' })
      .returning()
  )[0].id;
  await db.insert(s.clanMemberships).values({ clanId, accountId, kind: 'member', source: 'roster' });
});

after(async () => {
  await L.pool.end();
  await dropDatabase(DB);
});

test('nobody is on Hardcore Worlds until the game says so', async () => {
  assert.equal(await lives(), false);
  await push('progress', 'MEMBERS');
  assert.equal(await lives(), false);
});

for (const route of ['stats', 'progress'] as const) {
  test(`${route}: a Hardcore World marks them, a side trip or a silent client changes nothing, the main game clears it`, async () => {
    assert.ok((await push(route, HCW)) < 300);
    assert.equal(await lives(), true);

    const [first] = await L.db.select({ at: L.schema.accounts.hardcoreWorldsAt }).from(L.schema.accounts).where(eq(L.schema.accounts.id, accountId));
    // A Reset after a death: still there, and the date it started is kept.
    await push(route, HCW);
    await push(route, 'MEMBERS,SEASONAL', 'Leagues VI');
    await push(route, null);
    const [same] = await L.db.select({ at: L.schema.accounts.hardcoreWorldsAt }).from(L.schema.accounts).where(eq(L.schema.accounts.id, accountId));
    assert.equal(same.at, first.at);

    // A Transfer: the next push comes from the main game.
    assert.equal(await push(route, 'MEMBERS'), 200);
    assert.equal(await lives(), false);
  });
}

test('it never becomes an ironman mode', async () => {
  await push('progress', 'MEMBERS');
  await push('stats', HCW);
  assert.equal((await onRoster()).accountType, 'normal');
});
