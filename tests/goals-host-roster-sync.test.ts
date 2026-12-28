// A goals board's hidden host (clans.kind 'goals') is not an in-game clan. Its owner is `clan_staff`
// there, so the plugin used to treat them as a clan admin, auto-push the in-game roster at every
// login, and the site filed it under the hidden host: a "disputed name" on /staff each time, or, when
// the real clan was not on Anvil yet, the hidden host took the clan's name and seated its members.
//
// Run: TEST_DATABASE_URL=... npx tsx --test tests/goals-host-roster-sync.test.ts

import { test, before, after } from 'node:test';
import assert from 'node:assert/strict';
import { and, eq } from 'drizzle-orm';

import { useTestDatabase, resetDatabase, dropDatabase, loadDb } from './helpers/testDb.ts';
import { tokenHash } from './helpers/tokenHash.ts';
import { clanHeaders } from './helpers/clanHeader.ts';

const DB = useTestDatabase('goals-host-sync');
const TOKEN = 'tok-goals-host';
let db: Awaited<ReturnType<typeof loadDb>>['db'];
let pool: Awaited<ReturnType<typeof loadDb>>['pool'];
let s: Awaited<ReturnType<typeof loadDb>>['schema'];
let host: { id: number; slug: string; accountId: number };
let userId: number;
let accountId: number;

const now = () => new Date().toISOString();
const sync = async (clanName: string, extra: Record<string, string> = {}) => {
  const { POST } = await import('../src/app/api/plugin/clan-sync/route.ts');
  return POST(
    new Request('https://example.test/api/plugin/clan-sync', {
      method: 'POST',
      headers: { Authorization: `Bearer ${TOKEN}`, 'Content-Type': 'application/json', ...extra },
      body: JSON.stringify({ clanName, members: [{ rsn: 'Goal Getter', rank: 'Recruit', accountHash: 'h-gg' }, { rsn: 'Bystander', rank: 'Owner' }] }),
    }),
  );
};
const me = async (extra: Record<string, string> = {}) => {
  const { GET } = await import('../src/app/api/plugin/me/route.ts');
  return GET(new Request('https://example.test/api/plugin/me', { headers: { Authorization: `Bearer ${TOKEN}`, ...extra } }));
};
const hostRow = async () => (await db.select().from(s.clans).where(eq(s.clans.id, host.id)))[0];

before(async () => {
  await resetDatabase(DB);
  ({ db, pool, schema: s } = await loadDb());
  const [person] = await db.insert(s.players).values({ displayName: 'Goal Getter' }).returning();
  const [user] = await db.insert(s.users).values({ displayName: 'Goal Getter', discordId: '10000000000009991', pluginTokenHash: tokenHash(TOKEN), playerId: person.id }).returning();
  userId = user.id;
  const [acct] = await db.insert(s.accounts).values({ playerId: person.id, rsn: 'Goal Getter', rsnNormalized: 'goal getter', accountHash: 'h-gg', claimedAt: now(), verifiedAt: now(), verificationMethod: 'plugin' }).returning();
  accountId = acct.id;
  const goals = await import('../src/lib/goalBoards.ts');
  const made = await goals.createGoalBoard({ accountId, name: 'My goals', endDate: null, worldModes: [], mainGameOff: false, byUserId: userId, byPlatformStaff: false });
  assert.ok(made.ok);
  host = made.host;
  await goals.syncGoalsOwner(host);
});

after(async () => {
  await pool.end();
  await dropDatabase(DB);
});

test('owning a goals board does not make somebody a clan admin in the plugin', async () => {
  assert.equal((await me()).status, 401);
  assert.equal((await me(clanHeaders(host.slug))).status, 401, 'nor when the plugin addresses the hidden host');
});

test('a roster push never claims a clan name for a goals host, or seats anybody in it', async () => {
  for (const extra of [{}, clanHeaders(host.slug)]) {
    const res = await sync('Not On Anvil Yet', extra);
    assert.equal(res.status, 404, 'no clan of theirs to sync');
  }
  const row = await hostRow();
  assert.equal(row.inGameName, null);
  assert.equal(row.ingameNameVerifiedAt, null);
  const seats = await db.select().from(s.clanMemberships).where(and(eq(s.clanMemberships.clanId, host.id), eq(s.clanMemberships.kind, 'member')));
  assert.equal(seats.length, 0);
});

test('pushing a name another clan holds leaves no refusal, so no dispute on /staff', async () => {
  const [real] = await db.insert(s.clans).values({ slug: 'held', name: 'Held', inGameName: 'Held', ingameNameVerifiedAt: now() }).returning();
  await sync('Held');
  const refusals = await db.select().from(s.clanAuditLog).where(eq(s.clanAuditLog.eventType, 'ingame_name_claim_refused'));
  assert.equal(refusals.length, 0);

  // The rows already logged before the fix are not disputes either.
  await db.insert(s.clanAuditLog).values({ clanId: host.id, eventType: 'ingame_name_claim_refused', newValue: JSON.stringify({ inGameName: 'Held', heldBy: real.slug }) });
  const { nameCollisions } = await import('../src/lib/platformView.ts');
  assert.deepEqual(await nameCollisions(), []);
});

test('somebody with a goals board can still claim the real clan they just made', async () => {
  const [clan] = await db.insert(s.clans).values({ slug: 'brand-new', name: 'Brand New' }).returning();
  await db.insert(s.clanStaff).values({ clanId: clan.id, userId, role: 'owner' });
  await db.insert(s.clanMemberships).values({ clanId: clan.id, accountId, kind: 'member', source: 'admin' });
  assert.equal((await me()).status, 200);

  const { resolvePluginClan } = await import('../src/lib/auth.ts');
  const { withRequestScope } = await import('../src/lib/requestScope.ts');
  const pick = withRequestScope(async (r: Request) => Response.json({ id: (await resolvePluginClan(r, null, { inGameClanName: 'Brand New' }))?.id ?? null }));
  for (const extra of [{}, clanHeaders(host.slug)]) {
    const r = await pick(new Request('https://example.test/api/plugin/clan-sync', { headers: { Authorization: `Bearer ${TOKEN}`, ...extra } }));
    assert.equal((await r.json()).id, clan.id, 'the real clan, not the goals host its live board points at');
  }
});
